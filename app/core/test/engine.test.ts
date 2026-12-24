import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Engine } from "../engine";
import { memory } from "../secrets";
import { Store } from "../store";
import type { Draft, Event } from "../types";
import { ca, FakeMail, fakeAi, temporary, type Options } from "./fake";

const running: { engine: Engine; ai?: { stop: () => void } }[] = [];
afterEach(async () => { for (const r of running.splice(0)) { await r.engine.close(200); r.ai?.stop(); } });

const letter = (n: number, o: { from?: string; subject?: string; body?: string; headers?: string } = {}) =>
  `From: ${o.from ?? `Person ${n} <p${n}@example.org>`}\nTo: me@x.org\nSubject: ${o.subject ?? `Mail ${n}`}\nMessage-ID: <${n}@example.org>\nDate: Mon, 7 Dec 2026 10:00:00 +0100\n${o.headers ?? ""}\n${o.body ?? `Body ${n}`}\n`;

async function setup(o: Options & { wait?: number } = {}, fill: (m: FakeMail) => void = (m) => { for (let i = 1; i <= 25; i++) m.add("INBOX", letter(i)); }) {
  const server = new FakeMail("me@x.org", "secret pass\"\\", o);
  fill(server);
  await server.start();
  const events: Event[] = [];
  const secrets = memory();
  const store = new Store(":memory:");
  const engine = new Engine(store, secrets, (e) => events.push(e), { ca, downloads: join(temporary, "Downloads"), outbox: temporary, idle: o.wait });
  running.push({ engine });
  const account = { email: "me@x.org", name: "Me", password: server.password, imap: { host: "localhost", port: server.imapPort }, smtp: { host: "localhost", port: server.smtpPort } };
  return { server, events, secrets, store, engine, account };
}
async function until(what: () => unknown, ms = 4000) {
  const end = Date.now() + ms;
  while (!(await what())) { if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`); await Bun.sleep(5); }
}
const inbox = (e: Engine) => e.list({ view: "inbox", limit: 100 });
const idle = async (e: Engine) => { await e.sync(); await until(async () => (await e.state()).accounts.every((a) => a.status !== "syncing")); };
const draft = (o: Partial<Draft>): Draft => ({ account: "me@x.org", to: [{ name: "", email: "you@y.org" }], cc: [], bcc: [], subject: "Hi", html: "<p>Hello</p>", text: "Hello", quote: false, files: [], ...o });

test("a wrong password is refused and nothing is stored", async () => {
  const { engine, account, secrets, server } = await setup();
  await expect(engine.addAccount({ ...account, password: "wrong" })).rejects.toMatchObject({ kind: "login" });
  expect((await engine.state()).accounts).toEqual([]);
  expect(await secrets.get("me@x.org")).toBeNull();
  expect(server.commands.filter((c) => c !== "LOGIN")).toEqual([]);
});

test("a server with a certificate nobody vouches for is refused", async () => {
  const { account, store } = await setup();
  const strict = new Engine(store, memory(), () => {});
  await expect(strict.addAccount(account)).rejects.toMatchObject({ kind: "network" });
});

for (const chunk of [undefined, 7]) test(`receives mail, newest first (${chunk ?? "whole"} bytes at a time)`, async () => {
  const { engine, account } = await setup({ chunk });
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 25);
  expect((await engine.body({ id: inbox(engine).mails[0].id })).text).toMatch(/^Body \d+$/);
  await idle(engine);
  expect(inbox(engine).total).toBe(25);
  expect(inbox(engine).unread).toBe(25);
});

test("follows what other mail programs do", async () => {
  const { engine, account, server } = await setup();
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 25);
  await idle(engine);
  const box = server.boxes.get("INBOX")!;
  box.mails[0].flags.add("\\Seen");
  box.mails.splice(5, 1);
  server.add("INBOX", letter(99));
  await idle(engine);
  expect(inbox(engine).total).toBe(25);
  expect(inbox(engine).unread).toBe(24);
  expect(engine.list({ view: "inbox", query: "Mail 99", limit: 5 }).total).toBe(1);
  // The server renumbers a folder: nothing may be doubled or lost.
  box.validity = 8;
  box.mails.forEach((m, i) => (m.uid = 100 + i));
  await idle(engine);
  expect(inbox(engine).total).toBe(25);
});

test("reconnects after the connection drops", async () => {
  const { engine, account, server } = await setup();
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 25);
  await idle(engine);
  server.drop();
  server.add("INBOX", letter(50));
  await idle(engine);
  expect(inbox(engine).total).toBe(26);
  expect((await engine.state()).accounts[0].status).toBe("ok");
});

for (const o of [{ gmail: true }, { move: true }, { move: false }] as Options[]) test(`archives and undoes on the server: ${JSON.stringify(o)}`, async () => {
  const { engine, account, server } = await setup(o, (m) => { for (let i = 1; i <= 3; i++) { m.add("INBOX", letter(i)); if (o.gmail) { m.add("[Gmail]/All Mail", letter(i + 100)); m.add("[Gmail]/All Mail", letter(i)); } } });
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 3);
  await idle(engine);
  expect(engine.list({ view: "archive", limit: 9 }).total).toBe(o.gmail ? 3 : 0);
  const id = engine.list({ view: "inbox", query: "Mail 2", limit: 1 }).mails[0].id;
  engine.act({ ids: [id], action: "read" });
  engine.act({ ids: [id], action: "archive" });
  expect(inbox(engine).total).toBe(2);
  const archive = () => server.boxes.get(o.gmail ? "[Gmail]/All Mail" : "Archive");
  await until(() => server.boxes.get("INBOX")!.mails.length === 2);
  await idle(engine);
  await idle(engine);
  expect(engine.list({ view: "archive", limit: 9 }).total).toBe(o.gmail ? 4 : 1);
  expect(archive()!.mails.filter((m) => m.raw.includes("<2@example.org>"))).toHaveLength(1);
  // Archived and at once taken back, while the server is still busy with the first.
  const other = inbox(engine).mails[0].id;
  engine.act({ ids: [other], action: "archive" });
  engine.act({ ids: [other], action: "inbox" });
  engine.act({ ids: [id], action: "inbox" });
  await until(() => server.boxes.get("INBOX")!.mails.length === 3);
  await idle(engine);
  expect(inbox(engine).total).toBe(3);
  expect(inbox(engine).mails.map((m) => m.id)).toContain(id);
});

test("shows the mail again when the server refuses to move it", async () => {
  const { engine, account, server, events } = await setup({ gmail: true });
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 25);
  await idle(engine);
  server.refuseMoves = true;
  engine.act({ ids: [inbox(engine).mails[0].id], action: "trash" });
  expect(inbox(engine).total).toBe(24);
  await until(() => inbox(engine).total === 25);
  expect(events.some((e) => e.event === "error")).toBe(true);
});

for (const keepsSent of [true, false]) test(`sends once, hides Bcc, and files one copy (server keeps it: ${keepsSent})`, async () => {
  const { engine, account, server } = await setup({ keepsSent }, (m) => m.add("INBOX", letter(1, { subject: "Question", body: "What?" })));
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 1);
  await idle(engine);
  await Bun.write(join(temporary, "附件.txt"), "content");
  const { path: file } = await engine.attach({ parts: ["附件.txt"], name: "附件.txt", type: "text/plain" });
  const { id } = engine.saveDraft(draft({}));
  await engine.send(draft({ id, bcc: [{ name: "", email: "hidden@z.org" }], subject: "Re: Question", source: { id: inbox(engine).mails[0].id, kind: "reply" }, quote: true, text: "Hello\n.\nend", files: [{ path: file, name: "附件.txt", type: "text/plain", size: 7 }] }));
  expect(server.sent).toHaveLength(1);
  expect(server.sent[0].to).toEqual(["you@y.org", "hidden@z.org"]);
  expect(server.sent[0].raw).not.toContain("hidden");
  expect(server.sent[0].raw).toContain("In-Reply-To: <1@example.org>");
  expect(engine.drafts()).toEqual([]);
  const sent = server.boxes.get("Sent Messages")!;
  await until(() => sent.mails.length === 1 && engine.list({ view: "sent", limit: 9 }).mails.length === 1);
  await Bun.sleep(100);
  await idle(engine);
  expect(sent.mails).toHaveLength(1);
  const [copy] = engine.list({ view: "sent", limit: 9 }).mails;
  expect((await engine.body({ id: copy.id })).text).toContain("> What?");
  const { path } = await engine.saveAttachment({ id: copy.id, index: 0 });
  expect(readFileSync(path, "utf8")).toBe("content");
  expect(engine.contacts({ query: "you" })).toEqual([{ name: "you", email: "you@y.org" }]);
});

test("an attachment's name cannot leave the downloads folder", async () => {
  const { engine, account } = await setup({}, (m) => m.add("INBOX", letter(1, { headers: 'Content-Type: application/x-sh; name="../../.evil.sh"\n', body: "x" })));
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 1);
  const { path } = await engine.saveAttachment({ id: inbox(engine).mails[0].id, index: 0 });
  expect(path.startsWith(join(temporary, "Downloads") + "/")).toBe(true);
  expect(existsSync(join(temporary, ".evil.sh"))).toBe(false);
});

test("trusts only the receiving server's word about a sender", async () => {
  const forged = "Authentication-Results: mx.evil.org; dmarc=pass header.from=paypal.com\n";
  const own = (r: string) => `Authentication-Results: mx.localhost; ${r}\n`;
  const { engine, account } = await setup({}, (m) => {
    m.add("INBOX", letter(1, { subject: "forged", headers: forged }));
    m.add("INBOX", letter(2, { subject: "good", headers: own("dmarc=pass") }));
    m.add("INBOX", letter(3, { subject: "bad", headers: own("dmarc=fail") + forged }));
  });
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 3);
  expect(Object.fromEntries(inbox(engine).mails.map((m) => [m.subject, m.verified]))).toEqual({ forged: null, good: true, bad: false });
});

const summary = (user: string) => { const m = JSON.parse(user); return { subject: `概括 ${m.subject}`, gist: "一句", points: ["一", "二", "三", "四"], todo: /Lease/.test(m.subject) ? "回复房东" : null, archive: /Sale/.test(m.subject), recall: "谁", rule: /Sale/.test(m.subject) ? 1 : 99, labels: /Sale/.test(m.subject) ? [1, 77] : [] }; };
async function withAi(kind: "anthropic" | "openai", reply?: Parameters<typeof fakeAi>[0]) {
  const s = await setup({}, (m) => { m.add("INBOX", letter(1, { subject: "Lease" })); m.add("INBOX", letter(2, { subject: "Sale" })); });
  const asked: any[] = [];
  const service = fakeAi((q) => { asked.push(q); return reply?.(q) ?? (q.user === "Say OK." ? "OK" : null) ?? (q.system.includes("sort one person's mail") ? summary(q.user) : q.system.includes("belong to a label") ? { ids: JSON.parse(q.user).mails.filter((m: any) => m.subject === "Lease").map((m: any) => m.id) } : { title: "今天看 [[1|房东]]", blocks: [{ text: "先看[[1|续租]]，别管[[555|这个]]。", items: [] }] }); });
  running.at(-1)!.ai = service;
  s.engine.setRules({ desk: "triage", rules: ["促销一律归档"] });
  s.engine.saveLabel({ name: "广告", color: "#f00", rule: "促销" });
  await s.engine.addAccount(s.account);
  await until(() => inbox(s.engine).total === 2);
  return { ...s, asked, set: () => s.engine.setAi({ kind, baseUrl: `${service.url}/v1`, model: "test-model", key: "k-1" }) };
}

for (const kind of ["anthropic", "openai"] as const) test(`the AI reads each mail once: ${kind}`, async () => {
  const { engine, set, asked, store } = await withAi(kind);
  await set();
  await until(() => inbox(engine).mails.every((m) => m.digest));
  await idle(engine);
  const reads = asked.filter((q) => q.system.includes("sort one person's mail"));
  expect(reads).toHaveLength(2);
  expect(reads[0].system).toContain("1. 促销一律归档");
  expect(reads[0].system).toContain("Simplified Chinese");
  if (kind === "anthropic") { expect(reads[0].path).toBe("/v1/messages"); expect(reads[0].headers.get("x-api-key")).toBe("k-1"); expect(reads[0].body.output_config.format.type).toBe("json_schema"); }
  else { expect(reads[0].path).toBe("/v1/chat/completions"); expect(reads[0].headers.get("authorization")).toBe("Bearer k-1"); }
  const sale = inbox(engine).mails.find((m) => m.subject === "Sale")!;
  expect(sale.digest).toMatchObject({ points: ["一", "二", "三"], archive: true, rule: "促销一律归档" });
  expect(sale.labels).toEqual([1]);
  expect(inbox(engine).mails.find((m) => m.subject === "Lease")!.digest!.rule).toBeNull();
  expect(engine.list({ view: "triage", limit: 9 }).mails.map((m) => m.subject)).toEqual(["Sale"]);
  expect(engine.list({ view: "all", query: "广告", limit: 9 }).total).toBe(1);
  // The AI only suggested: the mail is still in the inbox.
  expect(sale.folder).toBe("inbox");
  engine.act({ ids: [sale.id], action: "keep" });
  expect(engine.list({ view: "triage", limit: 9 }).total).toBe(0);
  const [todo] = engine.todos();
  expect(todo.text).toBe("回复房东");
  engine.setTodo({ id: todo.id, done: true });
  expect(engine.todos()[0].done).toBe(true);
  engine.removeTodo({ id: todo.id });
  expect(engine.todos()).toEqual([]);
  // Its key is kept out of the database.
  expect(JSON.stringify(store.db.query("SELECT * FROM settings").all())).not.toContain("k-1");
});

test("a new label goes through the mail already here, and the user has the last word", async () => {
  const { engine, set } = await withAi("anthropic");
  await set();
  await until(() => inbox(engine).mails.every((m) => m.digest));
  const { id } = engine.saveLabel({ name: "租房", color: "#0f0", rule: "和房子有关", past: { "me@x.org": 50 } });
  await until(() => engine.list({ view: "all", label: id, limit: 9 }).total === 1);
  const lease = engine.list({ view: "all", label: id, limit: 9 }).mails[0].id;
  engine.labelMail({ ids: [lease], label: id, on: false });
  engine.saveLabel({ id, name: "租房", color: "#0f0", rule: "和租房有关", past: { "me@x.org": 50 } });
  await until(async () => (await engine.state()).processing === 0);
  await Bun.sleep(50);
  expect(engine.list({ view: "all", label: id, limit: 9 }).total).toBe(0);
  // Labels go with the mail into the archive.
  engine.labelMail({ ids: [lease], label: id, on: true });
  engine.act({ ids: [lease], action: "archive" });
  await idle(engine);
  expect(engine.list({ view: "all", label: id, limit: 9 }).mails[0].folder).toBe("archive");
});

test("the briefing is written twice a day and links only to real mail", async () => {
  const { engine, set, asked } = await withAi("anthropic");
  const day = (h: number) => { const d = new Date(); d.setHours(h, 5, 0, 0); return d; };
  await engine.tick(day(9));
  expect(engine.briefing()).toEqual([]);
  await set();
  await until(() => inbox(engine).mails.every((m) => m.digest));
  await until(async () => (await engine.state()).processing === 0);
  await engine.tick(day(9));
  const [b] = engine.briefing();
  expect(b.title).toBe("今天看 房东");
  expect(b.blocks[0].text).toBe("先看[[1|续租]]，别管这个。");
  const n = asked.length;
  await engine.tick(new Date());
  expect(asked.length).toBe(n);
});

test("a failing AI service is left alone, and mail still works", async () => {
  let down = false;
  const { engine, set, asked, events, server } = await withAi("openai", () => (down ? Response.json({ error: { message: "no credit" } }, { status: 402 }) : undefined));
  await set();
  await until(() => inbox(engine).mails.every((m) => m.digest));
  down = true;
  for (let i = 10; i < 30; i++) server.add("INBOX", letter(i));
  const n = asked.length;
  await idle(engine);
  await until(() => events.some((e) => e.event === "error" && e.message.includes("no credit")));
  await idle(engine);
  expect(inbox(engine).total).toBe(22);
  expect(asked.length - n).toBeLessThanOrEqual(3);
  expect(events.filter((e) => e.event === "error")).toHaveLength(1);
});

test("a wrong key is not saved, and a key never goes to another address", async () => {
  const { engine, set } = await withAi("anthropic", (q) => (q.headers.get("x-api-key") === "k-1" ? undefined : Response.json({ error: { message: "bad key" } }, { status: 401 })));
  await set();
  await expect(engine.setAi({ kind: "anthropic", baseUrl: (await engine.state()).settings.ai.baseUrl, model: "m", key: "other" })).rejects.toThrow("bad key");
  await expect(engine.setAi({ kind: "openai", baseUrl: "https://elsewhere.example/v1", model: "m" })).rejects.toThrow("Enter the key");
  await expect(engine.setAi({ kind: "openai", baseUrl: "http://elsewhere.example/v1", model: "m", key: "x" })).rejects.toThrow("https");
  expect((await engine.state()).settings.ai.model).toBe("test-model");
});

test("removing an account removes its mail and its password", async () => {
  const { engine, account, secrets, store } = await setup();
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 25);
  await engine.removeAccount({ email: "me@x.org" });
  await Bun.sleep(50);
  expect(store.count("1")).toBe(0);
  expect(await secrets.get("me@x.org")).toBeNull();
});

for (const o of [{}, { chunk: 5 }]) test(`a new mail shows the moment the server has it ${JSON.stringify(o)}`, async () => {
  const { engine, account, server, events } = await setup(o);
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 25 && server.idlers.size === 1);
  const times: number[] = [];
  for (let i = 100; i < 110; i++) {
    const n = events.length;
    const start = performance.now();
    server.add("INBOX", letter(i, { subject: `Code ${i}` }));
    while (!events.slice(n).some((e) => e.event === "changed")) await Bun.sleep(0);
    expect(inbox(engine).mails.some((m) => m.subject === `Code ${i}`)).toBe(true);
    times.push(performance.now() - start);
    await until(() => server.idlers.size === 1);
  }
  console.log(`from the server to the list: ${times.map((t) => t.toFixed(1)).join(", ")} ms`);
  expect(Math.max(...times)).toBeLessThan(200);
  expect(inbox(engine).total).toBe(35);
});

for (const [name, o] of [["never reports", { wait: 60 }], ["has no IDLE", { wait: 60, idle: false }]] as const) test(`finds new mail soon on a server that ${name}`, async () => {
  const { engine, account, server } = await setup(o);
  server.mute = name === "never reports";
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 25);
  await Bun.sleep(30);
  server.add("INBOX", letter(200));
  await until(() => inbox(engine).total === 26, 1000);
});

test("new mail does not wait for a slow AI", async () => {
  const { engine, set, server } = await withAi("anthropic", (q) => { if (q.system.includes("sort one person's mail")) Bun.sleepSync(0); return undefined; });
  await set();
  await until(() => server.idlers.size === 1);
  server.add("INBOX", letter(300, { subject: "Your code is 123456" }));
  await until(() => engine.list({ view: "inbox", query: "123456", limit: 1 }).total === 1, 500);
});

test("comes back by itself after the connection is lost, and does not hammer a refused login", async () => {
  const { engine, account, server, secrets } = await setup();
  await engine.addAccount(account);
  await until(() => server.idlers.size === 1);
  server.drop();
  await until(() => server.idlers.size === 1, 3000);
  server.add("INBOX", letter(400));
  await until(() => inbox(engine).total === 26, 500);
  await secrets.set("me@x.org", "changed");
  const n = server.commands.filter((c) => c === "LOGIN").length;
  engine.wake({ lost: true });
  await until(async () => (await engine.state()).accounts[0].status === "error", 4000);
  await Bun.sleep(1500);
  expect(server.commands.filter((c) => c === "LOGIN").length - n).toBeLessThanOrEqual(2);
});

test("a server that reports new mail by itself is never asked", async () => {
  const { engine, account, server } = await setup();
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 25 && server.idlers.size === 1);
  await Bun.sleep(100);
  const n = server.commands.length;
  await Bun.sleep(1500);
  expect(server.commands.length).toBe(n);
  expect((await engine.state()).accounts[0].push).toBe(true);
  server.add("INBOX", letter(500));
  await until(async () => (await engine.state()).accounts[0].delay !== undefined, 500);
});

test("a server that promised to report and did not is asked every minute from then on", async () => {
  const { engine, account, server } = await setup({ wait: 60 });
  server.mute = true;
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 25);
  await Bun.sleep(30);
  server.add("INBOX", letter(501));
  await until(async () => (await engine.state()).accounts[0].push === false, 1000);
  expect(inbox(engine).total).toBe(26);
});

test("of a new account the AI reads only the newest 30, then whatever arrives, and more when asked", async () => {
  const { engine, account, server, store } = await setup({}, (m) => { for (let i = 1; i <= 80; i++) m.add("INBOX", letter(i)); });
  const read: string[] = [];
  const service = fakeAi((q) => { if (q.user === "Say OK.") return "OK"; read.push(JSON.parse(q.user).subject); return summary(q.user); });
  running.at(-1)!.ai = service;
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 80);
  await engine.setAi({ kind: "anthropic", baseUrl: service.url, model: "m", key: "k" });
  const quiet = async (n: number) => { await until(() => read.length >= n); await until(async () => (await engine.state()).processing === 0); await Bun.sleep(100); expect(read.length).toBe(n); };
  await quiet(30);
  expect(new Set(read)).toEqual(new Set(Array.from({ length: 30 }, (_, i) => `Mail ${80 - i}`)));
  // Tidying up must not draw older mail in.
  engine.act({ ids: inbox(engine).mails.filter((m) => m.digest).slice(0, 10).map((m) => m.id), action: "archive" });
  await idle(engine);
  await quiet(30);
  server.add("INBOX", letter(90));
  await quiet(31);
  expect(read.at(-1)).toBe("Mail 90");
  // Opening an old mail reads that one.
  const old = store.db.query<{ id: number }, []>("SELECT id FROM mails WHERE subject = 'Mail 3'").get()!.id;
  expect(await engine.digest({ id: old })).not.toBeNull();
  await quiet(32);
  engine.readPast({ [account.email]: 40 });
  await until(() => read.length > 32);
  await until(async () => (await engine.state()).processing === 0);
  await Bun.sleep(150);
  expect(inbox(engine).mails.filter((m) => m.digest).length).toBe(41);
  expect(new Set(read).size).toBe(read.length);
});

test("each page has its own rules and accounts, and past mail is judged again only as far as asked", async () => {
  const seen: any[] = [];
  const { engine, account, store } = await setup({}, (m) => { for (let i = 1; i <= 12; i++) m.add("INBOX", letter(i)); });
  const service = fakeAi((q) => {
    if (q.user === "Say OK.") return "OK";
    const m = JSON.parse(q.user);
    if (!Array.isArray(m)) return { ...summary(q.user), todo: "做事", archive: false };
    seen.push({ system: q.system, ids: m.map((x: any) => x.id) });
    return { mails: m.map((x: any) => ({ id: x.id, archive: true, rule: 1, todo: null })) };
  });
  running.at(-1)!.ai = service;
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 12);
  await engine.setAi({ kind: "anthropic", baseUrl: service.url, model: "m", key: "k" });
  await until(() => engine.todos().length === 12);
  await idle(engine);
  engine.setRules({ desk: "triage", rules: ["都归档"] });
  await Bun.sleep(100);
  expect(seen).toHaveLength(0);
  engine.setRules({ desk: "triage", rules: ["都归档"], past: { [account.email]: 5 } });
  await until(() => engine.list({ view: "triage", limit: 50 }).total === 5);
  expect(seen[0].system).toContain("1. 都归档");
  expect(seen[0].ids).toHaveLength(5);
  expect(engine.list({ view: "triage", limit: 1 }).mails[0].digest!.rule).toBe("都归档");
  expect(engine.list({ view: "inbox", limit: 50 }).mails.filter((m) => m.digest && !m.digest.archive)).toHaveLength(7);
  // A to-do the user ticked stays; the others the new rule drops.
  const [first] = engine.todos();
  engine.setTodo({ id: first.id, done: true });
  engine.setRules({ desk: "todos", rules: ["没有待办"], past: { [account.email]: 1000 } });
  await until(() => engine.todos().length === 1);
  expect(engine.todos()[0].done).toBe(true);
  expect(store.rules).toEqual({ triage: ["都归档"], todos: ["没有待办"], briefing: [] });
  engine.addTodo({ text: "自己写的" });
  engine.setView({ desk: "todos", accounts: [account.email] });
  expect(engine.todos().map((t) => t.account).sort()).toEqual([account.email, null]);
  // An account that is gone hides nothing.
  engine.setView({ desk: "triage", accounts: ["gone@example.com"] });
  expect((await engine.state()).settings.views.triage).toEqual([]);
  engine.setColor({ email: account.email, color: "#123456" });
  expect((await engine.state()).accounts[0].color).toBe("#123456");
  // The mail itself shows its to-do whatever the page of to-dos is set to.
  store.saveAccount({ email: "other@example.com", name: "Other", kind: "demo", imap: { host: "", port: 0 }, smtp: { host: "", port: 0 } });
  engine.setView({ desk: "todos", accounts: ["other@example.com"] });
  expect(engine.todos().map((t) => t.account)).toEqual([null]);
  expect(engine.todos({ all: true }).map((t) => t.account).sort()).toEqual([account.email, null]);
});

test("a mail is translated once, in its own layout", async () => {
  let asked = 0;
  const html = '<table bgcolor="#ffffff"><tr><td style="color:#000">Dear &amp; valued <b>customer</b>, see <a href="https://a.example/x?a=1&amp;b=2">our <i>offer</i></a> today.</td></tr></table>';
  const { engine, account, store } = await setup({}, (m) => m.add("INBOX", letter(1, { headers: "Content-Type: text/html\n", body: html })));
  const service = fakeAi((q) => { if (q.user === "Say OK.") return "OK"; const m = JSON.parse(q.user); if (!Array.isArray(m)) return summary(q.user); asked++; return { pieces: m.map((x: any) => ({ n: x.n, text: x.text.replace(/[A-Za-z]+/g, "字") })) }; });
  running.at(-1)!.ai = service;
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 1);
  await engine.setAi({ kind: "anthropic", baseUrl: service.url, model: "m", key: "k" });
  const id = inbox(engine).mails[0].id;
  expect(await engine.body({ id })).toMatchObject({ foreign: true, translated: false });
  await engine.translateMail({ id });
  const b = await engine.body({ id });
  expect(b.translated).toBe(true);
  expect(b.html).toContain('<b>字</b>');
  expect(b.html).toContain('<a href="https://a.example/x?a=1&amp;b=2">字 <i>字</i></a>');
  expect(b.html).toContain("&amp;");
  expect((await engine.body({ id, original: true })).html).toContain("customer");
  expect((await engine.body({ id, dark: true })).html).toContain('bgcolor="#1e1e1e"');
  const before = asked;
  await engine.translateMail({ id });
  expect(asked).toBe(before);
});

test("the window does not wait for the keychain", async () => {
  const { engine, secrets } = await setup();
  await secrets.set("ai", "k");
  let open!: () => void;
  const asked = new Promise<void>((r) => { open = r; });
  const get = secrets.get;
  secrets.get = async (n) => { await asked; return get(n); };
  expect((await engine.state()).settings.ai.hasKey).toBe(false);
  open();
  await until(async () => (await engine.state()).settings.ai.hasKey);
});

test("new mail is told of once, and only what is new and unread", async () => {
  const { engine, account, server, events } = await setup();
  const told = () => events.flatMap((e) => (e.event === "arrived" ? e.mails : []));
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 25);
  await until(() => server.idlers.size === 1);
  // What was there before is no news.
  expect(told()).toEqual([]);
  server.add("INBOX", letter(500, { from: "Ada <ada@example.org>", subject: "Lunch?" }));
  await until(() => told().length === 1);
  expect(told()[0]).toMatchObject({ account: "me@x.org", from: "Ada", subject: "Lunch?", snippet: "Body 500" });
  expect(inbox(engine).mails.some((m) => m.id === told()[0].id)).toBe(true);
  // While the connection was down, one came in and one was read elsewhere.
  server.drop();
  server.add("INBOX", letter(501));
  server.add("INBOX", letter(502), ["\\Seen"]);
  await until(() => inbox(engine).total === 28);
  await idle(engine);
  expect(told().map((m) => m.subject)).toEqual(["Lunch?", "Mail 501"]);
});

test("a to-do carries the deadline the mail names, and the user's own stays", async () => {
  const says: Record<string, unknown> = { "Mail 1": "2026-12-25T18:00", "Mail 2": "2026-12-24", "Mail 3": "Friday", "Mail 4": "2026-02-31", "Mail 5": null };
  let judged: any[] = [];
  const { engine, account, store } = await setup({}, (m) => { for (let i = 1; i <= 5; i++) m.add("INBOX", letter(i)); });
  running.at(-1)!.ai = fakeAi((q) => {
    if (q.user === "Say OK.") return "OK";
    const m = JSON.parse(q.user);
    if (!Array.isArray(m)) return { ...summary(q.user), todo: `做 ${m.subject}`, due: says[m.subject] };
    judged = m;
    return { mails: m.map((x: any) => ({ id: x.id, todo: `做 ${x.subject}`, due: "2027-01-01" })) };
  });
  await engine.addAccount(account);
  await engine.setAi({ kind: "anthropic", baseUrl: (running.at(-1)!.ai as any).url, model: "m", key: "k" });
  await until(() => engine.todos().length === 5);
  const list = () => engine.todos().map((t) => [t.text.slice(-1), t.due]);
  expect(list().slice(0, 2)).toEqual([["2", "2026-12-24"], ["1", "2026-12-25T18:00"]]);
  expect(list().slice(2).every(([, due]) => due === null)).toBe(true);
  engine.setTodo({ id: engine.todos()[0].id, due: "2026-12-30T09:00" });
  expect(list()[1]).toEqual(["2", "2026-12-30T09:00"]);
  engine.setRules({ desk: "todos", rules: ["x"], past: { [account.email]: 10 } });
  await until(() => engine.todos().every((t) => t.due));
  expect(list().find(([n]) => n === "2")).toEqual(["2", "2026-12-30T09:00"]);
  expect(list().filter(([, due]) => due === "2027-01-01")).toHaveLength(4);
  expect(judged[0].date).toContain("2026");
  expect(store.todos().every((t) => !t.done)).toBe(true);
});

test("a file of an earlier mailo gets deadlines, and pages that showed two mailboxes show all", () => {
  const path = join(temporary, `old-${Date.now()}.sqlite`);
  const old = new Store(path);
  old.db.exec("ALTER TABLE todos DROP COLUMN due; ALTER TABLE todos DROP COLUMN dated; INSERT INTO todos (text, created) VALUES ('买牛奶', 1); PRAGMA user_version = 1;");
  old.set("views", { triage: ["a", "b"], briefing: ["a"], todos: ["a", "b"] });
  old.db.close();
  const now = new Store(path);
  expect(now.todos()).toMatchObject([{ text: "买牛奶", due: null }]);
  expect(now.get("undated", null)).toEqual([]);
  expect(now.get("views", {})).toEqual({ triage: ["a", "b"], briefing: ["a"], todos: [] });
  now.db.close();
  expect(new Store(path).todos()).toHaveLength(1);
});

test("old to-dos get the deadline their mail names, once, and nothing else about them changes", async () => {
  const { engine, account, store, events } = await setup({}, (m) => { for (let i = 1; i <= 25; i++) m.add("INBOX", letter(i)); });
  const asked: any[] = [];
  let broken = true;
  running.at(-1)!.ai = fakeAi((q) => {
    if (q.user === "Say OK.") return "OK";
    const m = JSON.parse(q.user);
    if (!Array.isArray(m)) return { ...summary(q.user), todo: null, due: null };
    if (broken) { broken = false; return { todos: "?" }; }
    asked.push(m);
    return { todos: [...m.map((x: any) => ({ id: x.id, due: Number(x.subject.split(" ")[1]) % 2 ? "2026-12-25" : null })), { id: 999, due: "2026-12-25" }] };
  });
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 25);
  for (const m of inbox(engine).mails) store.db.query("INSERT INTO todos (text, mail, source, created) VALUES (?, ?, ?, 1)").run(`做 ${m.subject}`, m.id, `mail:${m.id}`);
  const ids = engine.todos().map((t) => t.id);
  engine.addTodo({ text: "自己写的" });
  engine.setTodo({ id: ids[0], done: true });
  engine.setTodo({ id: ids[1], due: null });
  store.set("undated", ids);
  const before = engine.todos().map((t) => `${t.id} ${t.text} ${t.done}`).sort();
  await engine.setAi({ kind: "anthropic", baseUrl: (running.at(-1)!.ai as any).url, model: "m", key: "k" });
  // An answer that makes no sense loses nothing: they are asked about again later.
  await until(() => events.some((e) => e.event === "error"));
  expect(store.get<number[]>("undated", [])).toHaveLength(25);
  await engine.setAi({ kind: "anthropic", baseUrl: (running.at(-1)!.ai as any).url, model: "m", key: "k" });
  await until(() => store.get<number[]>("undated", []).length <= 2 && store.undated(1).length === 0);
  expect(engine.todos().map((t) => `${t.id} ${t.text} ${t.done}`).sort()).toEqual(before);
  for (const t of engine.todos()) expect(t.due).toBe(t.mail && t.id !== ids[0] && t.id !== ids[1] && Number(t.text.split(" ").at(-1)) % 2 ? "2026-12-25" : null);
  expect(asked.map((a) => a.length)).toEqual([20, 3]);
  expect(asked.flat()[0].date).toContain("2026");
  const n = asked.length;
  await engine.sync();
  await Bun.sleep(100);
  expect(asked.length).toBe(n);
});

const invitation = (n: number, o: { sequence?: number; method?: string; who?: string; uid?: string; subject?: string } = {}) => letter(n, {
  from: `Ann <${o.who ?? "ann@example.org"}>`, subject: o.subject ?? `Invitation ${n}`, headers: "MIME-Version: 1.0\nContent-Type: multipart/mixed; boundary=q",
  body: `--q\nContent-Type: text/plain\n\nPlease come\n--q\nContent-Type: text/calendar; charset=utf-8; method=${o.method ?? "REQUEST"}\n\n${["BEGIN:VCALENDAR", `METHOD:${o.method ?? "REQUEST"}`, "BEGIN:VEVENT", `UID:${o.uid ?? "party"}`, `SEQUENCE:${o.sequence ?? 0}`, "DTSTART:20270105T113000Z", "DTEND:20270105T120000Z", "SUMMARY:Party",
    `ORGANIZER:mailto:${o.who ?? "ann@example.org"}`, "ATTENDEE:mailto:Me@x.org", "END:VEVENT", "END:VCALENDAR"].join("\n")}\n--q--`,
});

test("tells what a mail invites to, and that a later mail changed it or called it off", async () => {
  const { engine, account, server } = await setup({}, (m) => { m.add("INBOX", letter(1)); m.add("INBOX", invitation(2)); });
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 2);
  const one = () => inbox(engine).mails.find((m) => m.subject === "Invitation 2")!;
  expect(inbox(engine).mails.filter((m) => m.invites).map((m) => m.subject)).toEqual(["Invitation 2"]);
  expect((await engine.body({ id: one().id })).invite).toMatchObject({ title: "Party", me: "me@x.org", off: false, when: { start: Date.parse("2027-01-05T11:30:00Z") } });
  expect((await engine.body({ id: one().id })).invite!.past).toBeUndefined();
  // Somebody else with the same number says nothing about it.
  server.add("INBOX", invitation(3, { sequence: 5, method: "CANCEL", who: "eve@example.org" }));
  server.add("INBOX", invitation(4, { sequence: 5, method: "CANCEL", uid: "another" }));
  await idle(engine);
  expect((await engine.body({ id: one().id })).invite!.past).toBeUndefined();
  server.add("INBOX", invitation(5, { sequence: 1 }));
  await idle(engine);
  expect((await engine.body({ id: one().id })).invite!.past).toBe("changed");
  server.add("INBOX", invitation(6, { sequence: 2, method: "CANCEL" }));
  await idle(engine);
  expect((await engine.body({ id: one().id })).invite!.past).toBe("off");
  const last = inbox(engine).mails.find((m) => m.subject === "Invitation 6")!;
  expect((await engine.body({ id: last.id })).invite).toMatchObject({ off: true });
});

test("an invitation from before mailo knew of them is found when its mail is opened", async () => {
  const { engine, account, store } = await setup({}, (m) => { m.add("INBOX", letter(1)); m.add("INBOX", invitation(2)); });
  await engine.addAccount(account);
  await until(() => inbox(engine).total === 2);
  await idle(engine);
  store.db.exec("UPDATE mails SET invite = NULL");
  const [a, b] = ["Mail 1", "Invitation 2"].map((s) => inbox(engine).mails.find((m) => m.subject === s)!);
  expect(b.invites).toBeUndefined();
  expect((await engine.body({ id: a.id })).invite).toBeUndefined();
  expect((await engine.body({ id: b.id })).invite?.title).toBe("Party");
  expect(inbox(engine).mails.find((m) => m.id === b.id)!.invites).toBe(true);
});

test("a to-do keeps the hours in which it is to be done, apart from its deadline", async () => {
  const { engine } = await setup(), at = { start: Date.UTC(2027, 0, 5, 15), end: Date.UTC(2027, 0, 5, 16) };
  for (const { id } of engine.todos()) engine.removeTodo({ id });
  const id = engine.addTodo({ text: "x", at })!;
  engine.setTodo({ id, due: "2027-01-09" });
  expect(engine.todos()).toMatchObject([{ id, at, due: "2027-01-09" }]);
  engine.setTodo({ id, at: null });
  expect(engine.todos()).toMatchObject([{ id, at: null, due: "2027-01-09" }]);
});
