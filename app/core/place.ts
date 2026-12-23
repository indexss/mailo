// Where mailo's mail is kept: on this computer, or on a server this window talks to.
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Answer } from "./host";
import { addressOf, greet, readLink, type Remote, webOf } from "./link";
import type { Secrets } from "./secrets";
import type { Store } from "./store";
import { MailError } from "./wire";

const FILE = "remote.json";
export function remoteOf(dir: string): Remote | null {
  try { const r = JSON.parse(readFileSync(join(dir, FILE), "utf8")); return typeof r.host === "string" && r.port > 0 ? r : null; } catch { return null; }
}
/** Whether there is a server behind the link, and how many mailboxes it has. */
export async function tryServer(link: string) {
  const { remote, token } = readLink(link);
  const { accounts, bare } = await greet(remote, token);
  return { address: addressOf(remote), accounts, bare };
}
/** From the next start on this window belongs to the server. */
function settle(dir: string, remote: Remote) {
  const file = join(dir, FILE);
  writeFileSync(`${file}.new`, JSON.stringify(remote), { mode: 0o600 });
  renameSync(`${file}.new`, file);
}
/** `bring`: takes the mailboxes of this computer along. The engine must be at rest. What is here stays, as it is. */
export async function useServer(o: { dir: string; secrets: Secrets; store: Store; link: string; bring: boolean }) {
  const { remote, token } = readLink(o.link);
  const { bare } = await greet(remote, token);
  // First of all: a mailbox that has moved to a server without its key being kept here would be out of reach.
  await o.secrets.set("server", token);
  if (o.bring) {
    if (!bare) throw new MailError("This server has mailboxes already", "taken");
    const copy = join(o.dir, "copy.sqlite");
    rmSync(copy, { force: true });
    try {
      o.store.db.query("VACUUM INTO ?").run(copy);
      const words: Record<string, string> = {};
      for (const name of [...o.store.accounts().map((a) => a.email), ...o.store.get<{ id: string }[]>("sources", []).map((s) => `calendar:${s.id}`), "ai"]) { const v = await o.secrets.get(name); if (v !== null) words[name] = v; }
      const form = new FormData();
      form.set("db", Bun.file(copy), "mail.sqlite");
      form.set("secrets", JSON.stringify(words));
      const outbox = join(o.dir, "outbox");
      if (existsSync(outbox)) for (const f of readdirSync(outbox)) form.append("outbox", Bun.file(join(outbox, f)), f);
      let r: Response;
      try { r = await fetch(`${webOf(remote)}/import`, { method: "POST", body: form, headers: { authorization: `Bearer ${token}` }, redirect: "error", timeout: false } as RequestInit); } catch { throw new MailError("The server does not answer", "offline"); }
      if (!r.ok) { const said = await r.json().catch(() => null) as Answer["error"] | null; throw new MailError(said?.message ?? "The mail did not arrive whole", (said?.kind as "taken") ?? "notmoved"); }
    } finally { rmSync(copy, { force: true }); }
  }
  settle(o.dir, remote);
}
export async function leaveServer(dir: string, secrets: Secrets) {
  rmSync(join(dir, FILE), { force: true });
  await secrets.delete("server");
}
