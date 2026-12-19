/**
 * @elsword/server — the game server.
 *
 * The server is written as one flat module (`main.ts`); this index only
 * re-exports its public API so the package can be imported by name.
 */
export { startServer } from "./main.ts";
export type { ServerHandle, ServerOptions } from "./main.ts";
export { Store, hashPassword } from "./db.ts";
export type { AccountRow, CharacterRow, StageVisitRow } from "./db.ts";
export {
  StageRoom,
  TICK_MS,
  TICK_RATE,
  UnitAnimState,
  Button,
} from "./stage.ts";
export type { RoomOptions, RoomUnit } from "./stage.ts";
