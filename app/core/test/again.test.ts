// A mail or an event tried again, and a program that ends on the way.
import { afterAll, afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Engine } from "../engine";
import { memory } from "../secrets";
import { Store } from "../store";
import { ca, FakeMail, key, temporary } from "./fake";

const root = mkdtempSync(join(temporary, "again-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const account = "me@x.org", day = 86400000;
const mail = { account, attempt: "one", by: "A", to: [{ name: "Ann", email: "ann@example.org" }], cc: [], bcc: [],
  subject: "Review", text: "First paragraph", html: "<p>First paragraph</p>", quote: false, files: [] };
const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

async function home() {
  const box = await new FakeMail(account, "pw", { gmail: true }).start();
  cleanup.push(() => box.drop());
  const db = join(root, crypto.randomUUID() + ".sqlite"), secrets = memory();
  await secrets.set(account, "pw");
  const start = (more = {}) => {
    const store = new Store(db), said: string[] = [];
    const engine = new Engine(store, secrets, (e) => { if (e.event === "error") said.push(e.message); }, { ca, outbox: root, ...more });
    cleanup.push(async () => { await engine.close(200); store.db.close(); });
    return { store, engine, said };
  };
  const one = start();
  one.store.saveAccount({ email: account, name: "Me", kind: "imap", imap: { host: "localhost", port: box.imapPort }, smtp: { host: "localhost", port: box.smtpPort } });
  return { ...one, box, db, start };
}

/** Another program with the same mailbox, that ends at the place given. */
async function interrupt(db: string, action: string) {
  const child = Bun.spawn([process.execPath, "-e", `
    import { Engine } from "./core/engine"; import { Store } from "./core/store"; import { memory } from "./core/secrets";
    const store = new Store(process.env.DB), secrets = memory();
    await secrets.set("${account}", "pw");
    const engine = new Engine(store, secrets, () => {}, { ca: process.env.CA, outbox: process.env.OUT });
    ${action}`], { cwd: join(import.meta.dir, "../.."), env: { ...process.env, DB: db, CA: ca, OUT: root } });
  expect(await child.exited).toBe(77);
}
const HALT = `const set = store.set.bind(store); store.set = (k, v) => { set(k, v); if (k.startsWith("trying:")) process.exit(77); };`;

test("a mail whose receipt was lost is not sent again while the sent folder may be late", async () => {
  const { engine, box, start } = await home();
  engine.saveDraft(mail);
  const [d] = engine.drafts();
  box.loseReceipt = 1;
  await expect(engine.send(d)).rejects.toMatchObject({ kind: "unsure" });
  await expect(engine.send(d)).rejects.toMatchObject({ kind: "unsure" });
  expect(box.sent).toHaveLength(1);
  // Later it may go, when nothing shows that it went.
  await start({ late: 0 }).engine.send(d);
  expect(box.sent).toHaveLength(2);
});

test("what was written last comes back when mailo ended before the mail went", async () => {
  const { engine, store, db, box, start } = await home();
  engine.saveDraft(mail);
  await interrupt(db, `${HALT} await engine.send({ ...engine.drafts()[0], text: "And more", html: "<p>And more</p>" });`);
  const [[k, t]] = store.under<{ at: number }>("trying:");
  store.set(k, { ...t, at: Date.now() - 2 * day });
  const next = start();
  await next.engine["pickUp"](account);
  expect(box.sent).toHaveLength(0);
  expect(next.engine.drafts().map((d) => d.text)).toEqual(["And more"]);
  expect(next.said).toHaveLength(1);
});

test("a mail never saved comes back too, and one thrown away does not", async () => {
  const { store, engine, db, start } = await home();
  await interrupt(db, `${HALT} await engine.send(${JSON.stringify(mail)});`);
  const age = () => { const [[k, t]] = store.under<{ at: number }>("trying:"); store.set(k, { ...t, at: Date.now() - 2 * day }); };
  age();
  const next = start();
  await next.engine["pickUp"](account);
  expect(next.engine.drafts().map((d) => d.text)).toEqual(["First paragraph"]);
  await interrupt(db, `${HALT} await engine.send({ ...engine.drafts()[0], attempt: "two" });`);
  age();
  engine.deleteDrafts({ ids: [engine.drafts()[0].id] });
  await next.engine["pickUp"](account);
  expect(next.engine.drafts()).toHaveLength(0);
});

test("an event tried again is made once, wherever mailo ended", async () => {
  const { engine, store, db, start } = await home(), files = new Map<string, string>();
  const server = Bun.serve({ port: 0, tls: { cert: ca, key }, async fetch(req) {
    if (req.method === "GET") return new Response(files.get(req.url), { status: files.has(req.url) ? 200 : 404 });
    if (req.method !== "PUT") return new Response(null, { status: 503 });
    if (files.has(req.url)) return new Response(null, { status: 412 });
    files.set(req.url, await req.text());
    return new Response(null, { status: 201 });
  } });
  cleanup.push(() => server.stop(true));
  const of = "dav:review", calendar = "https://localhost:" + server.port + "/work/", when = { start: Date.now() + day, end: Date.now() + day + 3600000 };
  store.set("sources", [{ id: of, kind: "dav", account, me: account, whose: account, name: "Me", home: calendar, shelves: [{ id: calendar, name: "Work", may: true }] }]);
  engine.notMade({ of, calendar, title: "Review", when, where: "", people: mail.to }, "Unavailable");
  await interrupt(db, `const [d] = engine.calendars().undone; engine.forgetMade = () => process.exit(77); await engine.createEvent({ ...d.made, undone: d.id });`);
  expect(files.size).toBe(1);
  const next = start().engine;
  for (const u of next.calendars().undone) await next.createEvent({ ...u.made, undone: u.id });
  expect(files.size).toBe(1);
  expect(next.calendars().undone).toHaveLength(0);
});
