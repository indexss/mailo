// The window's side when mailo runs on a server: hands questions over, brings answers and news back, and keeps the line up.
import { homedir } from "node:os";
import { join } from "node:path";
import { rm } from "node:fs/promises";
import { download, leaf } from "./files";
import { type Answer, type Question, wrong } from "./host";
import { addressOf, greet, type Remote, webOf } from "./link";
import type { Secrets } from "./secrets";
import type { ServerState } from "./types";
import { MailError } from "./wire";

/** What may be asked twice when the line broke before the answer came. */
const AGAIN = new Set(["state", "list", "body", "images", "ideas", "talk", "drafts", "todos", "contacts", "briefing", "countBetween", "complete", "sync", "day", "waiting", "calendar", "planEvent", "calendars", "near", "offered"]);
type Waiting = { q: Question; done: (a: Answer) => void; sent: boolean; timer?: ReturnType<typeof setTimeout> };
export const offline = () => new MailError("There is no connection to the server", "offline");

export function bridge(o: { remote: Remote; secrets: Secrets; say: (e: object) => void; outbox: string; downloads?: string; /** How long a question waits for the line. */ patience?: number; beat?: number }) {
  const waiting = new Map<number, Waiting>();
  let line: WebSocket | null = null, up = false, over = false, count = 0, tries = 0, seen = 0;
  let again: ReturnType<typeof setTimeout> | undefined, beat: ReturnType<typeof setTimeout> | undefined, late: ReturnType<typeof setTimeout> | undefined;
  let now: ServerState = { address: addressOf(o.remote), state: "connecting" };
  const tell = (state: ServerState["state"], reason?: string) => {
    if (now.state === state && now.reason === reason) return;
    now = { address: now.address, state, ...(reason ? { reason } : {}) };
    o.say({ event: "server", ...now });
  };
  const token = async () => { const t = await o.secrets.get("server"); if (!t) throw new MailError("The key of the server is gone", "badkey"); return t; };
  const put = (n: number, w: Waiting) => { w.sent = true; line!.send(JSON.stringify({ ...w.q, id: n })); };
  const settle = (n: number, a: Omit<Answer, "id">) => { const w = waiting.get(n); if (!w) return; waiting.delete(n); clearTimeout(w.timer); w.done({ ...a, id: w.q.id }); };
  /** A question waits for the line only so long. */
  const hold = (n: number, w: Waiting) => { clearTimeout(w.timer); w.timer = setTimeout(() => settle(n, wrong(0, offline())), o.patience ?? 10_000); };

  function lost(mine: WebSocket) {
    if (line !== mine) return;
    line = null;
    up = false;
    clearTimeout(beat);
    clearTimeout(late);
    for (const [n, w] of waiting) {
      if (!w.sent) continue;
      w.sent = false;
      if (AGAIN.has(w.q.method)) hold(n, w);
      // The server may have done it, and only its answer was lost.
      else settle(n, wrong(0, w.q.method === "send" ? new MailError("The line broke while the mail was on its way", "unsure") : offline()));
    }
    if (over) return;
    tell("connecting");
    retry();
  }
  function retry(ms = Math.min(30_000, 500 * 2 ** tries++)) { clearTimeout(again); if (!over) again = setTimeout(() => void connect(), ms); }
  const cut = () => { const l = line; if (l) { lost(l); l.terminate(); } };
  /** Asks for a sign of life; without one the line counts as broken. */
  const probe = (ms: number) => { if (!up || !line) return; try { line.send("ping"); } catch { cut(); return; } clearTimeout(late); late = setTimeout(cut, ms); };
  const pulse = () => { clearTimeout(beat); beat = setTimeout(() => { probe(10_000); pulse(); }, o.beat ?? 25_000); };

  let trying = false;
  async function connect() {
    if (over || line || trying) return;
    trying = true;
    try {
      const t = await token();
      await greet(o.remote, t);
      if (over) return;
      const at = new URLSearchParams({ since: String(seen), zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      const mine = line = new WebSocket(`${webOf(o.remote, "ws")}/ws?${at}`, { headers: { authorization: `Bearer ${t}` } } as any);
      const slow = setTimeout(() => { if (!up && line === mine) cut(); }, 10_000);
      mine.onclose = () => { clearTimeout(slow); lost(mine); };
      mine.onerror = () => {};
      mine.onmessage = ({ data }) => {
        if (line !== mine) return;
        clearTimeout(late);
        if (data === "pong") return;
        const m = JSON.parse(String(data));
        if (m.hello) {
          clearTimeout(slow);
          up = true;
          tries = 0;
          pulse();
          tell("connected");
          for (const [n, w] of waiting) if (!w.sent) { clearTimeout(w.timer); put(n, w); }
          // Whatever happened meanwhile is on show again.
          o.say({ event: "state" });
          o.say({ event: "changed" });
          void ask("talk").then((a) => { if (a.result) o.say({ event: "talk", ...(a.result as object) }); });
        } else if (m.event || !("id" in m)) { if (m.n) seen = m.n; if (m.event) o.say(m); }
        else settle(m.id, m.error ? { error: m.error } : { result: m.result });
      };
    } catch (e) {
      const kind = e instanceof MailError ? e.kind : "offline";
      // What will not change by itself is tried again now and then only.
      if (kind === "offline") { tell("connecting"); retry(); } else { tell("refused", kind); retry(60_000); }
    } finally { trying = false; }
  }
  function ask(method: string, params: object = {}, id: unknown = 0): Promise<Answer> {
    return new Promise((done) => {
      const n = ++count, w: Waiting = { q: { id, method, params }, done, sent: false };
      waiting.set(n, w);
      if (up) put(n, w); else hold(n, w);
    });
  }
  /** Files go beside the line, as they are. */
  async function web(path: string, init: RequestInit = {}) {
    let r: Response;
    try { r = await fetch(webOf(o.remote) + path, { ...init, headers: { authorization: `Bearer ${await token()}` }, redirect: "error" }); } catch { throw offline(); }
    if (!r.ok) throw new Error((await r.json().catch(() => null) as any)?.message ?? `The server answered ${r.status}`);
    return r;
  }

  void connect();
  return {
    get state() { return now; },
    async answer(q: Question): Promise<Answer> {
      try {
        // Sleep and other networks concern this line, not the server's.
        if (q.method === "wake") { tries = 0; if (up) probe(3000); else { clearTimeout(again); void connect(); } return { id: q.id, result: null }; }
        if (q.method === "attach") {
          const files = (q.params.parts as string[]).map((p) => join(o.outbox, leaf(p)));
          try { return { id: q.id, result: await (await web(`/attach?${new URLSearchParams({ name: q.params.name, type: q.params.type })}`, { method: "POST", body: new Blob(await Promise.all(files.map((f) => Bun.file(f).arrayBuffer()))) })).json() }; }
          finally { for (const f of files) await rm(f, { force: true }); }
        }
        if (q.method === "saveAttachment") {
          const r = await web(`/attachment?id=${Number(q.params.id)}&index=${Number(q.params.index)}`);
          return { id: q.id, result: await download(o.downloads ?? join(homedir(), "Downloads"), decodeURIComponent(r.headers.get("x-name") ?? ""), new Uint8Array(await r.arrayBuffer())) };
        }
        return await ask(q.method, q.params, q.id);
      } catch (e) { return wrong(q.id, e); }
    },
    async close(ms = 10_000) {
      // What was asked last is still handed over, such as a draft of a window that closes.
      const end = Date.now() + ms;
      while (up && waiting.size && Date.now() < end) await Bun.sleep(20);
      over = true;
      clearTimeout(again); clearTimeout(beat); clearTimeout(late);
      for (const n of [...waiting.keys()]) settle(n, wrong(0, offline()));
      line?.close();
      line = null;
    },
    /** For tests: the line breaks. */
    cut,
  };
}
