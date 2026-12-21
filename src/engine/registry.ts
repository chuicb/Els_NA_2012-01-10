/** Data-driven unit and stage definitions (the content that the retail client
 * loads from `.kom` archives at boot). */
import type { MotionTable } from './motion.ts';
import type { Stats, UnitKind, Team } from './unit.ts';

export interface ArchetypeDef {
  id: string;
  name: string;
  kind: UnitKind;
  team: Team;
  motions: MotionTable;
  stats: Stats;
  scale?: number;
  /** Renderer key: which rig to draw. */
  rig: string;
  /** Palette overrides understood by the renderer. */
  palette?: Record<string, string>;
  /** MP cost of skills 1..3, and cooldown in frames. */
  skills?: { motion: string; cost: number; cooldown: number; label: string }[];
  /** Ranged attack descriptor (magic attack that spawns a projectile). */
  projectile?: { archetype: string; at: [number, number] };
  /** AI tuning. */
  ai?: {
    aggression: number;
    attackRange: number;
    preferredDepth: number;
    ranged?: boolean;
    /** Frames between attacks. */
    cooldown: number;
  };
  /** Bosses show a dedicated HUD bar. */
  boss?: boolean;
}

export type Registry = Record<string, ArchetypeDef>;

export interface SpawnDef {
  archetype: string;
  count: number;
  /** Horizontal anchor of the spawn group inside the room. */
  x: number;
  depth?: number;
  spread?: number;
  hpScale?: number;
  delay?: number;
}

export interface WaveDef {
  spawns: SpawnDef[];
  /** Shown as a call-out when the wave starts. */
  banner?: string;
}

export interface PlatformDef {
  x1: number;
  x2: number;
  z: number;
}

export interface RoomDef {
  name: string;
  bounds: { x1: number; x2: number };
  depthRange: [number, number];
  platforms?: PlatformDef[];
  waves: WaveDef[];
  /** Show an exit gate when the room is cleared. */
  gate?: boolean;
}

export interface StageDef {
  id: string;
  name: string;
  dungeon: string;
  rooms: RoomDef[];
}

export const DEFAULT_STATS: Stats = {
  maxHp: 500,
  maxMp: 300,
  atk: 100,
  def: 20,
  speed: 4.6,
  jump: 13.5,
  weight: 1,
  crit: 6,
  mpPerHit: 3,
};
