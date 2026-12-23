// A mail server and an AI service on this machine, for the tests. Its certificate is made for each run.
import { mkdtempSync, readFileSync } from "node:fs";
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

/** Microsoft's sign-in and the part of Graph that sends. `browse` does what the person does in the browser. */
export class FakeMicrosoft {
  asked: Record<string, string>[] = [];
  posted: { token: string; raw: string }[] = [];
  /** The tokens that open the mail, and those that send. */
  mail = new Set<string>(); graph = new Set<string>();
  lasting = new Set<string>();
  life = 3600;
  /** What the token page answers instead. */
  wrong: { status: number; body: object } | null = null;
  /** What sending answers instead. */
  full: { status: number; body: object } | null = null;
  tid = "9188040d-6c67-4c5b-b112-36a304b66dad";
  private codes = new Map<string, URLSearchParams>();
  private n = 0;
  constructor(readonly user: string, readonly box: FakeMail) { box.tokens = (t) => this.mail.has(t); }
  private server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (req) => {
    const path = new URL(req.url).pathname;
    if (path === "/token") {
      const q = Object.fromEntries(new URLSearchParams(await req.text()));
      this.asked.push(q);
      if (this.wrong) return Response.json(this.wrong.body, { status: this.wrong.status });
      const no = (error: string) => Response.json({ error, error_description: `AADSTS70000: ${error}.\r\nTrace ID: x` }, { status: 400 });
      if (q.client_id !== "test-client" || q.client_secret) return no("invalid_client");
      if (q.grant_type === "authorization_code") {
        const was = this.codes.get(q.code);
        this.codes.delete(q.code);
        const { createHash } = await import("node:crypto");
        if (!was || was.get("redirect_uri") !== q.redirect_uri || createHash("sha256").update(q.code_verifier).digest("base64url") !== was.get("code_challenge")) return no("invalid_grant");
      } else if (!this.lasting.has(q.refresh_token)) return no("invalid_grant");
      // One service at a time.
      const mail = q.scope.includes("outlook.office.com"), graph = q.scope.includes("graph.microsoft.com");
      if (mail === graph) return no("invalid_scope");
      const token = `access-${++this.n}`, refresh = `lasting-${this.n}`;
      (mail ? this.mail : this.graph).add(token);
      this.lasting.add(refresh);
      const who = Buffer.from(JSON.stringify({ name: "Mia Müller", preferred_username: this.user, email: this.user, tid: this.tid })).toString("base64url");
      return Response.json({ access_token: token, refresh_token: refresh, expires_in: this.life, id_token: `e30.${who}.sig` });
    }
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
    return new Response(null, { status: 404 });
  } });
  get place() {
    const at = `http://127.0.0.1:${this.server.port}`, smtp = { host: "localhost", port: this.box.smtpPort };
    return { client: "test-client", authority: at, graph: at, imap: { host: "localhost", port: this.box.imapPort }, smtp, smtpWork: smtp };
  }
  async browse(url: string, how: "yes" | "no" = "yes") {
    const q = new URL(url).searchParams, code = `code-${++this.n}`, back = new URL(q.get("redirect_uri")!);
    this.codes.set(code, q);
    back.search = `${new URLSearchParams({ state: q.get("state")!, ...(how === "yes" ? { code } : { error: "access_denied", error_description: "The user has denied access" }) })}`;
    return fetch(back);
  }
  stop() { this.server.stop(true); }
}
