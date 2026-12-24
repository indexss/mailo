// mailo on a server: who gets in, what goes over the line, what happens when it breaks, and moving there.
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bridge } from "../bridge";
import { Gate } from "../host";
import { readLink } from "../link";
import { parse } from "../mime";
import { remoteOf, tryServer, useServer } from "../place";
import { filed, memory } from "../secrets";
import { serve } from "../serve";
import { Store } from "../store";
import { ca, FakeMail, temporary } from "./fake";
import { letter, until } from "./office";

const closing: (() => unknown)[] = [];
afterEach(async () => { for (const c of closing.splice(0).reverse()) await c(); });
let made = 0;
const folder = () => { const d = join(temporary, `serve-${++made}`); mkdirSync(d, { recursive: true }); return d; };
function there(o: Partial<Parameters<typeof serve>[0]> = {}) { const s = serve({ dir: folder(), port: 0, engine: { ca }, ...o }); closing.push(() => s.stop()); return s; }
async function window(link: string, o: { patience?: number; beat?: number } = {}) {
  const { remote, token } = readLink(link), secrets = memory(), events: any[] = [], dir = folder();
  await secrets.set("server", token);
  mkdirSync(join(dir, "outbox"));
  const b = bridge({ remote, secrets, say: (e) => events.push(e), outbox: join(dir, "outbox"), downloads: join(dir, "Downloads"), ...o });
  closing.push(() => b.close(50));
  let n = 0;
  const ask = async (method: string, params: any = {}) => { const a = await b.answer({ id: ++n, method, params }); expect(a.id).toBe(n); if (a.error) throw Object.assign(new Error(a.error.message), a.error); return a.result as any; };
  return { b, ask, events, dir };
}
async function mailbox() {
  const m = new FakeMail("me@x.org", "pw");
  m.add("INBOX", letter(1));
  await m.start();
  closing.push(() => m.stop?.());
  const account = { email: "me@x.org", name: "Me", password: "pw", imap: { host: "localhost", port: m.imapPort }, smtp: { host: "localhost", port: m.smtpPort } };
  return { m, account };
}
const raw = (link: string) => { const { remote, token } = readLink(link); return { base: `http://${remote.host}:${remote.port}`, auth: { authorization: `Bearer ${token}` } }; };

test("only the key opens the server, never a web page, and only a safe line is used", async () => {
  const s = there(), { base, auth } = raw(s.link);
  for (const path of ["/hello", "/ws", "/attachment?id=1&index=0", "/nothing"]) expect((await fetch(base + path)).status).toBe(401);
  expect((await fetch(`${base}/import`, { method: "POST", body: "x" })).status).toBe(401);
  expect((await fetch(`${base}/hello`, { headers: { authorization: "Bearer wrong" } })).status).toBe(401);
  expect((await fetch(`${base}/hello`, { headers: { ...auth, origin: "https://evil.example" } })).status).toBe(401);
  expect(await (await fetch(`${base}/hello`, { headers: auth })).json()).toEqual({ app: "mailo", protocol: 1, accounts: 0, bare: true });
  const k = "k".repeat(43);
  // It looks like Tailscale, but a leading zero makes it another address.
  expect(() => readLink(`mailo://100.0100.1.1:4870/#${k}`)).not.toThrow();
  expect(readLink(`mailo://100.0100.1.1:4870/#${k}`).remote.host).toBe("100.64.1.1");
  expect(() => readLink(`mailo://100.064.1.1:4870/#${k}`)).toThrow("Without https");
  expect(readLink(`mailo://100.101.2.3:4870/#${k}`).remote).toEqual({ host: "100.101.2.3", port: 4870, tls: false });
  expect(readLink(` mailos://mail.example.org/#${k}\n`).remote).toEqual({ host: "mail.example.org", port: 443, tls: true });
  expect(readLink(`mailo://box.tail1234.ts.net/#${k}`).remote.port).toBe(4870);
  for (const open of ["192.168.1.5", "mail.example.org", "100.20.1.1", "100.128.0.1"]) expect(() => readLink(`mailo://${open}:4870/#${k}`)).toThrow("Without https");
  for (const bad of ["", "https://x.org", "mailo://100.101.2.3:4870/", `mailo://100.101.2.3:99999/#${k}`, `mailo://a@100.101.2.3/#${k}`, `mailo://100.999.1.1/#${k}`]) expect(() => readLink(bad)).toThrow("not the address");
  await expect(tryServer(s.link.replace(/#.*/, `#${k}`))).rejects.toMatchObject({ kind: "badkey" });
  await expect(tryServer(`mailo://127.0.0.1:1/#${k}`)).rejects.toMatchObject({ kind: "offline" });
});

test("a window works through the server: mail, attachments both ways, sending, and the news", async () => {
  const s = there(), { m, account } = await mailbox();
  const w = await window(s.link), other = await window(s.link);
  await w.ask("addAccount", account);
  await until(async () => (await w.ask("list", { view: "inbox", limit: 5 })).total === 1);
  await until(() => m.idlers.size === 1);
  writeFileSync(join(w.dir, "outbox", "1.piece"), "hello ");
  writeFileSync(join(w.dir, "outbox", "2.piece"), "world");
  const file = await w.ask("attach", { parts: ["1.piece", "2.piece"], name: "a b.txt", type: "text/plain" });
  expect(file).toMatchObject({ name: "a b.txt", size: 11 });
  expect(readdirSync(join(w.dir, "outbox"))).toEqual([]);
  const mail = { account: "me@x.org", to: [{ name: "", email: "p@example.org" }], cc: [], bcc: [], subject: "Hi", html: "<p>x</p>", text: "x", quote: false, source: null };
  // A path out of the outbox leads nowhere.
  await expect(w.ask("send", { ...mail, files: [{ ...file, path: "../token" }] })).rejects.toThrow();
  await w.ask("send", { ...mail, files: [file] });
  await until(() => m.sent.length === 1);
  expect(parse(Buffer.from(m.sent[0].raw, "latin1")).attachments[0].content.toString()).toBe("hello world");
  m.add("INBOX", m.sent[0].raw.replace(/Message-ID: .*/i, "Message-ID: <back@x.org>"));
  // Both windows hear of it.
  for (const x of [w, other]) await until(() => x.events.some((e) => e.event === "arrived"));
  const got = (await other.ask("list", { view: "inbox", limit: 5 })).mails.find((x: any) => x.attachments.length);
  const saved = await other.ask("saveAttachment", { id: got.id, index: 0 });
  expect(saved.path).toBe(join(other.dir, "Downloads", "a b.txt"));
  expect(readFileSync(saved.path, "utf8")).toBe("hello world");
  await expect(w.ask("nonsense")).rejects.toThrow("Unknown method");
  await expect(w.ask("saveAttachment", { id: 999, index: 0 })).rejects.toThrow();
});

test("a yes to a newer mailo reaches only the window it was given in", async () => {
  const s = there(), w = await window(s.link), other = await window(s.link), updates = (x: typeof w) => x.events.filter((e) => e.event === "update");
  // Answering a card is what makes a window the one that is spoken to.
  await other.ask("undo", { item: 0 }).catch(() => {});
  await w.ask("undo", { item: 0 }).catch(() => {});
  s.host.engine.tell({ event: "update", install: "0.4.0" });
  await until(() => updates(w).length === 1);
  await other.ask("state");
  expect(updates(other)).toEqual([]);
});

test("a broken line comes back: questions wait, a mail on its way is not sent twice, and the news is caught up on", async () => {
  const s = there(), { m, account } = await mailbox();
  const w = await window(s.link, { patience: 3000 });
  await w.ask("addAccount", account);
  await until(() => m.idlers.size === 1);
  w.b.cut();
  expect(w.b.state.state).toBe("connecting");
  const asked = w.ask("list", { view: "inbox", limit: 5 });
  m.add("INBOX", letter(2, { subject: "While away" }));
  await until(() => s.host.store.list({ view: "inbox", limit: 5 }).total === 2);
  expect((await asked).mails.length).toBeGreaterThan(0);
  await until(() => w.events.some((e) => e.event === "arrived" && e.mails.some((x: any) => x.subject === "While away")));
  expect(w.events.filter((e) => e.event === "server").map((e) => e.state)).toEqual(["connected", "connecting", "connected"]);
  // Whether it went out nobody knows; it is not handed over again by itself.
  const send = w.ask("send", { account: "me@x.org", to: [{ name: "", email: "p@example.org" }], cc: [], bcc: [], subject: "Once", html: "x", text: "x", quote: false, source: null, files: [] });
  await Bun.sleep(1);
  w.b.cut();
  await expect(send).rejects.toMatchObject({ kind: "unsure" });
  await until(() => m.sent.length === 1);
  await until(() => w.b.state.state === "connected");
  await Bun.sleep(100);
  expect(m.sent.length).toBe(1);
});

test("without a server the window says so, and a wrong key is told apart", async () => {
  const gone = await window(`mailo://127.0.0.1:1/#${"k".repeat(43)}`, { patience: 50 });
  await expect(gone.ask("state")).rejects.toMatchObject({ kind: "offline" });
  const s = there(), refused = await window(s.link.replace(/#.*/, `#${"k".repeat(43)}`), { patience: 50 });
  await until(() => refused.b.state.state === "refused");
  expect(refused.b.state.reason).toBe("badkey");
  // A line that gives no sign of life counts as broken.
  const quiet = await window(s.link, { beat: 20 });
  await until(() => quiet.b.state.state === "connected");
  await Bun.sleep(120);
  expect(quiet.b.state.state).toBe("connected");
});

test("a computer's mailboxes move to an empty server, with passwords and unsent files, once", async () => {
  const { m, account } = await mailbox(), dir = folder(), secrets = memory();
  const store = new Store(join(dir, "mail.sqlite"));
  const { password, ...rest } = account;
  store.saveAccount({ ...rest, kind: "imap" });
  store.set("ai", { kind: "openai", baseUrl: "https://ai.example", model: "m" });
  await secrets.set("me@x.org", password);
  await secrets.set("ai", "key");
  mkdirSync(join(dir, "outbox"));
  writeFileSync(join(dir, "outbox", "x.part"), "unsent");
  store.saveDraft({ account: "me@x.org", to: [], cc: [], bcc: [], subject: "Later", html: "", text: "", quote: false, files: [{ path: "outbox/x.part", name: "x", type: "", size: 6 }] });
  const s = there(), at = join((s.host as any).store.db.filename, "..");
  expect(await tryServer(s.link)).toMatchObject({ accounts: 0 });
  await useServer({ dir, secrets, store, link: s.link, bring: true });
  expect(remoteOf(dir)).toEqual(readLink(s.link).remote);
  expect(await secrets.get("server")).toBe(readLink(s.link).token);
  expect(existsSync(join(dir, "copy.sqlite"))).toBe(false);
  const w = await window(s.link);
  await until(async () => (await w.ask("list", { view: "inbox", limit: 5 })).total === 1);
  expect((await w.ask("state")).settings.ai).toMatchObject({ model: "m", hasKey: true });
  expect((await w.ask("drafts"))[0]).toMatchObject({ subject: "Later" });
  expect(readFileSync(join(at, "outbox", "x.part"), "utf8")).toBe("unsent");
  for (const f of ["secrets.json", "token", "mail.sqlite"]) expect(statSync(join(at, f)).mode & 0o077).toBe(0);
  expect(m.idlers.size).toBeLessThanOrEqual(1);
  // There is mail now: nothing may take its place.
  await expect(useServer({ dir, secrets, store, link: s.link, bring: true })).rejects.toMatchObject({ kind: "taken" });
  const { base, auth } = raw(s.link), form = new FormData();
  form.set("db", new Blob(["x"])); form.set("secrets", "{}");
  expect((await fetch(`${base}/import`, { method: "POST", headers: auth, body: form })).status).toBe(409);
  store.db.close();
});

test("a broken file is refused and the server goes on; its passwords are only its owner's", async () => {
  const s = there(), { base, auth } = raw(s.link), form = new FormData();
  form.set("db", new Blob(["not a database, but long enough to look at".repeat(50)])); form.set("secrets", "{}");
  expect((await fetch(`${base}/import`, { method: "POST", headers: auth, body: form })).status).toBe(400);
  expect((await (await fetch(`${base}/hello`, { headers: auth })).json() as any).accounts).toBe(0);
  const file = join(folder(), "s.json"), a = filed(file);
  await a.set("x", "1");
  await a.set("y", "2");
  await a.delete("x");
  expect([await filed(file).get("x"), await filed(file).get("y")]).toEqual([null, "2"]);
  writeFileSync(file, "{ broken");
  await expect(filed(file).set("z", "3")).rejects.toThrow();
  expect(readFileSync(file, "utf8")).toBe("{ broken");
});

test("a damaged key opens nothing: the server does not start", async () => {
  for (const bad of ["", "\n", "short"]) {
    const dir = folder();
    writeFileSync(join(dir, "token"), bad);
    expect(() => serve({ dir, port: 0 })).toThrow("damaged");
  }
});

/** What a computer sends when it moves. */
function parcel(o: { drafts?: number; version?: number } = {}) {
  const file = join(folder(), "x.sqlite"), store = new Store(file);
  store.saveAccount({ email: "a@x.org", name: "A", kind: "demo", imap: { host: "", port: 0 }, smtp: { host: "", port: 0 } });
  for (let i = 0; i < (o.drafts ?? 0); i++) store.saveDraft({ account: "a@x.org", to: [], cc: [], bcc: [], subject: `d${i}`, html: "", text: "", quote: false, files: [{ path: `C:\\Data\\outbox\\${i}.part`, name: "x", type: "", size: 1 }] });
  if (o.version) store.db.exec(`PRAGMA user_version = ${o.version}`);
  store.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  store.db.close();
  const form = new FormData();
  form.set("db", new Blob([readFileSync(file)]));
  form.set("secrets", JSON.stringify({ "a@x.org": "pw" }));
  for (let i = 0; i < (o.drafts ?? 0); i++) form.append("outbox", new Blob(["x"]), `${i}.part`);
  return form;
}
const bring = (link: string, form: FormData) => { const { base, auth } = raw(link); return fetch(`${base}/import`, { method: "POST", headers: auth, body: form }); };

test("a move never takes the place of anything, also not of what is begun while it runs", async () => {
  // Drafts, labels and settings count, not mailboxes alone.
  const used = there(), w = await window(used.link);
  await w.ask("saveLabel", { name: "Mine", color: "#112233", rule: "", pinned: false, learns: false });
  expect((await bring(used.link, parcel())).status).toBe(409);
  expect((await w.ask("state")).labels[0].name).toBe("Mine");
  // Whichever comes first, what was answered with a yes is there afterwards.
  for (let i = 0; i < 6; i++) {
    const s = there(), x = await window(s.link);
    const [moved] = await Promise.all([bring(s.link, parcel()), Bun.sleep(i * 4).then(() => x.ask("saveLabel", { name: "Now", color: "#112233", rule: "", pinned: false, learns: false }))]);
    expect((await x.ask("state")).labels.map((l: any) => l.name)).toEqual(["Now"]);
    expect((await x.ask("state")).accounts.length).toBe(moved.ok ? 1 : 0);
  }
});

test("work that takes too long is not cut off by a move", async () => {
  const gate = new Gate();
  let done!: () => void;
  const long = gate.pass(() => new Promise<void>((r) => (done = r)));
  expect(await gate.close(50)).toBe(false);
  expect(await gate.pass(async () => 1)).toBe(1);
  done();
  await long;
  expect(await gate.close(50)).toBe(true);
  let through = false;
  const later = gate.pass(async () => { through = true; });
  await Bun.sleep(30);
  expect(through).toBe(false);
  gate.open();
  await later;
  expect(through).toBe(true);
});

test("a move that fails leaves the server as it was, and one from Windows keeps the files of drafts", async () => {
  const dir = folder(), kept = filed(join(dir, "secrets.json"));
  let broken = true;
  const s = there({ dir, secrets: { ...kept, set: async (n, v) => { await kept.set(n, v); if (broken) throw new Error("disk full"); } } });
  const newer = await bring(s.link, parcel({ version: 999 }));
  expect([newer.status, (await newer.json() as any).kind]).toEqual([409, "oldserver"]);
  expect((await bring(s.link, parcel())).status).toBe(400);
  expect(await kept.get("a@x.org")).toBeNull();
  expect((await bring(s.link, parcel({ drafts: 1 }))).status).toBe(400);
  expect(readdirSync(join(dir, "outbox"))).toEqual([]);
  const w = await window(s.link);
  expect((await w.ask("state")).accounts).toEqual([]);
  broken = false;
  expect((await bring(s.link, parcel({ drafts: 2 }))).status).toBe(200);
  expect((await w.ask("drafts")).length).toBe(2);
  expect(readdirSync(join(dir, "outbox")).sort()).toEqual(["0.part", "1.part"]);
  expect(readdirSync(dir).filter((f) => /old|import/.test(f))).toEqual([]);
});
