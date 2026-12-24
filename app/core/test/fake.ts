// A mail server and an AI service on this machine, for the tests. Its certificate is made for each run.
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer as createHttp } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type TLSSocket } from "node:tls";

export type Mail = { uid: number; flags: Set<string>; raw: Buffer; at?: Date };
export type Box = { flags: string; mails: Mail[]; next: number; validity: number };
export type Options = { move?: boolean; idle?: boolean; gmail?: boolean; keepsSent?: boolean; chunk?: number };

const dir = mkdtempSync(join(tmpdir(), "mailo-test-"));
Bun.spawnSync(["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")]);
export const ca = readFileSync(join(dir, "cert.pem"), "utf8");
export const key = readFileSync(join(dir, "key.pem"), "utf8");
export const temporary = dir;

export class FakeMail {
  boxes = new Map<string, Box>();
  commands: string[] = [];
  sent: { from: string; to: string[]; raw: string }[] = [];
  imapPort = 0; smtpPort = 0;
  sockets = new Set<TLSSocket>();
  refuseMoves = false;
  /** Breaks off right after a mail was taken, before saying so. */
  loseReceipt = 0;
  /** Moves that get no answer: before they are done, or after. */
  stall: null | "before" | "after" = null;
  /** Cuts the line at a command, before it is done or after; as often as `times` says. */
  cut: { at: RegExp; when: "before" | "after"; times: number } | null = null;
  /** Says no to a command, as often as `times` says. */
  no: { at: RegExp; times: number } | null = null;
  /** Takes only tokens, as Microsoft does: which of them are good. */
  tokens: ((token: string) => boolean) | null = null;
  /** As many logins get no answer at all, as from a machine that is not well. */
  dumb = 0;
  /** Holds logins back until it is resolved. */
  gate: Promise<void> | null = null;
  /** A server that does not tell where a moved mail went. */
  silent = false;
  /** How well the server searches: some know no Chinese, find nothing, or never answer. */
  search: "good" | "refuses" | "blind" | "stalls" = "good";
  /** Connections waiting in IDLE; `mute` is a server that offers it and stays silent. */
  idlers = new Set<{ box: Box; say: (s: string) => void }>();
  mute = false;
  constructor(readonly user: string, readonly password: string, readonly o: Options = {}) {
    const box = (name: string, flags: string) => this.boxes.set(name, { flags, mails: [], next: 1, validity: 7 });
    box("INBOX", "\\HasNoChildren");
    if (o.gmail) { box("[Gmail]/All Mail", "\\All"); box("[Gmail]/Sent Mail", "\\Sent"); box("[Gmail]/Trash", "\\Trash"); box("[Gmail]/Spam", "\\Junk"); }
    else { box("Sent Messages", ""); box("Deleted Messages", ""); box("Junk", ""); }
  }
  add(name: string, raw: string | Buffer, flags: string[] = []) {
    const b = this.boxes.get(name)!;
    const m = { uid: b.next++, flags: new Set(flags), raw: typeof raw === "string" ? Buffer.from(raw.replace(/\r?\n/g, "\r\n")) : raw,
      // What is there before the server runs is old mail.
      at: this.imapPort ? new Date() : undefined };
    b.mails.push(m);
    if (!this.mute) for (const i of this.idlers) if (i.box === b) i.say(`* ${b.mails.length} EXISTS\r\n`);
    return m;
  }
  async start() {
    const listen = (on: (s: TLSSocket) => void) => new Promise<number>((r) => {
      const s = createServer({ key, cert: ca }, (c) => { this.sockets.add(c); c.on("error", () => {}); c.on("close", () => this.sockets.delete(c)); on(c); });
      s.listen(0, "127.0.0.1", () => r((s.address() as { port: number }).port));
    });
    this.imapPort = await listen((s) => this.imap(s));
    this.smtpPort = await listen((s) => this.smtp(s));
    return this;
  }
  drop() { for (const s of this.sockets) s.destroy(); }

  private imap(s: TLSSocket) {
    // Small pieces show whether the reader copes with answers split anywhere.
    const say = (d: string | Buffer) => { const b = typeof d === "string" ? Buffer.from(d, "latin1") : d; const n = this.o.chunk ?? b.length; for (let i = 0; i < b.length; i += n || 1) s.write(b.subarray(i, i + n)); };
    let buffer = Buffer.alloc(0), box: Box | null = null, ok = false;
    let idling: { tag: string; me: { box: Box; say: (s: string) => void } } | null = null, seen = 0;
    s.on("close", () => { if (idling) this.idlers.delete(idling.me); });
    let literal: { head: string; left: number } | null = null;
    say("* OK ready\r\n");
    s.on("data", (d) => {
      buffer = Buffer.concat([buffer, d]);
      for (;;) {
        if (literal) {
          if (buffer.length < literal.left + 2) return;
          const raw = buffer.subarray(0, literal.left);
          const back = buffer.subarray(literal.left);
          buffer = buffer.subarray(literal.left + 2);
          if (/ UID SEARCH /.test(literal.head)) {
            // The rest of the command follows the literal.
            buffer = Buffer.concat([Buffer.from(literal.head.replace(/\{\d+\}$/, "") + `"${raw.toString("latin1")}"`, "latin1"), back]);
            literal = null;
            continue;
          }
          const [, tag, name] = literal.head.match(/^(\S+) APPEND "([^"]+)"/)!;
          this.add(name, Buffer.from(raw), ["\\Seen"]);
          this.commands.push(`APPEND ${name}`);
          literal = null;
          say(`${tag} OK done\r\n`);
          continue;
        }
        const i = buffer.indexOf("\r\n");
        if (i < 0) return;
        const line = buffer.subarray(0, i).toString("latin1");
        buffer = buffer.subarray(i + 2);
        if (idling) { if (line === "DONE") { this.idlers.delete(idling.me); if (!this.mute) seen = box!.mails.length; say(`${idling.tag} OK done\r\n`); idling = null; } continue; }
        const l = line.match(/\{(\d+)\}$/);
        if (l) { literal = { head: line, left: Number(l[1]) }; say("+ go\r\n"); continue; }
        const [, tag, rest] = line.match(/^(\S+) (.*)$/)!;
        this.commands.push(rest.startsWith("LOGIN") ? "LOGIN" : rest.startsWith("AUTHENTICATE") ? "AUTHENTICATE" : rest);
        const done = (t = "OK done") => say(`${tag} ${t}\r\n`);
        const words = [...rest.matchAll(/"((?:\\.|[^"\\])*)"|\S+/g)].map((m) => (m[1] !== undefined ? m[1].replace(/\\(.)/g, "$1") : m[0]));
        const verb = words[0].toUpperCase();
        const cut = this.cut && this.cut.times > 0 && this.cut.at.test(rest) ? this.cut : null;
        if (cut) { cut.times--; if (cut.when === "before") { s.destroy(); return; } }
        if (this.no && this.no.times > 0 && this.no.at.test(rest)) { this.no.times--; done("NO not now"); continue; }
        if (verb === "AUTHENTICATE") {
          if (this.dumb > 0) { this.dumb--; return; }
          const m = Buffer.from(words[2], "base64").toString().match(/^user=([^\x01]*)\x01auth=Bearer ([^\x01]*)\x01\x01$/);
          ok = !!m && m[1] === this.user && !!this.tokens?.(m[2]);
          done(ok ? "OK AUTHENTICATE completed." : "NO AUTHENTICATE failed.");
          continue;
        }
        if (verb === "LOGIN" && this.tokens) { done("NO LOGIN failed."); continue; }
        if (verb === "LOGIN" && this.gate) { const wait = this.gate; ok = words[1] === this.user && words[2] === this.password; void wait.then(() => done("OK in")); continue; }
        if (verb === "LOGIN") { ok = words[1] === this.user && words[2] === this.password; done(ok ? "OK in" : "NO [AUTHENTICATIONFAILED] Invalid credentials"); continue; }
        if (verb === "CAPABILITY") { say(`* CAPABILITY IMAP4rev1 ID UIDPLUS${this.o.move === false ? "" : " MOVE"}${this.o.idle === false ? "" : " IDLE"}${this.o.gmail ? " X-GM-EXT-1" : ""}\r\n`); done(); continue; }
        if (verb === "ID") { say('* ID ("name" "fake")\r\n'); done(); continue; }
        if (!ok) { done("BAD log in first"); continue; }
        if (verb === "LIST") { for (const [n, b] of this.boxes) say(`* LIST (${b.flags}) "/" "${n}"\r\n`); done(); continue; }
        if (verb === "IDLE") { idling = { tag, me: { box: box!, say } }; this.idlers.add(idling.me); say("+ idling\r\n"); if (box!.mails.length !== seen && !this.mute) say(`* ${box!.mails.length} EXISTS\r\n`); continue; }
        if (verb === "NOOP") { if (box && box.mails.length !== seen) say(`* ${(seen = box.mails.length)} EXISTS\r\n`); done(); continue; }
        if (verb === "CREATE") { this.boxes.set(words[1], { flags: "", mails: [], next: 1, validity: 7 }); done(); continue; }
        if (verb === "SELECT") { box = this.boxes.get(words[1]) ?? null; if (!box) { done("NO no such folder"); continue; } seen = box.mails.length; say(`* ${box.mails.length} EXISTS\r\n* OK [UIDVALIDITY ${box.validity}] ok\r\n`); done("OK [READ-WRITE] done"); continue; }
        const uid = verb === "UID";
        const [cmd, set] = uid ? [words[1].toUpperCase(), words[2]] : [verb, words[1]];
        const at = (m: Mail) => (uid ? m.uid : box!.mails.indexOf(m) + 1);
        const hits = box!.mails.filter((m) => set.split(",").some((r) => { const [a, b] = r.split(":"); return at(m) >= Number(a) && at(m) <= (b === "*" ? Infinity : Number(b ?? a)); }));
        if (cmd === "FETCH") {
          for (const m of hits) {
            const out: (string | Buffer)[] = [`UID ${m.uid}`];
            if (/FLAGS/.test(rest)) out.push(`FLAGS (${[...m.flags].join(" ")})`);
            if (/RFC822.SIZE/.test(rest)) out.push(`RFC822.SIZE ${m.raw.length}`);
            if (/INTERNALDATE/.test(rest)) out.push(m.at ? `INTERNALDATE "${m.at.toUTCString().slice(5, 25).replace(/ (\w+) /, "-$1-")} +0000"` : 'INTERNALDATE " 7-Dec-2026 10:00:00 +0100"');
            const head = m.raw.subarray(0, m.raw.indexOf("\r\n\r\n") + 4);
            const body = /HEADER.FIELDS/.test(rest) ? [`BODY[HEADER.FIELDS ${rest.match(/HEADER.FIELDS (\(.*?\))/)![1]}]`, head] : /BODY.PEEK\[HEADER\]/.test(rest) ? ["BODY[HEADER]", head] : /<0\.(\d+)>/.test(rest) ? ["BODY[]<0>", m.raw.subarray(0, Number(rest.match(/<0\.(\d+)>/)![1]))] : /BODY.PEEK\[\]/.test(rest) ? ["BODY[]", m.raw] : null;
            say(`* ${box!.mails.indexOf(m) + 1} FETCH (${out.join(" ")}`);
            if (body) { say(` ${body[0]} {${body[1].length}}\r\n`); say(body[1] as Buffer); }
            say(")\r\n");
          }
          done();
        } else if (cmd === "STORE") {
          const f = rest.match(/\((.*)\)/)![1];
          for (const m of hits) rest.includes("+FLAGS") ? m.flags.add(f) : m.flags.delete(f);
          done();
        } else if (cmd === "MOVE" || cmd === "COPY") {
          const to = this.boxes.get(words[3]);
          if (!to || this.refuseMoves) { done("NO not allowed"); continue; }
          if (this.stall === "before") return;
          const news = hits.map((m) => {
            const same = this.o.gmail && to.mails.find((x) => x.raw.equals(m.raw));
            if (same) return same.uid;
            to.mails.push({ uid: to.next++, flags: new Set(m.flags), raw: m.raw, at: m.at });
            return to.next - 1;
          });
          if (cmd === "MOVE") { box!.mails = box!.mails.filter((m) => !hits.includes(m)); if (this.stall) return; if (cut) { s.destroy(); return; } if (!this.silent) say(`* OK [COPYUID ${to.validity} ${set} ${news.join(",")}] moved\r\n`); done(); }
          else if (cut) { s.destroy(); return; }
          else done(this.silent ? "OK copied" : `OK [COPYUID ${to.validity} ${set} ${news.join(",")}] copied`);
        } else if (cmd === "EXPUNGE") { box!.mails = box!.mails.filter((m) => !(hits.includes(m) && m.flags.has("\\Deleted"))); if (cut) { s.destroy(); return; } done(); }
        else if (cmd === "SEARCH" && !/HEADER/i.test(rest)) { if (this.search === "stalls") return; if (this.search === "refuses") { done("NO unsupported"); continue; } say(`* SEARCH ${this.search === "blind" ? "" : box!.mails.filter(fits(words.slice(2))).map((m) => m.uid).join(" ")}\r\n`); done(); }
        else if (cmd === "SEARCH") { const id = words.at(-1)!; say(`* SEARCH ${box!.mails.filter((m) => m.raw.includes(id)).map((m) => m.uid).join(" ")}\r\n`); done(); }
        else done("BAD what");
      }
    });
  }

  private smtp(s: TLSSocket) {
    let text = "", data = false, mail = { from: "", to: [] as string[], raw: "" };
    s.write("220-hello\r\n220 ready\r\n");
    s.on("data", (d) => {
      text += d.toString("latin1");
      for (;;) {
        const end = data ? text.indexOf("\r\n.\r\n") : text.indexOf("\r\n");
        if (end < 0) return;
        if (data) {
          mail.raw = text.slice(0, end + 2).replace(/^\.\./gm, ".");
          text = text.slice(end + 5);
          data = false;
          this.sent.push(mail);
          if (this.o.keepsSent) this.add([...this.boxes].find(([n]) => /sent/i.test(n))![0], Buffer.from(mail.raw, "latin1"), ["\\Seen"]);
          mail = { from: "", to: [], raw: "" };
          if (this.loseReceipt > 0) { this.loseReceipt--; s.destroy(); return; }
          s.write("250 queued\r\n");
          continue;
        }
        const l = text.slice(0, end);
        text = text.slice(end + 2);
        if (l.startsWith("EHLO")) s.write("250-localhost\r\n250-AUTH LOGIN PLAIN\r\n250 SIZE 1000000\r\n");
        else if (l.startsWith("AUTH PLAIN")) s.write(Buffer.from(l.slice(11), "base64").toString() === `\0${this.user}\0${this.password}` ? "235 in\r\n" : "535 5.7.8 Username and Password not accepted\r\n");
        else if (l.startsWith("AUTH XOAUTH2")) s.write("535 5.7.139 Authentication unsuccessful, SmtpClientAuthentication is disabled for the Mailbox\r\n");
        else if (l.startsWith("MAIL")) { mail.from = l.match(/<(.*)>/)![1]; s.write("250 ok\r\n"); }
        else if (l.startsWith("RCPT")) { mail.to.push(l.match(/<(.*)>/)![1]); s.write("250 ok\r\n"); }
        else if (l === "DATA") { data = true; s.write("354 go\r\n"); }
        else s.write("500 what\r\n");
      }
    });
  }
}

/** Understands the few search keys mailo uses. */
function fits(words: string[]) {
  const w = words[0] === "CHARSET" ? words.slice(2) : [...words];
  const text = (m: Mail) => m.raw.toString("latin1").toLowerCase();
  const head = (m: Mail, k: string) => text(m).match(new RegExp(`^${k}: (.*)$`, "m"))?.[1] ?? "";
  const key = (): ((m: Mail) => boolean) => {
    const k = w.shift()!;
    if (k === "OR") { const a = key(), b = key(); return (m) => a(m) || b(m); }
    const v = w.shift()!.toLowerCase();
    if (k === "UID") { const [a, b] = v.split(":"); return (m) => m.uid >= Number(a) && m.uid <= (b === "*" ? Infinity : Number(b ?? a)); }
    if (k === "TEXT") return (m) => text(m).includes(v);
    if (k === "SINCE" || k === "BEFORE") { const t = Date.parse(`${v.replace(/-/g, " ")} UTC`); return (m) => { const d = (m.at ?? new Date("2026-12-07T09:00:00Z")).getTime(); return k === "SINCE" ? d >= t : d < t; }; }
    return (m) => head(m, k.toLowerCase()).includes(v);
  };
  const all: ((m: Mail) => boolean)[] = [];
  while (w.length) all.push(key());
  return (m: Mail) => all.every((f) => f(m));
}

/** What an AI service answers when it uses tools, sent the way services do: in small pieces. */
export function toolTurn(path: string, text: string, calls: [name: string, input: object][] = []): Response {
  const id = (i: number) => `call_${Math.random().toString(36).slice(2)}_${i}`;
  const cut = (s: string) => s.match(/[\s\S]{1,3}/g) ?? [];
  let out: object[];
  if (path.endsWith("/messages")) {
    const blocks = [{ type: "thinking", thinking: "", signature: "" }, ...(text ? [{ type: "text", text: "" }] : []), ...calls.map(([name], i) => ({ type: "tool_use", id: id(i), name, input: {} }))];
    out = [{ type: "message_start", message: { usage: { input_tokens: 100, cache_read_input_tokens: 40 } } }, { type: "ping" }, ...blocks.flatMap((b, index) => {
      const c = calls[index - (text ? 2 : 1)];
      const deltas = b.type === "thinking" ? [{ type: "signature_delta", signature: "sig" }] : b.type === "text" ? cut(text).map((t) => ({ type: "text_delta", text: t })) : cut(JSON.stringify(c[1])).map((t) => ({ type: "input_json_delta", partial_json: t }));
      return [{ type: "content_block_start", index, content_block: b }, ...deltas.map((delta) => ({ type: "content_block_delta", index, delta })), { type: "content_block_stop", index }];
    }), { type: "message_delta", delta: { stop_reason: calls.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 10 } }, { type: "message_stop" }];
  } else out = [...cut(text).map((t) => ({ choices: [{ delta: { content: t } }] })), ...calls.flatMap(([name, input], index) => [{ choices: [{ delta: { tool_calls: [{ index, id: id(index), function: { name, arguments: "" } }] } }] }, ...cut(JSON.stringify(input)).map((t) => ({ choices: [{ delta: { tool_calls: [{ index, function: { arguments: t } }] } }] }))]),
    { choices: [{ delta: {}, finish_reason: calls.length ? "tool_calls" : "stop" }] }, { choices: [], usage: { total_tokens: 150, prompt_tokens_details: { cached_tokens: 40 } } }];
  const bytes = new TextEncoder().encode(out.map((o) => `data: ${JSON.stringify(o)}\n\n`).join("") + (path.endsWith("/messages") ? "" : "data: [DONE]\n\n"));
  return new Response(new ReadableStream({ async start(c) { for (let i = 0; i < bytes.length; i += 701) { c.enqueue(bytes.slice(i, i + 701)); await Bun.sleep(0); } c.close(); } }), { headers: { "content-type": "text/event-stream" } });
}

/** Answers both kinds of AI request with what `reply` makes of the prompt. */
export function fakeAi(reply: (q: { system: string; user: string; headers: Headers; body: any; path: string }) => unknown) {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
    const body = await req.json() as any;
    const path = new URL(req.url).pathname;
    const claude = path.endsWith("/messages");
    const a = await reply({ system: claude ? body.system : body.messages[0].content, user: body.messages.at(-1).content, headers: req.headers, body, path });
    if (a instanceof Response) return a;
    const text = typeof a === "string" ? a : JSON.stringify(a);
    return Response.json(claude ? { stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text }] } : { choices: [{ message: { content: `\`\`\`json\n${text}\n\`\`\`` } }] });
  } });
  return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

export type GraphShelf = { id: string; name: string; hexColor: string; canEdit: boolean; isDefaultCalendar: boolean; /** Whose it is, where it is not the person's. */ owner?: { name: string; address: string } };
type Stamp = { dateTime: string; timeZone: string };
type Guest = { type?: string; status?: { response: string; time?: string }; emailAddress: { name?: string; address: string } };
/** An event as the server keeps it. Of a whole day `days` counts, and `zone` says whose midnight it was. `daily`: a series of so many days. */
export type GraphEvent = { id: string; calendar: string; tag: number; uid: string; subject: string; start: number; end: number; days?: [string, string]; zone: string; where: string; body: string; daily?: number;
  attendees: Guest[]; organizer: { name: string; address: string }; isOrganizer: boolean; response: string; responseRequested: boolean; isCancelled: boolean; showAs: string; transactionId: string | null; join?: string; /** Fields that are to come out in another way than they should. */ odd?: object };
/** What goes wrong with requests that fit `at` ("GET /me/calendars"), as often as `times` says, or always. */
export type Fault = { at: RegExp; times?: number; status?: number; code?: string; message?: string; headers?: Record<string, string>; /** The line breaks: before anything was done, or after. With a `status` that is said instead, although it was done. */ lost?: "before" | "after"; /** Holds the answer back, which is settled already. */ wait?: Promise<unknown>; /** Something that happens right after the answer was made. */ then?: () => void; /** Gives another answer. */ twist?: (said: any, query: URLSearchParams) => unknown };
export type Call = { method: string; path: string; url: string; query: URLSearchParams; headers: Record<string, string>; body: any; token: string };

/** The clock of a place, as if it were UTC. */
const wall = (zone: string, at: number) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(at).map((x) => [x.type, x.value])); return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`); };
/** The moment a clock shows this; of two the first. */
const moment = (s: Stamp) => { const w = Date.parse(`${s.dateTime.slice(0, 19)}Z`); if (Number.isNaN(w)) throw new Error("no time"); const tries = [-1, 1].map((d) => w - (wall(s.timeZone, w + d * 86_400_000) - (w + d * 86_400_000))).sort((a, b) => a - b); return tries.find((t) => wall(s.timeZone, t) === w) ?? tries[1]; };
const stamp = (t: number): Stamp => ({ dateTime: `${new Date(t).toISOString().slice(0, 19)}.0000000`, timeZone: "UTC" });
class Refusal extends Error { constructor(readonly status: number, readonly code: string, message = code) { super(message); } }

/** Microsoft's sign-in, the part of Graph that sends, and the one that keeps calendars. `browse` does what the person does in the browser. */
export class FakeMicrosoft {
  asked: Record<string, string>[] = [];
  posted: { token: string; raw: string }[] = [];
  /** The tokens that open the mail, those that send, and those that open the calendar. */
  mail = new Set<string>(); graph = new Set<string>(); calendar = new Set<string>();
  lasting = new Set<string>();
  /** The lasting tokens of people who allowed the calendar. */
  allowed = new Set<string>();
  /** What the token page says where the calendar was not allowed; null: it gives a token without it. */
  barred: string | null = "invalid_grant";
  /** How the token page tells what a token is for; undefined: not at all. */
  tells: ((scope: string) => string | undefined) = (s) => s;
  life = 3600;
  /** What the token page answers instead. */
  wrong: { status: number; body: object } | null = null;
  /** What sending answers instead. */
  full: { status: number; body: object } | null = null;
  tid = "9188040d-6c67-4c5b-b112-36a304b66dad";
  private codes = new Map<string, { q: URLSearchParams; user: string }>();
  /** Whose a token is, where it is not the person of this mailbox. */
  private whose = new Map<string, string>();
  private n = 0;

  shelves: GraphShelf[] = [{ id: "AAMk-main=", name: "Calendar", hexColor: "", canEdit: true, isDefaultCalendar: true }];
  events = new Map<string, GraphEvent>();
  calls: Call[] = [];
  faults: Fault[] = [];
  /** The mails that went out to others about an event. */
  told: { what: string; subject: string; to: string[] }[] = [];
  /** What a second wish with the same `transactionId` gets. */
  repeat: "same" | "conflict" = "same";
  /** So many to a page, however many are asked for. */
  page = 100;
  /** How a whole day comes back: from midnight in UTC, or from that of the place where it was made. */
  midnight: "utc" | "own" = "utc";
  /** What an old link of changes gets. */
  old = { status: 410, code: "SyncStateNotFound" };
  private wishes = new Map<string, string>();
  private links = new Map<string, { calendar: string; from: number; to: number; since: number }>();
  private changes: { at: number; calendar: string; id: string; gone: boolean }[] = [];
  private clock = 0;

  constructor(readonly user: string, readonly box: FakeMail) { box.tokens = (t) => this.mail.has(t); }
  // Bun's own server cannot break a single line off, so this is the one of node.
  private server = createHttp(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const c of req) parts.push(c as Buffer);
    const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)]));
    const answer = await this.answer(new Request(`${this.at}${req.url}`, { method: req.method, headers, ...(parts.length ? { body: Buffer.concat(parts) } : {}) })).catch((e) => Response.json({ error: { code: "FakeBroke", message: String(e) } }, { status: 500 }));
    if (!answer) { req.socket.destroy(); return; }
    const body = Buffer.from(await answer.arrayBuffer());
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    res.end(body);
  }).listen(0, "127.0.0.1");
  private get at() { return `http://127.0.0.1:${(this.server.address() as { port: number }).port}`; }

  private async answer(req: Request): Promise<Response | null> {
    const path = new URL(req.url).pathname;
    if (path === "/token") return this.token(Object.fromEntries(new URLSearchParams(await req.text())));
    if (path === "/me/sendMail") {
      const token = req.headers.get("authorization")?.replace("Bearer ", "") ?? "";
      if (!this.graph.has(token)) return Response.json({ error: { code: "InvalidAuthenticationToken", message: "Access token is not good" } }, { status: 401 });
      if (this.full) return Response.json(this.full.body, { status: this.full.status });
      const raw = Buffer.from(await req.text(), "base64").toString("latin1");
      this.posted.push({ token, raw });
      // It keeps the mail itself, under a number of its own and without those nobody is to see.
      this.box.add("Sent Messages", Buffer.from(raw.replace(/^Bcc: .*\r\n(?: .*\r\n)*/m, "").replace(/^Message-ID: .*$/m, `Message-ID: <own-${this.posted.length}@outlook.example>`), "latin1"), ["\\Seen"]);
      return new Response(null, { status: 202 });
    }
    return /^\/me\/(calendars|events)(\/|$)/.test(path) ? this.calendars(req) : new Response(null, { status: 404 });
  }
  private token(q: Record<string, string>) {
    this.asked.push(q);
    if (this.wrong) return Response.json(this.wrong.body, { status: this.wrong.status });
    const no = (error: string) => Response.json({ error, error_description: `AADSTS70000: ${error}.\r\nTrace ID: x` }, { status: 400 });
    if (q.client_id !== "test-client" || q.client_secret) return no("invalid_client");
    let user = this.whose.get(q.refresh_token) ?? this.user, allowed = this.allowed.has(q.refresh_token);
    if (q.grant_type === "authorization_code") {
      const was = this.codes.get(q.code);
      this.codes.delete(q.code);
      if (!was || was.q.get("redirect_uri") !== q.redirect_uri || createHash("sha256").update(q.code_verifier).digest("base64url") !== was.q.get("code_challenge")) return no("invalid_grant");
      user = was.user;
      allowed = !!was.q.get("scope")?.includes("/Calendars.ReadWrite");
    } else if (!this.lasting.has(q.refresh_token)) return no("invalid_grant");
    // One service at a time.
    const mail = q.scope.includes("outlook.office.com"), graph = q.scope.includes("graph.microsoft.com"), calendar = /graph\.microsoft\.com\/Calendars\.ReadWrite\b/.test(q.scope), sends = q.scope.includes("graph.microsoft.com/Mail.Send");
    if (mail === graph) return no("invalid_scope");
    if (calendar && !allowed && this.barred) return no(this.barred);
    const token = `access-${++this.n}`, refresh = `lasting-${this.n}`, mine = user === this.user;
    if (mail && mine) this.mail.add(token);
    if (sends && mine) this.graph.add(token);
    if (calendar && allowed) this.calendar.add(token);
    this.lasting.add(refresh);
    if (allowed) this.allowed.add(refresh);
    if (!mine) for (const t of [token, refresh]) this.whose.set(t, user);
    const who = Buffer.from(JSON.stringify({ name: "Mia Müller", preferred_username: user, email: user, tid: this.tid })).toString("base64url");
    const scope = this.tells(calendar && !allowed ? "openid profile email https://graph.microsoft.com/User.Read" : q.scope);
    return Response.json({ access_token: token, refresh_token: refresh, expires_in: this.life, id_token: `e30.${who}.sig`, ...(scope === undefined ? {} : { scope }) });
  }

  // ---- calendars

  private bump(e: { id: string; calendar: string }, gone = false) { this.changes.push({ at: ++this.clock, calendar: e.calendar, id: e.id, gone }); }
  /** Somebody puts an event there, not mailo. */
  put(e: Partial<GraphEvent> = {}): GraphEvent {
    const id = e.id ?? `AAMk-${++this.n}=`, start = e.start ?? 0;
    const full: GraphEvent = { calendar: this.shelves[0].id, tag: ++this.clock, uid: `uid-${id}`, subject: "Event", start, end: start + 3_600_000, zone: "UTC", where: "", body: "", attendees: [], organizer: { name: "Mia Müller", address: this.user }, isOrganizer: true, response: "organizer", responseRequested: true, isCancelled: false, showAs: "busy", transactionId: null, ...e, id };
    this.events.set(id, full);
    this.bump(full);
    return full;
  }
  /** One the person is invited to. */
  invite(e: Partial<GraphEvent> = {}) { return this.put({ isOrganizer: false, response: "notResponded", organizer: { name: "Jo", address: "jo@example.org" }, attendees: [{ type: "required", status: { response: "none" }, emailAddress: { name: "Mia Müller", address: this.user } }], ...e }); }
  /** Somebody changes an event there. */
  alter(id: string, e: Partial<GraphEvent>) { const was = this.events.get(id)!; Object.assign(was, e, { tag: ++this.clock }); this.bump(was); return was; }
  /** Somebody takes it away there. */
  drop(id: string) { const was = this.events.get(id)!; this.events.delete(id); this.bump(was, true); }
  /** The links of changes that were given out are worth nothing any more. */
  forgetLinks() { this.links.clear(); }
  /** The requests that fit, as "GET /me/calendars/…/calendarView". */
  did(at: RegExp, from = 0) { return this.calls.slice(from).filter((c) => at.test(`${c.method} ${c.path}`)); }

  private async calendars(req: Request): Promise<Response | null> {
    const url = new URL(req.url), ids = url.pathname.split("/").map(decodeURIComponent), path = ids.map((x) => x.replaceAll("/", "%2F")).join("/"), token = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "", text = await req.text();
    const call: Call = { method: req.method, path, url: req.url, query: url.searchParams, headers: Object.fromEntries(req.headers), body: undefined, token };
    try { call.body = text ? JSON.parse(text) : undefined; } catch { /* seen below */ }
    this.calls.push(call);
    const f = this.faults.find((x) => x.at.test(`${call.method} ${path}`));
    if (f?.times !== undefined && --f.times <= 0) this.faults.splice(this.faults.indexOf(f), 1);
    if (f?.lost === "before") return null;
    const sorry = () => Response.json({ error: { code: f!.code ?? "ErrorX", message: f!.message ?? `Not now (${f!.status})` } }, { status: f!.status, headers: f!.headers });
    if (f?.status && !f.lost) { await f.wait; return sorry(); }
    let answer: Response;
    try { answer = this.does(call, url, text, ids); }
    catch (e) { if (!(e instanceof Refusal)) throw e; answer = Response.json({ error: { code: e.code, message: e.message } }, { status: e.status }); }
    f?.then?.();
    if (f?.wait) await f.wait;
    if (f?.lost) return f.status ? sorry() : null;
    if (f?.twist) { const said = f.twist(await answer.json(), url.searchParams); return typeof said === "string" ? new Response(said, { status: 200 }) : Response.json(said ?? null); }
    return answer;
  }
  private does(c: Call, url: URL, text: string, ids: string[]): Response {
    if (!this.calendar.has(c.token)) {
      if (this.graph.has(c.token)) throw new Refusal(403, "ErrorAccessDenied", "Access is denied. Check credentials and try again.");
      throw new Refusal(401, "InvalidAuthenticationToken", "Access token is not good");
    }
    if (text && (c.body === undefined || typeof c.body !== "object")) throw new Refusal(400, "BadRequest", "Unable to read JSON request payload.");
    if ((c.method === "POST" || c.method === "PATCH") && text && !/^application\/json/.test(c.headers["content-type"] ?? "")) throw new Refusal(415, "UnsupportedMediaType");
    // Whoever signed in as somebody else sees what is theirs.
    if (this.whose.has(c.token)) return Response.json({ value: c.path === "/me/calendars" ? [{ id: "foreign", name: "Somebody else's", hexColor: "", canEdit: true, isDefaultCalendar: true }] : [] });
    const [, , kind, id, part, more, act] = ids;
    if (kind === "events") return this.single(c, id, part);
    if (!id) {
      if (c.method === "GET") return this.paged(c, url, this.shelves.map((s) => ({ "@odata.id": "x", color: "auto", canShare: true, owner: { name: "Mia Müller", address: this.user }, ...s })));
      if (c.method !== "POST") throw new Refusal(405, "MethodNotAllowed");
      const name = c.body?.name;
      if (typeof name !== "string" || !name || Object.keys(c.body).some((k) => k !== "name" && k !== "color")) throw new Refusal(400, "ErrorInvalidRequest");
      if (this.shelves.some((s) => s.name.toLowerCase() === name.toLowerCase())) throw new Refusal(409, "ErrorFolderExists", "A folder with the specified name already exists.");
      const s = { id: `AAMk-cal-${++this.n}=`, name, hexColor: "", canEdit: true, isDefaultCalendar: false };
      this.shelves.push(s);
      return Response.json(s, { status: 201 });
    }
    const shelf = this.shelves.find((s) => s.id === id);
    if (!shelf) throw new Refusal(404, "ErrorItemNotFound", "The specified object was not found in the store.");
    if (part === "calendarView" && c.method === "GET") return more === "delta" ? this.delta(c, url, id) : this.view(c, url, id);
    if (part === "events" && more) return this.single(c, more, act);
    if (part === "events" && c.method === "POST") return this.make(c, shelf);
    throw new Refusal(405, "MethodNotAllowed");
  }
  private range(q: URLSearchParams) {
    const [from, to] = ["startDateTime", "endDateTime"].map((k) => { const v = q.get(k) ?? ""; return Date.parse(/(Z|[+-]\d\d:\d\d)$/.test(v) ? v : `${v}Z`); });
    if (!(from < to)) throw new Refusal(400, "ErrorInvalidParameter", "This request requires a time window specified by the query string parameters StartDateTime and EndDateTime.");
    if (to - from > 1825 * 86_400_000) throw new Refusal(400, "ErrorInvalidRequest", "The requested time window is too large: it may span at most 1825 days.");
    return { from, to };
  }
  private paged(c: Call, url: URL, all: object[], last: object = {}) {
    const skip = Number(c.query.get("$skiptoken") ?? 0), size = Math.min(this.page, Number(c.query.get("$top") ?? /maxpagesize=(\d+)/.exec(c.headers.prefer ?? "")?.[1] ?? 10));
    const fields = c.query.get("$select")?.split(","), next = new URL(url);
    next.searchParams.set("$skiptoken", `${skip + size}`);
    const value = all.slice(skip, skip + size).map((x) => (fields ? Object.fromEntries(Object.entries(x).filter(([k]) => k === "id" || k === "@odata.etag" || fields.includes(k))) : x));
    return Response.json({ "@odata.context": "x", value, ...(skip + size < all.length ? { "@odata.nextLink": next.href } : last) });
  }
  private view(c: Call, url: URL, calendar: string) {
    const r = this.range(c.query);
    return this.paged(c, url, [...this.events.values()].filter((e) => e.calendar === calendar).flatMap((e) => this.turns(e)).filter((e) => { const t = this.span(e); return t.from < r.to && (t.to > r.from || (t.from === t.to && t.from >= r.from)); }).map((e) => this.shown(e)));
  }
  private delta(c: Call, url: URL, calendar: string) {
    if (c.query.has("$select")) throw new Refusal(400, "ErrorInvalidUrlQuery", "The following parameters are not supported with change tracking over the 'CalendarView' resource: '$select'.");
    const key = c.query.get("$deltatoken"), was = key === null ? { calendar, since: -1, ...this.range(c.query) } : this.links.get(key);
    if (!was || was.calendar !== calendar) throw new Refusal(this.old.status, this.old.code, "The sync state is not found or no longer valid.");
    const { from, to, since } = was, name = `d${this.clock}-${++this.n}`, link = new URL(`${url.origin}${url.pathname}`);
    this.links.set(name, { calendar, from, to, since: this.clock });
    link.searchParams.set("$deltatoken", name);
    const seen = new Set<string>(), news = key === null ? [...this.events.values()].filter((e) => e.calendar === calendar) : this.changes.filter((x) => x.calendar === calendar && x.at > since && !seen.has(x.id) && seen.add(x.id));
    const rows = news.flatMap((x): object[] => {
      const e = this.events.get(x.id);
      if (!e || e.calendar !== calendar) return [{ "@odata.type": "#microsoft.graph.event", id: x.id, "@removed": { reason: "deleted" } }];
      // Of a series only the master is whole.
      return this.turns(e).filter((t) => { const s = this.span(t); return s.from < to && s.to >= from; }).map((t) => { const s = this.shown(t) as Record<string, unknown>; return t.id === e.id ? s : { "@odata.type": "#microsoft.graph.event", id: s.id, seriesMasterId: e.id, type: "occurrence", start: s.start, end: s.end }; });
    });
    return this.paged(c, url, rows, { "@odata.deltaLink": link.href });
  }
  private turns(e: GraphEvent): GraphEvent[] {
    if (!e.daily) return [e];
    return Array.from({ length: e.daily }, (_, i) => ({ ...e, id: `${e.id}.${i}`, start: e.start + i * 86_400_000, end: e.end + i * 86_400_000, ...(e.days ? { days: e.days.map((d) => new Date(Date.parse(d) + i * 86_400_000).toISOString().slice(0, 10)) as [string, string] } : {}) }));
  }
  private span(e: GraphEvent) { const [from, to] = e.days ? e.days.map((d) => (this.midnight === "utc" ? Date.parse(d) : moment({ dateTime: `${d}T00:00:00`, timeZone: e.zone }))) : [e.start, e.end]; return { from, to }; }
  private shown(e: GraphEvent): object {
    const { from, to } = this.span(e), turn = e.id.match(/^(.*)\.\d+$/)?.[1];
    return {
      "@odata.etag": `W/"tag-${e.tag}"`, id: e.id, changeKey: `tag-${e.tag}`, transactionId: e.transactionId, iCalUId: e.uid, subject: e.subject, bodyPreview: e.body, body: { contentType: "text", content: e.body }, isAllDay: !!e.days, isCancelled: e.isCancelled, isOrganizer: e.isOrganizer, responseRequested: e.responseRequested,
      originalStartTimeZone: e.zone, originalEndTimeZone: e.zone, seriesMasterId: turn ?? null, type: turn ? "occurrence" : e.daily ? "seriesMaster" : "singleInstance", showAs: e.showAs, webLink: `https://outlook.example/?item=${encodeURIComponent(e.id)}`, isOnlineMeeting: !!e.join, onlineMeeting: e.join ? { joinUrl: e.join } : null,
      responseStatus: { response: e.response, time: "0001-01-01T00:00:00Z" }, start: stamp(from), end: stamp(to), location: { displayName: e.where, locationType: "default" }, attendees: e.attendees, organizer: { emailAddress: { name: e.organizer.name, address: e.organizer.address } }, ...e.odd,
    };
  }
  /** What a wish says about an event. A time needs its clock, and a whole day begins at midnight there. */
  private wish(b: any, was?: GraphEvent): Partial<GraphEvent> {
    const KNOWN = ["subject", "start", "end", "isAllDay", "location", "attendees", "transactionId", "body", "showAs", "isReminderOn", "reminderMinutesBeforeStart", "responseRequested"], odd = Object.keys(b).find((k) => !KNOWN.includes(k));
    if (odd) throw new Refusal(400, "RequestBodyRead", `The property '${odd}' does not exist on type 'microsoft.graph.event'.`);
    const out: Partial<GraphEvent> = {};
    if (b.subject !== undefined) out.subject = b.subject;
    if (b.location !== undefined) out.where = b.location?.displayName ?? "";
    if (b.attendees !== undefined) out.attendees = b.attendees.map((a: Guest) => ({ ...a, status: { response: "none" } }));
    if (b.body !== undefined) out.body = b.body.content;
    if (b.showAs !== undefined) out.showAs = b.showAs;
    if (b.start || b.end || b.isAllDay !== undefined) {
      const all = b.isAllDay ?? !!was?.days, bad = (what: string) => new Refusal(400, "ErrorPropertyValidationFailure", what);
      if (all !== !!was?.days || !was) if (!b.start || !b.end) throw bad("At least one property failed validation.");
      const t = [b.start, b.end].map((x: Stamp | undefined, i) => { if (!x) return null; if (typeof x.dateTime !== "string" || !x.timeZone) throw bad("A time needs its zone"); try { return { at: moment(x), day: x.dateTime.slice(0, 10), clock: x.dateTime.slice(11, 19), zone: x.timeZone }; } catch { throw bad(`The ${i ? "end" : "start"} is no time`); } });
      if (all) {
        const days = t.map((x, i) => { if (x && x.clock !== "00:00:00") throw bad("The Event.Start property for an all-day event needs to be set to midnight."); return x?.day ?? was!.days![i]; }) as [string, string];
        if (days[0] >= days[1]) throw bad("The duration of an event marked as All day must be at least 24 hours.");
        Object.assign(out, { days, start: 0, end: 0 });
      } else Object.assign(out, { days: undefined, start: t[0]?.at ?? was!.start, end: t[1]?.at ?? was!.end });
      if (!all && out.start! > out.end!) throw bad("The end is before the start");
      if (t[0]) out.zone = t[0].zone;
    }
    return out;
  }
  private make(c: Call, shelf: GraphShelf) {
    if (!shelf.canEdit) throw new Refusal(403, "ErrorAccessDenied", "Access is denied.");
    const id: string | undefined = c.body?.transactionId, before = id === undefined ? undefined : this.wishes.get(id);
    if (before) {
      if (this.repeat === "conflict") throw new Refusal(409, "ErrorDuplicateTransactionId", "Your request can't be completed. The TransactionId is already being used.");
      const e = this.events.get(before);
      if (e) return Response.json(this.shown(e), { status: 201 });
    }
    const wish = this.wish(c.body);
    if (!c.body.start || !c.body.end) throw new Refusal(400, "ErrorPropertyValidationFailure");
    const e = this.put({ ...wish, calendar: shelf.id, transactionId: id ?? null });
    if (id) this.wishes.set(id, e.id);
    if (e.attendees.length) this.told.push({ what: "invited", subject: e.subject, to: e.attendees.map((a) => a.emailAddress.address) });
    return Response.json(this.shown(e), { status: 201 });
  }
  private single(c: Call, id: string, act?: string): Response {
    const own = this.events.get(id), e = own ?? [...this.events.values()].flatMap((x) => (x.daily ? this.turns(x) : [])).find((x) => x.id === id);
    if (!e) throw new Refusal(404, "ErrorItemNotFound", "The specified object was not found in the store.");
    const match = c.headers["if-match"];
    if (match !== undefined && match !== "*" && match !== `W/"tag-${e.tag}"`) throw new Refusal(412, "ErrorIrresolvableConflict", "The send or update operation could not be performed because the change key passed in the request does not match the current change key for the item.");
    const to = e.attendees.map((a) => a.emailAddress.address);
    if (!act && c.method === "GET") { const full = this.shown(e), fields = c.query.get("$select")?.split(","); return Response.json(fields ? Object.fromEntries(Object.entries(full).filter(([k]) => k === "id" || k === "@odata.etag" || fields.includes(k))) : full); }
    if (!own) throw new Refusal(400, "FakeNoSeries", "The fake changes no single time of a series");
    if (!act && c.method === "PATCH") {
      const wish = this.wish(c.body, e);
      this.alter(id, wish);
      if (to.length && e.isOrganizer) this.told.push({ what: "updated", subject: own.subject, to });
      return Response.json(this.shown(own));
    }
    if (!act && c.method === "DELETE") {
      this.drop(id);
      if (to.length && e.isOrganizer) this.told.push({ what: "cancelled", subject: e.subject, to });
      return new Response(null, { status: 204 });
    }
    const answer = { accept: "accepted", tentativelyAccept: "tentativelyAccepted", decline: "declined" }[act ?? ""];
    if (!answer || c.method !== "POST") throw new Refusal(405, "MethodNotAllowed");
    if (e.isOrganizer) throw new Refusal(400, "ErrorInvalidRequest", "Your request can't be completed. You can't respond to this meeting because you're the meeting organizer.");
    const send = c.body?.sendResponse ?? true;
    if (send && !e.responseRequested) throw new Refusal(400, "ErrorInvalidRequest", "Your request can't be completed. The meeting organizer hasn't requested a response.");
    if (send) this.told.push({ what: answer, subject: e.subject, to: [e.organizer.address] });
    // What is declined leaves the calendar.
    if (answer === "declined") this.drop(id); else this.alter(id, { response: answer });
    return new Response(null, { status: 202 });
  }

  get place() {
    const at = this.at, smtp = { host: "localhost", port: this.box.smtpPort };
    return { client: "test-client", authority: at, graph: at, imap: { host: "localhost", port: this.box.imapPort }, smtp, smtpWork: smtp };
  }
  /** `as`: they sign in as somebody else than the mailbox. */
  async browse(url: string, how: "yes" | "no" = "yes", as = this.user) {
    const q = new URL(url).searchParams, code = `code-${++this.n}`, back = new URL(q.get("redirect_uri")!);
    this.codes.set(code, { q, user: as });
    back.search = `${new URLSearchParams({ state: q.get("state")!, ...(how === "yes" ? { code } : { error: "access_denied", error_description: "The user has denied access" }) })}`;
    return fetch(back);
  }
  stop() { this.server.closeAllConnections(); this.server.close(); }
}
