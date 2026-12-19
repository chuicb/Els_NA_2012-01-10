/**
 * The end-to-end test of the wire protocol.
 *
 * A real server is booted on a free port, a real WebSocket client connects to
 * it and the whole flow is exercised:
 *
 *   login → character list → select character → enter stage → input → state
 *
 * The test uses the client package, so the protocol is covered from both
 * sides at once.  The raw frames are built with the protocol package itself,
 * which keeps the test honest: it cannot drift away from the framing the
 * server implements.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "bun";
import { startServer, type ServerHandle } from "../src/main.ts";
import { Connection } from "@elsword/client";
import {
  encodePacket,
  Opcode,
  type CharacterCreatedMessage,
  type CharacterListMessage,
  type LoginResultMessage,
  type StageEnteredMessage,
  type StateSyncMessage,
} from "@elsword/protocol";

let handle: ServerHandle;
let tempDir: string;
let port: number;

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), "elsword-it-"));
  // the server serves the client bundle as a static file — build it first
  // so the test always runs against the current sources
  const clientRoot = join(import.meta.dir, "..", "..", "client");
  await build({
    entrypoints: [join(clientRoot, "src", "main.ts")],
    outdir: join(clientRoot, "public"),
    naming: "client.js",
    target: "browser",
    minify: false,
    sourcemap: "none",
  });
  handle = await startServer({
    port: 0,
    dbPath: join(tempDir, "it.sqlite"),
    assetRoot: join(import.meta.dir, "..", "..", "..", "analysis"),
  });
  port = handle.server.port ?? 0;
});

afterAll(() => {
  handle?.stop();
  rmSync(tempDir, { recursive: true, force: true });
});

/** Waits for the next message of a given kind. */
function waitFor<T>(
  connection: Connection,
  event: "login" | "characters" | "characterCreated" | "stage" | "state",
  timeoutMs = 4000,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timeout waiting for ${event}`)),
      timeoutMs,
    );
    connection.on(event, ((value: T) => {
      clearTimeout(timer);
      resolve(value);
    }) as never);
  });
}

/** One decoded packet of a raw socket. */
interface RawPacket {
  opcode: number;
  payload: Uint8Array;
}

/** A raw socket with a queue of the packets that arrived on it. */
interface RawSocket {
  socket: WebSocket;
  /** waits for the next packet */
  next(): Promise<RawPacket>;
}

/** Opens a raw socket that hands out ArrayBuffers instead of Blobs. */
async function openRaw(): Promise<RawSocket> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  // Bun delivers binary frames as a Blob unless the type is changed
  socket.binaryType = "arraybuffer";
  await new Promise<void>((resolve) =>
    socket.addEventListener("open", () => resolve()),
  );

  const queue: RawPacket[] = [];
  const waiters: ((packet: RawPacket) => void)[] = [];
  socket.addEventListener("message", (event) => {
    const buffer = event.data as ArrayBuffer;
    const view = new DataView(buffer);
    const opcode = view.getUint16(4, true);
    const length = view.getUint32(8, true);
    const packet: RawPacket = {
      opcode,
      payload: new Uint8Array(buffer, 12, length),
    };
    const waiter = waiters.shift();
    if (waiter) waiter(packet);
    else queue.push(packet);
  });

  return {
    socket,
    next: () =>
      new Promise<RawPacket>((resolve) => {
        const queued = queue.shift();
        if (queued) resolve(queued);
        else waiters.push(resolve);
      }),
  };
}

describe("the game server", () => {
  test("the status endpoint reports the protocol version", async () => {
    const response = await fetch(`http://127.0.0.1:${port}/status`);
    expect(response.ok).toBe(true);
    const body = (await response.json()) as { version: string; rooms: number };
    expect(body.version).toBe("0.1.0");
  });

  test("the client bundle is served", async () => {
    const response = await fetch(`http://127.0.0.1:${port}/client.js`);
    expect(response.ok).toBe(true);
    const text = await response.text();
    expect(text.length).toBeGreaterThan(0);
  });

  test("the line map of a stage is served", async () => {
    const response = await fetch(
      `http://127.0.0.1:${port}/api/linemap?script=${encodeURIComponent(
        "data040/Besma_Village_Linemap.lua",
      )}`,
    );
    expect(response.ok).toBe(true);
    const body = (await response.json()) as { lines: unknown[] };
    expect(body.lines.length).toBeGreaterThan(0);
  });

  test("an unknown line map answers with 404", async () => {
    const response = await fetch(
      `http://127.0.0.1:${port}/api/linemap?script=nope/none.lua`,
    );
    expect(response.status).toBe(404);
  });

  test("a client logs in, enters the stage and receives the state", async () => {
    const connection = new Connection();
    await connection.connect(`ws://127.0.0.1:${port}/ws`);

    const login = waitFor<LoginResultMessage>(connection, "login");
    connection.login("itester", "itester");
    const loginResult = await login;
    expect(loginResult.result).toBe("ok");
    expect(loginResult.accountId).toBeGreaterThan(0);

    const list = waitFor<CharacterListMessage>(connection, "characters");
    const characterList = await list;
    expect(Array.isArray(characterList.characters)).toBe(true);

    // the fresh account has no character yet — create one through the store
    const account = handle.game.store.findAccount("itester");
    expect(account).not.toBeNull();
    const character = handle.game.store.createCharacter(account!.id, "Tester", "Swordman");

    connection.selectCharacter(character.id);
    const stage = waitFor<StageEnteredMessage>(connection, "stage");
    connection.enterStage(1, {
      characterScript: "data036/Elsword_SwordMan.lua",
      lineMapScript: "data040/Besma_Village_Linemap.lua",
    });
    const entered = await stage;
    expect(entered.mapId).toBe(1);
    expect(entered.lineMapScript).toBe("data040/Besma_Village_Linemap.lua");

    const state = waitFor<StateSyncMessage>(connection, "state");
    connection.sendInput({ tick: 1, buttons: 0, axisX: 1, axisY: 0 });
    const snapshot = await state;
    expect(snapshot.units.length).toBe(1);
    expect(snapshot.units[0]!.id).toBeGreaterThan(0);

    // the unit moves to the right while the axis is held
    const firstX = snapshot.units[0]!.x;
    await new Promise((resolve) => setTimeout(resolve, 120));
    connection.sendInput({ tick: 2, buttons: 0, axisX: 1, axisY: 0 });
    const later = await waitFor<StateSyncMessage>(connection, "state");
    expect(later.units[0]!.x).toBeGreaterThan(firstX);

    connection.close();
  });

  test("a fresh account can create a character over the wire", async () => {
    const connection = new Connection();
    await connection.connect(`ws://127.0.0.1:${port}/ws`);
    const login = waitFor<LoginResultMessage>(connection, "login");
    connection.login("newbie", "newbie");
    expect((await login).result).toBe("ok");

    const created = waitFor<CharacterCreatedMessage>(connection, "characterCreated");
    connection.createCharacter("Aine", "Swordman");
    const message = await created;
    expect(message.character.name).toBe("Aine");
    expect(message.character.className).toBe("Swordman");
    expect(message.character.id).toBeGreaterThan(0);

    // the character is persisted
    const account = handle.game.store.findAccount("newbie");
    expect(account).not.toBeNull();
    const stored = handle.game.store.charactersOf(account!.id);
    expect(stored.length).toBe(1);
    expect(stored[0]!.name).toBe("Aine");
    connection.close();
  });

  test("a wrong password is rejected", async () => {
    const connection = new Connection();
    await connection.connect(`ws://127.0.0.1:${port}/ws`);
    const login = waitFor<LoginResultMessage>(connection, "login");
    connection.login("itester", "wrong-password");
    const result = await login;
    expect(result.result).toBe("bad-credentials");
    connection.close();
  });

  test("an unknown opcode produces an error", async () => {
    const raw = await openRaw();
    // 0xFFFE is not a known opcode
    raw.socket.send(encodePacket(0xfffe as Opcode, new Uint8Array(0)));
    const packet = await raw.next();
    expect(packet.opcode).toBe(Opcode.Error);
    const body = JSON.parse(new TextDecoder().decode(packet.payload)) as {
      code: number;
    };
    expect(body.code).toBe(400);
    raw.socket.close();
  });
});

describe("the protocol framing", () => {
  test("the hello handshake answers with the server version", async () => {
    const raw = await openRaw();
    const payload = new TextEncoder().encode(JSON.stringify({ version: "0.1.0" }));
    raw.socket.send(encodePacket(Opcode.Hello, payload));
    const packet = await raw.next();
    expect(packet.opcode).toBe(Opcode.HelloAck);
    const body = JSON.parse(new TextDecoder().decode(packet.payload)) as {
      version: string;
    };
    expect(body.version).toBe("0.1.0");
    raw.socket.close();
  });

  test("a frame with a broken magic is rejected", async () => {
    const raw = await openRaw();
    const broken = new Uint8Array(12);
    const view = new DataView(broken.buffer);
    view.setUint32(0, 0xdeadbeef, true);
    view.setUint16(4, Opcode.Hello, true);
    view.setUint32(8, 0, true);
    raw.socket.send(broken);
    const packet = await raw.next();
    expect(packet.opcode).toBe(Opcode.Error);
    const body = JSON.parse(new TextDecoder().decode(packet.payload)) as {
      code: number;
    };
    expect(body.code).toBe(400);

    // the server stays alive and still answers a well formed frame
    raw.socket.send(encodePacket(Opcode.Hello, new Uint8Array(0)));
    const next = await raw.next();
    expect(next.opcode).toBe(Opcode.HelloAck);
    raw.socket.close();
  });
});
