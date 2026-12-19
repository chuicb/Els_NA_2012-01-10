/**
 * The browser client, exercised without a browser.
 *
 * The client entry point is written for the DOM, so the test installs a
 * small shim — a canvas that counts the draw calls, a document with the two
 * elements the client looks for, a window that collects the keyboard
 * listeners — and then imports the real `main.ts`.
 *
 * A real server is started on a free port, so the client talks to a real
 * WebSocket, logs in, creates a character, enters the stage and draws the
 * line map.  That covers the whole browser path of the game.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer, type ServerHandle } from "@elsword/server";

let handle: ServerHandle;
let tempDir: string;
let port: number;

/** How often the fake canvas was asked to draw. */
let drawCalls = 0;
/** The text the client wrote into the status bar. */
let statusText = "";
/** Every text the client wrote into the status bar. */
const statusHistory: string[] = [];
/** The keyboard listeners the client registered. */
const keyListeners = new Map<string, (event: unknown) => void>();

/** A canvas that counts the draw calls of the 2D fallback renderer. */
function makeCanvas(): HTMLCanvasElement {
  const context = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    fillRect: () => {
      drawCalls++;
    },
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => {
      drawCalls++;
    },
  };
  const canvas = {
    width: 1280,
    height: 720,
    clientWidth: 1280,
    clientHeight: 720,
    // no WebGPU context — the client must fall back to the 2D renderer
    getContext: (kind: string) => (kind === "2d" ? context : null),
  };
  return canvas as unknown as HTMLCanvasElement;
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), "elsword-browser-"));
  handle = await startServer({
    port: 0,
    dbPath: join(tempDir, "browser.sqlite"),
    assetRoot: join(import.meta.dir, "..", "..", "..", "analysis"),
  });
  port = handle.server.port ?? 0;

  const canvas = makeCanvas();
  const status = { textContent: "" };
  const footer = { textContent: "" };

  const elements = new Map<string, unknown>([
    ["#stage", canvas],
    ["#status", status],
    ["#footer-note", footer],
  ]);

  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      querySelector: (selector: string) => elements.get(selector) ?? null,
    },
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      addEventListener: (type: string, handler: (event: unknown) => void) => {
        keyListeners.set(type, handler);
      },
    },
  });
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: { protocol: "http:", host: `127.0.0.1:${port}` },
  });

  // the client fetches relative URLs — resolve them against the server
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    if (typeof input === "string" && input.startsWith("/")) {
      return realFetch(`http://127.0.0.1:${port}${input}`, init);
    }
    return realFetch(input as string, init);
  }) as typeof fetch;

  // the client paints the status into the DOM
  Object.defineProperty(status, "textContent", {
    configurable: true,
    get: () => statusText,
    set: (value: string) => {
      statusText = value;
      statusHistory.push(value);
    },
  });

  // run the real client entry point
  await import("../src/main.ts");

  // let the client log in, enter the stage and draw a few frames
  await new Promise((resolve) => setTimeout(resolve, 1500));
});

afterAll(() => {
  handle?.stop();
  rmSync(tempDir, { recursive: true, force: true });
});

describe("the browser client", () => {
  test("it draws the stage", () => {
    expect(drawCalls).toBeGreaterThan(0);
  });

  test("it logs in and enters the stage", () => {
    expect(statusHistory.some((text) => text.includes("logged in"))).toBe(true);
    expect(statusHistory.some((text) => text.includes("stage 1"))).toBe(true);
  });

  test("it loads the line map of the stage", () => {
    expect(statusText).toContain("line(s) loaded");
    // the village map of the `data040` archive has 123 lines
    expect(statusText).toContain("123 line(s)");
  });

  test("it registers the keyboard listeners", () => {
    expect(keyListeners.has("keydown")).toBe(true);
    expect(keyListeners.has("keyup")).toBe(true);
  });

  test("the server knows the guest account", () => {
    const account = handle.game.store.findAccount("guest");
    expect(account).not.toBeNull();
    const characters = handle.game.store.charactersOf(account!.id);
    expect(characters.length).toBe(1);
    expect(characters[0]!.className).toBe("Swordman");
  });

  test("holding the right key moves the unit", async () => {
    const room = [...handle.game.rooms.values()][0];
    expect(room).toBeDefined();
    const unit = [...room!.units.values()][0];
    expect(unit).toBeDefined();
    const startX = unit!.motion.position[0];

    const press = (code: string): void => {
      keyListeners.get("keydown")?.({ code, preventDefault: () => {} });
    };
    const release = (code: string): void => {
      keyListeners.get("keyup")?.({ code, preventDefault: () => {} });
    };

    press("ArrowRight");
    await new Promise((resolve) => setTimeout(resolve, 500));
    release("ArrowRight");

    expect(unit!.motion.position[0]).toBeGreaterThan(startX);
    // the unit stands on the ground of the village line map
    expect(unit!.motion.position[1]).toBeCloseTo(3365, 0);
  });
});
