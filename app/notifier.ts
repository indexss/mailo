import process from "process";
import config from "./nsh.json";

type Note = { id: string; title: string; subtitle: string; body: string; avatar?: { initials: string; hue: number; picture?: string; badge?: string } };
/** One pipe holds a megabyte: a logo larger than this stays away. */
const fit = (data?: string) => (data && data.length < 400_000 ? data : undefined);
/** Hands a notification to the program beside mailo in its bundle (tools/notify.swift). Says whether the system took it. */
export function show(note: Note): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = process.spawn(config.capabilities.process.execute[1], [], { stdin: "pipe", timeoutMs: 15_000 });
      child.on("exit", ({ code }) => resolve(code === 0));
      child.write(JSON.stringify({ ...note, avatar: note.avatar && { ...note.avatar, picture: fit(note.avatar.picture), badge: fit(note.avatar.badge) } }));
      child.end();
    } catch { resolve(false); }
  });
}
