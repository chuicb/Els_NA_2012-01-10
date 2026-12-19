/**
 * The Elsword re-implementation server.
 *
 *   bun run packages/server/src/main.ts
 *
 * Responsibilities:
 *   - HTTP: serves the client bundle and a small status endpoint
 *   - WebSocket: the game protocol (login, characters, stage, input, chat)
 *   - SQLite: durable storage of accounts, characters and stage visits
 *
 * The file is intentionally flat: every concern is one clearly named block.
 */
import { join } from "node:path";
import type { Server, ServerWebSocket } from "bun";
import { Store, hashPassword } from "./db.ts";
import { StageRoom, TICK_MS, type RoomUnit } from "./stage.ts";
import {
  consumePacket,
  decodeHeader,
  encodePacket,
  Opcode,
  ProtocolError,
  type CharacterListMessage,
  type CharacterSummary,
  type InputMessage,
  type LoginMessage,
  type LoginResultMessage,
  type StateSyncMessage,
} from "@elsword/protocol";
import { applyInitPhysic, DEFAULT_UNIT_PHYSICS, type UnitPhysicsConfig } from "@elsword/physics";
import { loadInitPhysic, loadLineMap, type InitPhysicTable } from "@elsword/assets";

const PROTOCOL_VERSION = "0.1.0";
const PASSWORD_SALT = "elsword-na-2012";

/** One connected client. */
interface Session {
  socket: ServerWebSocket<Session>;
  accountId: number;
  accountName: string;
  characterId: number | null;
  room: StageRoom | null;
  unit: RoomUnit | null;
  /** the last input the client sent — the server applies it every tick */
  input: InputMessage;
}

/** Everything the server owns that outlives a single request. */
class GameServer {
  readonly store: Store;
  readonly rooms = new Map<string, StageRoom>();
  private initPhysic: InitPhysicTable = {};
  private assetRoot: string;

  constructor(dbPath: string, assetRoot: string) {
    this.store = new Store(dbPath);
    this.assetRoot = assetRoot;
  }

  async loadAssets(root: string): Promise<void> {
    this.assetRoot = root;
    this.initPhysic = await loadInitPhysic(root);
    console.log(
      `[assets] loaded ${Object.keys(this.initPhysic).length} INIT_PHYSIC profiles`,
    );
  }

  /** Resolves the physics profile of a character from its script name. */
  physicsFor(script: string | null): UnitPhysicsConfig {
    if (!script) return { ...DEFAULT_UNIT_PHYSICS };
    return applyInitPhysic(DEFAULT_UNIT_PHYSICS, this.initPhysic[script]);
  }

  /** Finds (or creates) the room that serves a map. */
  async roomFor(mapId: number, script: string | null): Promise<StageRoom> {
    const key = `${mapId}:${script ?? "-"}`;
    const existing = this.rooms.get(key);
    if (existing) return existing;

    let lineMap = null;
    if (script) {
      lineMap = await this.tryLoadLineMap(script);
    }
    const room = new StageRoom({ mapId, lineMap, lineMapScript: script ?? "" });
    this.rooms.set(key, room);
    return room;
  }

  private async tryLoadLineMap(script: string) {
    const [archive = "", file = ""] = script.split("/");
    const name = file.replace(/\.lua$/, "");
    try {
      return await loadLineMap(this.assetRoot, archive, name);
    } catch (error) {
      console.warn(
        `[assets] line map ${script} not found: ${(error as Error).message}`,
      );
      return null;
    }
  }

  /** The line map of a stage script — `null` when the script is unknown. */
  async lineMapOf(script: string) {
    return this.tryLoadLineMap(script);
  }

  charactersOf(accountId: number): CharacterSummary[] {
    return this.store.charactersOf(accountId).map((c) => ({
      id: c.id,
      name: c.name,
      className: c.className,
      level: c.level,
      mapId: c.mapId,
    }));
  }

  /** Drops rooms nobody is in any more. */
  pruneRooms(): void {
    for (const [key, room] of this.rooms) {
      if (room.units.size === 0) this.rooms.delete(key);
    }
  }
}

// ---------------------------------------------------------------------------
// WebSocket plumbing
// ---------------------------------------------------------------------------

const sessions = new Set<Session>();

function sendJson(session: Session, opcode: Opcode, body: unknown): void {
  const payload = new TextEncoder().encode(JSON.stringify(body));
  session.socket.send(encodePacket(opcode, payload));
}

async function handleMessage(
  session: Session,
  server: GameServer,
  raw: string | Buffer | ArrayBuffer,
): Promise<void> {
  const buffer = new Uint8Array(
    typeof raw === "string" ? new TextEncoder().encode(raw) : raw,
  );
  const payload = consumePacket(buffer);
  if (!payload) return;
  const decoded = decodeHeader(buffer);
  if (!decoded) return;

  switch (decoded.header.opcode) {
    case Opcode.Hello: {
      sendJson(session, Opcode.HelloAck, {
        version: PROTOCOL_VERSION,
        serverTime: Date.now(),
      });
      break;
    }

    case Opcode.Login: {
      const message = JSON.parse(new TextDecoder().decode(payload)) as LoginMessage;
      const existing = server.store.findAccount(message.account);
      const expected = hashPassword(message.password, PASSWORD_SALT);

      if (existing && existing.passwordHash !== expected) {
        const result: LoginResultMessage = {
          result: "bad-credentials",
          accountId: existing.id,
        };
        sendJson(session, Opcode.LoginResult, result);
        break;
      }

      const account =
        existing ?? server.store.createAccount(message.account, expected);
      server.store.recordSession(account.id);

      session.accountId = account.id;
      session.accountName = account.name;

      const result: LoginResultMessage = { result: "ok", accountId: account.id };
      sendJson(session, Opcode.LoginResult, result);

      const list: CharacterListMessage = {
        characters: server.charactersOf(account.id),
      };
      sendJson(session, Opcode.CharacterList, list);
      break;
    }

    case Opcode.SelectCharacter: {
      const message = JSON.parse(new TextDecoder().decode(payload)) as {
        characterId: number;
      };
      const character = server.store
        .charactersOf(session.accountId)
        .find((c) => c.id === message.characterId);
      if (!character) {
        sendJson(session, Opcode.Error, {
          code: 404,
          message: "no such character",
        });
        break;
      }
      session.characterId = character.id;
      break;
    }

    case Opcode.CreateCharacter: {
      const message = JSON.parse(new TextDecoder().decode(payload)) as {
        name: string;
        className: string;
      };
      if (session.accountId <= 0) {
        sendJson(session, Opcode.Error, {
          code: 401,
          message: "not logged in",
        });
        break;
      }
      const existing = server.store
        .charactersOf(session.accountId)
        .find((c) => c.name === message.name);
      const character =
        existing ?? server.store.createCharacter(
          session.accountId,
          message.name,
          message.className,
        );
      session.characterId = character.id;
      sendJson(session, Opcode.CharacterCreated, {
        character: {
          id: character.id,
          name: character.name,
          className: character.className,
          level: character.level,
          mapId: character.mapId,
        },
      });
      break;
    }

    case Opcode.EnterStage: {
      const message = JSON.parse(new TextDecoder().decode(payload)) as {
        mapId: number;
        characterScript?: string;
        lineMapScript?: string;
      };
      const lineMapScript = message.lineMapScript ?? null;
      const room = await server.roomFor(message.mapId, lineMapScript);
      // the physics profile comes from the character script, the geometry
      // from the line map of the stage
      const physics = server.physicsFor(message.characterScript ?? null);

      if (session.room && session.unit) {
        session.room.removeUnit(session.unit.id);
      }
      const unit = room.addUnit(session.accountId, session.accountName, physics);
      session.room = room;
      session.unit = unit;

      sendJson(session, Opcode.StageEntered, {
        mapId: room.mapId,
        lineMapScript: room.lineMapScript || null,
        tick: room.tick,
      });
      break;
    }

    case Opcode.Input: {
      // the client samples the keyboard once per frame; the server keeps the
      // last sample and applies it on every tick of its own simulation
      const message = JSON.parse(new TextDecoder().decode(payload)) as InputMessage;
      session.input = {
        tick: message.tick,
        buttons: message.buttons,
        axisX: message.axisX,
        axisY: message.axisY,
      };
      break;
    }

    case Opcode.Chat: {
      const message = JSON.parse(new TextDecoder().decode(payload)) as {
        channel: "all" | "party" | "guild";
        text: string;
      };
      const broadcast = {
        channel: message.channel,
        text: message.text,
        from: session.accountName,
        at: Date.now(),
      };
      const bytes = encodePacket(
        Opcode.ChatBroadcast,
        new TextEncoder().encode(JSON.stringify(broadcast)),
      );
      for (const other of sessions) {
        if (other.room === session.room) other.socket.send(bytes);
      }
      break;
    }

    case Opcode.Ping: {
      sendJson(session, Opcode.Pong, { at: Date.now() });
      break;
    }

    default: {
      sendJson(session, Opcode.Error, {
        code: 400,
        message: `unknown opcode ${decoded.header.opcode}`,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/** The options of `startServer`. */
export interface ServerOptions {
  /** the TCP port — 0 picks a free one */
  port?: number;
  /** the SQLite file of the server */
  dbPath?: string;
  /** the root of the extracted assets */
  assetRoot?: string;
}

/** A running server. */
export interface ServerHandle {
  server: Server<Session>;
  game: GameServer;
  /** stops the tick loops and closes the database */
  stop(): void;
}

/**
 * Boots the HTTP and WebSocket server.
 *
 * The integration test uses this to run a real server on a free port.
 */
export async function startServer(options: ServerOptions = {}): Promise<ServerHandle> {
  const port = options.port ?? Number(process.env["PORT"] ?? 8080);
  const dbPath = options.dbPath ?? process.env["ELSWORD_DB"] ?? "elsword.sqlite";
  const assetRoot =
    options.assetRoot ??
    process.env["ELSWORD_ASSETS"] ??
    join(import.meta.dir, "..", "..", "..", "analysis");

  const game = new GameServer(dbPath, assetRoot);
  await game.loadAssets(assetRoot);

  const server: Server<Session> = Bun.serve<Session>({
    port,

    async fetch(request, self) {
      const url = new URL(request.url);

      if (url.pathname === "/status") {
        return Response.json({
          version: PROTOCOL_VERSION,
          rooms: game.rooms.size,
          sessions: sessions.size,
          uptime: process.uptime(),
        });
      }

      if (url.pathname === "/api/characters") {
        const name = url.searchParams.get("account") ?? "";
        const account = game.store.findAccount(name);
        if (!account) return Response.json({ characters: [] });
        return Response.json({ characters: game.charactersOf(account.id) });
      }

      // the geometry of a stage — the client draws the line map with it
      if (url.pathname === "/api/linemap") {
        const script = url.searchParams.get("script") ?? "";
        const lineMap = await game.lineMapOf(script);
        if (!lineMap) {
          return Response.json({ error: "unknown line map", script }, { status: 404 });
        }
        return Response.json({
          script,
          lines: lineMap.lines.map((line) => ({
            x0: line.startPos[0],
            y0: line.startPos[1],
            z0: line.startPos[2],
            x1: line.endPos[0],
            y1: line.endPos[1],
            z1: line.endPos[2],
            type: line.lineType,
            enable: line.enable,
          })),
        });
      }

      if (url.pathname === "/" || url.pathname === "/index.html") {
        const file = Bun.file(
          join(import.meta.dir, "..", "..", "client", "public", "index.html"),
        );
        if (await file.exists()) {
          return new Response(file, {
            headers: { "content-type": "text/html; charset=utf-8" },
          });
        }
        return new Response(
          "<h1>Elsword</h1><p>The client bundle is not built yet — run " +
            "<code>bun run packages/client/src/bundle.ts</code>.</p>",
          {
            headers: { "content-type": "text/html; charset=utf-8" },
          },
        );
      }

      // the client bundle and every other static file of the client
      if (url.pathname.startsWith("/") && !url.pathname.includes("..")) {
        const file = Bun.file(
          join(import.meta.dir, "..", "..", "client", "public", url.pathname),
        );
        if (await file.exists()) {
          return new Response(file);
        }
      }

      const session: Session = {
        socket: null as unknown as ServerWebSocket<Session>,
        accountId: 0,
        accountName: "",
        characterId: null,
        room: null,
        unit: null,
        input: { tick: 0, buttons: 0, axisX: 0, axisY: 0 },
      };
      if (self.upgrade(request, { data: session })) {
        return undefined as unknown as Response;
      }
      return new Response("not found", { status: 404 });
    },

    websocket: {
      idleTimeout: 120,
      maxPayloadLength: 16 * 1024,

      open(ws) {
        const session = ws.data;
        session.socket = ws;
        sessions.add(session);
      },

      close(ws) {
        const session = ws.data;
        if (session.room && session.unit) {
          session.room.removeUnit(session.unit.id);
          game.store.savePosition(
            session.unit.id,
            session.room.mapId,
            session.unit.motion.position[0],
            session.unit.motion.position[1],
            session.unit.motion.position[2],
          );
        }
        sessions.delete(session);
      },

      async message(ws, raw) {
        const session = ws.data;
        try {
          await handleMessage(session, game, raw);
        } catch (error) {
          if (error instanceof ProtocolError) {
            // a frame the server cannot parse is a client mistake, not a
            // server fault — answer with a protocol error and keep going
            console.warn(`[ws] ${error.message}`);
            sendJson(session, Opcode.Error, {
              code: 400,
              message: error.message,
            });
            return;
          }
          console.error("[ws] message failed", error);
          sendJson(session, Opcode.Error, {
            code: 500,
            message: (error as Error).message,
          });
        }
      },
    },
  });

  // --- authoritative tick loop -------------------------------------------
  const tick = setInterval(() => {
    // the simulation advances on the server's clock, not on the arrival of
    // input packets — a client that stops sending simply stops moving
    for (const session of sessions) {
      if (!session.room || !session.unit) continue;
      session.room.step(
        session.unit,
        session.input.buttons,
        session.input.axisX,
        session.input.axisY,
        TICK_MS / 1000,
      );
    }
    for (const room of game.rooms.values()) room.tick++;
  }, TICK_MS);

  const broadcast = setInterval(() => {
    for (const room of game.rooms.values()) {
      if (room.units.size === 0) continue;
      const snapshot: StateSyncMessage = room.snapshot();
      const bytes = encodePacket(
        Opcode.StateSync,
        new TextEncoder().encode(JSON.stringify(snapshot)),
      );
      for (const session of sessions) {
        if (session.room === room) session.socket.send(bytes);
      }
    }
    game.pruneRooms();
  }, TICK_MS);

  return {
    server,
    game,
    stop(): void {
      clearInterval(tick);
      clearInterval(broadcast);
      server.stop(true);
      game.store.close();
    },
  };
}

async function main(): Promise<void> {
  const handle = await startServer();
  console.log(`[elsword] listening on http://localhost:${handle.server.port}`);

  const shutdown = (): void => {
    handle.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

// only boot the server when the file is executed — the integration test
// imports `startServer` instead
if (import.meta.main) await main();
