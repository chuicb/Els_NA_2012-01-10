/**
 * SQLite persistence for the server.
 *
 * The schema keeps the authoritative game state in normalised tables:
 *
 *   accounts     — login credentials and bans
 *   characters   — the player's units (one row per character)
 *   stage_visits — the stages a character has visited, with the last position
 *   sessions     — the login history
 *
 * Everything is written through prepared statements; the game loop never
 * touches the database directly, it goes through this module.
 */
import { Database, type Statement } from "bun:sqlite";

export interface AccountRow {
  id: number;
  name: string;
  passwordHash: string;
  bannedUntil: number;
  createdAt: number;
}

/** The raw SQLite row of the `accounts` table. */
interface AccountDbRow {
  id: number;
  name: string;
  password_hash: string;
  banned_until: number;
  created_at: number;
}

function toAccount(row: AccountDbRow): AccountRow {
  return {
    id: row.id,
    name: row.name,
    passwordHash: row.password_hash,
    bannedUntil: row.banned_until,
    createdAt: row.created_at,
  };
}

export interface CharacterRow {
  id: number;
  accountId: number;
  name: string;
  className: string;
  level: number;
  mapId: number;
  posX: number;
  posY: number;
  posZ: number;
  createdAt: number;
}

/** The raw SQLite row of the `characters` table. */
interface CharacterDbRow {
  id: number;
  account_id: number;
  name: string;
  class_name: string;
  level: number;
  map_id: number;
  pos_x: number;
  pos_y: number;
  pos_z: number;
  created_at: number;
}

function toCharacter(row: CharacterDbRow): CharacterRow {
  return {
    id: row.id,
    accountId: row.account_id,
    name: row.name,
    className: row.class_name,
    level: row.level,
    mapId: row.map_id,
    posX: row.pos_x,
    posY: row.pos_y,
    posZ: row.pos_z,
    createdAt: row.created_at,
  };
}

export interface StageVisitRow {
  id: number;
  characterId: number;
  mapId: number;
  lineMapScript: string;
  posX: number;
  posY: number;
  posZ: number;
  visitedAt: number;
}

/** The raw SQLite row of the `stage_visits` table. */
interface StageVisitDbRow {
  id: number;
  character_id: number;
  map_id: number;
  line_map_script: string;
  pos_x: number;
  pos_y: number;
  pos_z: number;
  visited_at: number;
}

function toVisit(row: StageVisitDbRow): StageVisitRow {
  return {
    id: row.id,
    characterId: row.character_id,
    mapId: row.map_id,
    lineMapScript: row.line_map_script,
    posX: row.pos_x,
    posY: row.pos_y,
    posZ: row.pos_z,
    visitedAt: row.visited_at,
  };
}

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS accounts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT    NOT NULL UNIQUE,
  password_hash TEXT    NOT NULL,
  banned_until  INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS characters (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  class_name TEXT    NOT NULL DEFAULT '',
  level      INTEGER NOT NULL DEFAULT 1,
  map_id     INTEGER NOT NULL DEFAULT 0,
  pos_x      REAL    NOT NULL DEFAULT 0,
  pos_y      REAL    NOT NULL DEFAULT 0,
  pos_z      REAL    NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (account_id, name)
);

CREATE TABLE IF NOT EXISTS stage_visits (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  character_id    INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  map_id          INTEGER NOT NULL,
  line_map_script TEXT    NOT NULL DEFAULT '',
  pos_x           REAL    NOT NULL DEFAULT 0,
  pos_y           REAL    NOT NULL DEFAULT 0,
  pos_z           REAL    NOT NULL DEFAULT 0,
  visited_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  started_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_characters_account ON characters(account_id);
CREATE INDEX IF NOT EXISTS idx_visits_character ON stage_visits(character_id, visited_at DESC);
`;

interface Statements {
  insertAccount: Statement<unknown, [string, string, number, number]>;
  findAccount: Statement<AccountDbRow, [string]>;
  insertCharacter: Statement<
    unknown,
    [number, string, string, number, number, number, number, number, number]
  >;
  charactersOf: Statement<CharacterDbRow, [number]>;
  updateCharacterPosition: Statement<unknown, [number, number, number, number, number]>;
  insertVisit: Statement<
    unknown,
    [number, number, string, number, number, number, number]
  >;
  lastVisit: Statement<StageVisitDbRow, [number]>;
  insertSession: Statement<unknown, [number, number]>;
}

export class Store {
  readonly db: Database;
  private readonly stmt: Statements;

  constructor(path = "elsword.sqlite") {
    this.db = new Database(path, { create: true });
    this.db.run("PRAGMA journal_mode = WAL;");
    this.db.run("PRAGMA foreign_keys = ON;");
    this.db.run(SCHEMA);

    this.stmt = {
      insertAccount: this.db.query(
        "INSERT INTO accounts (name, password_hash, banned_until, created_at) VALUES (?, ?, ?, ?)",
      ) as Statement<unknown, [string, string, number, number]>,
      findAccount: this.db.query<AccountDbRow, [string]>(
        "SELECT * FROM accounts WHERE name = ?",
      ),
      insertCharacter: this.db.query(
        `INSERT INTO characters (account_id, name, class_name, level, map_id, pos_x, pos_y, pos_z, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ) as Statement<
        unknown,
        [number, string, string, number, number, number, number, number, number]
      >,
      charactersOf: this.db.query<CharacterDbRow, [number]>(
        "SELECT * FROM characters WHERE account_id = ? ORDER BY id",
      ),
      updateCharacterPosition: this.db.query(
        "UPDATE characters SET map_id = ?, pos_x = ?, pos_y = ?, pos_z = ? WHERE id = ?",
      ) as Statement<unknown, [number, number, number, number, number]>,
      insertVisit: this.db.query(
        `INSERT INTO stage_visits (character_id, map_id, line_map_script, pos_x, pos_y, pos_z, visited_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ) as Statement<unknown, [number, number, string, number, number, number, number]>,
      lastVisit: this.db.query<StageVisitDbRow, [number]>(
        // the millisecond timestamp is not unique — the row id breaks the tie
        "SELECT * FROM stage_visits WHERE character_id = ? ORDER BY visited_at DESC, id DESC LIMIT 1",
      ),
      insertSession: this.db.query(
        "INSERT INTO sessions (account_id, started_at) VALUES (?, ?)",
      ) as Statement<unknown, [number, number]>,
    };
  }

  /** Creates an account if it does not exist yet. */
  createAccount(name: string, passwordHash: string): AccountRow {
    const now = Date.now();
    this.stmt.insertAccount.run(name, passwordHash, 0, now);
    const row = this.stmt.findAccount.get(name);
    if (!row) throw new Error(`account ${name} vanished after insert`);
    return toAccount(row);
  }

  findAccount(name: string): AccountRow | null {
    const row = this.stmt.findAccount.get(name);
    return row ? toAccount(row) : null;
  }

  createCharacter(accountId: number, name: string, className: string): CharacterRow {
    this.stmt.insertCharacter.run(
      accountId,
      name,
      className,
      1,
      0,
      0,
      0,
      0,
      Date.now(),
    );
    const row = this.stmt.charactersOf
      .all(accountId)
      .find((c) => c.name === name);
    if (!row) throw new Error(`character ${name} vanished after insert`);
    return toCharacter(row);
  }

  charactersOf(accountId: number): CharacterRow[] {
    return this.stmt.charactersOf.all(accountId).map(toCharacter);
  }

  savePosition(
    characterId: number,
    mapId: number,
    x: number,
    y: number,
    z: number,
  ): void {
    this.stmt.updateCharacterPosition.run(mapId, x, y, z, characterId);
  }

  recordVisit(
    characterId: number,
    mapId: number,
    lineMapScript: string,
    x: number,
    y: number,
    z: number,
  ): void {
    this.stmt.insertVisit.run(
      characterId,
      mapId,
      lineMapScript,
      x,
      y,
      z,
      Date.now(),
    );
  }

  lastVisit(characterId: number): StageVisitRow | null {
    const row = this.stmt.lastVisit.get(characterId);
    return row ? toVisit(row) : null;
  }

  recordSession(accountId: number): void {
    this.stmt.insertSession.run(accountId, Date.now());
  }

  close(): void {
    this.db.close();
  }
}

/**
 * A deterministic, salted hash for the account passwords.
 *
 * The original client hashes the password inside the client binary; this is a
 * self-contained stand-in that keeps the server free of plaintext passwords.
 */
export function hashPassword(password: string, salt: string): string {
  const input = new TextEncoder().encode(`${salt}:${password}`);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (const byte of input) {
    h1 = Math.imul(h1 ^ byte, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + byte, 0x85ebca6b) >>> 0;
    h2 = ((h2 << 13) | (h2 >>> 19)) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}
