/**
 * The WebGPU renderer.
 *
 * The 2012 client is a DirectX 9 title (see docs/REPORT.md); the re-write
 * targets WebGPU.  This module owns the device, the swap chain and the
 * simple line-list pipeline that draws the stage's line map.
 *
 * The pipeline mirrors what the original does at a high level:
 *   - the camera follows the controlled unit and applies a zoom factor
 *   - the line map is drawn as one line-list of the map's segments
 *   - the units are drawn on top of it
 */
export interface RendererOptions {
  canvas: HTMLCanvasElement;
  /** the width of the drawing buffer in pixels */
  width: number;
  /** the height of the drawing buffer in pixels */
  height: number;
}

export interface Camera {
  /** the world position the camera looks at */
  x: number;
  y: number;
  z: number;
  /** how many world units fit into the viewport height */
  zoom: number;
}

export interface LineVertex {
  /** the world position of the line's start point */
  x0: number;
  y0: number;
  z0: number;
  /** the world position of the line's end point */
  x1: number;
  y1: number;
  z1: number;
  /** the packed colour of the line */
  color: number;
}

export interface UnitVertex {
  /** the world position of the unit */
  x: number;
  y: number;
  z: number;
  /** the half width of the unit's quad in world units */
  halfWidth: number;
  /** the half height of the unit's quad in world units */
  halfHeight: number;
  /** the packed colour of the unit */
  color: number;
}

/** Floats per line vertex (start xyz, end xyz, colour). */
const LINE_STRIDE_FLOATS = 7;
/** Floats per unit vertex (position xyz, half size xy, colour). */
const UNIT_STRIDE_FLOATS = 6;
/** How many vertices fit into the staging buffers. */
const MAX_VERTICES = 65536;

const CAMERA_BUFFER_SIZE = 16;

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  private device: GPUDevice | null = null;
  private context: GPUCanvasContext | null = null;
  private linePipeline: GPURenderPipeline | null = null;
  private unitPipeline: GPURenderPipeline | null = null;
  private bindGroup: GPUBindGroup | null = null;
  private cameraBuffer: GPUBuffer | null = null;
  private lineBuffer: GPUBuffer | null = null;
  private unitBuffer: GPUBuffer | null = null;
  private lineVertexCount = 0;
  private unitVertexCount = 0;
  readonly camera: Camera = { x: 0, y: 0, z: 0, zoom: 900 };

  constructor(options: RendererOptions) {
    this.canvas = options.canvas;
    this.canvas.width = options.width;
    this.canvas.height = options.height;
  }

  /** Requests an adapter and creates the device, pipeline and buffers. */
  async init(): Promise<void> {
    if (!("gpu" in navigator)) {
      throw new Error("WebGPU is not available in this browser");
    }
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error("no WebGPU adapter");

    this.device = await adapter.requestDevice();
    const context = this.canvas.getContext("webgpu");
    if (!context) throw new Error("no webgpu canvas context");
    this.context = context;

    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({
      device: this.device,
      format,
      alphaMode: "premultiplied",
    });

    const module = this.device.createShaderModule({ code: LINE_SHADER });

    // both pipelines share one explicit layout so a single bind group works
    const bindGroupLayout = this.device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX,
          buffer: { type: "uniform" },
        },
      ],
    });
    const pipelineLayout = this.device.createPipelineLayout({
      bindGroupLayouts: [bindGroupLayout],
    });

    this.linePipeline = this.device.createRenderPipeline({
      layout: pipelineLayout,
      vertex: {
        module,
        entryPoint: "vs_main",
        buffers: [
          {
            arrayStride: LINE_STRIDE_FLOATS * 4,
            attributes: [
              { shaderLocation: 0, offset: 0, format: "float32x3" },
              { shaderLocation: 1, offset: 12, format: "float32x3" },
              { shaderLocation: 2, offset: 24, format: "float32" },
            ],
          },
        ],
      },
      fragment: {
        module,
        entryPoint: "fs_main",
        targets: [{ format }],
      },
      primitive: { topology: "line-list" },
    });

    this.unitPipeline = this.device.createRenderPipeline({
      layout: pipelineLayout,
      vertex: {
        module,
        entryPoint: "vs_unit",
        buffers: [
          {
            arrayStride: UNIT_STRIDE_FLOATS * 4,
            attributes: [
              { shaderLocation: 3, offset: 0, format: "float32x3" },
              { shaderLocation: 4, offset: 12, format: "float32x2" },
              { shaderLocation: 5, offset: 20, format: "float32" },
            ],
          },
        ],
      },
      fragment: {
        module,
        entryPoint: "fs_main",
        targets: [{ format }],
      },
      primitive: { topology: "triangle-list" },
    });

    this.cameraBuffer = this.device.createBuffer({
      size: CAMERA_BUFFER_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.bindGroup = this.device.createBindGroup({
      layout: bindGroupLayout,
      entries: [{ binding: 0, resource: { buffer: this.cameraBuffer } }],
    });

    this.lineBuffer = this.device.createBuffer({
      size: MAX_VERTICES * LINE_STRIDE_FLOATS * 4,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.unitBuffer = this.device.createBuffer({
      size: MAX_VERTICES * UNIT_STRIDE_FLOATS * 4,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });

    this.updateCamera();
  }

  /** Uploads the camera to the uniform buffer. */
  updateCamera(): void {
    if (!this.device || !this.cameraBuffer) return;
    const data = new Float32Array(4);
    data[0] = this.camera.x;
    data[1] = this.camera.y;
    data[2] = this.camera.z;
    data[3] = this.camera.zoom;
    this.device.queue.writeBuffer(this.cameraBuffer, 0, data);
  }

  /**
   * Uploads the line segments of the current stage.
   *
   * Each line becomes two vertices (the line-list topology draws a segment
   * per pair), so the buffer holds 7 floats per vertex.
   */
  setLines(lines: readonly LineVertex[]): void {
    if (!this.device || !this.lineBuffer) return;
    const count = Math.min(lines.length, MAX_VERTICES / 2);
    const data = new Float32Array(count * 2 * LINE_STRIDE_FLOATS);
    for (let i = 0; i < count; i++) {
      const line = lines[i]!;
      const base = i * 2 * LINE_STRIDE_FLOATS;
      data[base + 0] = line.x0;
      data[base + 1] = line.y0;
      data[base + 2] = line.z0;
      data[base + 3] = line.x1;
      data[base + 4] = line.y1;
      data[base + 5] = line.z1;
      data[base + 6] = line.color;

      data[base + 7] = line.x1;
      data[base + 8] = line.y1;
      data[base + 9] = line.z1;
      data[base + 10] = line.x0;
      data[base + 11] = line.y0;
      data[base + 12] = line.z0;
      data[base + 13] = line.color;
    }
    this.lineVertexCount = count * 2;
    this.device.queue.writeBuffer(this.lineBuffer, 0, data);
  }

  /** Uploads the unit quads of the current stage. */
  setUnits(units: readonly UnitVertex[]): void {
    if (!this.device || !this.unitBuffer) return;
    const count = Math.min(units.length, MAX_VERTICES / 6);
    const data = new Float32Array(count * 6 * UNIT_STRIDE_FLOATS);
    for (let i = 0; i < count; i++) {
      const unit = units[i]!;
      const base = i * 6 * UNIT_STRIDE_FLOATS;
      const corners: Array<[number, number]> = [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ];
      for (let c = 0; c < 6; c++) {
        const [cx, cy] = corners[c]!;
        const o = base + c * UNIT_STRIDE_FLOATS;
        data[o + 0] = unit.x + cx * unit.halfWidth;
        data[o + 1] = unit.y + cy * unit.halfHeight;
        data[o + 2] = unit.z;
        data[o + 3] = unit.halfWidth;
        data[o + 4] = unit.halfHeight;
        data[o + 5] = unit.color;
      }
    }
    this.unitVertexCount = count * 6;
    this.device.queue.writeBuffer(this.unitBuffer, 0, data);
  }

  /** Draws one frame. */
  render(): void {
    if (!this.device || !this.context || !this.linePipeline || !this.unitPipeline) {
      return;
    }

    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          clearValue: { r: 0.05, g: 0.06, b: 0.09, a: 1 },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });

    if (this.bindGroup) pass.setBindGroup(0, this.bindGroup);
    if (this.lineBuffer && this.lineVertexCount > 0) {
      pass.setPipeline(this.linePipeline);
      pass.setVertexBuffer(0, this.lineBuffer);
      pass.draw(this.lineVertexCount, 1);
    }
    if (this.unitBuffer && this.unitVertexCount > 0) {
      pass.setPipeline(this.unitPipeline);
      pass.setVertexBuffer(0, this.unitBuffer);
      pass.draw(this.unitVertexCount, 1);
    }
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }
}

/**
 * The shader draws the line segments and the unit quads.
 *
 * The vertex stage projects the world position with an orthographic matrix
 * that mirrors the one the client builds for its 2D HUD, so the numbers stay
 * comparable with the native renderer.
 */
const LINE_SHADER = /* wgsl */ `
struct Camera {
  position: vec3<f32>,
  zoom: f32,
};

@group(0) @binding(0) var<uniform> camera: Camera;

struct VertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) color: vec4<f32>,
};

@vertex
fn vs_main(
  @location(0) a: vec3<f32>,
  @location(1) b: vec3<f32>,
  @location(2) color: f32,
) -> VertexOut {
  var out: VertexOut;
  let world = vec3<f32>(
    a.x - camera.position.x,
    a.y - camera.position.y,
    a.z - camera.position.z,
  );
  let ndc = vec3<f32>(world.x / camera.zoom, -world.y / camera.zoom, 0.5);
  out.position = vec4<f32>(ndc, 1.0);
  out.color = vec4<f32>(
    f32((u32(color) >> 16u) & 0xffu) / 255.0,
    f32((u32(color) >> 8u) & 0xffu) / 255.0,
    f32(u32(color) & 0xffu) / 255.0,
    1.0,
  );
  return out;
}

@vertex
fn vs_unit(
  @location(3) position: vec3<f32>,
  @location(4) halfSize: vec2<f32>,
  @location(5) color: f32,
) -> VertexOut {
  var out: VertexOut;
  let world = vec3<f32>(
    position.x - camera.position.x,
    position.y - camera.position.y,
    position.z - camera.position.z,
  );
  let ndc = vec3<f32>(world.x / camera.zoom, -world.y / camera.zoom, 0.5);
  out.position = vec4<f32>(ndc, 1.0);
  out.color = vec4<f32>(
    f32((u32(color) >> 16u) & 0xffu) / 255.0,
    f32((u32(color) >> 8u) & 0xffu) / 255.0,
    f32(u32(color) & 0xffu) / 255.0,
    1.0,
  );
  return out;
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  return in.color;
}
`;
