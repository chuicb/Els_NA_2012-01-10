/**
 * Message payloads of the wire protocol.
 *
 * All payloads are JSON for readability; the server and client share these
 * types so a change on one side breaks the other at compile time.
 */
import type { Opcode } from "./packet.ts";

export interface HelloMessage {
  version: string;
  client: string;
}

export interface HelloAckMessage {
  version: string;
  serverTime: number;
}

export interface LoginMessage {
  account: string;
  password: string;
}

export type LoginResultKind = "ok" | "bad-credentials" | "banned" | "error";

export interface LoginResultMessage {
  result: LoginResultKind;
  accountId: number;
  message?: string;
}

export interface CharacterSummary {
  id: number;
  name: string;
  className: string;
  level: number;
  mapId: number;
}

export interface CharacterListMessage {
  characters: CharacterSummary[];
}

export interface SelectCharacterMessage {
  characterId: number;
}

export interface CreateCharacterMessage {
  name: string;
  /** the class of the character, e.g. `Swordman` */
  className: string;
}

export interface CharacterCreatedMessage {
  character: CharacterSummary;
}

export interface EnterStageMessage {
  mapId: number;
  /**
   * the script that carries the `INIT_PHYSIC` profile of the character,
   * e.g. `data036/Elsword_SwordMan.lua`
   */
  characterScript?: string;
  /**
   * the script that carries the line map of the stage,
   * e.g. `data040/Besma_Village_Linemap.lua`
   */
  lineMapScript?: string;
  difficulty?: number;
}

export interface StageEnteredMessage {
  mapId: number;
  /** the line-map script that was loaded for this stage */
  lineMapScript: string | null;
  /** the server tick the client should start from */
  tick: number;
}

/** A single input frame, mirroring the client's per-frame state machine. */
export interface InputMessage {
  tick: number;
  /** bit 0 left, bit 1 right, bit 2 up, bit 3 down, bit 4 attack, bit 5 jump */
  buttons: number;
  /** the horizontal axis value the client computed, -1 … 1 */
  axisX: number;
  /** the vertical axis value the client computed, -1 … 1 */
  axisY: number;
}

export interface UnitState {
  id: number;
  x: number;
  y: number;
  z: number;
  /** float slot 173 */
  speed: number;
  /** float slot 174 */
  verticalSpeed: number;
  /** the current animation state id */
  state: number;
  /** the animation frame */
  frame: number;
}

export interface StateSyncMessage {
  tick: number;
  units: UnitState[];
}

export interface ChatMessage {
  channel: "all" | "party" | "guild";
  text: string;
}

export interface ChatBroadcastMessage extends ChatMessage {
  from: string;
  at: number;
}

export interface LeaveStageMessage {
  reason: string;
}

export interface ErrorMessage {
  code: number;
  message: string;
}

export interface PingMessage {
  at: number;
}

export interface PongMessage {
  at: number;
}

/** Maps every opcode to its payload type. */
export interface MessageMap {
  [Opcode.Hello]: HelloMessage;
  [Opcode.HelloAck]: HelloAckMessage;
  [Opcode.Login]: LoginMessage;
  [Opcode.LoginResult]: LoginResultMessage;
  [Opcode.CharacterList]: CharacterListMessage;
  [Opcode.SelectCharacter]: SelectCharacterMessage;
  [Opcode.CreateCharacter]: CreateCharacterMessage;
  [Opcode.CharacterCreated]: CharacterCreatedMessage;
  [Opcode.EnterStage]: EnterStageMessage;
  [Opcode.StageEntered]: StageEnteredMessage;
  [Opcode.Input]: InputMessage;
  [Opcode.StateSync]: StateSyncMessage;
  [Opcode.Chat]: ChatMessage;
  [Opcode.ChatBroadcast]: ChatBroadcastMessage;
  [Opcode.LeaveStage]: LeaveStageMessage;
  [Opcode.Error]: ErrorMessage;
  [Opcode.Ping]: PingMessage;
  [Opcode.Pong]: PongMessage;
}
