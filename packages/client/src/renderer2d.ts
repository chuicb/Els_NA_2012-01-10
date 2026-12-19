/**
 * The Canvas2D fallback renderer.
 *
 * The 2012 client is a DirectX 9 title and the re-write targets WebGPU, but
 * not every browser can give us a WebGPU adapter.  This renderer draws the
 * very same data — the line map and the unit quads — with the 2D context, so
 * the stage stays visible everywhere.
 *
 * The projection matches the WebGPU shader: the world position is relative
 * to the camera and scaled by the zoom, the Y axis points up.
 */
import type { Camera, LineVertex, UnitVertex } from "./renderer.ts";

export interface Renderer2DOptions {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

export class Renderer2D {
  readonly canvas: HTMLCanvasElement;
  readonly camera: Camera = { x: 0, y: 0, z: 0, zoom: 900 };
  private context: CanvasRenderingContext2D | null = null;
  private lines: LineVertex[] = [];
  private units: UnitVertex[] = [];

  constructor(options: Renderer2DOptions) {
    this.canvas = options.canvas;
    this.canvas.width = options.width;
    this.canvas.height = options.height;
  }

  /** Prepares the 2D context. */
  async init(): Promise<void> {
    const context = this.canvas.getContext("2d");
    if (!context) throw new Error("no 2d canvas context");
    this.context = context;
  }

  /** The WebGPU renderer has nothing to upload here. */
  updateCamera(): void {}

  setLines(lines: readonly LineVertex[]): void {
    this.lines = [...lines];
  }

  setUnits(units: readonly UnitVertex[]): void {
    this.units = [...units];
  }

  /** Draws one frame. */
  render(): void {
    const context = this.context;
    if (!context) return;
    const width = this.canvas.width;
    const height = this.canvas.height;
    context.fillStyle = "#0d0f17";
    context.fillRect(0, 0, width, height);

    const zoom = this.camera.zoom;
    const project = (x: number, y: number): [number, number] => [
      width / 2 + (x - this.camera.x) / zoom,
      height / 2 - (y - this.camera.y) / zoom,
    ];

    context.lineWidth = 1.5;
    for (const line of this.lines) {
      const [x0, y0] = project(line.x0, line.y0);
      const [x1, y1] = project(line.x1, line.y1);
      const color = line.color;
      context.strokeStyle = `rgb(${(color >> 16) & 0xff}, ${(color >> 8) & 0xff}, ${color & 0xff})`;
      context.beginPath();
      context.moveTo(x0, y0);
      context.lineTo(x1, y1);
      context.stroke();
    }

    for (const unit of this.units) {
      const [cx, cy] = project(unit.x, unit.y);
      const halfWidth = unit.halfWidth / zoom;
      const halfHeight = unit.halfHeight / zoom;
      const color = unit.color;
      context.fillStyle = `rgb(${(color >> 16) & 0xff}, ${(color >> 8) & 0xff}, ${color & 0xff})`;
      context.fillRect(
        cx - halfWidth,
        cy - halfHeight,
        halfWidth * 2,
        halfHeight * 2,
      );
    }
  }
}
