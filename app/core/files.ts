import { existsSync, mkdirSync } from "node:fs";
import { basename, extname, join } from "node:path";

/** The name at the end of a path, written by whichever system: what a Windows computer had may be on a server now. */
export const leaf = (path: string) => path.split(/[\\/]/).pop()!;

/** Puts an attachment among the person's downloads, beside what is there under the same name. */
export async function download(dir: string, given: string, content: Uint8Array): Promise<{ path: string }> {
  mkdirSync(dir, { recursive: true });
  const name = basename(given.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")).replace(/^\.+/, "") || "attachment";
  const ext = extname(name);
  let path = join(dir, name);
  for (let n = 2; existsSync(path); n++) path = join(dir, `${name.slice(0, name.length - ext.length)} ${n}${ext}`);
  await Bun.write(path, content);
  // So that the system warns before it opens a program that came by mail.
  if (process.platform === "darwin") await Bun.spawn(["/usr/bin/xattr", "-w", "com.apple.quarantine", `0083;${Math.floor(Date.now() / 1000).toString(16)};mailo;`, path]).exited;
  if (process.platform === "win32") await Bun.write(`${path}:Zone.Identifier`, "[ZoneTransfer]\r\nZoneId=3\r\n");
  return { path };
}
