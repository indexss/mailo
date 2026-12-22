// Which mail is which: numbers that stop holding, moves that are cut off, copies that must stay.
import { afterEach, expect, test } from "bun:test";
import { Engine } from "../engine";
import { memory, type Secrets } from "../secrets";
import { Store } from "../store";
import type { Event } from "../types";
import { join } from "node:path";
import { ca, FakeMail, temporary, type Options } from "./fake";
import { letter, until } from "./office";

const running: Engine[] = [];
afterEach(async () => { for (const e of running.splice(0)) await e.close(100); });
const box = (m: FakeMail, name: string) => m.boxes.set(name, { flags: "", mails: [], next: 1, validity: 7 });
type Desk = { store: Store; secrets: Secrets; events: Event[]; engine: Engine; server: FakeMail };
function open(store: Store, secrets: Secrets, events: Event[] = []) { const engine = new Engine(store, secrets, (e) => events.push(e), { ca }); running.push(engine); return engine; }
async function desk(fill: (m: FakeMail) => void, o: Options = {}, user = "me@x.org", old?: Desk): Promise<Desk> {
  const server = new FakeMail(user, "pw", o);
  fill(server);
  await server.start();
  const store = old?.store ?? new Store(":memory:"), secrets = old?.secrets ?? memory(), events = old?.events ?? [], engine = old?.engine ?? open(store, secrets, events);
  await engine.addAccount({ email: user, name: "Me", password: "pw", imap: { host: "localhost", port: server.imapPort }, smtp: { host: "localhost", port: server.smtpPort } });
  await engine.folders({ account: user });
  await engine.sync({ account: user });
  return { store, secrets, events, engine, server };
}
const see = async (d: Desk, folder: string) => { await d.engine.sync({ folders: [folder as "/x"] }); };
const at = (d: Desk, view: string, account?: string) => d.engine.list({ view: view as "inbox", account, limit: 50 }).mails.map((m) => m.subject).sort();
const id = (d: Desk, subject: string, folder?: string) => d.store.db.query<{ id: number }, [string, string]>("SELECT id FROM mails WHERE subject = ?1 AND (?2 = '' OR folder = ?2)").get(subject, folder ?? "")!.id;
const settled = (d: Desk) => until(() => !d.store.moves().length);

test("in a folder that was built anew, an old number is never used", async () => {
  const d = await desk((m) => { box(m, "Old"); box(m, "New"); m.add("Old", letter(17)); });
  await see(d, "/Old");
  const mine = id(d, "Mail 17");
  const b = d.server.boxes.get("Old")!;
  // The same number is another mail now; ours lies further down.
  Object.assign(b, { validity: 8, mails: [], next: 1 });
  d.server.add("Old", letter(99, { subject: "Somebody else's" }));
  d.server.add("Old", letter(17));
  expect((await (d.engine as any).raw(d.store.mail(mine))).subject).toBe("Mail 17");
  d.engine.act({ ids: [mine], action: "/New" });
  await settled(d);
  expect(b.mails.map((m) => m.raw.toString().includes("Somebody"))).toEqual([true]);
  expect(at(d, "/New")).toEqual(["Mail 17"]);
  // One that is not there any more is not mistaken for the other one.
  const gone = await desk((m) => { box(m, "Old"); m.add("Old", letter(17)); }, {}, "me@z.org");
  await see(gone, "/Old");
  Object.assign(gone.server.boxes.get("Old")!, { validity: 8, mails: [], next: 1 });
  gone.server.add("Old", letter(99, { refs: "<17@example.org>", subject: "Re: Mail 17" }));
  await expect((gone.engine as any).raw(gone.store.mail(id(gone, "Mail 17")))).rejects.toMatchObject({ kind: "refused" });
  gone.engine.act({ ids: [id(gone, "Mail 17")], action: "trash" });
  await settled(gone);
  expect(gone.server.boxes.get("Old")!.mails.length).toBe(1);
  // The next look at the folder clears up.
  await see(gone, "/Old");
  expect(at(gone, "/Old")).toEqual(["Re: Mail 17"]);
});

test("what a folder that was built anew no longer holds goes away, and what it still holds keeps its labels", async () => {
  const d = await desk((m) => { box(m, "Old"); for (let i = 1; i <= 6; i++) m.add("Old", letter(i)); });
  await see(d, "/Old");
  const { id: label } = d.engine.saveLabel({ name: "L", color: "#ff9f0a", rule: "" });
  const kept = id(d, "Mail 3");
  d.engine.labelMail({ ids: [kept], label, on: true });
  Object.assign(d.server.boxes.get("Old")!, { validity: 8, mails: [], next: 40 });
  d.server.add("Old", letter(3));
  await see(d, "/Old");
  expect(at(d, "/Old")).toEqual(["Mail 3"]);
  expect(id(d, "Mail 3")).toBe(kept);
  expect(d.store.mark(kept, label)).toBe("user");
});

test("a mail without a Message-ID, or one that only answers it, is never taken for another", async () => {
  const nameless = "From: a@b.org\nTo: me@x.org\nSubject: Nameless\nDate: Mon, 7 Dec 2026 10:00:00 +0100\n\nhello\n";
  const d = await desk((m) => { box(m, "Old"); m.add("INBOX", letter(1)); m.add("INBOX", nameless); m.add("Old", letter(2, { refs: "<1@example.org>", subject: "Re: Mail 1" })); m.add("Old", letter(3)); });
  d.server.silent = true;
  await see(d, "/Old");
  const a = id(d, "Mail 1"), b = id(d, "Nameless");
  d.engine.act({ ids: [a, b], action: "/Old" });
  await settled(d);
  // Somebody else took both away again before their numbers were known.
  d.server.boxes.get("Old")!.mails.splice(2);
  for (const x of [a, b]) await expect((d.engine as any).raw(d.store.mail(x))).rejects.toMatchObject({ kind: "refused" });
  await see(d, "/Old");
  expect(at(d, "/Old")).toEqual(["Mail 3", "Re: Mail 1"]);
});

test("a folder that vanishes takes no mail with it that was still on its way there", async () => {
  const d = await desk((m) => { box(m, "Old"); m.add("INBOX", letter(1)); });
  const mine = id(d, "Mail 1");
  d.engine.act({ ids: [mine], action: "/Old" });
  d.server.boxes.delete("Old");
  d.store.setOwn("me@x.org", []);
  await settled(d);
  expect(d.store.mail(mine)).toMatchObject({ folder: "inbox" });
  expect(d.events.some((e) => e.event === "error")).toBe(true);
});

for (const stall of ["before", "after"] as const) test(`a move that was cut off ${stall} the server did it is finished the next time`, async () => {
  const d = await desk((m) => { box(m, "Old"); m.add("INBOX", letter(1)); m.add("INBOX", letter(2)); });
  const { id: label } = d.engine.saveLabel({ name: "L", color: "#ff9f0a", rule: "" });
  const mine = id(d, "Mail 1");
  d.engine.labelMail({ ids: [mine], label, on: true });
  d.server.stall = stall;
  d.engine.act({ ids: [mine], action: "/Old" });
  await until(() => d.server.commands.some((c) => c.includes("UID MOVE")));
  expect(d.store.moves()).toMatchObject([{ mail: mine, folder: "inbox" }]);
  // As if the computer was switched off.
  const file = d.store.db.serialize();
  await d.engine.close(20);
  d.server.stall = null;
  const { Database } = await import("bun:sqlite");
  const store = Object.assign(Object.create(Store.prototype), { db: Database.deserialize(file, { strict: true } as any) }) as Store;
  const again: Desk = { ...d, store, engine: open(store, d.secrets) };
  await again.engine.sync();
  await see(again, "/Old");
  await until(() => !store.moves().length);
  expect(at(again, "/Old")).toEqual(["Mail 1"]);
  expect(at(again, "inbox")).toEqual(["Mail 2"]);
  expect(d.server.boxes.get("Old")!.mails.length).toBe(1);
  expect(id(again, "Mail 1")).toBe(mine);
  expect(store.mark(mine, label)).toBe("user");
});

test("on Gmail a copy that was already there stays: when the move fails, and when it is taken back", async () => {
  const d = await desk((m) => { box(m, "Travel"); m.add("INBOX", letter(1)); m.add("[Gmail]/All Mail", letter(1)); m.add("Travel", letter(1)); }, { gmail: true });
  await see(d, "/Travel");
  const mine = id(d, "Mail 1", "inbox"), copy = id(d, "Mail 1", "/Travel");
  d.server.refuseMoves = true;
  d.engine.act({ ids: [mine], action: "/Travel" });
  // Shown once while it is on its way.
  expect(at(d, "/Travel")).toEqual(["Mail 1"]);
  await settled(d);
  expect(d.store.mail(mine)!.folder).toBe("inbox");
  expect(d.store.mail(copy)!.folder).toBe("/Travel");
  d.server.refuseMoves = false;
  d.engine.act({ ids: [mine], action: "/Travel" });
  await settled(d);
  expect(at(d, "/Travel")).toEqual(["Mail 1"]);
  expect(at(d, "inbox")).toEqual([]);
  d.engine.act({ ids: [mine], action: "inbox" });
  await settled(d);
  await until(() => at(d, "/Travel").length === 1);
  expect(at(d, "inbox")).toEqual(["Mail 1"]);
  expect(d.server.boxes.get("Travel")!.mails.length).toBe(1);
});

test("a move in one mailbox hides nothing in another", async () => {
  const d = await desk((m) => { box(m, "Old"); m.add("INBOX", letter(1)); });
  d.server.stall = "before";
  d.engine.act({ ids: [id(d, "Mail 1")], action: "/Old" });
  const other = await desk((m) => m.add("INBOX", letter(5)), {}, "you@x.org", d);
  await until(() => at(other, "inbox", "you@x.org").length === 1);
  await see(other, "inbox");
  expect(at(other, "inbox", "you@x.org")).toEqual(["Mail 5"]);
});

// ---- what a second look found

const box2 = (m: FakeMail, ...names: string[]) => { for (const n of names) box(m, n); };
const inside = (d: Desk, name: string) => d.server.boxes.get(name)!.mails.map((m) => m.raw.toString().match(/^Subject: (.*?)\r?$/m)![1]).sort();
const rebuild = (d: Desk, name: string, next: number, ...letters: string[]) => { const b = d.server.boxes.get(name)!; Object.assign(b, { validity: b.validity + 1, mails: [], next }); for (const l of letters) d.server.add(name, l); };
async function restart(d: Desk): Promise<Desk> {
  const file = d.store.db.serialize();
  await d.engine.close(20);
  const { Database } = await import("bun:sqlite");
  const db = Database.deserialize(file, { strict: true } as any);
  db.exec("PRAGMA foreign_keys = ON");
  const store = Object.assign(Object.create(Store.prototype), { db }) as Store;
  return { ...d, store, engine: open(store, d.secrets, d.events) };
}

test("two different mails with one Message-ID are never taken for each other", async () => {
  const one = letter(1, { subject: "ONE" }), two = letter(1, { subject: "TWO" });
  const d = await desk((m) => { box2(m, "Old", "New"); m.add("Old", one); m.add("Old", two); m.add("INBOX", letter(1, { subject: "THREE" })); });
  await see(d, "/Old");
  rebuild(d, "Old", 101, one, two);
  await see(d, "/Old");
  d.engine.act({ ids: [id(d, "ONE")], action: "trash" });
  await settled(d);
  expect(inside(d, "Deleted Messages")).toEqual(["ONE"]);
  // A server that does not tell where it went: what lies there already is not it.
  d.server.silent = true;
  d.engine.act({ ids: [id(d, "THREE")], action: "/Old" });
  await settled(d);
  d.engine.act({ ids: [id(d, "THREE")], action: "/New" });
  await settled(d);
  expect(inside(d, "New")).toEqual(["THREE"]);
  expect(inside(d, "Old")).toEqual(["TWO"]);
  expect(at(d, "/Old")).toEqual(["TWO"]);
});

test("a number that became another mail's is noticed even where nothing else tells", async () => {
  const d = await desk((m) => { m.add("INBOX", letter(1, { subject: "A" })); m.add("INBOX", letter(2, { subject: "B" })); });
  // As from a file that knows nothing of the folder.
  d.store.db.exec("UPDATE mails SET uid = 1002 WHERE subject = 'B'; UPDATE mails SET uid = 2 WHERE subject = 'A'");
  d.engine.act({ ids: [id(d, "A")], action: "trash" });
  await settled(d);
  expect(inside(d, "Deleted Messages")).toEqual(["A"]);
});

test("another folder in the trash's place does not lend its numbers", async () => {
  const d = await desk((m) => { m.boxes.delete("Deleted Messages"); box2(m, "Trash"); m.add("Trash", letter(1, { subject: "A" })); });
  await see(d, "trash");
  d.store.db.exec("UPDATE folders SET name = 'Work/Trash' WHERE folder = 'trash'");
  const b = d.server.boxes.get("Trash")!;
  b.mails = []; b.next = 1;
  d.server.add("Trash", letter(2, { subject: "B" }));
  await see(d, "trash");
  expect(at(d, "trash")).toEqual(["B"]);
});

test("an attachment asked for while the folder is built anew is not another mail's", async () => {
  const d = await desk((m) => { box2(m, "Old"); m.add("Old", letter(1, { subject: "A" })); });
  await see(d, "/Old");
  const row = d.store.mail(id(d, "A"))!;
  rebuild(d, "Old", 1, letter(2, { subject: "B" }));
  const looked = see(d, "/Old"), asked = (d.engine as any).raw(row);
  await expect(asked).rejects.toThrow();
  await looked;
});

test("the only copy of a sent mail outlives a move the server refuses", async () => {
  const d = await desk(() => {});
  const { parse } = await import("../mime");
  const mine = d.store.add("me@x.org", "sent", null, parse(Buffer.from(letter(5).replace(/\n/g, "\r\n"))), { unread: false, starred: false, verified: null, partial: false }).id;
  d.engine.act({ ids: [mine], action: "trash" });
  await settled(d);
  await see(d, "sent"); await see(d, "trash"); await see(d, "sent");
  expect(d.store.mail(mine)).toMatchObject({ folder: "sent", uid: null });
});

for (const when of ["before", "after"] as const) for (const move of [true, false]) test(`a move whose answer is lost ${when} it is done ${move ? "" : "by copying "}is finished once the server is there again`, async () => {
  const d = await desk((m) => { box2(m, "Old"); m.add("INBOX", letter(1)); }, { move });
  const { id: label } = d.engine.saveLabel({ name: "L", color: "#ff9f0a", rule: "" }), mine = id(d, "Mail 1");
  d.engine.labelMail({ ids: [mine], label, on: true });
  const todo = d.store.addTodo("x", null, mine);
  // Neither the first try nor the second gets through, nor the login after that.
  d.server.cut = { at: /^(UID (MOVE|COPY)|LOGIN)/, when, times: 1 };
  const broken = d.server.cut, gate = Promise.withResolvers<void>();
  d.engine.act({ ids: [mine], action: "/Old" });
  await until(() => !broken.times);
  d.server.gate = gate.promise;
  expect(at(d, "/Old")).toEqual(["Mail 1"]);
  d.server.gate = null; gate.resolve();
  await see(d, "inbox"); await see(d, "/Old");
  await settled(d);
  await see(d, "inbox"); await see(d, "/Old");
  expect(inside(d, "Old")).toEqual(["Mail 1"]);
  expect(inside(d, "INBOX")).toEqual([]);
  expect(id(d, "Mail 1")).toBe(mine);
  expect(d.store.mark(mine, label)).toBe("user");
  expect(d.store.todoRows([todo])[0].mail).toBe(mine);
});

test("what is moved without a connection is done when there is one", async () => {
  const d = await desk((m) => { box2(m, "Old"); m.add("INBOX", letter(1)); });
  const mine = id(d, "Mail 1");
  d.server.cut = { at: /./, when: "before", times: 1e9 };
  d.server.drop();
  d.engine.act({ ids: [mine], action: "/Old" });
  await Bun.sleep(150);
  expect(at(d, "/Old")).toEqual(["Mail 1"]);
  expect(d.store.moves()).toHaveLength(1);
  d.server.cut = null;
  await see(d, "/Old");
  await settled(d);
  expect(inside(d, "Old")).toEqual(["Mail 1"]);
  expect(id(d, "Mail 1")).toBe(mine);
});

test("without MOVE, a line cut between copying and erasing makes no second copy", async () => {
  const d = await desk((m) => { box2(m, "Old"); m.add("INBOX", letter(1)); }, { move: false });
  d.server.cut = { at: /^UID STORE .*Deleted/, when: "before", times: 1 };
  d.engine.act({ ids: [id(d, "Mail 1")], action: "/Old" });
  await settled(d);
  expect(inside(d, "Old")).toEqual(["Mail 1"]);
  expect(inside(d, "INBOX")).toEqual([]);
});

for (const last of ["/C", "inbox"] as const) test(`moved to B and at once to ${last}, and stopped in between: it is found in B and goes on`, async () => {
  const d = await desk((m) => { box2(m, "B", "C"); m.add("INBOX", letter(1)); });
  const mine = id(d, "Mail 1");
  d.server.stall = "after";
  d.engine.act({ ids: [mine], action: "/B" });
  await until(() => !inside(d, "INBOX").length);
  d.engine.act({ ids: [mine], action: last });
  const again = await restart(d);
  d.server.stall = null;
  await again.engine.sync();
  await see(again, "/B");
  await settled(again);
  expect(inside(d, "B")).toEqual([]);
  expect(inside(d, last === "/C" ? "C" : "INBOX")).toEqual(["Mail 1"]);
  expect(again.store.mail(mine)!.folder).toBe(last);
});

for (const how of ["at once", "after a restart", "never opened here"] as const) test(`on Gmail, taking a move back leaves the copy that was there: ${how}`, async () => {
  let d = await desk((m) => { box(m, "Travel"); m.add("INBOX", letter(1)); m.add("Travel", letter(1)); }, { gmail: true });
  if (how !== "never opened here") await see(d, "/Travel");
  const mine = id(d, "Mail 1", "inbox");
  d.engine.act({ ids: [mine], action: "/Travel" });
  if (how === "at once") await until(() => d.server.commands.some((c) => c.includes("UID MOVE"))); else await settled(d);
  if (how === "after a restart") { d = await restart(d); await d.engine.sync(); }
  // The first try is refused; it must not turn into a move.
  d.server.refuseMoves = how === "after a restart";
  d.engine.act({ ids: [mine], action: "inbox" });
  await settled(d);
  if (d.server.refuseMoves) { d.server.refuseMoves = false; d.engine.act({ ids: [mine], action: "inbox" }); await settled(d); }
  expect(inside(d, "INBOX")).toEqual(["Mail 1"]);
  expect(inside(d, "Travel")).toEqual(["Mail 1"]);
});

test("old mail beyond the first look keeps its labels when the folder is built anew", async () => {
  const all = Array.from({ length: 130 }, (_, i) => letter(i + 1));
  const d = await desk((m) => { box2(m, "Old"); for (const l of all) m.add("Old", l); });
  await see(d, "/Old");
  await d.engine.older({ folder: "/Old" });
  const { id: label } = d.engine.saveLabel({ name: "L", color: "#ff9f0a", rule: "" });
  const oldest = id(d, "Mail 1"), gone = id(d, "Mail 2");
  d.engine.labelMail({ ids: [oldest], label, on: true });
  rebuild(d, "Old", 1000, ...all.filter((_, i) => i !== 1));
  await see(d, "/Old"); await see(d, "/Old");
  await d.engine.older({ folder: "/Old" });
  expect(d.store.mail(oldest)!.uid).toBe(1000);
  expect(d.store.mark(oldest, label)).toBe("user");
  expect(d.store.mail(gone)).toBeNull();
});

test("a mail without a Message-ID keeps its label and to-do through a move the server says nothing about", async () => {
  const d = await desk((m) => { box2(m, "Old"); m.add("INBOX", "From: a@b.org\nTo: me@x.org\nSubject: Nameless\nDate: Mon, 7 Dec 2026 10:00:00 +0100\n\nhello\n"); m.add("Old", letter(3)); });
  const mine = id(d, "Nameless"), { id: label } = d.engine.saveLabel({ name: "L", color: "#ff9f0a", rule: "" });
  d.engine.labelMail({ ids: [mine], label, on: true });
  const todo = d.store.addTodo("x", null, mine);
  d.server.silent = true;
  d.engine.act({ ids: [mine], action: "/Old" });
  await settled(d);
  await see(d, "/Old");
  expect(id(d, "Nameless")).toBe(mine);
  expect(d.store.mark(mine, label)).toBe("user");
  expect(d.store.todoRows([todo])[0].mail).toBe(mine);
});

test("a mail an earlier mailo left on its way is looked for everywhere", async () => {
  const d = await desk((m) => { box2(m, "B"); m.add("INBOX", letter(1)); });
  await see(d, "/B");
  const mine = id(d, "Mail 1"), { id: label } = d.engine.saveLabel({ name: "L", color: "#ff9f0a", rule: "" });
  d.engine.labelMail({ ids: [mine], label, on: true });
  d.store.db.exec("UPDATE mails SET uid = NULL, folder = '/B'; PRAGMA user_version = 5");
  (d.store as any).upgrade();
  const again = await restart(d);
  await see(again, "/B"); await see(again, "inbox"); await see(again, "/B");
  await settled(again);
  expect(inside(d, "B")).toEqual(["Mail 1"]);
  expect(again.store.mail(mine)).toMatchObject({ folder: "/B" });
  expect(again.store.mark(mine, label)).toBe("user");
});

test("an account removed while it signs in moves nothing any more", async () => {
  const d = await desk((m) => m.add("INBOX", letter(1)));
  const mine = id(d, "Mail 1"), gate = Promise.withResolvers<void>();
  (d.engine as any).links.get("me@x.org").imap.close();
  d.server.gate = gate.promise;
  const logins = d.server.commands.filter((c) => c === "LOGIN").length;
  d.engine.act({ ids: [mine], action: "trash" });
  await until(() => d.server.commands.filter((c) => c === "LOGIN").length > logins);
  await d.engine.removeAccount({ email: "me@x.org" });
  gate.resolve();
  await Bun.sleep(100);
  expect(inside(d, "INBOX")).toEqual(["Mail 1"]);
  expect(d.events.some((e) => e.event === "error")).toBe(false);
});

// ---- what a third look found

const wrong = (d: Desk) => (d.engine as any);
const texts = (d: Desk, name: string) => d.server.boxes.get(name)!.mails.map((m) => m.raw.toString().split("\r\n\r\n")[1].trim()).sort();
const AAA = letter(1, { subject: "Same", body: "AAA", from: "P <p@x.org>" }), BBB = letter(1, { subject: "Same", body: "BBB", from: "P <p@x.org>" });
const nameless = (body: string, subject = "Nameless") => `From: a@b.org\nTo: me@x.org\nSubject: ${subject}\nDate: Mon, 7 Dec 2026 10:00:00 +0100\n\n${body}\n`;
const says = (d: Desk, text: string, folder?: string) => d.store.db.query<{ id: number }, [string, string]>("SELECT id FROM mails WHERE trim(text) = ?1 AND (?2 = '' OR folder = ?2)").get(text, folder ?? "")!.id;
const mark = (d: Desk, mail: number) => { const { id: label } = d.engine.saveLabel({ name: "L", color: "#ff9f0a", rule: "" }); d.engine.labelMail({ ids: [mail], label, on: true }); const todo = d.store.addTodo("x", null, mail); return () => { expect(d.store.mark(mail, label)).toBe("user"); expect(d.store.todoRows([todo])[0].mail).toBe(mail); }; };

test("the tables of every earlier mailo are brought up to date", async () => {
  const { Database } = await import("bun:sqlite");
  const old = (await import("./tables.json")).default as Record<string, string[]>;
  expect(Object.keys(old).sort()).toEqual(["4", "5", "6"]);
  for (const [version, tables] of Object.entries(old)) {
    const path = join(temporary, `old${version}.sqlite`), db = new Database(path);
    for (const sql of tables) db.exec(sql);
    db.exec(`PRAGMA user_version = ${version}; INSERT INTO accounts (email, json) VALUES ('me@x.org', '{"kind":"imap"}');
      INSERT INTO mails (account, folder, uid, msgid, refs, sender, email, to_json, cc_json, subject, snippet, date, unread, starred, attachments, text, partial) VALUES ('me@x.org', 'archive', NULL, '<1@x>', '', 'a', 'a@b.org', '[]', '[]', 's', 's', 1, 0, 0, '[]', 't', 0);
      INSERT INTO todos (text, source, mail, done, created) VALUES ('x', 'mail:1', 1, 0, 1)`);
    db.close();
    const store = new Store(path);
    expect(store.moves()).toMatchObject([{ mail: 1, folder: "", via: null, twin: 0 }]);
    store.remove(1);
    expect(store.todos(true)).toMatchObject([{ text: "x", account: "me@x.org" }]);
    store.db.close();
    new Store(path).db.close();
  }
});

test("erased, but the answer was lost: a mail that only looks like it is left alone", async () => {
  const d = await desk((m) => { box2(m, "B"); m.add("INBOX", AAA); m.add("INBOX", BBB); }, { move: false });
  d.server.cut = { at: /^UID EXPUNGE/, when: "after", times: 1 };
  d.engine.act({ ids: [says(d, "AAA")], action: "/B" });
  await settled(d);
  expect([texts(d, "INBOX"), texts(d, "B")]).toEqual([["BBB"], ["AAA"]]);
});

test("never copied: another mail that came to the folder meanwhile does not pass for the copy", async () => {
  const d = await desk((m) => { box2(m, "B"); m.add("INBOX", AAA); }, { move: false });
  d.server.cut = { at: /^UID COPY/, when: "before", times: 1 };
  const cut = d.server.cut;
  d.engine.act({ ids: [says(d, "AAA")], action: "/B" });
  await until(() => !cut.times);
  d.server.add("B", BBB);
  await settled(d);
  expect([texts(d, "INBOX"), texts(d, "B")]).toEqual([[], ["AAA", "BBB"]]);
});

test("two mails with one letterhead keep their places when the folder is built anew", async () => {
  const d = await desk((m) => { box2(m, "Old"); m.add("Old", AAA); m.add("Old", BBB); });
  await see(d, "/Old");
  const a = says(d, "AAA"), check = mark(d, a);
  rebuild(d, "Old", 101, AAA, BBB);
  await see(d, "/Old");
  expect(d.store.mail(a)!.uid).toBe(101);
  check();
  d.engine.act({ ids: [a], action: "trash" });
  await settled(d);
  expect([texts(d, "Old"), texts(d, "Deleted Messages")]).toEqual([["BBB"], ["AAA"]]);
});

test("a nameless mail that is gone is not another one of the same second", async () => {
  const d = await desk((m) => { m.add("INBOX", nameless("AAA")); });
  const b = d.server.boxes.get("INBOX")!;
  b.mails = [];
  b.mails.push({ uid: b.next++, flags: new Set(), raw: Buffer.from(nameless("BBB").replace(/\n/g, "\r\n")) });
  d.engine.act({ ids: [says(d, "AAA")], action: "trash" });
  await settled(d);
  expect([texts(d, "INBOX"), texts(d, "Deleted Messages")]).toEqual([["BBB"], []]);
});

test("a nameless mail beyond the first look is not taken for one within it", async () => {
  const more = [...Array.from({ length: 99 }, (_, i) => letter(i + 10)), nameless("BBB")];
  const d = await desk((m) => { box2(m, "Old"); m.add("Old", nameless("AAA")); });
  await see(d, "/Old");
  const a = says(d, "AAA"), check = mark(d, a);
  rebuild(d, "Old", 200, nameless("AAA"), ...more);
  await see(d, "/Old");
  expect(d.store.mail(a)!.uid).toBeLessThan(0);
  d.engine.act({ ids: [a], action: "trash" });
  await settled(d);
  expect(texts(d, "Old")).toContain("BBB");
  check();
  await d.engine.older({ folder: "/Old" });
  await see(d, "/Old");
  expect(d.store.mail(a)).toMatchObject({ folder: "/Old", uid: 200 });
  check();
});

test("a move of an earlier mailo is not made up when there are two places it can have come from", async () => {
  const d = await desk((m) => { box2(m, "A", "B"); m.add("INBOX", AAA); m.add("A", AAA); });
  await see(d, "/A"); await see(d, "/B");
  const a = says(d, "AAA", "/A"), check = mark(d, a);
  d.store.db.query("UPDATE mails SET uid = NULL, folder = '/B' WHERE id = ?").run(a);
  d.store.db.exec("PRAGMA user_version = 5");
  (d.store as any).upgrade();
  // One of the folders cannot be opened at first.
  d.server.no = { at: /^SELECT "A"/, times: 2 };
  const again = await restart(d);
  for (let i = 0; i < 4; i++) { await see(again, "/B").catch(() => {}); await see(again, "inbox").catch(() => {}); expect(again.store.mail(a)!.folder).toBe("/B"); for (const p of wrong(again).moving.values()) p.rest = 0; }
  await settled(again);
  expect([texts(d, "INBOX"), texts(d, "A"), texts(d, "B")]).toEqual([["AAA"], ["AAA"], []]);
  expect(again.store.mail(a)!.folder).toBe("/B");
  check();
});

test("a folder that cannot be opened while a lost answer is looked into is not a refused move", async () => {
  const d = await desk((m) => { box2(m, "B"); m.add("INBOX", letter(1)); });
  const mine = id(d, "Mail 1"), check = mark(d, mine);
  await see(d, "/B");
  d.server.cut = { at: /^UID MOVE/, when: "after", times: 1 };
  d.server.no = { at: /^SELECT "B"/, times: 3 };
  d.engine.act({ ids: [mine], action: "/B" });
  await until(() => d.server.no!.times < 3);
  expect(d.store.moves()).toHaveLength(1);
  for (let i = 0; i < 5; i++) { await see(d, "inbox").catch(() => {}); for (const p of wrong(d).moving.values()) p.rest = 0; await see(d, "/B").catch(() => {}); }
  await settled(d);
  expect(d.store.mail(mine)!.folder).toBe("/B");
  check();
});

test("copied and marked, but not cleared up at once: it has moved", async () => {
  const d = await desk((m) => { box2(m, "B"); m.add("INBOX", letter(1)); }, { move: false });
  const mine = id(d, "Mail 1"), check = mark(d, mine);
  d.server.no = { at: /^UID EXPUNGE/, times: 1 };
  d.engine.act({ ids: [mine], action: "/B" });
  await settled(d);
  await see(d, "inbox"); await see(d, "/B");
  expect(d.store.mail(mine)!.folder).toBe("/B");
  expect(at(d, "inbox")).toEqual([]);
  check();
});

for (const gmail of [false, true]) test(`a move cut off before it was done is not taken for done because a copy lay there already${gmail ? " (Gmail's archive)" : ""}`, async () => {
  const to = gmail ? "[Gmail]/All Mail" : "B";
  const d = await desk((m) => { box2(m, "B"); m.add("INBOX", letter(1)); m.add(to, letter(1)); }, { gmail });
  d.server.cut = { at: /^UID MOVE/, when: "before", times: 1 };
  d.engine.act({ ids: [id(d, "Mail 1", "inbox")], action: gmail ? "archive" : "/B" });
  await settled(d);
  expect(inside(d, "INBOX")).toEqual([]);
  expect(new Set(inside(d, to))).toEqual(new Set(["Mail 1"]));
});

test("on Gmail, two moves taken back one after the other leave the copy that was there", async () => {
  const d = await desk((m) => { box2(m, "B", "C"); m.add("INBOX", letter(1)); m.add("B", letter(1)); }, { gmail: true });
  await see(d, "/B");
  const mine = id(d, "Mail 1", "inbox");
  for (const action of ["/B", "/C", "/B", "inbox"] as const) { d.engine.act({ ids: [mine], action }); await settled(d); }
  expect([inside(d, "INBOX"), inside(d, "B"), inside(d, "C")]).toEqual([["Mail 1"], ["Mail 1"], []]);
});

test("on Gmail without a word about where it went, a look at the folder does not lose the way back", async () => {
  const d = await desk((m) => { box2(m, "B"); m.add("INBOX", letter(1)); m.add("B", letter(1)); }, { gmail: true });
  await see(d, "/B");
  const mine = id(d, "Mail 1", "inbox"), check = mark(d, mine);
  d.server.silent = true;
  d.engine.act({ ids: [mine], action: "/B" });
  await settled(d);
  await see(d, "/B");
  check();
  d.engine.act({ ids: [mine], action: "inbox" });
  await settled(d);
  expect([inside(d, "INBOX"), inside(d, "B")]).toEqual([["Mail 1"], ["Mail 1"]]);
});

test("one search the server refuses does not drop a mail", async () => {
  const all = Array.from({ length: 101 }, (_, i) => letter(i + 1));
  const d = await desk((m) => { box2(m, "Old"); for (const l of all) m.add("Old", l); });
  await see(d, "/Old");
  await d.engine.older({ folder: "/Old" });
  const oldest = id(d, "Mail 1"), check = mark(d, oldest);
  rebuild(d, "Old", 500, ...all);
  d.server.no = { at: /SEARCH HEADER Message-ID "<1@example/, times: 1 };
  await see(d, "/Old");
  expect(d.server.no.times).toBe(0);
  check();
  await see(d, "/Old");
  expect(d.store.mail(oldest)!.uid).toBe(500);
  check();
});

test("a long nameless mail that was read in full keeps its label through a move", async () => {
  const d = await desk((m) => { box2(m, "B"); m.add("INBOX", nameless(Array.from({ length: 9000 }, (_, i) => `Line ${i} of a very long mail that goes on and on and on.`).join("\n"), "Long")); });
  const mine = id(d, "Long"), check = mark(d, mine);
  expect(d.store.mail(mine)!.partial).toBe(1);
  await d.engine.body({ id: mine });
  expect(d.store.mail(mine)!.partial).toBe(0);
  d.server.silent = true;
  d.engine.act({ ids: [mine], action: "/B" });
  await settled(d);
  await see(d, "/B");
  expect(d.store.mail(mine)).toMatchObject({ folder: "/B", uid: 1 });
  check();
});

test("what was the trash and is a folder of its own now keeps what is known of its mail", async () => {
  const d = await desk((m) => { m.boxes.delete("Deleted Messages"); m.boxes.set("Work/Trash", { flags: "\\Trash", mails: [], next: 1, validity: 7 }); m.add("Work/Trash", letter(1)); });
  await see(d, "trash");
  const mine = id(d, "Mail 1"), check = mark(d, mine);
  d.server.boxes.get("Work/Trash")!.flags = "";
  d.server.boxes.set("Trash", { flags: "\\Trash", mails: [], next: 1, validity: 7 });
  d.server.add("Trash", letter(2));
  d.server.drop();
  const again = await restart(d);
  await again.engine.folders({ account: "me@x.org" });
  await see(again, "trash"); await see(again, "/Work/Trash");
  expect(at(again, "trash")).toEqual(["Mail 2"]);
  expect(again.store.mail(mine)).toMatchObject({ folder: "/Work/Trash", uid: 1 });
  check();
});

test("another mail with the same Message-ID gets neither the label nor the to-do", async () => {
  const d = await desk((m) => { m.add("INBOX", letter(1, { subject: "ONE", body: "1" })); m.add("INBOX", letter(1, { subject: "TWO", body: "2" })); });
  const one = id(d, "ONE"), two = id(d, "TWO");
  mark(d, one);
  d.store.remove(one);
  expect(d.store.labelsOf?.(two) ?? d.store.db.query("SELECT * FROM mail_labels WHERE mail = ?").all(two)).toEqual([]);
  expect(d.store.todos(true)[0].mail).toBeNull();
});

test("one mail that always breaks the connection holds up neither the others nor the folders", async () => {
  const d = await desk((m) => { box2(m, "A", "B", "D"); m.add("A", letter(1)); m.add("INBOX", letter(2)); m.add("D", letter(3)); });
  await see(d, "/A");
  d.server.cut = { at: /^UID FETCH 1 .*HEADER/, when: "before", times: 1e9 };
  d.engine.act({ ids: [id(d, "Mail 1")], action: "/B" });
  await Bun.sleep(150);
  d.server.boxes.get("INBOX")!.mails[0].uid = 1;
  d.engine.act({ ids: [id(d, "Mail 2")], action: "/D" });
  await see(d, "/D").catch(() => {});
  await see(d, "/D");
  expect(at(d, "/D")).toContain("Mail 3");
  // It is tried again, and goes as soon as it can.
  d.server.cut = null;
  for (const p of wrong(d).moving.values()) p.rest = 0;
  await see(d, "/D");
  await settled(d);
  expect(inside(d, "B")).toEqual(["Mail 1"]);
});

test("a copy of another day in the folder does not make a second one", async () => {
  const d = await desk((m) => { box2(m, "B"); m.add("INBOX", letter(1)); }, { move: false });
  d.server.add("B", letter(1));
  d.server.cut = { at: /^UID STORE .*Deleted/, when: "before", times: 1 };
  d.engine.act({ ids: [id(d, "Mail 1", "inbox")], action: "/B" });
  await settled(d);
  expect([inside(d, "INBOX"), inside(d, "B")]).toEqual([[], ["Mail 1", "Mail 1"]]);
});

test("moving many mails asks for their letterheads once", async () => {
  const d = await desk((m) => { for (let i = 1; i <= 40; i++) m.add("INBOX", letter(i)); });
  const from = d.server.commands.length;
  d.engine.act({ ids: at(d, "inbox").map((s) => id(d, s)), action: "trash" });
  await settled(d);
  expect(inside(d, "Deleted Messages")).toHaveLength(40);
  expect(d.server.commands.slice(from).length).toBeLessThan(65);
});

// ---- what a last look found

const scan = (name: string, body = "See the scan.") => `From: Scanner <s@x.org>\nTo: me@x.org\nSubject: Scan\nDate: Mon, 7 Dec 2026 10:00:00 +0100\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="b"\n\n--b\nContent-Type: text/plain\n\n${body}\n--b\nContent-Type: application/pdf; name="${name}"\nContent-Disposition: attachment; filename="${name}"\nContent-Transfer-Encoding: base64\n\nQUJD\n--b--\n`;
const files = (d: Desk, name: string) => d.server.boxes.get(name)!.mails.map((m) => m.raw.toString().match(/filename="(.*?)"/)![1]).sort();
const long = "word ".repeat(400);

for (const [what, a, b] of [["file", scan("AAA.pdf"), scan("BBB.pdf")], ["ending", scan("A.pdf", `${long}A`), scan("B.pdf", `${long}B`)]] as const) test(`never copied, and one that differs by its ${what} came meanwhile: the only copy stays`, async () => {
  const d = await desk((m) => { box2(m, "B"); m.add("INBOX", a); }, { move: false });
  const cut = (d.server.cut = { at: /^UID COPY/, when: "before", times: 1 });
  d.engine.act({ ids: [id(d, "Scan")], action: "/B" });
  await until(() => !cut.times);
  d.server.add("B", b);
  await settled(d);
  expect(files(d, "INBOX")).toEqual([]);
  expect(files(d, "B")).toEqual(what === "file" ? ["AAA.pdf", "BBB.pdf"] : ["A.pdf", "B.pdf"]);
});

test("copied, and the copy deleted elsewhere before the original was erased: it is copied anew", async () => {
  const d = await desk((m) => { box2(m, "B"); m.add("INBOX", letter(1)); }, { move: false });
  const gate = Promise.withResolvers<void>(), cut = (d.server.cut = { at: /^UID STORE .*Deleted/, when: "before", times: 1 });
  d.server.gate = gate.promise;
  d.engine.act({ ids: [id(d, "Mail 1")], action: "/B" });
  await until(() => !cut.times);
  d.server.boxes.get("B")!.mails = [];
  d.server.gate = null; gate.resolve();
  await settled(d);
  expect([inside(d, "INBOX"), inside(d, "B")]).toEqual([[], ["Mail 1"]]);
});

test("the folder is built anew while a lost answer is looked into: no other mail is erased", async () => {
  const d = await desk((m) => { box2(m, "B"); m.add("INBOX", letter(1)); }, { move: false });
  const cut = (d.server.cut = { at: /^UID STORE .*Deleted/, when: "before", times: 1 });
  const gate = Promise.withResolvers<void>();
  d.server.gate = gate.promise;
  d.engine.act({ ids: [id(d, "Mail 1")], action: "/B" });
  await until(() => !cut.times);
  // Right after the first look at the folder, when the other one is opened.
  const real = d.server.commands.push.bind(d.server.commands);
  let done = false;
  d.server.commands.push = (c: string) => { if (!done && c === 'SELECT "B"') { done = true; rebuild(d, "INBOX", 1, letter(9), letter(1)); } return real(c); };
  d.server.gate = null; gate.resolve();
  await settled(d);
  expect(done).toBe(true);
  expect(inside(d, "INBOX")).toEqual(["Mail 9"]);
  expect(inside(d, "B")).toContain("Mail 1");
});

test("in a folder built anew, mails that differ only by their file keep apart", async () => {
  const d = await desk((m) => { box2(m, "Old"); m.add("Old", scan("AAA.pdf")); });
  await see(d, "/Old");
  const mine = id(d, "Scan");
  rebuild(d, "Old", 101, scan("BBB.pdf"), scan("AAA.pdf"));
  await see(d, "/Old");
  expect(d.store.mail(mine)!.uid).toBe(102);
  d.engine.act({ ids: [mine], action: "trash" });
  await settled(d);
  expect([files(d, "Old"), files(d, "Deleted Messages")]).toEqual([["BBB.pdf"], ["AAA.pdf"]]);
});

test("a move that breaks every connection does not keep a folder from being looked at, however long after", async () => {
  const d = await desk((m) => { box2(m, "A", "B", "D"); m.add("A", letter(1)); m.add("A", letter(2)); m.add("D", letter(3)); });
  await see(d, "/A");
  d.server.cut = { at: /^UID FETCH [\d,]*\b1\b.*HEADER/, when: "before", times: 1e9 };
  d.engine.act({ ids: [id(d, "Mail 1")], action: "/B" });
  await until(() => [...wrong(d).moving.values()].some((p: any) => p.tries));
  for (let i = 1; i <= 3; i++) {
    for (const p of wrong(d).moving.values()) p.rest = 0;
    d.server.add("D", letter(10 + i));
    await see(d, "/D");
    expect(at(d, "/D")).toContain(`Mail ${10 + i}`);
  }
  // Nor another mail of the same folder from being moved.
  d.engine.act({ ids: [id(d, "Mail 2")], action: "/B" });
  await until(() => inside(d, "B").includes("Mail 2"));
});

for (const how of ["refused", "cut"] as const) test(`a server that offers IDLE and has it ${how} is not stormed`, async () => {
  const d = await desk((m) => {
    m.add("INBOX", letter(1));
    if (how === "refused") m.no = { at: /^IDLE/, times: 1e9 }; else m.cut = { at: /^IDLE/, when: "before", times: 1e9 };
  });
  await Bun.sleep(500);
  expect(d.server.commands.filter((c) => c === "IDLE").length).toBeLessThan(4);
  expect(d.server.commands.filter((c) => c === "LOGIN").length).toBeLessThan(6);
});

test("a mail with a broken picture address does not keep the others from coming", async () => {
  const d = await desk((m) => {
    m.add("INBOX", 'From: a@b.org\nTo: me@x.org\nSubject: Sale\nMessage-ID: <s@x>\nDate: Mon, 7 Dec 2026 10:00:00 +0100\nContent-Type: text/html\n\n<p>50% off</p><img src="cid:sale50%@example.org">\n');
    m.add("INBOX", letter(2));
  });
  expect(at(d, "inbox")).toEqual(["Mail 2", "Sale"]);
});

test("a copy that is marked to be deleted is no reason to erase the original", async () => {
  const d = await desk((m) => { box2(m, "B"); m.add("INBOX", letter(1)); }, { move: false });
  const gate = Promise.withResolvers<void>(), cut = (d.server.cut = { at: /^UID STORE .*Deleted/, when: "before", times: 1 });
  d.server.gate = gate.promise;
  d.engine.act({ ids: [id(d, "Mail 1")], action: "/B" });
  await until(() => !cut.times);
  d.server.boxes.get("B")!.mails[0].flags.add("\\Deleted");
  d.server.gate = null; gate.resolve();
  await settled(d);
  expect(inside(d, "INBOX")).toEqual([]);
  expect(d.server.boxes.get("B")!.mails.filter((m) => !m.flags.has("\\Deleted"))).toHaveLength(1);
});

test("two long scans with the same name are told apart by when they came", async () => {
  const big = (n: number) => scan("scan.pdf").replace("QUJD\n", `${"QUJD".repeat(n).replace(/(.{76})/g, "$1\n")}\n`);
  const a = big(150_000), b = big(180_000);
  const d = await desk((m) => { box2(m, "Old"); m.add("Old", a); });
  await see(d, "/Old");
  const mine = id(d, "Scan");
  await d.engine.body({ id: mine });
  expect(d.store.mail(mine)!.partial).toBe(0);
  const old = d.server.boxes.get("Old")!;
  Object.assign(old, { validity: 8, next: 103, mails: [{ uid: 101, flags: new Set(), raw: Buffer.from(a.replace(/\n/g, "\r\n")) }, { uid: 102, flags: new Set(), raw: Buffer.from(b.replace(/\n/g, "\r\n")), at: new Date("2026-12-07T09:01:00Z") }] });
  await see(d, "/Old");
  expect(d.store.mail(mine)!.uid).toBe(101);
  d.engine.act({ ids: [mine], action: "trash" });
  await settled(d);
  expect(old.mails.map((m) => m.uid)).toEqual([102]);
});
