/**
 * The client side of the wire protocol.
 *
 * The connection owns the WebSocket, the packet framing and the request /
 * response bookkeeping.  The game code above it only sees decoded messages.
 */
import {
  consumePacket,
  decodeHeader,
  encodePacket,
  Opcode,
  type CharacterCreatedMessage,
  type CharacterListMessage,
  type InputMessage,
  type LoginResultMessage,
  type StageEnteredMessage,
  type StateSyncMessage,
} from "@elsword/protocol";

export type ConnectionEvents = {
  /** the server accepted the credentials */
  login: (result: LoginResultMessage) => void;
  /** the server sent the character list */
  characters: (list: CharacterListMessage) => void;
  /** the server created the character */
  characterCreated: (created: CharacterCreatedMessage) => void;
  /** the stage was entered */
  stage: (entered: StageEnteredMessage) => void;
  /** a state snapshot arrived */
  state: (state: StateSyncMessage) => void;
  /** an error arrived */
  error: (code: number, message: string) => void;
  /** the socket closed */
  close: () => void;
};

export class Connection {
  private socket: WebSocket | null = null;
  private readonly handlers: { [K in keyof ConnectionEvents]: ConnectionEvents[K][] } = {
    login: [],
    characters: [],
    characterCreated: [],
    stage: [],
    state: [],
    error: [],
    close: [],
  };

  on<K extends keyof ConnectionEvents>(event: K, handler: ConnectionEvents[K]): void {
    this.handlers[event].push(handler);
  }

  private emit<K extends keyof ConnectionEvents>(
    event: K,
    ...args: Parameters<ConnectionEvents[K]>
  ): void {
    for (const handler of this.handlers[event]) {
      (handler as (...a: Parameters<ConnectionEvents[K]>) => void)(...args);
    }
  }

  /** Opens the socket and waits until it is connected. */
  connect(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      socket.binaryType = "arraybuffer";
      this.socket = socket;

      socket.addEventListener("open", () => resolve());
      socket.addEventListener("error", () => reject(new Error("socket error")));
      socket.addEventListener("close", () => this.emit("close"));
      socket.addEventListener("message", (event) => {
        const data = event.data;
        if (!(data instanceof ArrayBuffer)) return;
        this.handle(new Uint8Array(data) as Uint8Array<ArrayBuffer>);
      });
    });
  }

  private handle(buffer: Uint8Array): void {
    const payload = consumePacket(buffer);
    if (!payload) return;
    const decoded = decodeHeader(buffer);
    if (!decoded) return;

    const text = new TextDecoder().decode(payload);
    switch (decoded.header.opcode) {
      case Opcode.LoginResult: {
        this.emit("login", JSON.parse(text) as LoginResultMessage);
        break;
      }
      case Opcode.CharacterList: {
        this.emit("characters", JSON.parse(text) as CharacterListMessage);
        break;
      }
      case Opcode.CharacterCreated: {
        this.emit("characterCreated", JSON.parse(text) as CharacterCreatedMessage);
        break;
      }
      case Opcode.StageEntered: {
        this.emit("stage", JSON.parse(text) as StageEnteredMessage);
        break;
      }
      case Opcode.StateSync: {
        this.emit("state", JSON.parse(text) as StateSyncMessage);
        break;
      }
      case Opcode.Error: {
        const body = JSON.parse(text) as { code: number; message: string };
        this.emit("error", body.code, body.message);
        break;
      }
      default:
        break;
    }
  }

  private send(opcode: Opcode, body: unknown): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    const payload = new TextEncoder().encode(JSON.stringify(body));
    this.socket.send(encodePacket(opcode, payload) as Uint8Array<ArrayBuffer>);
  }

  login(account: string, password: string): void {
    this.send(Opcode.Login, { account, password });
  }

  selectCharacter(characterId: number): void {
    this.send(Opcode.SelectCharacter, { characterId });
  }

  createCharacter(name: string, className: string): void {
    this.send(Opcode.CreateCharacter, { name, className });
  }

  enterStage(
    mapId: number,
    options: { characterScript?: string; lineMapScript?: string } = {},
  ): void {
    this.send(Opcode.EnterStage, { mapId, ...options });
  }

  sendInput(input: InputMessage): void {
    this.send(Opcode.Input, input);
  }

  chat(channel: "all" | "party" | "guild", text: string): void {
    this.send(Opcode.Chat, { channel, text });
  }

  close(): void {
    this.socket?.close();
    this.socket = null;
  }
}
