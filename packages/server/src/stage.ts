/**
 * The stage room — the authoritative simulation of one map.
 *
 * The server owns the physics: it loads the recovered line map, keeps the
 * unit state, applies the 1:1 physics from @elsword/physics and broadcasts
 * the resulting state to every client in the room.
 *
 * Tick rate is 60 Hz, matching the client's animation frame.
 *
 * The unit states follow the client's own animation states; the transition
 * rules are:
 *
 *   - the unit is grounded and idle            -> Idle
 *   - the unit is grounded and moving slowly   -> Walk
 *   - the unit is grounded and moving fast      -> Run
 *   - the unit is rising                         -> Jump
 *   - the unit is falling                        -> Fall
 *   - the unit started a dash jump              -> Dash
 */
import {
  applyGravity,
  applySpeedMode,
  createUnitMotionState,
  createUnitSpeedState,
  integrateHorizontalFriction,
  SpeedMode,
  type LineMap,
  type UnitMotionState,
  type UnitPhysicsConfig,
  type UnitSpeedState,
} from "@elsword/physics";
import type { StateSyncMessage, UnitState as UnitStateSnapshot } from "@elsword/protocol";

export const TICK_RATE = 60;
export const TICK_MS = 1000 / TICK_RATE;

/** `LINE_TYPE.LT_NORMAL` — the plain walkable ground of a stage. */
const LINE_TYPE_NORMAL = 0;

/** The animation states the client distinguishes for a controllable unit. */
export enum UnitAnimState {
  Idle = 0,
  Walk = 1,
  Run = 2,
  Jump = 3,
  Fall = 4,
  Attack = 5,
  Dash = 6,
}

/** The input button bits, matching the protocol's `InputMessage`. */
export const enum Button {
  Left = 1 << 0,
  Right = 1 << 1,
  Up = 1 << 2,
  Down = 1 << 3,
  Attack = 1 << 4,
  Jump = 1 << 5,
  Dash = 1 << 6,
}

export interface RoomUnit {
  id: number;
  name: string;
  motion: UnitMotionState;
  speed: UnitSpeedState;
  physics: UnitPhysicsConfig;
  state: UnitAnimState;
  frame: number;
  /** true while the unit stands on a line of the map */
  grounded: boolean;
  /** the last line the unit stood on */
  currentLine: number;
}

export interface RoomOptions {
  mapId: number;
  lineMap: LineMap | null;
  lineMapScript: string;
}

export class StageRoom {
  readonly mapId: number;
  readonly lineMap: LineMap | null;
  readonly lineMapScript: string;
  readonly units = new Map<number, RoomUnit>();
  tick = 0;

  constructor(options: RoomOptions) {
    this.mapId = options.mapId;
    this.lineMap = options.lineMap;
    this.lineMapScript = options.lineMapScript;
  }

  addUnit(id: number, name: string, physics: UnitPhysicsConfig): RoomUnit {
    const unit: RoomUnit = {
      id,
      name,
      motion: createUnitMotionState(),
      speed: createUnitSpeedState(),
      physics,
      state: UnitAnimState.Idle,
      frame: 0,
      grounded: true,
      currentLine: Number.NaN,
    };
    // the walk speed of the unit is the WALK_SPEED of its INIT_PHYSIC profile
    unit.speed.baseSpeedA = physics.walkSpeed;
    unit.speed.baseSpeedB = physics.runSpeed;
    unit.speed.speedMultiplier = 1;
    // a unit enters the stage on the ground, not in the void at the origin
    const spawn = this.spawnPoint();
    if (spawn) {
      unit.motion.position[0] = spawn[0];
      unit.motion.position[1] = spawn[1];
      unit.motion.position[2] = spawn[2];
      unit.currentLine = spawn[3];
    }
    this.units.set(id, unit);
    return unit;
  }

  /**
   * The place a new unit starts at.
   *
   * The recovered line maps carry no explicit spawn marker, so the first
   * enabled line of the `LT_NORMAL` type is used — that is the walkable
   * ground the client itself walks along.  `null` means the stage has no
   * line map at all.
   */
  private spawnPoint(): [number, number, number, number] | null {
    const map = this.lineMap;
    if (!map || map.lines.length === 0) return null;
    const normal = map.lines.find(
      (line) => line.enable && line.lineType === LINE_TYPE_NORMAL,
    );
    const line = normal ?? map.lines.find((line) => line.enable);
    if (!line) return null;
    const ax = line.startPos[0];
    const ay = line.startPos[1];
    const bx = line.endPos[0];
    const by = line.endPos[1];
    return [
      (ax + bx) / 2,
      (ay + by) / 2,
      (line.startPos[2] + line.endPos[2]) / 2,
      line.lineNum,
    ];
  }

  removeUnit(id: number): void {
    this.units.delete(id);
  }

  /**
   * Applies one input frame to a unit and advances it by one tick.
   *
   * The order mirrors the client: the movement mode is resolved first, then
   * the jump, then gravity, then the position integration, and finally the
   * collision against the line map.
   */
  step(unit: RoomUnit, buttons: number, axisX: number, axisY: number, dt: number): void {
    const motion = unit.motion;
    motion.dt = dt;
    motion.gravity = unit.physics.gAccel;
    motion.maxFallSpeed = unit.physics.maxGSpeed;

    // --- horizontal input ------------------------------------------------
    if (axisX !== 0) {
      const mode = Math.abs(axisX) > 0.5 ? SpeedMode.Run : SpeedMode.Walk;
      applySpeedMode(unit.speed, mode);
      motion.speed = unit.speed.currentSpeed * Math.sign(axisX);
      if (unit.grounded) {
        unit.state = mode === SpeedMode.Run ? UnitAnimState.Run : UnitAnimState.Walk;
      }
    } else {
      applySpeedMode(unit.speed, SpeedMode.Walk);
      motion.speed = 0;
      if (unit.grounded) unit.state = UnitAnimState.Idle;
    }

    // --- jump ------------------------------------------------------------
    if (unit.grounded && buttons & Button.Jump) {
      motion.verticalSpeed = unit.physics.jumpSpeed;
      unit.grounded = false;
      unit.state = UnitAnimState.Jump;
    }
    if (unit.grounded && buttons & Button.Dash) {
      motion.verticalSpeed = unit.physics.dashJumpSpeed;
      unit.grounded = false;
      unit.state = UnitAnimState.Dash;
    }

    // --- integration -----------------------------------------------------
    integrateHorizontalFriction(motion);

    if (!unit.grounded) {
      motion.verticalSpeed = applyGravity(
        motion.verticalSpeed,
        unit.physics.gAccel,
        dt,
        unit.physics.maxGSpeed,
      );
      if (motion.verticalSpeed <= 0) unit.state = UnitAnimState.Fall;
    }

    motion.position[0] += motion.speed * dt;
    motion.position[1] += motion.verticalSpeed * dt;

    // --- collision against the line map ----------------------------------
    if (this.lineMap) {
      this.resolveGroundCollision(unit);
    }

    unit.frame = (unit.frame + 1) % 60;
  }

  /**
   * Places the unit on the closest line below it.
   *
   * The client walks the line list looking for the segment the unit lands on;
   * the port keeps the same rule: the highest line whose height at the unit's
   * x is below the unit's feet and that the unit is allowed to stand on.
   */
  private resolveGroundCollision(unit: RoomUnit): void {
    const map = this.lineMap;
    if (!map) return;
    const x = unit.motion.position[0];
    const y = unit.motion.position[1];
    let best: { height: number; line: number } | null = null;

    for (const line of map.lines) {
      if (!line.enable) continue;
      if (!line.canPass && !line.monsterAllowed) continue;
      const ax = line.startPos[0];
      const ay = line.startPos[1];
      const bx = line.endPos[0];
      const by = line.endPos[1];
      const minX = Math.min(ax, bx);
      const maxX = Math.max(ax, bx);
      if (x < minX || x > maxX) continue;
      const dx = bx - ax;
      const height =
        dx !== 0 ? ay + ((x - ax) / dx) * (by - ay) : Math.max(ay, by);
      if (height > y + 1) continue;
      if (!best || height > best.height) best = { height, line: line.lineNum };
    }

    if (best) {
      unit.motion.position[1] = best.height;
      if (unit.motion.verticalSpeed < 0) unit.motion.verticalSpeed = 0;
      unit.grounded = true;
      unit.currentLine = best.line;
      if (unit.state === UnitAnimState.Fall) unit.state = UnitAnimState.Idle;
    } else if (unit.grounded) {
      // the unit walked off the edge of the line
      unit.grounded = false;
      unit.currentLine = Number.NaN;
    }
  }

  /** The state broadcast for the current tick. */
  snapshot(): StateSyncMessage {
    const units: UnitStateSnapshot[] = [];
    for (const unit of this.units.values()) {
      units.push({
        id: unit.id,
        x: unit.motion.position[0],
        y: unit.motion.position[1],
        z: unit.motion.position[2],
        speed: unit.motion.speed,
        verticalSpeed: unit.motion.verticalSpeed,
        state: unit.state,
        frame: unit.frame,
      });
    }
    return { tick: this.tick, units };
  }
}
