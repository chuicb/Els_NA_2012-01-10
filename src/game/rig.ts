/**
 * 2D skeletal rigs + animation clips.
 *
 * The retail client renders skinned `.x` DirectX meshes driven by per-motion
 * animation tracks. The recreation keeps the same split — a bone hierarchy per
 * unit family plus a clip per motion — but draws it as a vector skeleton so it
 * runs on a canvas with no asset pipeline.
 *
 * Angles are in degrees. 0 = along the parent bone, positive = towards the
 * unit's front (+x). Bones start pointing "up" (screen -y) where it matters.
 */

export interface BoneDef {
  name: string;
  parent: string | null;
  len: number;
  /** Rest angle in degrees. */
  base: number;
  width: number;
  /** Palette key (resolved through the archetype palette). */
  color: string;
  shape?: 'limb' | 'head' | 'body' | 'weapon' | 'wing' | 'blob';
  /** Slight taper at the far end. */
  taper?: number;
  /** +1: pose value leans forward; -1: pose value raises the limb forward. */
  poseScale?: number;
}

export interface RigDef {
  name: string;
  bones: BoneDef[];
  /** Total height in px at scale 1, used for hurt boxes and camera framing. */
  height: number;
  /** Root offset from the feet, in px (y up). */
  root: { x: number; y: number };
  weaponStyle: 'sword' | 'staff' | 'bow' | 'none';
}

export type Pose = Record<string, number>;
export interface ClipKey {
  t: number;
  pose: Pose;
  root?: { x?: number; y?: number };
}
export interface Clip {
  frames: number;
  loop: boolean;
  keys: ClipKey[];
}

/**
 * Bone rest angles use one convention, documented at the top of the file:
 * `dir = (sin(theta), cos(theta))` in a y-up local space, 0 = up,
 * positive = towards the unit's front. `poseScale` decides whether a pose
 * value leans the spine forward (+1) or raises a limb forward (-1).
 */
const humanoid = (): BoneDef[] => [
  { name: 'pelvis', parent: null, len: 0, base: 0, width: 16, color: 'coat', poseScale: 1 },
  { name: 'skirt', parent: 'pelvis', len: 18, base: 180, width: 25, color: 'coat', taper: 0.86, poseScale: 1 },
  { name: 'torso', parent: 'pelvis', len: 28, base: 0, width: 19, color: 'coat', shape: 'body', poseScale: 1 },
  { name: 'chest', parent: 'torso', len: 14, base: 0, width: 22, color: 'coat', shape: 'body', poseScale: 1 },
  { name: 'head', parent: 'chest', len: 11, base: 0, width: 12.5, color: 'skin', shape: 'head', poseScale: 1 },
  { name: 'hair', parent: 'head', len: 16, base: -34, width: 18, color: 'hair', taper: 0.55, poseScale: 1 },
  { name: 'armUpperL', parent: 'chest', len: 19, base: 190, width: 9.5, color: 'coat', poseScale: -1 },
  { name: 'armLowerL', parent: 'armUpperL', len: 18, base: -6, width: 7.5, color: 'skin', poseScale: -1 },
  { name: 'armUpperR', parent: 'chest', len: 19, base: 170, width: 9.5, color: 'coat', poseScale: -1 },
  { name: 'armLowerR', parent: 'armUpperR', len: 18, base: 6, width: 7.5, color: 'skin', poseScale: -1 },
  { name: 'weapon', parent: 'armLowerR', len: 52, base: -58, width: 6, color: 'metal', shape: 'weapon', poseScale: -1 },
  { name: 'thighL', parent: 'pelvis', len: 22, base: 183, width: 12, color: 'pants', poseScale: -1 },
  { name: 'shinL', parent: 'thighL', len: 21, base: 0, width: 9.5, color: 'boots', poseScale: -1 },
  { name: 'footL', parent: 'shinL', len: 13, base: 88, width: 8, color: 'boots', poseScale: -1 },
  { name: 'thighR', parent: 'pelvis', len: 22, base: 177, width: 12, color: 'pants', poseScale: -1 },
  { name: 'shinR', parent: 'thighR', len: 21, base: 0, width: 9.5, color: 'boots', poseScale: -1 },
  { name: 'footR', parent: 'shinR', len: 13, base: 88, width: 8, color: 'boots', poseScale: -1 },
];

export const RIGS: Record<string, RigDef> = {
  swordsman: { name: 'swordsman', bones: humanoid(), height: 96, root: { x: 0, y: 64 }, weaponStyle: 'sword' },
  mage: { name: 'mage', bones: humanoid(), height: 92, root: { x: 0, y: 62 }, weaponStyle: 'staff' },
  archer: { name: 'archer', bones: humanoid(), height: 94, root: { x: 0, y: 63 }, weaponStyle: 'bow' },
  bender: {
    name: 'bender',
    height: 64,
    root: { x: 0, y: 40 },
    weaponStyle: 'none',
    bones: [
      { name: 'pelvis', parent: null, len: 0, base: 0, width: 20, color: 'body', poseScale: 1 },
      { name: 'torso', parent: 'pelvis', len: 24, base: 0, width: 32, color: 'body', shape: 'blob', poseScale: 1 },
      { name: 'head', parent: 'torso', len: 16, base: 0, width: 26, color: 'body', shape: 'blob', poseScale: 1 },
      { name: 'jaw', parent: 'head', len: 13, base: 62, width: 13, color: 'mouth', poseScale: -1 },
      { name: 'armUpperL', parent: 'torso', len: 16, base: 196, width: 7, color: 'body', poseScale: -1 },
      { name: 'armLowerL', parent: 'armUpperL', len: 14, base: -6, width: 6, color: 'body', poseScale: -1 },
      { name: 'armUpperR', parent: 'torso', len: 16, base: 168, width: 7, color: 'body', poseScale: -1 },
      { name: 'armLowerR', parent: 'armUpperR', len: 14, base: 6, width: 6, color: 'body', poseScale: -1 },
      { name: 'thighL', parent: 'pelvis', len: 13, base: 186, width: 8, color: 'body', poseScale: -1 },
      { name: 'shinL', parent: 'thighL', len: 12, base: 0, width: 7, color: 'body', poseScale: -1 },
      { name: 'thighR', parent: 'pelvis', len: 13, base: 174, width: 8, color: 'body', poseScale: -1 },
      { name: 'shinR', parent: 'thighR', len: 12, base: 0, width: 7, color: 'body', poseScale: -1 },
    ],
  },
  robin: {
    name: 'robin',
    height: 86,
    root: { x: 0, y: 56 },
    weaponStyle: 'bow',
    bones: [
      { name: 'pelvis', parent: null, len: 0, base: 0, width: 12, color: 'body', poseScale: 1 },
      { name: 'torso', parent: 'pelvis', len: 26, base: 0, width: 15, color: 'body', shape: 'body', poseScale: 1 },
      { name: 'chest', parent: 'torso', len: 12, base: 0, width: 16, color: 'body', shape: 'body', poseScale: 1 },
      { name: 'head', parent: 'chest', len: 12, base: 0, width: 10, color: 'beak', shape: 'head', poseScale: 1 },
      { name: 'jaw', parent: 'head', len: 11, base: 80, width: 6, color: 'beak', poseScale: -1 },
      { name: 'armUpperL', parent: 'chest', len: 17, base: 205, width: 6, color: 'wing', poseScale: -1 },
      { name: 'armLowerL', parent: 'armUpperL', len: 15, base: 20, width: 5, color: 'wing', poseScale: -1 },
      { name: 'armUpperR', parent: 'chest', len: 17, base: 158, width: 6, color: 'wing', poseScale: -1 },
      { name: 'armLowerR', parent: 'armUpperR', len: 15, base: -10, width: 5, color: 'wing', poseScale: -1 },
      { name: 'weapon', parent: 'armLowerR', len: 30, base: -80, width: 4, color: 'metal', shape: 'weapon', poseScale: -1 },
      { name: 'thighL', parent: 'pelvis', len: 18, base: 184, width: 7, color: 'body', poseScale: -1 },
      { name: 'shinL', parent: 'thighL', len: 17, base: 0, width: 6, color: 'beak', poseScale: -1 },
      { name: 'footL', parent: 'shinL', len: 10, base: 90, width: 6, color: 'beak', poseScale: -1 },
      { name: 'thighR', parent: 'pelvis', len: 18, base: 176, width: 7, color: 'body', poseScale: -1 },
      { name: 'shinR', parent: 'thighR', len: 17, base: 0, width: 6, color: 'beak', poseScale: -1 },
      { name: 'footR', parent: 'shinR', len: 10, base: 90, width: 6, color: 'beak', poseScale: -1 },
    ],
  },
  dragon: {
    name: 'dragon',
    height: 150,
    root: { x: 0, y: 96 },
    weaponStyle: 'none',
    bones: [
      { name: 'pelvis', parent: null, len: 0, base: 0, width: 22, color: 'bone', poseScale: 1 },
      { name: 'torso', parent: 'pelvis', len: 40, base: 0, width: 26, color: 'bone', shape: 'body', poseScale: 1 },
      { name: 'chest', parent: 'torso', len: 22, base: 0, width: 24, color: 'bone', shape: 'body', poseScale: 1 },
      { name: 'neck', parent: 'chest', len: 26, base: 12, width: 14, color: 'bone', poseScale: 1 },
      { name: 'head', parent: 'neck', len: 24, base: 6, width: 13, color: 'skull', shape: 'head', poseScale: 1 },
      { name: 'jaw', parent: 'head', len: 24, base: 46, width: 9, color: 'bone', taper: 0.4, poseScale: -1 },
      { name: 'hornA', parent: 'head', len: 26, base: -40, width: 6, color: 'bone', taper: 0.15, poseScale: 1 },
      { name: 'hornB', parent: 'head', len: 18, base: -14, width: 5, color: 'bone', taper: 0.15, poseScale: 1 },
      { name: 'rib1', parent: 'chest', len: 22, base: 235, width: 4, color: 'skull', taper: 0.3, poseScale: 1 },
      { name: 'rib2', parent: 'chest', len: 24, base: 275, width: 4, color: 'skull', taper: 0.3, poseScale: 1 },
      { name: 'rib3', parent: 'torso', len: 20, base: 250, width: 4, color: 'skull', taper: 0.3, poseScale: 1 },
      { name: 'wingL', parent: 'chest', len: 54, base: 214, width: 11, color: 'wing', shape: 'wing', poseScale: -1 },
      { name: 'wingL2', parent: 'wingL', len: 46, base: 34, width: 7, color: 'wing', shape: 'wing', poseScale: -1 },
      { name: 'wingLa', parent: 'wingL', len: 38, base: -26, width: 6, color: 'wing', shape: 'wing', poseScale: -1 },
      { name: 'wingR', parent: 'chest', len: 54, base: 146, width: 11, color: 'wing', shape: 'wing', poseScale: -1 },
      { name: 'wingR2', parent: 'wingR', len: 46, base: -34, width: 7, color: 'wing', shape: 'wing', poseScale: -1 },
      { name: 'armUpperR', parent: 'chest', len: 30, base: 160, width: 11, color: 'bone', poseScale: -1 },
      { name: 'armLowerR', parent: 'armUpperR', len: 24, base: 22, width: 9, color: 'bone', poseScale: -1 },
      { name: 'thighL', parent: 'pelvis', len: 30, base: 186, width: 13, color: 'bone', poseScale: -1 },
      { name: 'shinL', parent: 'thighL', len: 26, base: 0, width: 10, color: 'bone', poseScale: -1 },
      { name: 'footL', parent: 'shinL', len: 20, base: 84, width: 9, color: 'bone', taper: 0.4, poseScale: -1 },
      { name: 'thighR', parent: 'pelvis', len: 30, base: 174, width: 13, color: 'bone', poseScale: -1 },
      { name: 'shinR', parent: 'thighR', len: 26, base: 0, width: 10, color: 'bone', poseScale: -1 },
      { name: 'footR', parent: 'shinR', len: 20, base: 84, width: 9, color: 'bone', taper: 0.4, poseScale: -1 },
      { name: 'tail1', parent: 'pelvis', len: 32, base: 196, width: 12, color: 'bone', poseScale: 1 },
      { name: 'tail2', parent: 'tail1', len: 28, base: 14, width: 8, color: 'bone', poseScale: 1 },
      { name: 'tail3', parent: 'tail2', len: 24, base: 14, width: 5, color: 'bone', taper: 0.3, poseScale: 1 },
    ],
  },
};

/* ------------------------------------------------------------------ */
/* Clips                                                              */
/* ------------------------------------------------------------------ */

const k = (t: number, pose: Pose, root?: ClipKey['root']): ClipKey => ({ t, pose, root });

const humanoidClips: Record<string, Clip> = {
  idle: {
    frames: 70,
    loop: true,
    keys: [
      k(0, { torso: -2, chest: 1, head: -1, armUpperL: 8, armLowerL: 10, armUpperR: -6, armLowerR: -8, weapon: -18 }),
      k(0.5, { torso: 2, chest: -1, head: 2, armUpperL: 12, armLowerL: 6, armUpperR: -2, armLowerR: -4, weapon: -14, thighL: -3, thighR: 3 }, { y: -1.5 }),
      k(1, { torso: -2, chest: 1, head: -1, armUpperL: 8, armLowerL: 10, armUpperR: -6, armLowerR: -8, weapon: -18 }),
    ],
  },
  walk: {
    frames: 34,
    loop: true,
    keys: [
      k(0, { thighL: -22, shinL: 6, thighR: 20, shinR: -8, armUpperL: -16, armUpperR: 14, torso: 3, weapon: -12 }),
      k(0.5, { thighL: 20, shinL: -8, thighR: -22, shinR: 6, armUpperL: 14, armUpperR: -16, torso: -3, weapon: -16 }, { y: -1 }),
      k(1, { thighL: -22, shinL: 6, thighR: 20, shinR: -8, armUpperL: -16, armUpperR: 14, torso: 3, weapon: -12 }),
    ],
  },
  run: {
    frames: 26,
    loop: true,
    keys: [
      k(0, { thighL: -42, shinL: 18, thighR: 36, shinR: -30, armUpperL: -34, armLowerL: 30, armUpperR: 30, armLowerR: 24, torso: 10, head: -8, weapon: -30 }),
      k(0.5, { thighL: 34, shinL: -26, thighR: -40, shinR: 16, armUpperL: 30, armLowerL: 24, armUpperR: -34, armLowerR: 30, torso: 12, head: -6, weapon: -26 }, { y: -3 }),
      k(1, { thighL: -42, shinL: 18, thighR: 36, shinR: -30, armUpperL: -34, armLowerL: 30, armUpperR: 30, armLowerR: 24, torso: 10, head: -8, weapon: -30 }),
    ],
  },
  dash: {
    frames: 18,
    loop: false,
    keys: [
      k(0, { torso: 22, head: -14, thighL: -52, shinL: 26, thighR: 40, shinR: -34, armUpperL: -46, armUpperR: 42, weapon: -40 }),
      k(0.6, { torso: 26, head: -16, thighL: 30, shinL: -24, thighR: -48, shinR: 22, armUpperL: 38, armUpperR: -44, weapon: -46 }, { y: -4 }),
      k(1, { torso: 20, head: -12, thighL: -40, shinL: 18, thighR: 34, shinR: -26, armUpperL: -30, armUpperR: 30, weapon: -36 }),
    ],
  },
  jump: {
    frames: 24,
    loop: false,
    keys: [
      k(0, { thighL: -30, shinL: 40, thighR: -26, shinR: 36, armUpperL: -50, armUpperR: -46, torso: 6 }),
      k(0.5, { thighL: -14, shinL: 26, thighR: -10, shinR: 22, armUpperL: -70, armUpperR: -66, torso: -4 }),
      k(1, { thighL: 6, shinL: 14, thighR: 10, shinR: 12, armUpperL: -40, armUpperR: -36, torso: 0 }),
    ],
  },
  fall: {
    frames: 20,
    loop: true,
    keys: [
      k(0, { thighL: -18, shinL: 24, thighR: 12, shinR: 18, armUpperL: -60, armLowerL: 20, armUpperR: -56, armLowerR: 18, torso: 4 }),
      k(0.5, { thighL: -10, shinL: 18, thighR: 18, shinR: 12, armUpperL: -52, armLowerL: 26, armUpperR: -62, armLowerR: 14, torso: 8 }),
      k(1, { thighL: -18, shinL: 24, thighR: 12, shinR: 18, armUpperL: -60, armLowerL: 20, armUpperR: -56, armLowerR: 18, torso: 4 }),
    ],
  },
  land: {
    frames: 9,
    loop: false,
    keys: [
      k(0, { thighL: -46, shinL: 52, thighR: 34, shinR: -40, torso: 16, head: -8 }, { y: 6 }),
      k(0.6, { thighL: -22, shinL: 24, thighR: 16, shinR: -18, torso: 8 }, { y: 2 }),
      k(1, { thighL: -4, shinL: 4, thighR: 2, shinR: -2, torso: 2 }),
    ],
  },
  attack1: {
    frames: 22,
    loop: false,
    keys: [
      k(0, { torso: -8, armUpperR: -70, armLowerR: -30, weapon: -60, armUpperL: 24 }),
      k(0.35, { torso: 14, armUpperR: 40, armLowerR: 20, weapon: 30, armUpperL: -12, head: 6 }, { x: 3 }),
      k(0.7, { torso: 6, armUpperR: 10, armLowerR: 10, weapon: 0, armUpperL: 4 }),
      k(1, { torso: 0, armUpperR: -20, armLowerR: -10, weapon: -20 }),
    ],
  },
  attack2: {
    frames: 24,
    loop: false,
    keys: [
      k(0, { torso: 12, armUpperR: 50, armLowerR: 40, weapon: 70 }),
      k(0.4, { torso: -10, armUpperR: -60, armLowerR: -40, weapon: -70, head: -8 }, { x: 2 }),
      k(1, { torso: 0, armUpperR: -20, armLowerR: -14, weapon: -24 }),
    ],
  },
  attack3: {
    frames: 30,
    loop: false,
    keys: [
      k(0, { torso: -16, armUpperR: -100, armLowerR: -30, weapon: -90, thighL: -14, thighR: 10 }),
      k(0.3, { torso: 8, armUpperR: -140, armLowerR: -20, weapon: -110, thighL: -30, shinL: 30 }, { x: 4 }),
      k(0.55, { torso: 26, armUpperR: 60, armLowerR: 30, weapon: 80, legL: 0, thighL: 20, shinL: -20 }),
      k(1, { torso: 4, armUpperR: 10, armLowerR: 0, weapon: 10 }),
    ],
  },
  attack4: {
    frames: 38,
    loop: false,
    keys: [
      k(0, { torso: -20, armUpperR: -120, armLowerR: -40, weapon: -100 }),
      k(0.25, { torso: 10, armUpperR: 80, armLowerR: 20, weapon: 100 }, { x: 6 }),
      k(0.5, { torso: -6, armUpperR: -60, armLowerR: -30, weapon: -80 }),
      k(0.75, { torso: 24, armUpperR: 90, armLowerR: 40, weapon: 120, thighL: -18 }, { x: 8 }),
      k(1, { torso: 8, armUpperR: 20, armLowerR: 10, weapon: 20 }),
    ],
  },
  dashattack: {
    frames: 30,
    loop: false,
    keys: [
      k(0, { torso: 20, armUpperR: -30, armLowerR: 10, weapon: -20, thighL: -40, thighR: 30 }),
      k(0.4, { torso: 28, armUpperR: 70, armLowerR: 30, weapon: 100, thighL: 30, thighR: -20 }, { x: 6 }),
      k(1, { torso: 8, armUpperR: 10, weapon: 0 }),
    ],
  },
  airattack: {
    frames: 28,
    loop: false,
    keys: [
      k(0, { torso: -6, armUpperR: -110, armLowerR: -30, weapon: -90, thighL: -26, shinL: 30, thighR: 20, shinR: -18 }),
      k(0.45, { torso: 22, armUpperR: 80, armLowerR: 20, weapon: 100, thighL: 10, shinL: 10 }, { y: -4 }),
      k(1, { torso: 6, armUpperR: 0, weapon: 0 }),
    ],
  },
  magic1: {
    frames: 32,
    loop: false,
    keys: [
      k(0, { torso: -8, armUpperR: -80, armLowerR: -20, weapon: -60, armUpperL: -40 }),
      k(0.4, { torso: 6, armUpperR: 60, armLowerR: 40, weapon: 60, armUpperL: -60 }, { x: 2 }),
      k(1, { torso: 0, armUpperR: -10, weapon: -10 }),
    ],
  },
  dashmagic: {
    frames: 34,
    loop: false,
    keys: [
      k(0, { torso: 24, armUpperR: -40, weapon: -30, thighL: -44, thighR: 34 }),
      k(0.5, { torso: 30, armUpperR: 70, armLowerR: 30, weapon: 90 }, { x: 5 }),
      k(1, { torso: 10, armUpperR: 10, weapon: 0 }),
    ],
  },
  skill1: {
    frames: 62,
    loop: false,
    keys: [
      k(0, { torso: -14, armUpperR: -110, armLowerR: -30, weapon: -100, head: -6 }),
      k(0.25, { torso: 18, armUpperR: 80, armLowerR: 40, weapon: 110, thighL: -20 }, { x: 6 }),
      k(0.5, { torso: -18, armUpperR: -140, armLowerR: -40, weapon: -130 }, { y: -6 }),
      k(0.72, { torso: 30, armUpperR: 100, armLowerR: 40, weapon: 130 }, { x: 8 }),
      k(1, { torso: 6, armUpperR: 10, weapon: 10 }),
    ],
  },
  skill2: {
    frames: 74,
    loop: false,
    keys: [
      k(0, { torso: -26, armUpperR: -150, armLowerR: -50, weapon: -140, thighL: -30, thighR: 24, head: -10 }),
      k(0.35, { torso: -30, armUpperR: -160, armLowerR: -60, weapon: -150, armUpperL: -80 }, { y: -8 }),
      k(0.55, { torso: 34, armUpperR: 110, armLowerR: 40, weapon: 150 }, { x: 10 }),
      k(1, { torso: 10, armUpperR: 20, weapon: 20 }),
    ],
  },
  skill3: {
    frames: 92,
    loop: false,
    keys: [
      k(0, { torso: -20, armUpperR: -130, armLowerR: -50, weapon: -120, armUpperL: -100 }),
      k(0.3, { torso: -24, armUpperR: -160, armLowerR: -70, weapon: -150, armUpperL: -120 }, { y: -10 }),
      k(0.55, { torso: 20, armUpperR: 90, armLowerR: 40, weapon: 120 }, { x: 6 }),
      k(0.8, { torso: 4, armUpperR: -20, weapon: -30 }),
      k(1, { torso: 0, armUpperR: -10, weapon: -14 }),
    ],
  },
  hit: {
    frames: 15,
    loop: false,
    keys: [
      k(0, { torso: -22, head: -14, armUpperL: -40, armUpperR: -30, thighL: 20, thighR: -14 }, { x: -4 }),
      k(0.5, { torso: -10, head: -6, armUpperL: -20, armUpperR: -14 }, { x: -2 }),
      k(1, { torso: 0 }),
    ],
  },
  airhit: {
    frames: 26,
    loop: true,
    keys: [
      k(0, { torso: -30, head: -18, armUpperL: -70, armUpperR: -60, thighL: 30, shinL: 20, thighR: -20 }),
      k(0.5, { torso: -20, head: -10, armUpperL: -50, armUpperR: -80, thighL: 12, thighR: -30 }),
      k(1, { torso: -30, head: -18, armUpperL: -70, armUpperR: -60, thighL: 30, shinL: 20, thighR: -20 }),
    ],
  },
  down: {
    frames: 44,
    loop: false,
    keys: [
      k(0, { torso: -84, head: 20, armUpperL: -60, armUpperR: -70, thighL: 70, thighR: 60, shinL: -20 }),
      k(0.7, { torso: -86, head: 24, armUpperL: -50, armUpperR: -60, thighL: 76, thighR: 66 }),
      k(1, { torso: -60, head: 10, armUpperL: -30, armUpperR: -40, thighL: 60, thighR: 50 }),
    ],
  },
  getup: {
    frames: 26,
    loop: false,
    keys: [
      k(0, { torso: -60, head: 10, thighL: 60, thighR: 50 }),
      k(0.6, { torso: -20, thighL: 20, thighR: 16 }, { y: 4 }),
      k(1, { torso: 0 }),
    ],
  },
  dead: {
    frames: 120,
    loop: true,
    keys: [
      k(0, { torso: -88, head: 30, armUpperL: -100, armUpperR: -90, thighL: 80, thighR: 70, shinL: -30 }),
      k(1, { torso: -90, head: 32, armUpperL: -104, armUpperR: -94, thighL: 82, thighR: 72, shinL: -32 }),
    ],
  },
  spawn: {
    frames: 26,
    loop: false,
    keys: [
      k(0, { torso: 0 }, { y: -30 }),
      k(0.6, { torso: 0 }, { y: 4 }),
      k(1, { torso: 0 }),
    ],
  },
  victory: {
    frames: 60,
    loop: true,
    keys: [
      k(0, { torso: -4, armUpperR: -120, armLowerR: -40, weapon: -110, head: -8 }),
      k(0.5, { torso: -2, armUpperR: -124, armLowerR: -44, weapon: -114, head: -6 }, { y: -2 }),
      k(1, { torso: -4, armUpperR: -120, armLowerR: -40, weapon: -110, head: -8 }),
    ],
  },
};

// `jumpfall` is the airborne hold motion; it shares the `fall` clip.
humanoidClips.jumpfall = humanoidClips.fall;

const benderClips: Record<string, Clip> = {
  idle: {
    frames: 60,
    loop: true,
    keys: [
      k(0, { torso: -3, head: 4, jaw: 8, armUpperL: 16, armUpperR: -14 }),
      k(0.5, { torso: 3, head: -2, jaw: 18, armUpperL: 22, armUpperR: -8 }, { y: -2 }),
      k(1, { torso: -3, head: 4, jaw: 8, armUpperL: 16, armUpperR: -14 }),
    ],
  },
  walk: {
    frames: 30,
    loop: true,
    keys: [
      k(0, { thighL: -18, thighR: 16, torso: 4, jaw: 14 }),
      k(0.5, { thighL: 16, thighR: -18, torso: -2, jaw: 6 }, { y: -1 }),
      k(1, { thighL: -18, thighR: 16, torso: 4, jaw: 14 }),
    ],
  },
  run: {
    frames: 22,
    loop: true,
    keys: [
      k(0, { thighL: -30, thighR: 26, torso: 12, jaw: 20, armUpperL: 30, armUpperR: -26 }),
      k(0.5, { thighL: 26, thighR: -30, torso: 8, jaw: 14, armUpperL: 20, armUpperR: -18 }, { y: -3 }),
      k(1, { thighL: -30, thighR: 26, torso: 12, jaw: 20, armUpperL: 30, armUpperR: -26 }),
    ],
  },
  attack: {
    frames: 34,
    loop: false,
    keys: [
      k(0, { torso: -16, jaw: 4, head: -8 }, { y: 2 }),
      k(0.35, { torso: 20, jaw: 34, head: 10, armUpperL: 50, armUpperR: -40 }, { x: 8 }),
      k(1, { torso: 0, jaw: 10 }),
    ],
  },
  hit: {
    frames: 13,
    loop: false,
    keys: [
      k(0, { torso: -24, head: -14, jaw: 24 }, { x: -5 }),
      k(1, { torso: 0, jaw: 8 }),
    ],
  },
  airhit: {
    frames: 24,
    loop: true,
    keys: [
      k(0, { torso: -40, head: -20, jaw: 30, armUpperL: -60, armUpperR: -50 }),
      k(1, { torso: -44, head: -24, jaw: 34, armUpperL: -70, armUpperR: -60 }),
    ],
  },
  down: {
    frames: 40,
    loop: false,
    keys: [
      k(0, { torso: -80, head: 20, jaw: 10 }),
      k(1, { torso: -84, head: 24, jaw: 4 }),
    ],
  },
  getup: {
    frames: 22,
    loop: false,
    keys: [
      k(0, { torso: -60 }),
      k(1, { torso: 0 }),
    ],
  },
  dead: {
    frames: 90,
    loop: true,
    keys: [
      k(0, { torso: -86, head: 20, jaw: 4, armUpperL: -80, armUpperR: -70 }),
      k(1, { torso: -88, head: 22, jaw: 0, armUpperL: -84, armUpperR: -74 }),
    ],
  },
  spawn: {
    frames: 26,
    loop: false,
    keys: [k(0, { torso: 0 }, { y: -26 }), k(1, { torso: 0 })],
  },
  victory: { frames: 60, loop: true, keys: [k(0, { jaw: 20 }), k(1, { jaw: 8 })] },
};

const dragonClips: Record<string, Clip> = {
  idle: {
    frames: 80,
    loop: true,
    keys: [
      k(0, { torso: -4, chest: 4, head: 6, jaw: 6, wingL: 10, wingR: -8, tail1: 6, tail2: 4 }),
      k(0.5, { torso: 2, chest: -2, head: -4, jaw: 14, wingL: -14, wingR: 16, tail1: -8, tail2: -6 }, { y: -3 }),
      k(1, { torso: -4, chest: 4, head: 6, jaw: 6, wingL: 10, wingR: -8, tail1: 6, tail2: 4 }),
    ],
  },
  walk: {
    frames: 40,
    loop: true,
    keys: [
      k(0, { thighL: -16, thighR: 14, head: 8, tail1: 8 }),
      k(0.5, { thighL: 14, thighR: -16, head: 2, tail1: -6 }, { y: -2 }),
      k(1, { thighL: -16, thighR: 14, head: 8, tail1: 8 }),
    ],
  },
  run: { frames: 40, loop: true, keys: [k(0, { thighL: -16, thighR: 14 }), k(1, { thighL: 14, thighR: -16 })] },
  attack: {
    frames: 52,
    loop: false,
    keys: [
      k(0, { torso: -18, head: -16, jaw: 4, armUpperR: -30 }),
      k(0.35, { torso: 10, head: 20, jaw: 40, armUpperR: 40 }, { x: 12 }),
      k(0.6, { torso: 6, head: 10, jaw: 20 }),
      k(1, { torso: 0, head: 4, jaw: 8 }),
    ],
  },
  magic: {
    frames: 64,
    loop: false,
    keys: [
      k(0, { torso: -14, head: -20, jaw: 40, wingL: 30, wingR: -28 }),
      k(0.4, { torso: -20, head: -24, jaw: 50, wingL: 50, wingR: -46 }, { y: -6 }),
      k(0.55, { torso: 12, head: 18, jaw: 30, wingL: -20, wingR: 20 }),
      k(1, { torso: 0, head: 4, jaw: 8 }),
    ],
  },
  hit: { frames: 16, loop: false, keys: [k(0, { torso: -16, head: -14, jaw: 30 }), k(1, { torso: 0, jaw: 8 })] },
  airhit: { frames: 20, loop: true, keys: [k(0, { torso: -20, head: -10 }), k(1, { torso: -24, head: -14 })] },
  down: { frames: 40, loop: false, keys: [k(0, { torso: -70, head: 10 }), k(1, { torso: -76, head: 14 })] },
  getup: { frames: 24, loop: false, keys: [k(0, { torso: -40 }), k(1, { torso: 0 })] },
  dead: {
    frames: 120,
    loop: true,
    keys: [k(0, { torso: -80, head: 16, jaw: 4, wingL: -30, wingR: 30 }), k(1, { torso: -84, head: 20, jaw: 0 })],
  },
  spawn: { frames: 30, loop: false, keys: [k(0, { torso: 0 }, { y: -40 }), k(1, { torso: 0 })] },
  victory: { frames: 60, loop: true, keys: [k(0, { jaw: 20 }), k(1, { jaw: 6 })] },
};

const robinClips: Record<string, Clip> = {
  ...benderClips,
  attack: {
    frames: 40,
    loop: false,
    keys: [
      k(0, { torso: -10, armUpperR: -80, armLowerR: -20, armUpperL: -60 }),
      k(0.5, { torso: 8, armUpperR: -30, armLowerR: 20, armUpperL: 30 }, { x: 2 }),
      k(1, { torso: 0, armUpperR: -10 }),
    ],
  },
};

const projectileClips: Record<string, Clip> = {
  fly: { frames: 90, loop: true, keys: [k(0, { torso: 0 }), k(1, { torso: 360 })] },
  idle: { frames: 90, loop: true, keys: [k(0, { torso: 0 }), k(1, { torso: 360 })] },
  hit: { frames: 2, loop: false, keys: [k(0, { torso: 0 })] },
  dead: { frames: 2, loop: false, keys: [k(0, { torso: 0 })] },
};

export const CLIPS: Record<string, Record<string, Clip>> = {
  swordsman: humanoidClips,
  mage: humanoidClips,
  archer: humanoidClips,
  bender: benderClips,
  robin: robinClips,
  dragon: dragonClips,
  bolt: projectileClips,
  arrow: projectileClips,
};

/** Maps a unit motion name to the clip the renderer should play. */
export const clipNameFor = (motion: string): string => motion;

export interface SampledPose {
  pose: Pose;
  root: { x: number; y: number };
}

export function sampleClip(clip: Clip, progress: number): SampledPose {
  const p = clip.loop ? progress % 1 : Math.min(1, progress);
  const keys = clip.keys;
  if (keys.length === 1) return { pose: keys[0].pose, root: { x: keys[0].root?.x ?? 0, y: keys[0].root?.y ?? 0 } };
  let i = 0;
  while (i < keys.length - 2 && p > keys[i + 1].t) i++;
  const a = keys[i];
  const b = keys[Math.min(i + 1, keys.length - 1)];
  const span = Math.max(1e-6, b.t - a.t);
  const t = Math.max(0, Math.min(1, (p - a.t) / span));
  const pose: Pose = {};
  for (const key of Object.keys(a.pose)) {
    const av = a.pose[key] ?? 0;
    const bv = b.pose[key] ?? av;
    pose[key] = av + (bv - av) * t;
  }
  for (const key of Object.keys(b.pose)) {
    if (!(key in pose)) pose[key] = (b.pose[key] ?? 0) * t;
  }
  const rx = (a.root?.x ?? 0) + ((b.root?.x ?? 0) - (a.root?.x ?? 0)) * t;
  const ry = (a.root?.y ?? 0) + ((b.root?.y ?? 0) - (a.root?.y ?? 0)) * t;
  return { pose, root: { x: rx, y: ry } };
}
