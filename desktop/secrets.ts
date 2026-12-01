import { app, safeStorage } from "electron";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import type { ServerMessage } from "./bridge";
import { writeAtomic } from "./atomic";

/**
 * A secret on disk and in the local server: the GitHub token, the AI key and
 * Ramble's transcription key each had their own copy of this — the same
 * encrypted file, the same status, the same "hand it over and wait for the
 * ack" handshake. The handshake survives a slow server and gives up after
 * 10 s rather than hanging the page.
 */
export type SecretKind = {
  /** The file under `userData`, e.g. "github-token.bin". */
  file: string;
  /** The IPC message type: the server answers with `${type}-ack`. */
  type: "token" | "ai-key" | "transcribe-key";
  /** The message's field for the secret. */
  field: "token" | "key";
  /** What the log calls it, e.g. "GitHub token". */
  label: string;
};

/** The little of the server process this needs: one message out. */
type Sink = { send(msg: ServerMessage): void };

export type SecretStore = {
  file: () => string;
  status: () => { stored: boolean; encryptionAvailable: boolean };
  read: () => string | null;
  write: (value: string) => void;
  clear: () => void;
  /** Hand the secret (or its removal) to the server and wait until it holds it. */
  send: (s: Sink, value: string | null, extra?: Record<string, unknown>) => Promise<void>;
  /** The server's `${type}-ack`: let `send` resolve. */
  ack: (id: number) => void;
};

export function secretStore(kind: SecretKind, log: (msg: string) => void = () => {}): SecretStore {
  const file = () => path.join(app.getPath("userData"), kind.file);

  const status = () => ({ stored: existsSync(file()), encryptionAvailable: safeStorage.isEncryptionAvailable() });

  const read = (): string | null => {
    if (!existsSync(file()) || !safeStorage.isEncryptionAvailable()) return null;
    try {
      return safeStorage.decryptString(readFileSync(file()));
    } catch {
      log(`the stored ${kind.label} could not be decrypted`);
      return null;
    }
  };

  const write = (value: string) => writeAtomic(file(), safeStorage.encryptString(value));
  const clear = () => rmSync(file(), { force: true });

  let messageId = 0;
  const acks = new Map<number, () => void>();

  const send = (s: Sink, value: string | null, extra: Record<string, unknown> = {}): Promise<void> => {
    const id = ++messageId;
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        acks.delete(id);
        reject(new Error(`The local server did not take the ${kind.label}.`));
      }, 10_000);
      acks.set(id, () => {
        clearTimeout(timer);
        resolve();
      });
      s.send({ type: kind.type, [kind.field]: value, id, ...extra } as unknown as ServerMessage);
    });
  };

  const ack = (id: number) => {
    acks.get(id)?.();
    acks.delete(id);
  };

  return { file, status, read, write, clear, send, ack };
}
