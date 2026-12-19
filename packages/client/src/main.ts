/**
 * The client entry point.
 *
 *   bun run packages/client/src/main.ts
 *
 * Boots the WebSocket connection, the input state machine and the renderer,
 * and runs the 60 Hz frame loop that mirrors the original client's animation
 * frame.
 */
import { Connection } from "./connection.ts";
import { InputState } from "./input.ts";
import { Renderer, type LineVertex, type UnitVertex } from "./renderer.ts";
import { Renderer2D } from "./renderer2d.ts";
import type { StateSyncMessage } from "@elsword/protocol";

const FRAME_MS = 1000 / 60;

/** The stage the client enters by default. */
const DEFAULT_MAP_ID = 1;
/** the INIT_PHYSIC profile of the swordman, from the `data036` archive */
const SWORDMAN_SCRIPT = "data036/Elsword_SwordMan.lua";
/** the line map of the village stage, from the `data040` archive */
const VILLAGE_LINEMAP = "data040/Besma_Village_Linemap.lua";

/** The colour of a line, packed as 0xRRGGBB. */
function lineColor(lineNum: number): number {
  // the client colours the lines by their type; a simple hash keeps the
  // stages readable while the real palette is recovered
  const hue = (lineNum * 37) % 360;
  return hslToRgb(hue / 360, 0.6, 0.5);
}

function hslToRgb(h: number, s: number, l: number): number {
  const f = (n: number): number => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  const r = Math.round(f(0) * 255);
  const g = Math.round(f(8) * 255);
  const b = Math.round(f(4) * 255);
  return (r << 16) | (g << 8) | b;
}

/** One segment of a stage, as the server delivers it. */
interface LineSegment {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
  type: number;
  enable: boolean;
}

/** Fetches the geometry of a stage from the server. */
async function loadLineMap(script: string): Promise<{ lines: LineSegment[] }> {
  const response = await fetch(`/api/linemap?script=${encodeURIComponent(script)}`);
  if (!response.ok) return { lines: [] };
  return (await response.json()) as { lines: LineSegment[] };
}

async function main(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>("#stage");
  if (!canvas) throw new Error("no #stage canvas");

  const status = document.querySelector<HTMLSpanElement>("#status");
  const footer = document.querySelector<HTMLElement>("#footer-note");
  let note = "";
  const setStatus = (text: string): void => {
    if (status) status.textContent = text;
  };

  const width = canvas.clientWidth || 1280;
  const height = canvas.clientHeight || 720;

  // the WebGPU renderer is the target, but the stage must stay visible in
  // browsers without an adapter — the 2D renderer draws the same data
  const gpu = new Renderer({ canvas, width, height });
  let active: Renderer | Renderer2D = gpu;
  try {
    await gpu.init();
    note = "renderer: WebGPU";
  } catch (error) {
    active = new Renderer2D({ canvas, width, height });
    await active.init();
    note = `renderer: Canvas2D (${(error as Error).message})`;
    console.warn(note);
  }
  if (footer) footer.textContent = note;

  const connection = new Connection();
  const input = new InputState();
  input.attach();

  const lines: LineVertex[] = [];
  const units: UnitVertex[] = [];
  let tick = 0;

  /** Draws the geometry of a stage once the server delivered it. */
  const showLineMap = (script: string): void => {
    void loadLineMap(script).then((map) => {
      lines.length = 0;
      for (const segment of map.lines) {
        lines.push({
          x0: segment.x0,
          y0: segment.y0,
          z0: segment.z0,
          x1: segment.x1,
          y1: segment.y1,
          z1: segment.z1,
          color: lineColor(segment.type),
        });
      }
      active.setLines(lines);
      setStatus(`${lines.length} line(s) loaded`);
    });
  };

  /** Selects the character and enters the village stage. */
  const enterStage = (characterId: number): void => {
    connection.selectCharacter(characterId);
    connection.enterStage(DEFAULT_MAP_ID, {
      characterScript: SWORDMAN_SCRIPT,
      lineMapScript: VILLAGE_LINEMAP,
    });
  };

  connection.on("login", (result) => {
    setStatus(result.result === "ok" ? "logged in" : `login failed: ${result.result}`);
  });
  connection.on("characters", (list) => {
    setStatus(`${list.characters.length} character(s)`);
    const first = list.characters[0];
    if (first) {
      enterStage(first.id);
    } else {
      // a fresh account has no character yet — make a swordman
      setStatus("creating a character…");
      connection.createCharacter("Aine", "Swordman");
    }
  });
  connection.on("characterCreated", (created) => {
    setStatus(`character ${created.character.name} created`);
    enterStage(created.character.id);
  });
  connection.on("stage", (entered) => {
    setStatus(`stage ${entered.mapId} @ tick ${entered.tick}`);
    showLineMap(entered.lineMapScript ?? VILLAGE_LINEMAP);
  });
  connection.on("state", (state: StateSyncMessage) => {
    units.length = 0;
    for (const unit of state.units) {
      units.push({
        x: unit.x,
        y: unit.y,
        z: unit.z,
        halfWidth: 30,
        halfHeight: 60,
        color: 0xffcc44,
      });
      // the camera follows the controlled unit
      active.camera.x = unit.x;
      active.camera.y = unit.y;
      active.updateCamera();
    }
    active.setUnits(units);
  });
  connection.on("error", (code, message) => setStatus(`error ${code}: ${message}`));
  connection.on("close", () => setStatus("disconnected"));

  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
  await connection.connect(url);
  connection.login("guest", "guest");

  const loop = (): void => {
    tick++;
    const snapshot = input.snapshot();
    connection.sendInput({
      tick,
      buttons: snapshot.buttons,
      axisX: snapshot.axisX,
      axisY: snapshot.axisY,
    });
    active.render();
    setTimeout(loop, FRAME_MS);
  };
  loop();
}

await main();
