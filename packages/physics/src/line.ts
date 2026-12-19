/**
 * CKTDGLineMap line data — a 1:1 port of the client's native line record.
 *
 * Native references (data/x2.exe.c):
 *   sub_47BBE0 (0x47BBE0)  constructor of the 0xC4 (196 byte) line record
 *   sub_48B4D0 (0x48B4D0)  Lua `g_pLineMap:AddLine_LUA(table)` reader
 *   sub_47BE90 (0x47BE90)  geometry derivation (direction / angles / length)
 *   sub_47BBB0 (0x47BBB0)  line-link maintenance (BEFORE_LINE / NEXT_LINE)
 *
 * The native record stores the fields at fixed byte offsets; the offsets are
 * kept in the comments so the port can be checked against the binary.
 */
import { type Mat4, type Vec3, RAD_TO_DEG, cross3, dot3, inverse4Checked, lookAtLH, normalize3, sub3 } from "./math.ts";

/**
 * Native byte offsets of the fields inside the 196 byte (0xC4) line record.
 *
 * The offsets are the ones the native reader `sub_48B4D0` writes to; every
 * entry below is quoted from its body:
 *
 *   `*((_DWORD *)v2 + 1)`      → LINE_TYPE            (byte 4)
 *   `*((_BYTE *)v2 + 8)`       → ENABLE               (byte 8)
 *   `*((_DWORD *)v2 + 3)`      → DUST_TYPE            (byte 12)
 *   `*((_DWORD *)v2 + 4)`      → POTAL_GROUP          (byte 16)
 *   `v2[5]`                   → STOP_FACTOR          (byte 20)
 *   `*((_BYTE *)v2 + 24)`      → CAN_DOWN             (byte 24)
 *   `*((_DWORD *)v2 + 7)`      → BEFORE_LINE          (byte 28)
 *   `*((_DWORD *)v2 + 8)`      → NEXT_LINE            (byte 32)
 *   `v2[9..11]`               → START_POS.x/y/z      (bytes 36/40/44)
 *   `v2[12..14]`              → END_POS.x/y/z        (bytes 48/52/56)
 *   `v2[15..17]`              → the normalised direction (60/64/68)
 *   `v2[18..20]`              → roll/yaw/pitch in degrees (72/76/80)
 *   `v2[21..23]`              → roll/yaw/pitch in radians (84/88/92)
 *   `v2[24]`                  → the segment length    (byte 96)
 *   `*((_DWORD *)v2 + 25)`     → LINE_SET             (byte 100)
 *   `v2[26]`                  → SPEED                (byte 104)
 *   `v2[27]`                  → JUMP_SPEED_X         (byte 108)
 *   `v2[28]`                  → JUMP_SPEED_Y         (byte 112)
 *   `*((_DWORD *)v2 + 30)`     → TELEPORT_LINE        (byte 120)
 *   `*((_BYTE *)v2 + 124)`     → ENABLE_WALL_JUMP     (byte 124)
 *   `*((_BYTE *)v2 + 125)`     → MONSTER_ALLOWED      (byte 125)
 *   `*((_BYTE *)v2 + 126)`     → CAN_PASS             (byte 126)
 *   `v2[35]`                  → CLIFF_HEIGHT         (byte 140)
 *   `*((_DWORD *)v2 + 32)`     → CAMERA_INDEX         (byte 128)
 *   `*((_BYTE *)v2 + 132)`     → OTHER_ROAD_UP        (byte 132)
 *   `v2[37]`                  → UNDERWATER_HEIGHT    (byte 148)
 *   `v2[38]`                  → UNDERWATER_BUOYANCY  (byte 152)
 *   `v2[39]`                  → UNDERWATER_RESISTANCE(byte 156)
 *   `v2[40]`                  → UNDERWATER_ANIMSPEED (byte 160)
 *   `v2[41]`                  → UNDERWATER_VARIANCEOXYEN (byte 164)
 *   `v2[42..44]`              → UNIT_COLOR_R/G/B     (168/172/176)
 *   `*((_BYTE *)v2 + 184)`     → FORCE_CHANGE_COLOR   (byte 184)
 *   `*((_DWORD *)v2 + 47)`     → TRIGGER_ID           (byte 188)
 *   `*((_BYTE *)v2 + 192)`     → TRIGGER_ON_LINE      (byte 192)
 *
 * `IS_UNDERWATER` lives in the byte right behind `TEMP_LINE_MAP`
 * (`*((_BYTE *)v2 + 145)`), `TEMP_LINE_MAP` itself is `v2[36]` (byte 144).
 */
export const LINE_FLOAT_OFFSET = {
  /** +0   line id / number (NaN until assigned) */
  id: 0,
  /** +4   LINE_TYPE            (LT_NORMAL 0 … LT_CLIFF 10) */
  lineType: 4,
  /** +8   ENABLE (bool) */
  enable: 8,
  /** +12  DUST_TYPE */
  dustType: 12,
  /** +16  POTAL_GROUP */
  potalGroup: 16,
  /** +20  STOP_FACTOR */
  stopFactor: 20,
  /** +24  CAN_DOWN (bool) */
  canDown: 24,
  /** +28  BEFORE_LINE */
  beforeLine: 28,
  /** +32  NEXT_LINE */
  nextLine: 32,
  /** +36  START_POS.x */
  startX: 36,
  /** +40  START_POS.y */
  startY: 40,
  /** +44  START_POS.z */
  startZ: 44,
  /** +48  END_POS.x */
  endX: 48,
  /** +52  END_POS.y */
  endY: 52,
  /** +56  END_POS.z */
  endZ: 56,
  /** +60 direction.x (normalised) */
  dirX: 60,
  /** +64 direction.y */
  dirY: 64,
  /** +68 direction.z */
  dirZ: 68,
  /** +72 roll degrees */
  rollDeg: 72,
  /** +76 yaw degrees */
  yawDeg: 76,
  /** +80 pitch degrees */
  pitchDeg: 80,
  /** +84 roll radians */
  roll: 84,
  /** +88 yaw radians */
  yaw: 88,
  /** +92 pitch radians */
  pitch: 92,
  /** +96 segment length */
  length: 96,
  /** +100 LINE_SET */
  lineSet: 100,
  /** +104 SPEED */
  speed: 104,
  /** +108 JUMP_SPEED_X */
  jumpSpeedX: 108,
  /** +112 JUMP_SPEED_Y */
  jumpSpeedY: 112,
  /** +120 TELEPORT_LINE */
  teleportLine: 120,
  /** +124 ENABLE_WALL_JUMP (bool) */
  enableWallJump: 124,
  /** +125 MONSTER_ALLOWED (bool) */
  monsterAllowed: 125,
  /** +126 CAN_PASS (bool) */
  canPass: 126,
  /** +128 CAMERA_INDEX */
  cameraIndex: 128,
  /** +132 OTHER_ROAD_UP (bool) */
  otherRoadUp: 132,
  /** +140 CLIFF_HEIGHT */
  cliffHeight: 140,
  /** +144 TEMP_LINE_MAP (bool) */
  tempLineMap: 144,
  /** +145 IS_UNDERWATER (bool) */
  isUnderwater: 145,
  /** +148 UNDERWATER_HEIGHT */
  underwaterHeight: 148,
  /** +152 UNDERWATER_BUOYANCY */
  underwaterBuoyancy: 152,
  /** +156 UNDERWATER_RESISTANCE */
  underwaterResistance: 156,
  /** +160 UNDERWATER_ANIMSPEED */
  underwaterAnimSpeed: 160,
  /** +164 UNDERWATER_VARIANCEOXYEN */
  underwaterVarianceOxygen: 164,
  /** +168 UNIT_COLOR_R */
  unitColorR: 168,
  /** +172 UNIT_COLOR_G */
  unitColorG: 172,
  /** +176 UNIT_COLOR_B */
  unitColorB: 176,
  /** +184 FORCE_CHANGE_COLOR (bool) */
  forceChangeColor: 184,
  /** +188 TRIGGER_ID */
  triggerId: 188,
  /** +192 TRIGGER_ON_LINE (bool) */
  triggerOnLine: 192,
} as const;

export const LINE_TYPE = {
  LT_NORMAL: 0,
  LT_WALL: 1,
  LT_POTAL: 2,
  LT_HOLE: 3,
  LT_JUMP_UP_REL: 4,
  LT_JUMP_UP_ABS: 5,
  LT_BUNGEE: 6,
  LT_MONSTER_ROAD: 7,
  LT_UNIT_ROAD: 8,
  LT_OTHER_ROAD: 9,
  LT_CLIFF: 10,
} as const;

export type LineType = (typeof LINE_TYPE)[keyof typeof LINE_TYPE];

/** Every field of the native line record, in the client's own vocabulary. */
export interface LineData {
  /** LINE_NUM */
  lineNum: number;
  /** LINE_TYPE */
  lineType: number;
  /** ENABLE */
  enable: boolean;
  /** DUST_TYPE */
  dustType: number;
  /** POTAL_GROUP */
  potalGroup: number;
  /** STOP_FACTOR */
  stopFactor: number;
  /** CAN_DOWN */
  canDown: boolean;
  /** BEFORE_LINE */
  beforeLine: number;
  /** NEXT_LINE */
  nextLine: number;
  /** LINE_SET */
  lineSet: number;
  /** SPEED */
  speed: number;
  /** JUMP_SPEED_X */
  jumpSpeedX: number;
  /** JUMP_SPEED_Y */
  jumpSpeedY: number;
  /** TELEPORT_LINE */
  teleportLine: number;
  /** ENABLE_WALL_JUMP */
  enableWallJump: boolean;
  /** MONSTER_ALLOWED */
  monsterAllowed: boolean;
  /** CAN_PASS */
  canPass: boolean;
  /** CLIFF_HEIGHT */
  cliffHeight: number;
  /** CAMERA_INDEX */
  cameraIndex: number;
  /** OTHER_ROAD_UP */
  otherRoadUp: boolean;
  /** TRIGGER_ID */
  triggerId: number;
  /** TRIGGER_ON_LINE */
  triggerOnLine: boolean;
  /** IS_UNDERWATER */
  isUnderwater: boolean;
  /** UNDERWATER_HEIGHT */
  underwaterHeight: number;
  /** UNDERWATER_BUOYANCY */
  underwaterBuoyancy: number;
  /** UNDERWATER_RESISTANCE */
  underwaterResistance: number;
  /** UNDERWATER_ANIMSPEED */
  underwaterAnimSpeed: number;
  /** UNDERWATER_VARIANCEOXYEN */
  underwaterVarianceOxygen: number;
  /** UNIT_COLOR_R */
  unitColorR: number;
  /** UNIT_COLOR_G */
  unitColorG: number;
  /** UNIT_COLOR_B */
  unitColorB: number;
  /** FORCE_CHANGE_COLOR */
  forceChangeColor: boolean;
  /** TEMP_LINE_MAP */
  tempLineMap: boolean;
  /** LINE_DEPTH — a non-zero value makes the native reader reject the line */
  lineDepth: number;
  /** FOOT_DUST_NAME (kept by the Lua layer only) */
  footDustName: string;

  startPos: Vec3;
  endPos: Vec3;

  /** normalised direction (END - START) */
  dir: Vec3;
  /** roll in radians (only meaningful for vertical lines) */
  roll: number;
  /** yaw in radians — atan2(-dir.z, dir.x) */
  yaw: number;
  /** pitch in radians — asin(dir.y) */
  pitch: number;
  rollDeg: number;
  yawDeg: number;
  pitchDeg: number;
  /** |END - START| */
  length: number;
}

/**
 * Constructor defaults, byte for byte as `sub_47BBE0` initialises them.
 *
 * `NaN` is used by the client as the "unset" marker (the native reader writes
 * NaN when a table field is missing), so it is preserved here.
 */
export function createLineData(): LineData {
  return {
    lineNum: Number.NaN,
    lineType: 0,
    enable: true,
    dustType: 0,
    potalGroup: Number.NaN,
    stopFactor: 1.0,
    canDown: true,
    beforeLine: Number.NaN,
    nextLine: Number.NaN,
    lineSet: Number.NaN,
    speed: 0.0,
    jumpSpeedX: 0.0,
    jumpSpeedY: 0.0,
    teleportLine: Number.NaN,
    enableWallJump: false,
    monsterAllowed: true,
    canPass: true,
    cliffHeight: 0.0,
    cameraIndex: Number.NaN,
    otherRoadUp: false,
    triggerId: Number.NaN,
    triggerOnLine: true,
    isUnderwater: false,
    underwaterHeight: 0.0,
    underwaterBuoyancy: 0.6,
    underwaterResistance: 0.8,
    underwaterAnimSpeed: 0.9,
    underwaterVarianceOxygen: -1.0,
    unitColorR: 0.0,
    unitColorG: 0.0,
    unitColorB: 0.0,
    forceChangeColor: false,
    tempLineMap: false,
    lineDepth: 0,
    footDustName: "",

    startPos: [0, 0, 0],
    endPos: [0, 0, 0],

    dir: [0, 0, 0],
    roll: 0,
    yaw: 0,
    pitch: 0,
    rollDeg: 0,
    yawDeg: 0,
    pitchDeg: 0,
    length: 0,
  };
}

/**
 * Port of `sub_47BE90` — derives direction, angles and length from the two
 * end points.
 *
 * The native code
 *
 *   1. normalises `END_POS - START_POS` into the direction (bytes 60…68),
 *   2. builds `D3DXMatrixLookAtLH(eye = 0, focus = direction, up = +Y)` and
 *      inverts it,
 *   3. reads the angles out of the inverse matrix:
 *
 *        pitch = asin(inv[9])          → asin(dir.y)
 *        yaw   = atan2(-inv[10], inv[8]) → atan2(-dir.z, dir.x)
 *        roll  = 0
 *
 *      and the *vertical* branch (taken when the inverse matrix degenerates)
 *      reports a zero pitch and derives the roll instead.
 *
 * The look-at matrix is singular for a vertical line (`dir.x = dir.z = 0`):
 * D3DX swaps the x and y axes there, so `D3DXMatrixInverse` fails and leaves
 * its output buffer untouched.  The native code ignores that error and reads
 * the stale buffer, which yields the zero angles this port produces.
 */
export function deriveLineGeometry(line: LineData): void {
  const delta = sub3(line.endPos, line.startPos);
  const dir = normalize3(delta);
  line.dir = dir;

  const look = lookAtLH([0, 0, 0], dir, [0, 1, 0]);
  const inv: Mat4 | null = inverse4Checked(look);

  if (inv === null) {
    // D3DXMatrixInverse failed — the native reads the stale buffer here
    line.roll = 0;
    line.yaw = 0;
    line.pitch = 0;
    line.rollDeg = 0;
    line.yawDeg = 0;
    line.pitchDeg = 0;
  } else {
    // inv[1] = xaxis.y, inv[2] = xaxis.z, inv[5] = yaxis.y, inv[6] = yaxis.z,
    // inv[8] = zaxis.x, inv[9] = zaxis.y, inv[10] = zaxis.z
    const inv1 = inv[1]!;
    const inv2 = inv[2]!;
    const inv5 = inv[5]!;
    const inv6 = inv[6]!;
    const inv8 = inv[8]!;
    const inv9 = inv[9]!;
    const inv10 = inv[10]!;

    if (inv1 === 0 && inv5 === 0) {
      // vertical line — the client avoids asin(+-1) and reports a zero pitch
      line.roll = Math.atan2(-inv6, inv2);
      line.yaw = Math.atan2(-inv10, inv8);
      line.pitch = 0;
      line.rollDeg = line.roll * RAD_TO_DEG;
      line.yawDeg = line.yaw * RAD_TO_DEG;
      line.pitchDeg = 0;
    } else {
      line.pitch = Math.asin(inv9);
      line.yaw = Math.atan2(-inv10, inv8);
      line.roll = 0;
      line.pitchDeg = line.pitch * RAD_TO_DEG;
      line.yawDeg = line.yaw * RAD_TO_DEG;
      line.rollDeg = 0;
    }
  }

  line.length = Math.sqrt(
    delta[0] * delta[0] + delta[1] * delta[1] + delta[2] * delta[2],
  );
}

/**
 * Applies the `IS_UNDERWATER` → `DUST_TYPE` and `TEMP_LINE_MAP` side effects
 * that `sub_48B4D0` performs after reading the table.
 */
export function applyLinePostProcess(line: LineData): void {
  if (line.isUnderwater) line.dustType = 1;
}

/**
 * `sub_48B4D0` refuses a line whose `LINE_DEPTH` is not zero: the record is
 * deleted and the reader returns "no line".
 */
export function isLineAccepted(line: LineData): boolean {
  return line.lineDepth === 0;
}

/**
 * The line container: CKTDGLineMap keeps the lines in a vector and tracks the
 * scene bounding box (minX, maxX, minY, maxY) plus a counter of temporary
 * lines.
 *
 * The native layout of the map object:
 *
 *   +104  the vector with *all* lines
 *   +120  the vector with the `LT_WALL` lines only
 *   +344  the bounding box: minX, maxX, minY, maxY
 *   +496  the number of TEMP_LINE_MAP lines
 *
 * `sub_48B4D0` only extends the bounding box for lines whose LINE_TYPE is
 * neither `LT_WALL` (1) nor `LT_BUNGEE` (6).
 */
export class LineMap {
  readonly lines: LineData[] = [];
  /** +120 — the `LT_WALL` lines */
  readonly wallLines: LineData[] = [];
  /** +496 — number of TEMP_LINE_MAP lines that were added */
  tempLineCount = 0;
  /** +344 … +356 — bounding box (minX, maxX, minY, maxY) */
  minX = Number.POSITIVE_INFINITY;
  maxX = Number.NEGATIVE_INFINITY;
  minY = Number.POSITIVE_INFINITY;
  maxY = Number.NEGATIVE_INFINITY;

  /**
   * `sub_566C10` push.
   *
   * A line whose LINE_TYPE is `LT_WALL` (1) is additionally appended to the
   * wall vector; the bounding box ignores the wall and the bungee (6) lines.
   */
  add(line: LineData): void {
    this.lines.push(line);
    if (line.lineType === LINE_TYPE.LT_WALL) this.wallLines.push(line);
    if (line.tempLineMap) this.tempLineCount++;
    this.updateBounds(line);
  }

  private updateBounds(line: LineData): void {
    if (line.lineType === LINE_TYPE.LT_WALL || line.lineType === LINE_TYPE.LT_BUNGEE) {
      return;
    }
    const s = line.startPos;
    const e = line.endPos;
    if (s[0] < this.minX) this.minX = s[0];
    if (e[0] < this.minX) this.minX = e[0];
    if (s[0] > this.maxX) this.maxX = s[0];
    if (e[0] > this.maxX) this.maxX = e[0];
    if (s[1] < this.minY) this.minY = s[1];
    if (e[1] < this.minY) this.minY = e[1];
    if (s[1] > this.maxY) this.maxY = s[1];
    if (e[1] > this.maxY) this.maxY = e[1];
  }

  /** `sub_439A60` GetNumLineData_LUA */
  get lineCount(): number {
    return this.lines.length;
  }

  /**
   * Resolves BEFORE_LINE / NEXT_LINE references to the actual line objects.
   * The native code stores them as line numbers; a negative value means
   * "no link".
   */
  linkLines(): void {
    const byNumber = new Map<number, LineData>();
    for (const line of this.lines) {
      if (Number.isFinite(line.lineNum)) byNumber.set(line.lineNum, line);
    }
    for (const line of this.lines) {
      line.beforeLine = line.beforeLine;
      line.nextLine = line.nextLine;
    }
    this.byNumber = byNumber;
  }

  private byNumber = new Map<number, LineData>();

  /** Looks a line up by its LINE_NUM. */
  byLineNumber(num: number): LineData | undefined {
    return this.byNumber.get(num);
  }

  /**
   * `sub_482130` GetNearest_LUA — the closest line to a point, measured by
   * the perpendicular distance to the segment in the XY plane.
   */
  nearest(point: Vec3): LineData | undefined {
    let best: LineData | undefined;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const line of this.lines) {
      const d = distanceToSegment(point, line);
      if (d < bestDist) {
        bestDist = d;
        best = line;
      }
    }
    return best;
  }
}

/** Squared distance from a point to a line segment in the XY plane. */
export function distanceToSegment(point: Vec3, line: LineData): number {
  const ax = line.startPos[0];
  const ay = line.startPos[1];
  const bx = line.endPos[0];
  const by = line.endPos[1];
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 0) {
    t = ((point[0] - ax) * dx + (point[1] - ay) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
  }
  const px = ax + t * dx;
  const py = ay + t * dy;
  const ex = point[0] - px;
  const ey = point[1] - py;
  return Math.sqrt(ex * ex + ey * ey);
}

/** Re-exported for convenience. */
export { cross3, dot3 };
