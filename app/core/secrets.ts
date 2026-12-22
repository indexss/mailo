// Passwords and API keys live in the system's keychain. Only a server, which has none, keeps them in a file nobody else may read.
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { LOCKED } from "./types";
import { MailError } from "./wire";

export type Secrets = { get(name: string): Promise<string | null>; set(name: string, value: string): Promise<void>; delete(name: string): Promise<unknown> };
const NAME = "passwords";
const LATER = 10 * 60_000;

/** The entries of one service in the keychain. */
export function entries(service: string): Secrets {
  return {
    async get(name) {
      const value = await Bun.secrets.get({ service, name });
      // An entry that is there but was not handed over must never pass for one that is missing: it would be written over. Asking whether it exists shows no dialog.
      if (value === null && process.platform === "darwin" && (await Bun.spawn(["/usr/bin/security", "find-generic-password", "-s", service, "-a", name], { stdout: "ignore", stderr: "ignore" }).exited) !== 44) throw new Error("The keychain did not hand over the entry");
      return value;
    },
    set: (name, value) => Bun.secrets.set({ service, name, value }),
    delete: (name) => Bun.secrets.delete({ service, name }),
  };
}

/**
 * Keeps everything in one entry and reads it once. macOS asks the person for every entry, and for every reading of it, whenever
 * the program is new to it. What earlier versions kept in entries of their own moves over when it is first needed.
 */
export function vault(keychain: Secrets): Secrets {
  let kept: Promise<Record<string, string>> | null = null;
  const absent = new Set<string>();
  /** Read from an entry of its own that would not move: not read again until the next start. */
  const held = new Map<string, string>();
  const refused = new Map<string, number>();
  let line: Promise<unknown> = Promise.resolve();
  /** One thing at a time: one dialog, and no two writers. */
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => { const r = line.then(work, work); line = r.catch(() => {}); return r; };
  /** After a no the person is left in peace for a while. */
  async function read(name: string): Promise<string | null> {
    if (Date.now() < (refused.get(name) ?? 0)) throw locked();
    try { return await keychain.get(name); } catch { refused.set(name, Date.now() + LATER); throw locked(); }
  }
  const locked = () => new MailError(LOCKED, "locked");
  async function all(): Promise<Record<string, string>> {
    kept ??= read(NAME).then((v) => (v ? JSON.parse(v) : {}));
    try { return await kept; } catch (e) { kept = null; throw e; }
  }
  /** Nothing counts as kept before the keychain has given it back. */
  async function write(next: Record<string, string>) {
    const text = JSON.stringify(next);
    await keychain.set(NAME, text);
    if ((await keychain.get(NAME)) !== text) throw new Error("The keychain did not keep the passwords");
    kept = Promise.resolve(next);
  }
  return {
    get: (name) => inTurn(async () => {
      const now = await all();
      if (Object.hasOwn(now, name)) return now[name];
      if (absent.has(name)) return null;
      if (held.has(name)) return held.get(name)!;
      const old = await read(name);
      if (old === null) { absent.add(name); return null; }
      // If the move fails the old entry stays, and serves.
      try { await write({ ...now, [name]: old }); await keychain.delete(name); } catch { held.set(name, old); }
      return old;
    }),
    set: (name, value) => inTurn(async () => {
      await write({ ...(await all()), [name]: value });
      absent.delete(name);
      held.delete(name);
      await keychain.delete(name).catch(() => {});
    }),
    delete: (name) => inTurn(async () => {
      const { [name]: gone, ...rest } = await all();
      if (gone !== undefined) await write(rest);
      held.delete(name);
      await keychain.delete(name).catch(() => {});
    }),
  };
}

const own = entries("app.mailo.desktop");
// macOS asks for each entry, and a locked keyring on Linux for each reading; Windows has a limit on how long one may be.
export const keychain: Secrets = process.platform === "win32" ? own : vault(own);

export function memory(): Secrets {
  const m = new Map<string, string>();
  return { get: async (n) => m.get(n) ?? null, set: async (n, v) => void m.set(n, v), delete: async (n) => m.delete(n) };
}

/** A file only its owner may read. One that cannot be read is never written over. */
export function filed(path: string): Secrets {
  let kept: Record<string, string> | null = null;
  const all = () => (kept ??= existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) as Record<string, string> : {});
  const write = (next: Record<string, string>) => {
    writeFileSync(`${path}.new`, JSON.stringify(next), { mode: 0o600 });
    chmodSync(`${path}.new`, 0o600);
    renameSync(`${path}.new`, path);
    kept = next;
  };
  return {
    get: async (n) => (Object.hasOwn(all(), n) ? all()[n] : null),
    set: async (n, v) => write({ ...all(), [n]: v }),
    delete: async (n) => { const { [n]: gone, ...rest } = all(); if (gone !== undefined) write(rest); },
  };
}
