import { locale, openUrl, signal, Storage } from "nsh";
import process from "process";
import type { Api, Event } from "./core/types";
import config from "./nsh.json";

/** Whether the sample mailbox is open instead of the user's own; its value says how often the sample mail repeats. */
export const sample = signal<string | null>(await Storage.getItem("demo"));

export class CoreError extends Error {
  constructor(message: string, readonly kind: string | null) { super(message); }
}
type Child = ReturnType<typeof process.spawn>;
let child: Child | null = null;
let last = 0;
const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
const listeners = new Set<(e: Event | { event: "stopped" }) => void>();

export const onCore = (f: (e: Event | { event: "stopped" }) => void) => void listeners.add(f);

/** Starts the program that talks to the mail servers. Everything that needs the network happens there. */
export function start() {
  const old = child;
  child = null;
  for (const w of waiting.values()) w.reject(new CoreError("Another mailbox was opened", "stopped"));
  waiting.clear();
  old?.end();
  let mine: Child;
  // Without it the window opens all the same and says what is missing.
  try { mine = process.spawn(config.capabilities.process.execute[0], [`--lang=${locale().startsWith("zh") ? "zh" : "en"}`, ...(sample() ? [`--demo=${sample()}`] : [])], { stdin: "pipe", lines: true }); }
  catch { setTimeout(() => { for (const f of listeners) f({ event: "stopped" }); }, 0); return; }
  child = mine;
  mine.on("stdout", (line: string) => {
    if (child !== mine) return;
    const m = JSON.parse(line);
    if (m.event) { for (const f of listeners) f(m); return; }
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error) w?.reject(new CoreError(m.error.message, m.error.kind));
    else w?.resolve(m.result);
  });
  mine.on("exit", () => {
    if (child !== mine) return;
    child = null;
    for (const w of waiting.values()) w.reject(new CoreError("mailo-core stopped", "stopped"));
    waiting.clear();
    for (const f of listeners) f({ event: "stopped" });
  });
}

export function ask<K extends keyof Api>(method: K, params: Parameters<Api[K]>[0]): Promise<ReturnType<Api[K]>> {
  return new Promise((resolve, reject) => {
    if (!child) return reject(new CoreError("mailo-core stopped", "stopped"));
    const id = ++last;
    waiting.set(id, { resolve, reject });
    child.write(`${JSON.stringify({ id, method, params })}\n`);
  });
}

let leave: (() => void) | null = null;
export const cancelSignIn = () => leave?.();
/** Signs in on Microsoft's page in the browser and adds that mailbox. A program of its own waits for the browser, for it comes back to this computer even when the mail is kept elsewhere. */
export async function signInMicrosoft(name: string, lang: string) {
  leave?.();
  const programs = config.capabilities.process.execute;
  const who = await new Promise<{ email: string; name: string; user: string; personal: boolean; refresh: string }>((resolve, reject) => {
    const lost = () => reject(new CoreError("mailo-core stopped", "stopped"));
    let mine: Child;
    try { mine = process.spawn(programs.find((p) => p.endsWith("/mailo-signin")) ?? programs[0], ["signin", `--lang=${lang}`], { stdin: "pipe", lines: true }); } catch { lost(); return; }
    leave = () => mine.end();
    mine.on("stdout", (line: string) => {
      const m = JSON.parse(line);
      if (m.open) void openUrl(m.open);
      else if (m.who) resolve(m.who);
      else if (m.error) reject(new CoreError(m.error.message, m.error.kind));
    });
    mine.on("exit", lost);
  }).finally(() => (leave = null));
  await ask("addAccount", { email: who.email, name: name.trim() || who.name, password: who.refresh, microsoft: { user: who.user, personal: who.personal } });
}

export async function openSample(value: string | null) {
  sample.set(value);
  await (value ? Storage.setItem("demo", value) : Storage.removeItem("demo"));
  start();
}
