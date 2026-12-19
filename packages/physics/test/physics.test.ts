import { describe, expect, test } from "bun:test";
import {
  applyGravity,
  applyInitPhysic,
  createLineData,
  createReverseGravityRegion,
  createUnitSpeedState,
  DEFAULT_UNIT_PHYSICS,
  deriveLineGeometry,
  getAlternateSpeed,
  getWalkSpeed,
  integrateHorizontalFriction,
  isLineAccepted,
  LINE_FLOAT_OFFSET,
  LINE_MAP_OFFSETS,
  LINE_RECORD_SIZE,
  LINE_TYPE,
  LineMap,
  modifierProduct,
  queryReverseGravityRegions,
  REGION_DAMPING_FACTOR,
  REVERSE_GRAVITY_REGION,
  SpeedMode,
  applySpeedMode,
  testReverseGravityRegion,
  updateReverseGravityRegions,
  type UnitSpeedState,
} from "../src/index.ts";

describe("modifier vector product (sub_640B10)", () => {
  test("an empty vector yields 1.0", () => {
    expect(modifierProduct([])).toBe(1.0);
  });

  test("only enabled entries participate", () => {
    const product = modifierProduct([
      { enable: 0, value: 5 },
      { enable: 1, value: 2 },
      { enable: 0, value: 100 },
      { enable: 1, value: 3 },
    ]);
    expect(product).toBeCloseTo(6, 6);
  });

  test("the native loop multiplies in vector order", () => {
    const product = modifierProduct([
      { enable: 1, value: 2 },
      { enable: 1, value: 3 },
      { enable: 1, value: 4 },
    ]);
    expect(product).toBeCloseTo(24, 6);
  });
});

describe("GetWalkSpeed (sub_6415B0)", () => {
  function state(overrides: Partial<UnitSpeedState> = {}): UnitSpeedState {
    return { ...createUnitSpeedState(), ...overrides };
  }

  test("base speed and multiplier", () => {
    const s = state({ baseSpeedA: 500, speedMultiplier: 1 });
    expect(getWalkSpeed(s)).toBeCloseTo(500, 6);
  });

  test("the optional multipliers only apply when their flag is positive", () => {
    const s = state({
      baseSpeedA: 500,
      speedMultiplier: 2,
      hasExtraMultiplier: 0,
      extraMultiplier: 10,
      hasScale: 0,
      scale: 7,
    });
    expect(getWalkSpeed(s)).toBeCloseTo(1000, 6);

    s.hasExtraMultiplier = 1;
    s.hasScale = 1;
    expect(getWalkSpeed(s)).toBeCloseTo(1000 * 10 * 7, 6);
  });

  test("the modifier vector scales the result", () => {
    const s = state({
      baseSpeedA: 500,
      speedMultiplier: 1,
      modifiers: [{ enable: 1, value: 1.5 }],
    });
    expect(getWalkSpeed(s)).toBeCloseTo(750, 6);
  });

  test("the alternate flavour uses base speed B", () => {
    const s = state({ baseSpeedA: 500, baseSpeedB: 400, speedMultiplier: 1 });
    expect(getAlternateSpeed(s)).toBeCloseTo(400, 6);
  });
});

describe("speed modes (sub_7C1E10 / 7C1E70 / 7C1ED0 / 7C1F30)", () => {
  const base = createUnitSpeedState();
  base.baseSpeedA = 500;
  base.speedMultiplier = 1;

  test("run uses the 1.3 factor", () => {
    const s = { ...base, modifiers: [] };
    applySpeedMode(s, SpeedMode.Run);
    expect(s.currentSpeed).toBeCloseTo(500 * 1.2999999523162842, 4);
  });

  test("dash uses the 1.5 factor", () => {
    const s = { ...base, modifiers: [] };
    applySpeedMode(s, SpeedMode.Dash);
    expect(s.currentSpeed).toBeCloseTo(750, 6);
  });

  test("walk uses the plain speed", () => {
    const s = { ...base, modifiers: [] };
    applySpeedMode(s, SpeedMode.Walk);
    expect(s.currentSpeed).toBeCloseTo(500, 6);
  });

  test("alternate mode clears the vertical velocity first", () => {
    const s = { ...base, modifiers: [], verticalSpeed: 12 };
    s.baseSpeedB = 300;
    applySpeedMode(s, SpeedMode.Alternate);
    expect(s.verticalSpeed).toBe(0);
    expect(s.currentSpeed).toBeCloseTo(300, 6);
  });
});

describe("line geometry (sub_47BE90)", () => {
  test("a flat floor line has zero pitch and zero yaw", () => {
    const line = createLineData();
    line.startPos = [2500, 1200, 0];
    line.endPos = [3000, 1200, 0];
    deriveLineGeometry(line);

    expect(line.length).toBeCloseTo(500, 4);
    expect(line.dir[0]).toBeCloseTo(1, 6);
    expect(line.dir[1]).toBeCloseTo(0, 6);
    expect(line.dir[2]).toBeCloseTo(0, 6);
    expect(line.pitch).toBeCloseTo(0, 6);
    expect(line.yaw).toBeCloseTo(0, 6);
    expect(line.pitchDeg).toBeCloseTo(0, 6);
  });

  test("a sloped line reports the elevation in pitch", () => {
    const line = createLineData();
    line.startPos = [0, 0, 0];
    line.endPos = [100, 100, 0];
    deriveLineGeometry(line);

    const expected = Math.asin(Math.SQRT1_2);
    expect(line.pitch).toBeCloseTo(expected, 6);
    expect(line.pitchDeg).toBeCloseTo(expected * 57.2957763671875, 4);
    expect(line.length).toBeCloseTo(Math.SQRT2 * 100, 4);
  });

  test("a vertical line takes the degenerate branch and reports zero pitch", () => {
    const line = createLineData();
    line.startPos = [0, 0, 0];
    line.endPos = [0, 500, 0];
    deriveLineGeometry(line);

    // the native code avoids asin(+-1) here
    expect(line.pitch).toBe(0);
    expect(line.pitchDeg).toBe(0);
    expect(line.length).toBeCloseTo(500, 4);
  });

  test("the line direction is normalised", () => {
    const line = createLineData();
    line.startPos = [0, 0, 0];
    line.endPos = [3, 4, 0];
    deriveLineGeometry(line);
    const len = Math.hypot(line.dir[0], line.dir[1], line.dir[2]);
    expect(len).toBeCloseTo(1, 6);
  });

  test("the yaw follows atan2(-dir.z, dir.x)", () => {
    // the native reads the yaw out of the inverted look-at matrix, which
    // resolves to atan2(-dir.z, dir.x) for every non vertical line
    const plusX = createLineData();
    plusX.startPos = [0, 0, 0];
    plusX.endPos = [100, 0, 0];
    deriveLineGeometry(plusX);
    expect(plusX.yaw).toBeCloseTo(Math.atan2(-0, 1), 6);
    expect(plusX.yawDeg).toBeCloseTo(0, 6);

    const plusZ = createLineData();
    plusZ.startPos = [0, 0, 0];
    plusZ.endPos = [0, 0, 100];
    deriveLineGeometry(plusZ);
    expect(plusZ.yaw).toBeCloseTo(Math.atan2(-100, 0), 6);
    expect(plusZ.yawDeg).toBeCloseTo(-90, 4);

    const minusX = createLineData();
    minusX.startPos = [0, 0, 0];
    minusX.endPos = [-100, 0, 0];
    deriveLineGeometry(minusX);
    expect(minusX.yawDeg).toBeCloseTo(-180, 4);
  });

  test("the pitch follows asin(dir.y)", () => {
    const line = createLineData();
    line.startPos = [0, 0, 0];
    line.endPos = [0, 50, 0];
    deriveLineGeometry(line);
    // a purely vertical line degenerates — the native reports zero angles
    expect(line.pitch).toBe(0);

    const slope = createLineData();
    slope.startPos = [0, 0, 0];
    slope.endPos = [0, 30, 40];
    deriveLineGeometry(slope);
    expect(slope.pitch).toBeCloseTo(Math.asin(0.6), 6);
    expect(slope.roll).toBe(0);
  });
});

describe("the line record (sub_48B4D0 / sub_47BBE0)", () => {
  test("the record is 196 bytes wide", () => {
    expect(LINE_RECORD_SIZE).toBe(196);
  });

  test("the field offsets follow the native reader", () => {
    expect(LINE_FLOAT_OFFSET.lineType).toBe(4);
    expect(LINE_FLOAT_OFFSET.enable).toBe(8);
    expect(LINE_FLOAT_OFFSET.dustType).toBe(12);
    expect(LINE_FLOAT_OFFSET.potalGroup).toBe(16);
    expect(LINE_FLOAT_OFFSET.stopFactor).toBe(20);
    expect(LINE_FLOAT_OFFSET.canDown).toBe(24);
    expect(LINE_FLOAT_OFFSET.beforeLine).toBe(28);
    expect(LINE_FLOAT_OFFSET.nextLine).toBe(32);
    expect(LINE_FLOAT_OFFSET.startX).toBe(36);
    expect(LINE_FLOAT_OFFSET.endZ).toBe(56);
    expect(LINE_FLOAT_OFFSET.dirX).toBe(60);
    expect(LINE_FLOAT_OFFSET.rollDeg).toBe(72);
    expect(LINE_FLOAT_OFFSET.roll).toBe(84);
    expect(LINE_FLOAT_OFFSET.length).toBe(96);
    expect(LINE_FLOAT_OFFSET.lineSet).toBe(100);
    expect(LINE_FLOAT_OFFSET.speed).toBe(104);
    expect(LINE_FLOAT_OFFSET.jumpSpeedX).toBe(108);
    expect(LINE_FLOAT_OFFSET.jumpSpeedY).toBe(112);
    expect(LINE_FLOAT_OFFSET.teleportLine).toBe(120);
    expect(LINE_FLOAT_OFFSET.enableWallJump).toBe(124);
    expect(LINE_FLOAT_OFFSET.monsterAllowed).toBe(125);
    expect(LINE_FLOAT_OFFSET.canPass).toBe(126);
    expect(LINE_FLOAT_OFFSET.cameraIndex).toBe(128);
    expect(LINE_FLOAT_OFFSET.otherRoadUp).toBe(132);
    expect(LINE_FLOAT_OFFSET.cliffHeight).toBe(140);
    expect(LINE_FLOAT_OFFSET.tempLineMap).toBe(144);
    expect(LINE_FLOAT_OFFSET.isUnderwater).toBe(145);
    expect(LINE_FLOAT_OFFSET.underwaterHeight).toBe(148);
    expect(LINE_FLOAT_OFFSET.underwaterBuoyancy).toBe(152);
    expect(LINE_FLOAT_OFFSET.underwaterResistance).toBe(156);
    expect(LINE_FLOAT_OFFSET.underwaterAnimSpeed).toBe(160);
    expect(LINE_FLOAT_OFFSET.underwaterVarianceOxygen).toBe(164);
    expect(LINE_FLOAT_OFFSET.unitColorR).toBe(168);
    expect(LINE_FLOAT_OFFSET.unitColorG).toBe(172);
    expect(LINE_FLOAT_OFFSET.unitColorB).toBe(176);
    expect(LINE_FLOAT_OFFSET.forceChangeColor).toBe(184);
    expect(LINE_FLOAT_OFFSET.triggerId).toBe(188);
    expect(LINE_FLOAT_OFFSET.triggerOnLine).toBe(192);
  });

  test("a line with a LINE_DEPTH is rejected", () => {
    const line = createLineData();
    expect(isLineAccepted(line)).toBe(true);
    line.lineDepth = 1;
    expect(isLineAccepted(line)).toBe(false);
  });

  test("the bounding box spans X and Y and skips wall and bungee lines", () => {
    const map = new LineMap();
    expect(LINE_MAP_OFFSETS.bboxMinX).toBe(344);
    expect(LINE_MAP_OFFSETS.bboxMaxY).toBe(356);

    const floor = createLineData();
    floor.startPos = [100, 50, 0];
    floor.endPos = [300, 50, 0];
    map.add(floor);

    const wall = createLineData();
    wall.lineType = LINE_TYPE.LT_WALL;
    wall.startPos = [-999, -999, 0];
    wall.endPos = [-999, -999, 0];
    map.add(wall);

    const bungee = createLineData();
    bungee.lineType = LINE_TYPE.LT_BUNGEE;
    bungee.startPos = [-999, -999, 0];
    bungee.endPos = [-999, -999, 0];
    map.add(bungee);

    expect(map.lineCount).toBe(3);
    expect(map.wallLines.length).toBe(1);
    expect(map.minX).toBe(100);
    expect(map.maxX).toBe(300);
    expect(map.minY).toBe(50);
    expect(map.maxY).toBe(50);
  });
});

describe("reverse gravity regions (sub_539A30 / 5347F0 / 52EFC0 / 52AE30)", () => {
  test("the record layout follows the native writer", () => {
    expect(REVERSE_GRAVITY_REGION.elementSize).toBe(28);
    expect(REVERSE_GRAVITY_REGION.duration).toBe(0);
    expect(REVERSE_GRAVITY_REGION.speed).toBe(4);
    expect(REVERSE_GRAVITY_REGION.positionX).toBe(8);
    expect(REVERSE_GRAVITY_REGION.positionY).toBe(12);
    expect(REVERSE_GRAVITY_REGION.positionZ).toBe(16);
    expect(REVERSE_GRAVITY_REGION.radius).toBe(20);
    expect(REVERSE_GRAVITY_REGION.ownerId).toBe(24);
    expect(REGION_DAMPING_FACTOR).toBeCloseTo(0.995, 6);
  });

  test("a region accumulates dt * speed and damps the unit state", () => {
    const region = createReverseGravityRegion([100, 0, 100], 200, 5, 1000, 7);
    const state = { damping: 1 };
    const result = queryReverseGravityRegions([region], [100, 0, 100], 3, state, 1 / 60);

    expect(result.hit).toBe(true);
    expect(result.accumulator).toBeCloseTo(1000 / 60, 6);
    expect(state.damping).toBeCloseTo(0.995, 6);
  });

  test("the distance is measured in the XZ plane", () => {
    const region = createReverseGravityRegion([0, 0, 0], 100, 5, 1000, 7);
    const state = { damping: 1 };

    // 50 units away in XZ but 1000 units up in Y — still inside the cylinder
    const inside = queryReverseGravityRegions([region], [50, 1000, 0], 3, state, 1 / 60);
    expect(inside.hit).toBe(true);

    // 200 units away in XZ — outside
    const outside = queryReverseGravityRegions([region], [200, 0, 0], 3, state, 1 / 60);
    expect(outside.hit).toBe(false);
    expect(outside.accumulator).toBe(0);
  });

  test("a region never affects the unit that created it", () => {
    const region = createReverseGravityRegion([0, 0, 0], 100, 5, 1000, 42);
    const state = { damping: 1 };
    const result = queryReverseGravityRegions([region], [0, 0, 0], 42, state, 1 / 60);
    expect(result.hit).toBe(false);
    expect(state.damping).toBe(1);
  });

  test("an expired region has no effect", () => {
    const region = createReverseGravityRegion([0, 0, 0], 100, 0, 1000, 7);
    const state = { damping: 1 };
    const result = queryReverseGravityRegions([region], [0, 0, 0], 3, state, 1 / 60);
    expect(result.hit).toBe(false);
  });

  test("the lifetime decays and the region is dropped when it runs out", () => {
    const regions = [
      createReverseGravityRegion([0, 0, 0], 100, 1, 1000, 7),
      createReverseGravityRegion([0, 0, 0], 100, 10, 1000, 8),
    ];
    updateReverseGravityRegions(regions, 0.5);
    expect(regions.length).toBe(2);
    expect(regions[0]!.duration).toBeCloseTo(0.5, 6);
    expect(regions[1]!.duration).toBeCloseTo(9.5, 6);

    updateReverseGravityRegions(regions, 1);
    expect(regions.length).toBe(1);
    expect(regions[0]!.duration).toBeCloseTo(8.5, 6);
  });

  test("a NaN lifetime never expires", () => {
    const regions = [createReverseGravityRegion([0, 0, 0], 100, Number.NaN, 1000, 7)];
    updateReverseGravityRegions(regions, 100);
    expect(regions.length).toBe(1);
    expect(Number.isNaN(regions[0]!.duration)).toBe(true);
  });

  test("the single region test matches the query", () => {
    const region = createReverseGravityRegion([0, 0, 0], 100, 5, 1000, 7);
    const state = { damping: 1 };
    const accumulator = testReverseGravityRegion(region, [10, 0, 10], 3, state, 0.5, 0);
    expect(accumulator).toBeCloseTo(500, 6);
    expect(state.damping).toBeCloseTo(0.995, 6);
  });
});

describe("INIT_PHYSIC application (CX2GameUnit::sub_77D030)", () => {
  test("the reference swordman profile", () => {
    const config = applyInitPhysic(DEFAULT_UNIT_PHYSICS, {
      RELOAD_ACCEL: 2000,
      G_ACCEL: 4000,
      MAX_G_SPEED: -2000,
      WALK_SPEED: 500,
      RUN_SPEED: 740,
      JUMP_SPEED: 1500,
      DASH_JUMP_SPEED: 2300,
    });
    expect(config.reloadAccel).toBe(2000);
    expect(config.gAccel).toBe(4000);
    expect(config.maxGSpeed).toBe(-2000);
    expect(config.walkSpeed).toBe(500);
    expect(config.runSpeed).toBe(740);
    expect(config.jumpSpeed).toBe(1500);
    expect(config.dashJumpSpeed).toBe(2300);
  });

  test("a missing key keeps the previous value", () => {
    const config = applyInitPhysic(
      { ...DEFAULT_UNIT_PHYSICS, walkSpeed: 500 },
      { G_ACCEL: 4000 },
    );
    expect(config.walkSpeed).toBe(500);
    expect(config.gAccel).toBe(4000);
  });
});

describe("gravity integration", () => {
  test("gravity accelerates downwards and stops at the terminal velocity", () => {
    let v = 0;
    for (let i = 0; i < 100; i++) v = applyGravity(v, 4000, 1 / 60, -2000);
    expect(v).toBeCloseTo(-2000, 4);
  });

  test("gravity is disabled when MAX_G_SPEED is zero", () => {
    const v = applyGravity(-100, 4000, 1 / 60, 0);
    expect(v).toBeLessThan(-100);
  });
});

describe("horizontal friction (sub_78A060)", () => {
  test("a positive speed decays towards zero", () => {
    const motion = {
      speed: 100,
      verticalSpeed: 0,
      secondaryVerticalSpeed: 0,
      verticalDrag: 0,
      friction: 100,
      gravity: 0,
      maxFallSpeed: 0,
      dt: 0.5,
      position: [0, 0, 0] as [number, number, number],
    };
    integrateHorizontalFriction(motion);
    expect(motion.speed).toBeCloseTo(50, 6);
  });

  test("a negative speed decays towards zero as well", () => {
    const motion = {
      speed: -100,
      verticalSpeed: 0,
      secondaryVerticalSpeed: 0,
      verticalDrag: 0,
      friction: 100,
      gravity: 0,
      maxFallSpeed: 0,
      dt: 0.5,
      position: [0, 0, 0] as [number, number, number],
    };
    integrateHorizontalFriction(motion);
    expect(motion.speed).toBeCloseTo(-50, 6);
  });

  test("crossing zero snaps to zero", () => {
    const motion = {
      speed: 10,
      verticalSpeed: 0,
      secondaryVerticalSpeed: 0,
      verticalDrag: 0,
      friction: 100,
      gravity: 0,
      maxFallSpeed: 0,
      dt: 0.5,
      position: [0, 0, 0] as [number, number, number],
    };
    integrateHorizontalFriction(motion);
    expect(motion.speed).toBe(0);
  });
});
