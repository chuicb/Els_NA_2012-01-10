/**
 * Reverse gravity regions — a 1:1 port of the client's `AddReverseGravityRegion`
 * feature.
 *
 * Native references (data/x2.exe.c):
 *   sub_539A30 (0x539A30)  CX2Game::AddReverseGravityRegion — builds the record
 *   sub_5378E0 (0x5378E0)  the vector push of a 28 byte record
 *   sub_5347F0 (0x5347F0)  the per frame lifetime decay
 *   sub_52EFC0 (0x52EFC0)  the per unit query
 *   sub_52AE30 (0x52AE30)  the per region test
 *
 * The Lua binding is registered as `AddReverseGravityRegion`:
 *
 *   sub_64F520(v2, "AddReverseGravityRegion", (int)sub_539A30)
 *
 * and the dispatcher `sub_643B10` pushes the arguments in this order:
 *
 *   arg 1  the class (the CX2Game instance)
 *   arg 2  the centre of the region (a vector)
 *   arg 3  the radius          → record +20
 *   arg 4  the duration        → record +0
 *   arg 5  the speed           → record +4
 *   arg 6  the owner id        → record +24
 *
 * The records live in a vector at byte 1520 of the game object; the boss
 * script `Ran.lua` uses the feature for its "reverse gravity" attacks.
 */
import type { Vec3 } from "./math.ts";

/**
 * The 28 byte record the client keeps for every region.
 *
 * `sub_539A30` fills it like this:
 *
 *   v8[0] = duration      (Lua argument 4)
 *   v8[1] = speed         (Lua argument 5)
 *   v8[2] = centre.x      (Lua argument 2)
 *   v8[3] = centre.y
 *   v8[4] = centre.z
 *   v8[5] = radius        (Lua argument 3)
 *   v8[6] = owner id      (Lua argument 6)
 */
export interface ReverseGravityRegion {
  /**
   * +0 — the remaining lifetime in seconds.
   *
   * `sub_5347F0` subtracts the frame time from it and drops the record when
   * it reaches zero.  A `NaN` duration never expires.
   */
  duration: number;
  /** +4 — the speed the region contributes to the unit */
  speed: number;
  /** +8 / +12 / +16 — the centre of the region */
  position: Vec3;
  /** +20 — the radius of the region */
  radius: number;
  /** +24 — the id of the unit that created the region */
  ownerId: number;
}

/** Creates a region exactly like `sub_539A30` does. */
export function createReverseGravityRegion(
  position: Vec3,
  radius: number,
  duration: number,
  speed: number,
  ownerId: number,
): ReverseGravityRegion {
  return { duration, speed, position, radius, ownerId };
}

/**
 * The factor the client applies to the unit state when a region triggers.
 *
 * `sub_52AE30` multiplies the float at unit + 2608 with the literal
 * `0.9950000047683716`.
 *
 * The value is proven by the binary: the instruction `FMUL qword ptr
 * [0x00B710F8]` — `DC 0D F8 10 B7 00`, starting at va `0x52AEF4` — reads
 * the eight bytes `00 00 00 40 0A D7 EF 3F` of `.rdata`, which is the
 * double `0.9950000047683716`.  Reading only the first four of those bytes
 * gives `0x40000000`, which looks like `2.0f` — that is the only reason the
 * factor was ever in doubt (see tools/check_region_damping.py).
 */
export const REGION_DAMPING = 0.9950000047683716;

/**
 * The state a region query mutates.
 *
 * The native code damps the float at unit + 2608 for every region that
 * triggers.
 */
export interface RegionQueryState {
  /** the float at unit + 2608 */
  damping: number;
}

/** The result of a region query. */
export interface RegionQueryResult {
  /** the accumulated speed — `dt * speed` of every region that triggered */
  accumulator: number;
  /**
   * `sub_52EFC0` returns `0 < accumulator`, i.e. the query only counts as a
   * hit when the accumulated speed is positive.
   */
  hit: boolean;
}

/**
 * `sub_52AE30` — the test of a single region.
 *
 *   if (duration <= 0)          → no effect
 *   if (ownerId == unitId)      → a region never affects its own creator
 *   distance = sqrt(dx² + dz²)  → the distance is measured in the XZ plane,
 *                                  so the region is a cylinder along +Y
 *   if (radius < distance)      → no effect
 *   otherwise:
 *       state.damping *= 0.995
 *       accumulator += globalTime * speed
 */
export function testReverseGravityRegion(
  region: ReverseGravityRegion,
  position: Vec3,
  unitId: number,
  state: RegionQueryState,
  globalTime: number,
  accumulator: number,
): number {
  if (region.duration <= 0) return accumulator;
  if (region.ownerId === unitId) return accumulator;

  const dx = position[0] - region.position[0];
  const dz = position[2] - region.position[2];
  const distance = Math.sqrt(dx * dx + dz * dz);
  if (region.radius < distance) return accumulator;

  state.damping = state.damping * REGION_DAMPING;
  return globalTime * region.speed + accumulator;
}

/**
 * `sub_52EFC0` — queries every region of the game object.
 *
 * The native loop calls `sub_52AE30` for every record whose duration is
 * positive and returns whether the accumulated speed is positive.
 */
export function queryReverseGravityRegions(
  regions: readonly ReverseGravityRegion[],
  position: Vec3,
  unitId: number,
  state: RegionQueryState,
  globalTime: number,
): RegionQueryResult {
  let accumulator = 0;
  for (const region of regions) {
    accumulator = testReverseGravityRegion(
      region,
      position,
      unitId,
      state,
      globalTime,
      accumulator,
    );
  }
  return { accumulator, hit: accumulator > 0 };
}

/**
 * `sub_5347F0` — the per frame update of the region list.
 *
 * The lifetime of every region is reduced by the frame time; a region that
 * runs out is removed from the list.
 */
export function updateReverseGravityRegions(
  regions: ReverseGravityRegion[],
  deltaTime: number,
): void {
  for (let i = regions.length - 1; i >= 0; i--) {
    const region = regions[i]!;
    if (Number.isNaN(region.duration)) continue;
    if (region.duration > 0) {
      region.duration -= deltaTime;
      if (region.duration < 0) {
        region.duration = 0;
        regions.splice(i, 1);
        continue;
      }
    }
    if (region.duration <= 0) regions.splice(i, 1);
  }
}
