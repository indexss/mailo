// Mail servers over TLS: a line reader, and the parts of IMAP (RFC 3501, 6851, 4315) and SMTP (RFC 5321) mailo uses.
import { resolve4 } from "node:dns/promises";
import { connect as plain } from "node:net";
import { connect, type TLSSocket } from "node:tls";
import type { Known, Own, Server } from "./types";

/** `ca` trusts one more certificate; only the tests' own server uses it. */
export type Target = Server & { ca?: string; /** One of the machines behind the name. */ at?: string; /** Lets go of the connection. */ signal?: AbortSignal };
export class MailError extends Error {
  constructor(message: string, readonly kind: "login" | "network" | "refused" | "locked" | "unsure"
    /** About a mailo server. */
    | "offline" | "badlink" | "openline" | "badkey" | "oldserver" | "newserver" | "taken" | "notmoved" | "busy"
    /** Another version of the draft was sent. */
    | "gone") { super(message); }
}

/** Speaks SMTP in the open just far enough to ask for TLS. */
function begun(host: string, port: number): Promise<ReturnType<typeof plain>> {
  return new Promise((resolve, reject) => {
    const socket = plain({ host, port }), steps = ["EHLO localhost\r\n", "STARTTLS\r\n"];
    let text = "";
    const fail = (e?: Error) => { clearTimeout(timer); socket.destroy(); reject(new MailError(`${host}: ${e?.message || "The connection was closed"}`, "network")); };
    const timer = setTimeout(() => fail(new Error("The server did not answer in time")), 15_000), closed = () => fail();
    socket.on("error", fail);
    socket.on("close", closed);
    socket.on("data", function heard(d: Buffer) {
      text += d.toString("latin1");
      const m = text.match(/^(?:\d{3}-[^\n]*\n)*(\d)\d{2}(?: [^\n]*)?\n/);
      if (!m) return;
      // Nothing said before TLS may count after it.
      if (m[1] !== "2" || m[0].length !== text.length) { fail(new Error("The server offers no TLS")); return; }
      text = "";
      const next = steps.shift();
      if (next) { socket.write(next); return; }
      clearTimeout(timer);
      socket.off("data", heard);
      socket.off("error", fail);
      socket.off("close", closed);
      resolve(socket);
    });
  });
}
/** A password, or a token for a user whose name there may be another one. */
export type Key = string | { token: string };
const bearer = (user: string, token: string) => Buffer.from(`user=${user}\x01auth=Bearer ${token}\x01\x01`).toString("base64");

class Wire {
  private data = Buffer.alloc(0);
  private wake: (() => void) | null = null;
  private failure: Error | null = null;
  private constructor(private socket: TLSSocket) {
    // The system itself notices a connection that died in silence, without waking this program.
    socket.setKeepAlive(true, 120_000);
    socket.on("data", (d: Buffer) => { this.data = this.data.length ? Buffer.concat([this.data, d]) : d; this.wake?.(); });
    const end = (e?: Error) => { this.failure ??= new MailError(e?.message || "The connection was closed", "network"); this.wake?.(); };
    socket.on("error", end);
    socket.on("close", () => end());
    socket.setTimeout(45_000, () => socket.destroy(new Error("The server did not answer in time")));
  }
  static async open({ host, port, ca, start, at, signal }: Target): Promise<Wire> {
    const under = start ? await begun(host, port) : null;
    return new Promise((resolve, reject) => {
      const socket = connect({ ...(under ? { socket: under } : { host: at ?? host, port }), servername: host, ...(ca ? { ca } : {}) }, () => { socket.off("error", fail); resolve(new Wire(socket)); });
      const fail = (e: Error) => reject(new MailError(`${host}: ${e.message}`, "network"));
      socket.once("error", fail);
      signal?.addEventListener("abort", () => socket.destroy(new Error("No longer needed")), { once: true });
      setTimeout(() => { if (socket.connecting) socket.destroy(new Error("The server did not answer in time")); }, 15_000);
    });
  }
  get open() { return !this.failure; }
  write(d: string | Buffer) { this.socket.write(d as string); }
  close() { this.failure ??= new MailError("The connection was closed", "network"); this.socket.destroy(); }
  /** Lets an idle connection live between two syncs. */
  patience(ms: number) { this.socket.setTimeout(ms); }
  private async more() {
    if (this.failure) throw this.failure;
    await new Promise<void>((r) => (this.wake = r));
    this.wake = null;
  }
  async line(): Promise<string> {
    let from = 0;
    for (;;) {
      const i = this.data.indexOf("\r\n", from);
      if (i >= 0) { const l = this.data.subarray(0, i).toString("latin1"); this.data = this.data.subarray(i + 2); return l; }
      from = Math.max(0, this.data.length - 1);
      await this.more();
    }
  }
  async bytes(n: number): Promise<Buffer> {
    while (this.data.length < n) await this.more();
    const b = Buffer.from(this.data.subarray(0, n));
    this.data = this.data.subarray(n);
    return b;
  }
}

export type Token = string | Buffer | Token[];
type Response = { line: string; tokens: Token[] };

export function tokens(parts: (string | Buffer)[]): Token[] {
  const stack: Token[][] = [[]];
  for (const p of parts) {
    if (typeof p !== "string") { stack.at(-1)!.push(p); continue; }
    for (const m of p.matchAll(/"((?:\\.|[^"\\])*)"|\(|\)|[^\s()"]+/g)) {
      if (m[0] === "(") stack.push([]);
      else if (m[0] === ")") { if (stack.length > 1) { const l = stack.pop()!; stack.at(-1)!.push(l); } }
      else stack.at(-1)!.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, "$1") : m[0]);
    }
  }
  return stack[0];
}

/** Folder names travel in IMAP's own UTF-7. */
export const folderName = {
  encode: (s: string) => s.replace(/&/g, "&-").replace(/[^\x20-\x7e]+/g, (r) => `&${Buffer.from(r, "utf16le").swap16().toString("base64").replace(/=+$/, "").replace(/\//g, ",")}-`),
  decode: (s: string) => s.replace(/&([^-]*)-/g, (_, b: string) => (b ? Buffer.from(b.replace(/,/g, "/"), "base64").swap16().toString("utf16le") : "&")),
};
const quote = (s: string) => `"${s.replace(/[\r\n]/g, "").replace(/(["\\])/g, "\\$1")}"`;

/** `words`: any of them, anywhere in the mail. `with`: a person who wrote it or got it. */
export type Query = { words?: string[]; from?: string; with?: string; since?: number; until?: number };
export type Fetched = { uid: number; flags: string[]; size: number; date: number; raw: Buffer | null };

export class Imap {
  private n = 0;
  private capabilities = "";
  selected: { name: string; exists: number; validity: number } | null = null;
  private constructor(private wire: Wire) {}
  get open() { return this.wire.open; }
  close() { this.wire.close(); }

  private static good = new Map<string, string>();
  /** Logs in where one name stands for many machines, some of which take the login and then say nothing: after `ms` without an answer the next is tried too, and the first to let us in is kept. */
  static async loginAny(server: Target, user: string, key: Key, ms: number): Promise<Imap> {
    const all = await resolve4(server.host).catch(() => [] as string[]), last = Imap.good.get(server.host);
    const where: (string | undefined)[] = [...all].sort((a, b) => Number(b === last) - Number(a === last)).slice(0, 4);
    // The name alone is tried again where it leads to one machine only: another one may answer behind it.
    while (where.length < 3) where.push(where[0]);
    return new Promise((resolve, reject) => {
      const tries: AbortController[] = [];
      let open = 0, over = false, timer: ReturnType<typeof setTimeout> | undefined;
      const next = () => {
        clearTimeout(timer);
        if (over || !where.length) return;
        const at = where.shift(), c = new AbortController();
        tries.push(c);
        open++;
        timer = setTimeout(next, ms);
        Imap.login({ ...server, at, signal: c.signal }, user, key).then((imap) => {
          if (over) { imap.close(); return; }
          over = true;
          clearTimeout(timer);
          if (at) Imap.good.set(server.host, at);
          for (const t of tries) if (t !== c) t.abort();
          resolve(imap);
        }, (e) => {
          open--;
          if (over) return;
          // A clear no counts, unless another machine is still being asked.
          if (open || (where.length && !(e instanceof MailError && e.kind === "login"))) { if (!open) next(); return; }
          over = true;
          clearTimeout(timer);
          reject(e);
        });
      };
      next();
    });
  }
  static async login(server: Target, user: string, key: Key): Promise<Imap> {
    const imap = new Imap(await Wire.open(server));
    try {
      await imap.wire.line();
      // A refused token is explained first, and the refusal comes after an empty line.
      try { await (typeof key === "string" ? imap.run(`LOGIN ${quote(user)} ${quote(key)}`) : imap.run(`AUTHENTICATE XOAUTH2 ${bearer(user, key.token)}`, [Buffer.from("\r\n")])); }
      catch (e) { throw e instanceof MailError && e.kind === "refused" ? new MailError(e.message, "login") : e; }
      imap.capabilities = (await imap.run("CAPABILITY")).map((r) => r.line).join(" ").toUpperCase();
      // Some Chinese providers refuse clients that do not say who they are.
      if (imap.has("ID")) await imap.run('ID ("name" "mailo" "version" "0.1")').catch(() => {});
      return imap;
    } catch (e) { imap.close(); throw e; }
  }
  private has(c: string) { return this.capabilities.split(/\s+/).includes(c); }

  private async response(): Promise<Response> {
    const parts: (string | Buffer)[] = [];
    for (;;) {
      const line = await this.wire.line();
      const m = line.match(/\{(\d+)\}$/);
      if (!m) { parts.push(line); break; }
      parts.push(line.slice(0, m.index), await this.wire.bytes(Number(m[1])));
    }
    return { line: parts.filter((p) => typeof p === "string").join(" "), tokens: tokens(parts) };
  }
  /** `pieces`: what follows each literal the command announces, sent when the server asks for it. */
  async run(command: string, pieces: Buffer[] = [], patience = 45_000): Promise<Response[]> {
    const tag = `m${++this.n}`;
    this.wire.patience(patience);
    this.wire.write(`${tag} ${command}\r\n`);
    const out: Response[] = [];
    for (;;) {
      const r = await this.response();
      if (r.line.startsWith("+") && pieces.length) { this.wire.write(pieces.shift()!); continue; }
      if (r.line.startsWith("* BYE") && !command.startsWith("LOGOUT")) { this.close(); throw new MailError(r.line.slice(6), "network"); }
      if (!r.line.startsWith(`${tag} `)) { out.push(r); continue; }
      this.wire.patience(10 * 60_000);
      out.push(r);
      if (/^\S+ OK/i.test(r.line)) return out;
      throw new MailError(charsetFree(r.line.replace(/^\S+ (NO|BAD) /i, "")), "refused");
    }
  }

  /** The account's folders by what they are for, from the server's own marks or, without them, from their names; and in `own` all the others, as a tree. */
  async folders(): Promise<{ names: Partial<Record<Known, string>>; own: Own[] }> {
    const found: Partial<Record<Known, string>> = { inbox: "INBOX" };
    const all = (await this.run('LIST "" "*"')).filter((r) => /^\* X?LIST/i.test(r.line)).map((r) => ({ flags: (r.tokens[2] as string[]).map((f) => String(f).toLowerCase()), cut: String(r.tokens[3]), name: String(r.tokens[4]) }));
    const marks = { sent: "\\sent", archive: "\\archive", trash: "\\trash", spam: "\\junk" };
    // Without marks a name decides, but only one at the top or on the shelf all folders stand on: "Work/Trash" is a folder like any other.
    const top = (f: { name: string; cut: string }) => { const p = f.cut && f.cut !== "NIL" ? f.name.split(f.cut) : [f.name]; return p.length === 1 || (p.length === 2 && SHELF.test(folderName.decode(p[0]))) ? folderName.decode(p.at(-1)!) : ""; };
    const shut = (f: { flags: string[] }) => f.flags.some((x) => x === "\\noselect" || x === "\\nonexistent");
    const called = { sent: /^(sent( (messages|items|mail))?|已发送(邮件)?)$/i, archive: /^(archives?|归档|存档)$/i, trash: /^(trash|deleted( (messages|items))?|已删除(邮件)?)$/i, spam: /^(junk( e-?mail)?|spam|垃圾邮件)$/i };
    for (const k of Object.keys(marks) as (keyof typeof marks)[]) {
      const open = all.filter((f) => !shut(f));
      const hit = open.find((f) => f.flags.includes(marks[k])) ?? (k === "archive" ? open.find((f) => f.flags.includes("\\all")) : undefined) ?? (k === "spam" ? open.find((f) => f.flags.includes("\\spam")) : undefined)
        ?? open.find((f) => called[k].test(top(f)));
      if (hit) found[k] = hit.name;
    }
    const taken = new Set(Object.values(found));
    // Starred mail has a place of its own in mailo; a folder that only holds others cannot be opened.
    const mine = all.filter((f) => !taken.has(f.name) && f.name.toUpperCase() !== "INBOX" && !shut(f) && !f.flags.includes("\\flagged"));
    const names = new Set(mine.map((f) => f.name));
    return { names: found, own: mine.map((f) => {
      const parts = f.cut && f.cut !== "NIL" ? f.name.split(f.cut) : [f.name];
      const above = parts.slice(1).map((_, i) => parts.slice(0, i + 1).join(f.cut)).filter((n) => names.has(n));
      // The shelf all folders of a Gmail or QQ mailbox stand on says nothing.
      const from = above.length ? above.at(-1)!.split(f.cut).length : parts.length > 1 && SHELF.test(folderName.decode(parts[0])) ? 1 : 0;
      return { id: `/${f.name}` as const, name: folderName.decode(parts.slice(from).join(f.cut)), depth: above.length, path: folderName.decode((parts.length > 1 && SHELF.test(folderName.decode(parts[0])) ? parts.slice(1) : parts).join("/")) };
    }) };
  }
  async createArchive(): Promise<string> {
    // QQ only takes folders of the user's inside "其他文件夹".
    for (const name of ["Archive", folderName.encode("其他文件夹/归档")]) {
      try { await this.run(`CREATE ${quote(name)}`); return name; } catch (e) { if (!(e instanceof MailError) || e.kind !== "refused") throw e; }
    }
    throw new MailError("The server did not let mailo create an archive folder", "refused");
  }
  async select(name: string) {
    const r = await this.run(`SELECT ${quote(name)}`);
    const text = r.map((x) => x.line).join("\n");
    this.selected = { name, exists: Number(text.match(/^\* (\d+) EXISTS/im)?.[1] ?? 0), validity: Number(text.match(/UIDVALIDITY (\d+)/i)?.[1] ?? 0) };
    return this.selected;
  }
  async fetch(set: string, what: string, byUid: boolean): Promise<Fetched[]> {
    const out: Fetched[] = [];
    for (const r of await this.run(`${byUid ? "UID " : ""}FETCH ${set} (${what})`)) {
      if (!/^\* \d+ FETCH/i.test(r.line)) continue;
      const list = r.tokens[3] as Token[];
      const f: Fetched = { uid: 0, flags: [], size: 0, date: 0, raw: null };
      for (let i = 0; i + 1 < list.length; i += 2) {
        const [key, value] = [String(list[i]).toUpperCase(), list[i + 1]];
        if (key === "UID") f.uid = Number(value);
        else if (key === "FLAGS") f.flags = (value as string[]).map((x) => String(x).toLowerCase());
        else if (key === "RFC822.SIZE") f.size = Number(value);
        else if (key === "INTERNALDATE") f.date = Date.parse(String(value).trim().replace(/^(\d+)-(\w+)-(\d+)/, "$1 $2 $3")) || 0;
        // `BODY[HEADER.FIELDS (…)] …` falls into four parts.
        else if (key === "BODY[HEADER.FIELDS") { const v = list[i + 3]; f.raw = Buffer.isBuffer(v) ? v : Buffer.from(String(v ?? ""), "latin1"); i += 2; }
        else if (key.startsWith("BODY[")) f.raw = Buffer.isBuffer(value) ? value : Buffer.from(String(value), "latin1");
      }
      if (f.uid) out.push(f);
    }
    return out;
  }
  private rouse: (() => void) | null = null;
  /** Ends a wait begun with `idle` at once. */
  stir() { this.stirred = true; this.rouse?.(); }
  private stirred = false;
  get pushes() { return this.has("IDLE") && !this.deaf; }
  /** Set when the server offers IDLE and does not keep to it. */
  deaf = false;
  /** Gmail's search covers all of its mail, in every language. */
  get gmail() { return this.has("X-GM-EXT-1"); }
  /** Waits until the server reports a change in the selected folder (IDLE, RFC 2177), at most `ms`, or without IDLE just waits. Then asks once itself: `missed` tells that the server had news and kept silent. */
  async idle(ms: number): Promise<{ arrived: boolean; changed: boolean; missed: boolean }> {
    this.stirred = false;
    const heard: string[] = [];
    const news = (l: string) => /^\* \d+ (EXISTS|EXPUNGE|FETCH)/i.test(l);
    let quiet = !this.pushes;
    if (!quiet) {
      const tag = `m${++this.n}`;
      let done = false;
      const stop = () => { if (done) return; done = true; this.wire.patience(10_000); this.wire.write("DONE\r\n"); };
      this.wire.patience(ms + 15_000);
      this.wire.write(`${tag} IDLE\r\n`);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        for (;;) {
          const { line } = await this.response();
          if (line.startsWith("+")) { this.rouse = stop; timer = setTimeout(stop, ms); if (this.stirred) stop(); }
          // A no instead of a go-ahead: from here on it is asked every now and then.
          else if (line.startsWith(`${tag} `)) { if (!this.rouse) this.deaf = quiet = true; break; }
          else if (line.startsWith("* BYE")) { this.close(); throw new MailError(line.slice(6), "network"); }
          else if (news(line)) { heard.push(line); stop(); }
        }
      } finally { clearTimeout(timer); this.rouse = null; }
    }
    if (quiet) await new Promise<void>((r) => { const timer = setTimeout(r, Math.min(ms, 60_000)); this.rouse = () => { clearTimeout(timer); r(); }; if (this.stirred) this.rouse(); });
    this.rouse = null;
    const told = heard.length > 0;
    if (!told) heard.push(...(await this.run("NOOP", undefined, 10_000)).map((r) => r.line).filter(news));
    return { arrived: heard.some((l) => /EXISTS/i.test(l)), changed: heard.length > 0, missed: !told && heard.length > 0 };
  }
  flag(uid: number, flag: "\\Seen" | "\\Flagged", on: boolean) { return this.run(`UID STORE ${uid} ${on ? "+" : "-"}FLAGS.SILENT (${flag})`); }
  /** Copies a mail and returns its number in the other folder, with the folder's own, when the server tells them. */
  async copy(uid: number, to: string) { return landed(await this.run(`UID COPY ${uid} ${quote(to)}`)); }
  /** Whether the server moves a mail in one go. Without that it is copied and then erased. */
  get moves() { return this.has("MOVE"); }
  /** Moves a mail and returns the same. */
  async move(uid: number, to: string) { return landed(await this.run(`UID MOVE ${uid} ${quote(to)}`)); }
  async erase(uid: number) {
    await this.run(`UID STORE ${uid} +FLAGS.SILENT (\\Deleted)`);
    // A plain EXPUNGE would also remove mail other clients marked, so it is left to the server without UIDPLUS. Marked it is as good as gone, also when the server does not clear up at once.
    if (this.has("UIDPLUS")) await this.run(`UID EXPUNGE ${uid}`).catch((e) => { if (!(e instanceof MailError && e.kind === "refused")) throw e; });
  }
  /** The letterheads in the selected folder that have this very Message-ID, looking through the newest itself where the server's search does not know it. The search also finds answers, which only name it. Without a Message-ID, all of the newest. `sure`: what is not among them is not in the folder. */
  async heads(msgid: string): Promise<{ list: Fetched[]; sure: boolean }> {
    const n = this.selected?.exists ?? 0;
    const newest = async (many: number) => (n ? await this.fetch(`${Math.max(1, n - many + 1)}:*`, HEAD, false) : []);
    if (!msgid) return { list: await newest(100), sure: n <= 100 };
    const mine = (l: Fetched[]) => l.filter((f) => idOf(f) === msgid);
    const named = await this.named(msgid), uids = (named ?? []).slice(-200);
    const hit = uids.length ? mine(await this.fetch(uids.join(","), HEAD, true)) : [];
    const sure = !!named && named.length <= 200 && (await this.trusted());
    return { list: hit.length || sure ? hit : mine(await newest(30)), sure: sure || n <= 30 };
  }
  /** Null when the server would not say. */
  private async named(msgid: string): Promise<number[] | null> {
    const r = await this.run(`UID SEARCH HEADER Message-ID ${quote(msgid)}`).catch((e) => { if (e instanceof MailError && e.kind === "refused") return null; throw e; });
    return r && r.flatMap((x) => (/^\* SEARCH/i.test(x.line) ? (x.line.match(/\d+/g) ?? []).map(Number) : []));
  }
  /** Whether "nothing found" can be believed: the server must find a mail that is surely there. */
  private async trusted(): Promise<boolean> {
    const s = this.selected, key = s && `${s.validity} ${s.name}`;
    if (!s?.exists || !key) return true;
    const known = this.finds.get(key);
    if (known !== undefined) return known;
    const last = (await this.fetch(`${s.exists}:*`, HEAD, false)).at(-1), msgid = last && idOf(last);
    if (!msgid) return false;
    const found = !!(await this.named(msgid))?.includes(last.uid);
    this.finds.set(key, found);
    return found;
  }
  private finds = new Map<string, boolean>();
  /** The uids of the mails in the selected folder that fit. The server counts whole days and knows no time zones: `since` and `until` come out a day wide. */
  async search(q: Query): Promise<number[]> {
    const day = (ms: number) => { const d = new Date(ms); return `${d.getUTCDate()}-${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]}-${d.getUTCFullYear()}`; };
    type Part = string | { text: string };
    const any = (l: Part[][]): Part[] => l.flatMap((x, i) => (i < l.length - 1 ? ["OR", ...x] : x));
    const parts: Part[] = [
      ...(q.since ? [`SINCE ${day(q.since - 86_400_000)}`] : []), ...(q.until ? [`BEFORE ${day(q.until + 2 * 86_400_000)}`] : []),
      ...(q.from ? ["FROM", { text: q.from }] : []), ...(q.with ? any(["FROM", "TO", "CC"].map((k) => [k, { text: q.with! }])) : []),
      ...(q.words?.length ? any(q.words.slice(0, 12).map((w) => ["TEXT", { text: w }])) : []),
    ];
    if (!parts.length) return [];
    // Anything but plain English travels as a literal, whose length is announced first.
    const plain = (s: string) => /^[\x20-\x7e]*$/.test(s);
    const out: Buffer[] = [Buffer.from(`UID SEARCH ${parts.some((p) => typeof p !== "string" && !plain(p.text)) ? "CHARSET UTF-8 " : ""}`)];
    parts.forEach((p, i) => {
      const end = i < parts.length - 1 ? " " : "";
      const add = (s: string | Buffer) => (out[out.length - 1] = Buffer.concat([out.at(-1)!, Buffer.from(s as string)]));
      if (typeof p === "string") add(p + end);
      else if (plain(p.text)) add(quote(p.text) + end);
      else { const t = Buffer.from(p.text.replace(/[\r\n]/g, " ")); add(`{${t.length}}`); out.push(Buffer.concat([t, Buffer.from(end)])); }
    });
    const [first, ...rest] = out;
    const r = await this.run(first.toString(), rest.map((b) => Buffer.concat([b, Buffer.from("\r\n")])), 60_000);
    return r.flatMap((x) => (/^\* SEARCH/i.test(x.line) ? (x.line.match(/\d+/g) ?? []).map(Number) : []));
  }
  /** The numbers a range covers in the selected folder. */
  async within(range: string): Promise<number[]> { return (await this.run(`UID SEARCH UID ${range}`)).flatMap((x) => (/^\* SEARCH/i.test(x.line) ? (x.line.match(/\d+/g) ?? []).map(Number) : [])); }
  append(folder: string, raw: Buffer) { return this.run(`APPEND ${quote(folder)} (\\Seen) {${raw.length}}`, [Buffer.concat([raw, Buffer.from("\r\n")])]); }
}
/** The shelf all folders of a Gmail or QQ mailbox stand on. */
const SHELF = /^(\[.+\]|INBOX|其他文件夹)$/i;
/** What tells one mail from another. */
export const HEAD = "UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (MESSAGE-ID FROM SUBJECT DATE)]";
const idOf = (f: Fetched) => f.raw?.toString("latin1").replace(/\r?\n[ \t]+/g, " ").match(/^message-id:[^<\r\n]*(<[^>]+>)/im)?.[1] ?? "";
/** A mail's number, and the number of the folder it holds in. */
export type Spot = { uid: number; validity: number };
const landed = (r: Response[]): Spot | null => { const m = r.map((x) => x.line).join(" ").match(/COPYUID (\d+) \S+ (\d+)\]/i); return m && { uid: Number(m[2]), validity: Number(m[1]) }; };
const charsetFree = (s: string) => Buffer.from(s, "latin1").toString("utf8");

export class Smtp {
  private constructor(private wire: Wire) {}
  private async reply(expect: string): Promise<string> {
    let text = "";
    for (;;) {
      const l = await this.wire.line();
      text += `${l.slice(4)} `;
      if (l[3] === "-") continue;
      if (l.startsWith(expect)) return text;
      throw new MailError(charsetFree(`${l.slice(0, 3)} ${text.trim()}`), /^(535|534|334)/.test(l) ? "login" : "refused");
    }
  }
  private say(line: string, expect: string) { this.wire.write(`${line}\r\n`); return this.reply(expect); }
  static async login(server: Target, user: string, key: Key): Promise<Smtp> {
    const smtp = new Smtp(await Wire.open(server));
    try {
      if (!server.start) await smtp.reply("220");
      await smtp.say("EHLO localhost", "250");
      if (typeof key === "string") await smtp.say(`AUTH PLAIN ${Buffer.from(`\0${user}\0${key}`).toString("base64")}`, "235");
      else await smtp.say(`AUTH XOAUTH2 ${bearer(user, key.token)}`, "235");
      return smtp;
    } catch (e) { smtp.close(); throw e; }
  }
  async send(from: string, to: string[], raw: Buffer) {
    const safe = (a: string) => { if (!/^[^\s<>\r\n]+@[^\s<>\r\n]+$/.test(a)) throw new MailError(`Not an address: ${a}`, "refused"); return a; };
    await this.say(`MAIL FROM:<${safe(from)}>`, "250");
    for (const t of to) await this.say(`RCPT TO:<${safe(t)}>`, "25");
    await this.say("DATA", "354");
    this.wire.write(Buffer.from(raw.toString("latin1").replace(/^\./gm, ".."), "latin1"));
    // Cut off here, the server may have taken it all the same.
    await this.say(raw.toString("latin1").endsWith("\r\n") ? "." : "\r\n.", "250").catch((e) => { throw e instanceof MailError && e.kind === "refused" ? e : new MailError((e as Error).message, "unsure"); });
  }
  close() { this.wire.close(); }
}
