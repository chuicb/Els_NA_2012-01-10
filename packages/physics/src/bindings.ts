/**
 * The native bindings of the physics package.
 *
 * Every entry names the function in the original binary and the byte offset
 * (or the float slot) the value lives at.  `tools/verify_physics_port.py`
 * reads this table and checks each line against `data/x2.exe.c`, so the port
 * cannot silently drift away from the binary.
 *
 * The offsets are expressed the way the native code reads them:
 *
 *   - `floatSlot` — the index of a float inside the unit record
 *     (the unit starts at byte 0 of `CX2GameUnit`)
 *   - `byteOffset` — the byte offset inside the speed record, whose base is
 *     byte 692 of the unit (float slot 173)
 */

/** The base of the speed record inside `CX2GameUnit`, in bytes. */
export const SPEED_RECORD_BASE = 692;

/** The unit float slots the physics touches. */
export const UNIT_SLOTS = {
  /** float slot 173 — the currently applied horizontal speed */
  speed: 173,
  /** float slot 174 — the vertical velocity */
  verticalSpeed: 174,
  /** float slot 175 — the vertical velocity of the previous frame */
  previousVerticalSpeed: 175,
  /** float slot 176 — the secondary vertical velocity */
  secondaryVerticalSpeed: 176,
  /** float slot 177 — the vertical drag */
  verticalDrag: 177,
  /** float slot 178 — the horizontal friction */
  friction: 178,
  /** float slot 179 — the gravity (G_ACCEL) */
  gravity: 179,
  /** float slot 180 — the terminal velocity (MAX_G_SPEED) */
  maxFallSpeed: 180,
  /** float slot 85 — the frame delta time */
  dt: 85,
} as const;

/**
 * The float slots of the `INIT_PHYSIC` table, as written by
 * `CX2GameUnit::sub_77D030`.
 */
export const INIT_PHYSIC_SLOTS = {
  RELOAD_ACCEL: 548,
  G_ACCEL: 552,
  MAX_G_SPEED: 556,
  WALK_SPEED: 560,
  RUN_SPEED: 564,
  JUMP_SPEED: 568,
  DASH_JUMP_SPEED: 572,
} as const;

/** The byte offset of the `IGNORE_LINE_SPEED` flag. */
export const IGNORE_LINE_SPEED_OFFSET = 9740;

/**
 * The fields of the speed record, relative to the record base
 * (byte 692 of the unit).
 *
 * `sub_641550` reads them as byte offsets, `sub_6415B0` reads the same
 * fields as float slots 173 + n.
 */
export const SPEED_RECORD_FIELDS = {
  /** the currently applied horizontal speed — float slot 173 */
  currentSpeed: { byte: 0, floatSlot: 173 },
  /** the vertical velocity — float slot 174 */
  verticalSpeed: { byte: 4, floatSlot: 174 },
  /** the base speed used by GetWalkSpeed — float slot 181 */
  baseSpeedA: { byte: 32, floatSlot: 181 },
  /** the base speed used by the alternate mode — float slot 182 */
  baseSpeedB: { byte: 36, floatSlot: 182 },
  /** the speed multiplier — float slot 185 */
  speedMultiplier: { byte: 48, floatSlot: 185 },
  /** the flag of the optional extra multiplier — float slot 187 */
  hasExtraMultiplier: { byte: 56, floatSlot: 187 },
  /** the optional extra multiplier — float slot 188 */
  extraMultiplier: { byte: 60, floatSlot: 188 },
  /** the flag of the scale — float slot 195 */
  hasScale: { byte: 88, floatSlot: 195 },
  /** the scale — float slot 196 */
  scale: { byte: 92, floatSlot: 196 },
} as const;

/**
 * The modifier vector.
 *
 * `sub_640B10` reads the begin and end pointers of a `std::vector` whose
 * elements are 16 bytes wide; each element holds
 *
 *   +0  the key
 *   +4  the `enable` flag (only values > 0 participate)
 *   +8  the value
 *   +12 unused
 *
 * `sub_77D160` is the writer of the very same vector: mode 1 looks the key
 * up, mode 2 updates it and every other mode appends a new element.
 */
export const MODIFIER_VECTOR = {
  /** the begin pointer — DWORD index 33 of the speed record */
  beginDword: 33,
  /** the end pointer — DWORD index 34 of the speed record */
  endDword: 34,
  /** the stride of one element in bytes */
  elementSize: 16,
  /** the byte offset of the key inside an element */
  keyOffset: 0,
  /** the byte offset of the `enable` flag inside an element */
  enableOffset: 4,
  /** the byte offset of the value inside an element */
  valueOffset: 8,
} as const;

/**
 * The size of the native line record — `operator new(0xC4u)` in
 * `sub_48B4D0`.
 */
export const LINE_RECORD_SIZE = 196;

/**
 * The offsets inside the CKTDGLineMap object, as used by `sub_48B4D0`.
 */
export const LINE_MAP_OFFSETS = {
  /** the vector that holds every line */
  linesVector: 104,
  /** the vector that holds the `LT_WALL` lines */
  wallVector: 120,
  /** the bounding box — the minimum X */
  bboxMinX: 344,
  /** the bounding box — the maximum X */
  bboxMaxX: 348,
  /** the bounding box — the minimum Y */
  bboxMinY: 352,
  /** the bounding box — the maximum Y */
  bboxMaxY: 356,
  /** the number of TEMP_LINE_MAP lines */
  tempLineCount: 496,
} as const;

/**
 * The 28 byte record of a reverse gravity region.
 *
 * `sub_539A30` fills it and `sub_5347F0` decays it; the query lives in
 * `sub_52EFC0` / `sub_52AE30`.
 */
export const REVERSE_GRAVITY_REGION = {
  /** the stride of one record in bytes */
  elementSize: 28,
  /** the remaining lifetime — byte 0 */
  duration: 0,
  /** the speed the region contributes — byte 4 */
  speed: 4,
  /** the centre of the region — byte 8 */
  positionX: 8,
  /** the centre of the region — byte 12 */
  positionY: 12,
  /** the centre of the region — byte 16 */
  positionZ: 16,
  /** the radius of the region — byte 20 */
  radius: 20,
  /** the id of the unit that created the region — byte 24 */
  ownerId: 24,
} as const;

/**
 * The factor `sub_52AE30` applies to the unit state (the float at unit +
 * 2608) whenever a region triggers.
 */
export const REGION_DAMPING_FACTOR = 0.9950000047683716;

/** The literals the client uses for the movement modes. */
export const SPEED_FACTORS = {
  /** `sub_7C1E10` — the run multiplier */
  run: 1.2999999523162842,
  /** `sub_7C1ED0` — the dash multiplier */
  dash: 1.5,
} as const;

/**
 * The animation-rate window in which `sub_90A780` refreshes the stored walk
 * speed.
 */
export const WALK_SPEED_REFRESH = {
  /** the lower bound of the window */
  min: 0.13,
  /** the upper bound of the window */
  max: 0.44999998807907104,
  /** the sub-window that actually triggers the refresh */
  refreshMin: 0.13,
  /** the sub-window that actually triggers the refresh */
  refreshMax: 0.14,
} as const;

/** The clamps of the vertical integration (`sub_78A060`). */
export const VERTICAL_LIMITS = {
  /** the threshold below which the landing blend starts */
  landingThreshold: 200.0,
  /** the lower clamp of the vertical velocity */
  min: -2000.0,
  /** the upper clamp of the vertical velocity */
  max: 2000.0,
} as const;

/**
 * The full binding table.
 *
 * The verifier walks this list and checks the native function bodies.
 */
export interface NativeBinding {
  /** the native function the port mirrors */
  function: string;
  /** the address of the function in the binary */
  address: string;
  /** what the port implements */
  port: string;
  /** the native detail the verifier looks for */
  detail: string;
}

export const NATIVE_BINDINGS: NativeBinding[] = [
  {
    function: "sub_640B10",
    address: "0x640B10",
    port: "modifierProduct",
    detail: "begin/end pointers at DWORD 33/34, 16 byte elements, enable at +4, value at +8",
  },
  {
    function: "sub_6415B0",
    address: "0x6415B0",
    port: "getWalkSpeed",
    detail: "float slots 181, 185, 187, 188, 195, 196",
  },
  {
    function: "sub_641550",
    address: "0x641550",
    port: "getWalkSpeed",
    detail: "byte offsets 32, 48, 56, 60, 88, 92 of the speed record",
  },
  {
    function: "sub_7C0B50",
    address: "0x7C0B50",
    port: "getAlternateSpeed",
    detail: "byte offset 36 of the speed record",
  },
  {
    function: "sub_7C1E10",
    address: "0x7C1E10",
    port: "applySpeedMode(Run)",
    detail: "factor 1.2999999523162842",
  },
  {
    function: "sub_7C1E70",
    address: "0x7C1E70",
    port: "applySpeedMode(Alternate)",
    detail: "vertical slot 174 is zeroed, speed = sub_7C0B50",
  },
  {
    function: "sub_7C1ED0",
    address: "0x7C1ED0",
    port: "applySpeedMode(Dash)",
    detail: "factor 1.5",
  },
  {
    function: "sub_7C1F30",
    address: "0x7C1F30",
    port: "applySpeedMode(Walk)",
    detail: "speed = sub_641550",
  },
  {
    function: "sub_90A780",
    address: "0x90A780",
    port: "refreshWalkSpeed",
    detail: "window 0.13 … 0.44999998807907104, refresh 0.13 … 0.14",
  },
  {
    function: "sub_78A060",
    address: "0x78A060",
    port: "integrateHorizontalFriction / integrateVerticalGrounded / integrateVerticalAirborne",
    detail: "slots 173, 174, 176, 177, 178, 179, 180, clamps -2000 / 2000",
  },
  {
    function: "sub_47BE90",
    address: "0x47BE90",
    port: "deriveLineGeometry",
    detail: "the direction, the angles and the length of a line",
  },
  {
    function: "sub_48B4D0",
    address: "0x48B4D0",
    port: "lineFromJson / applyLinePostProcess / LineMap.add",
    detail: "the 0xC4 byte line record",
  },
  {
    function: "sub_47BBE0",
    address: "0x47BBE0",
    port: "createLineData",
    detail: "the native defaults of the line record",
  },
  {
    function: "sub_77D030",
    address: "0x77D030",
    port: "applyInitPhysic",
    detail: "byte offsets 548, 552, 556, 560, 564, 568, 572 and 9740",
  },
  {
    function: "sub_77D160",
    address: "0x77D160",
    port: "SpeedModifier",
    detail: "16 byte elements: key at +0, enable at +4, value at +8",
  },
  {
    function: "sub_539A30",
    address: "0x539A30",
    port: "createReverseGravityRegion",
    detail: "the 28 byte region record: duration, speed, centre, radius, id",
  },
  {
    function: "sub_5378E0",
    address: "0x5378E0",
    port: "addReverseGravityRegion",
    detail: "the vector push of a 28 byte record",
  },
  {
    function: "sub_5347F0",
    address: "0x5347F0",
    port: "updateReverseGravityRegions",
    detail: "the lifetime decay of the 28 byte records",
  },
  {
    function: "sub_52EFC0",
    address: "0x52EFC0",
    port: "queryReverseGravityRegions",
    detail: "the per unit query over the region vector",
  },
  {
    function: "sub_52AE30",
    address: "0x52AE30",
    port: "testReverseGravityRegion",
    detail: "the XZ distance test, the 0.995 damping and the accumulator",
  },
  {
    function: "sub_643B10",
    address: "0x643B10",
    port: "createReverseGravityRegion",
    detail: "the Lua dispatcher of AddReverseGravityRegion",
  },
];
