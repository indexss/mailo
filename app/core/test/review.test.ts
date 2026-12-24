// What a second pair of eyes found: who may see what, what is taken back, and what must happen only once.
import { expect, test } from "bun:test";
import { parse } from "../mime";
import { Store } from "../store";
import { linked, relink } from "../links";
import { letter, office, until } from "./office";
import { FakeMail } from "./fake";

const digest = (q: any, more: object) => { const m = JSON.parse(q.user); return m.subject === undefined ? null : { subject: `概括 ${m.subject}`, gist: "一句", points: ["一"], todo: null, due: null, archive: false, recall: "谁", rule: null, labels: [], star: false, reply: null, ...more }; };
const sorts = (q: any) => q.system.includes("sort one person's mail. Write for");
const box = (m: FakeMail, name: string) => m.boxes.set(name, { flags: "", mails: [], next: 1, validity: 7 });
const parsed = (n: number, o: { from?: string; to?: string; refs?: string; date: number }) => ({ from: { name: "", email: o.from ?? `p${n}@y.org` }, replyTo: [], to: [{ name: "", email: o.to ?? "me@x.org" }], cc: [], subject: `S${n}`, date: o.date, messageId: `<${n}@y>`, references: o.refs ?? "", text: `Could you tell me? ${n}`, html: null, attachments: [], headers: new Map() }) as any;
const plain = { unread: false, starred: false, verified: null, partial: false };

test("save and think now reads no more mail than was opened, and changes nothing else about it", async () => {
  const thought: any[] = [], judged: any[] = [];
  const { engine, store } = await office("anthropic", (m) => { for (let i = 1; i <= 12; i++) m.add("INBOX", letter(i)); }, [], (q) => {
    if (sorts(q)) return digest(q, { archive: true });
    if (q.system.includes("leafed through")) { thought.push(...JSON.parse(q.user).mails.map((m: any) => m.id)); return { ideas: [] }; }
    const p = JSON.parse(q.user);
    if (Array.isArray(p)) { judged.push(...p.map((m: any) => m.id)); return { mails: p.map((m: any) => ({ id: m.id, archive: false, recall: "x", rule: null, reply: "回一句" })) }; }
    return null;
  });
  await until(() => store.digested().length === 12);
  // Older summaries know nothing of answers.
  store.db.exec("UPDATE digests SET json = json_remove(json, '$.reply')");
  await engine.setIdeas({ past: { "me@x.org": 5 }, now: true });
  expect(new Set(thought).size).toBe(5);
  expect(judged.length).toBeGreaterThan(0);
  expect(judged.every((id) => thought.includes(id))).toBe(true);
  expect(store.digest(judged[0])).toMatchObject({ archive: true, reply: "回一句" });
});

test("two looks at once think once, and once a day even when it fails", async () => {
  let n = 0;
  const { engine } = await office("anthropic", (m) => { for (let i = 1; i <= 8; i++) m.add("INBOX", letter(i)); }, [], (q) => {
    if (q.system.includes("leafed through")) { n++; return new Response("no", { status: 400 }); }
    return q.system.includes("attentive colleague") ? { title: "t", blocks: [{ title: "a", text: "b", items: [] }] } : null;
  });
  const now = new Date(); now.setHours(10, 0, 0, 0);
  await Promise.all([engine.tick(now), engine.tick(now), engine.tick(now)]);
  expect(n).toBe(1);
  (engine as any).store.db.exec("DELETE FROM briefings");
  await engine.tick(now);
  expect(n).toBe(1);
});

test("an idea to write needs mail from that very person, and goes when its mailbox is closed or removed", async () => {
  const { engine, store, id } = await office("anthropic", (m) => { for (let i = 1; i <= 8; i++) m.add("INBOX", letter(i)); }, [], (q) => {
    if (!q.system.includes("leafed through")) return null;
    const by = (s: string) => JSON.parse(q.user).mails.find((m: any) => m.subject === s).id;
    const idea = (to: string, mails: number[]) => ({ kind: "write", text: to, name: "", rule: "", to, intent: "谢谢", mails });
    return { ideas: [idea("p1@example.org", [by("Mail 1")]), idea("p2@example.org", [9999]), idea("p3@example.org", [by("Mail 4")])] };
  });
  const writes = () => engine.ideas().filter((i) => i.kind === "write");
  await engine.setIdeas({ past: { "me@x.org": 8 }, now: true });
  expect(writes()).toMatchObject([{ who: { email: "p1@example.org" }, account: "me@x.org", mails: [id("Mail 1")] }]);
  await engine.setIdeas({ past: { "me@x.org": 0 } });
  expect(writes()).toEqual([]);
  await engine.setIdeas({ past: { "me@x.org": 8 } });
  expect(writes()).toHaveLength(1);
  await engine.removeAccount({ email: "me@x.org" });
  expect(store.get("thoughts", null)).toEqual([] as any);
});

test("a label looked for in one mailbox tells the AI nothing of another", async () => {
  const seen: string[] = [];
  const { engine, store, id } = await office("anthropic", (m) => { m.add("INBOX", letter(1)); m.add("INBOX", letter(2)); }, [], (q) => { if (q.system.includes("belong to a label")) { seen.push(q.system + q.user); return { ids: [] }; } return null; });
  store.saveAccount({ email: "b@z.org", name: "B", kind: "demo", imap: { host: "", port: 0 }, smtp: { host: "", port: 0 } });
  const other = store.add("b@z.org", "inbox", 1, parsed(77, { from: "secret@z.org", date: Date.now() }), plain).id;
  const { id: label } = engine.saveLabel({ name: "L", color: "#ff9f0a", rule: "r" });
  engine.labelMail({ ids: [other], label, on: true });
  engine.labelMail({ ids: [id("Mail 1")], label, on: true });
  engine.saveLabel({ id: label, name: "L", color: "#ff9f0a", rule: "r", past: { "me@x.org": 2, "b@z.org": 0 } });
  await until(() => seen.length);
  expect(seen.join()).toContain("p1@example.org");
  expect(seen.join()).not.toContain("secret@z.org");
});

test("a to-do taken off by a slip comes back as it was, and nothing is learnt from the slip", async () => {
  const { engine, store, id } = await office("anthropic", (m) => { m.add("INBOX", letter(1)); }, [], (q) => (sorts(q) ? digest(q, { todo: "回信", due: "2026-12-30" }) : null));
  await until(() => engine.todos().length === 1);
  const [was] = engine.todos();
  expect(was.mail).toBe(id("Mail 1"));
  engine.removeTodo({ id: was.id });
  expect(engine.todos({ all: true })).toEqual([]);
  expect(store.habits("p1@example.org")).toHaveLength(1);
  engine.setTodo({ id: was.id, done: false });
  expect(engine.todos()).toEqual([was]);
  expect(store.habits("p1@example.org")).toEqual([]);
  // One that was done comes back done.
  engine.setTodo({ id: was.id, done: true });
  engine.removeTodo({ id: was.id });
  engine.setTodo({ id: was.id, done: true });
  expect(engine.todos()).toEqual([{ ...was, done: true }]);
});

test("taking back a removal takes back only what that removal taught", async () => {
  const { engine, store, id } = await office("anthropic", (m) => { m.add("INBOX", letter(1)); }, [], (q) => (sorts(q) ? digest(q, {}) : q.system.includes("wants a to-do") ? { todo: "回信", due: null } : null));
  await until(() => store.digested().length === 1);
  const mail = id("Mail 1"), habits = () => store.db.query("SELECT * FROM habits ORDER BY id").all();
  // Made by hand: that was learnt, and is so again.
  const { id: a } = await engine.makeTodo({ id: mail });
  const wanted = habits();
  expect(wanted).toMatchObject([{ what: "todo" }]);
  engine.removeTodo({ id: a });
  expect(habits()).toEqual([]);
  engine.setTodo({ id: a, done: false });
  expect(habits()).toEqual(wanted);
  // Another to-do of the mail that was meant to go stays a thing learnt.
  engine.removeTodo({ id: a });
  const b = store.addTodo("第二条", null, mail);
  engine.removeTodo({ id: b });
  const dropped = habits();
  expect(dropped).toMatchObject([{ what: "drop", note: "第二条" }]);
  const c = store.addTodo("第三条", null, mail);
  engine.removeTodo({ id: c });
  expect(habits()).toMatchObject([{ what: "drop", note: "第三条" }]);
  engine.setTodo({ id: c, done: false });
  expect(habits()).toEqual(dropped);
  // What was forgotten in between does not come back.
  engine.removeTodo({ id: c });
  engine.setMemory({ forget: true });
  engine.setTodo({ id: c, done: false });
  expect(habits()).toEqual([]);
});

test("taking a label back leaves nothing to learn from, and forgetting forgets the examples", async () => {
  const { engine, store, id } = await office("anthropic", (m) => { m.add("INBOX", letter(1)); m.add("INBOX", letter(2)); }, []);
  const { id: label } = engine.saveLabel({ name: "L", color: "#ff9f0a", rule: "r" });
  const marks = engine.labelMail({ ids: [id("Mail 1")], label, on: true });
  engine.putMarks({ marks });
  expect(store.mark(id("Mail 1"), label)).toBeNull();
  expect(store.examples(label)).toEqual([]);
  expect(store.habits("p1@example.org")).toEqual([]);
  engine.labelMail({ ids: [id("Mail 2")], label, on: true });
  expect(store.examples(label)).toHaveLength(1);
  engine.setMemory({ forget: true });
  expect(store.examples(label)).toEqual([]);
  expect(store.mark(id("Mail 2"), label)).toBe("user");
});

test("a mail in two folders is one mail for labels and searches", async () => {
  const { engine, store, server, id } = await office("anthropic", (m) => { box(m, "Travel"); m.add("INBOX", letter(1)); m.add("Travel", letter(1)); }, []);
  await engine.folders({ account: "me@x.org" });
  const { id: label } = engine.saveLabel({ name: "L", color: "#ff9f0a", rule: "" });
  engine.labelMail({ ids: [id("Mail 1")], label, on: true });
  await engine.sync({ folders: ["/Travel"], account: "me@x.org" });
  const copy = store.find({ folders: ["/Travel"] });
  expect(copy).toHaveLength(1);
  expect(JSON.parse(copy[0].labels)).toEqual([label]);
  engine.labelMail({ ids: [copy[0].id], label, on: false });
  expect(engine.list({ view: "all", label, limit: 9 }).total).toBe(0);
  engine.labelMail({ ids: [copy[0].id], label, on: true });
  expect(engine.list({ view: "all", label, limit: 9 }).total).toBe(1);
  expect(server.boxes.get("Travel")!.mails).toHaveLength(1);
});

test("a mail never has two open to-dos, also not in a file from before", async () => {
  const { engine, store, id } = await office("anthropic", (m) => { m.add("INBOX", letter(1, { subject: "todo rent" })); }, []);
  await until(() => store.todos(true).length === 1);
  const mail = id("todo rent"), first = store.todos(true)[0].id;
  engine.setTodo({ id: first, done: true });
  const second = store.addTodo("again", null, mail);
  expect((await engine.makeTodo({ id: mail })).id).toBe(second);
  expect(() => engine.setTodo({ id: first, done: false })).toThrow();
  expect(store.todos(true).filter((t) => !t.done)).toHaveLength(1);
  store.db.exec(`DROP INDEX todos_open; UPDATE todos SET done = 0; PRAGMA user_version = 5`);
  (store as any).upgrade();
  // Nothing is lost: the second one only no longer belongs to the mail.
  expect(store.todos(true).map((t) => [t.done, t.mail]).sort()).toEqual([[false, null], [false, mail]]);
});

test("the agent ticks only what it is told to, and taking it back leaves the user's own ticks alone", async () => {
  const o = await office("anthropic", (m) => { for (let i = 1; i <= 3; i++) m.add("INBOX", letter(i)); }, [
    () => ({ calls: [["tick_boxes", { on: false, mails: [] }], ["tick_boxes", { on: false }]] }),
    (r) => { expect(r.map((x) => x.error)).toEqual([true, false]); return { text: "好" }; },
  ], (q) => (sorts(q) ? digest(q, { archive: true }) : null));
  const mine = o.id("Mail 2");
  o.engine.spare({ ids: [mine], on: false });
  await o.say("都取消");
  expect(o.engine.spared.size).toBe(3);
  o.engine.undo({ item: o.engine.talk().items.findLast((i) => i.kind === "did" && i.undo)!.id });
  expect([...o.engine.spared]).toEqual([mine]);
});

test("two folders of one name are told apart, and no folder of one's own is taken for the server's trash", async () => {
  const o = await office("anthropic", (m) => { for (const f of ["School", "School/Travel", "Work", "Work/Travel", "Work/Trash"]) box(m, f); const t = m.boxes.get("Deleted Messages")!; m.boxes.delete("Deleted Messages"); m.boxes.set("Trash", t); m.add("INBOX", letter(1)); }, [
    () => ({ calls: [["change_mail", { do: "move", folder: "Travel", title: "a", mails: [1] }]] }),
    (r) => { expect(r[0].error).toBe(true); expect(r[0].content).toContain("School/Travel, Work/Travel"); return { calls: [["change_mail", { do: "move", folder: "Work/Travel", title: "a", mails: [1] }]] }; },
  ]);
  await o.engine.folders({ account: "me@x.org" });
  expect(o.store.own("me@x.org").map((f) => f.path)).toContain("Work/Trash");
  await o.say("放到旅行");
  expect(o.plan().plan).toMatchObject({ do: "/Work/Travel", name: "Work/Travel" });
});

test("a briefing about chosen days does not stand in for today's", async () => {
  let n = 0;
  const { engine, store, id } = await office("anthropic", (m) => { m.add("INBOX", letter(1)); }, [], (q) => (q.system.includes("attentive colleague") ? (n++, { title: "t", blocks: [{ title: "a", text: `[[${JSON.parse(q.user).mails[0].id}\\|好]] [[999\\|坏]]`, items: [] }] }) : null));
  await engine.makeBriefing({ since: Date.parse("2026-12-01"), until: Date.parse("2026-12-20") });
  // A stroke before the bar does not get a link past the check.
  expect(engine.briefing()[0].blocks[0].text).toBe(`[[${id("Mail 1")}|好]] 坏`);
  const now = new Date(); now.setHours(23, 0, 0, 0);
  store.db.exec(`UPDATE briefings SET created = ${now.getTime()}`);
  await engine.tick(now);
  expect(n).toBe(2);
  expect(engine.briefing({ after: 99 })[0].slot).not.toBe("range");
  expect(linked("[[1\\|a]] [[2|b]]")).toEqual([1, 2]);
  expect(relink("x [[3\\|c]]")).toBe("x [[3|c]]");
});

test("the suggestions stay quick with ten thousand mails", () => {
  const store = new Store(":memory:"), now = Date.now(), H = 3_600_000;
  store.saveAccount({ email: "me@x.org", name: "Me", kind: "imap", imap: { host: "", port: 0 }, smtp: { host: "", port: 0 } });
  store.db.transaction(() => {
    for (let i = 0; i < 7000; i++) { const { id } = store.add("me@x.org", "inbox", i + 1, parsed(i, { date: now - i * 60_000 }), plain); if (i < 700) store.saveDigest(id, "zh", { subject: "s", gist: "g", points: [], todo: null, archive: false, recall: "", rule: null, reply: "回" }); }
    for (let i = 0; i < 3000; i++) store.add("me@x.org", "sent", i + 1, parsed(20_000 + i, { from: "me@x.org", to: `q${i}@y.org`, date: now - i * 5 * 60_000 }), plain);
    // Two were answered: one by a mail that names it, one by a later mail to the same person.
    store.add("me@x.org", "sent", 9001, parsed(30_001, { from: "me@x.org", to: "else@y.org", refs: "<0@y>", date: now }), plain);
    store.add("me@x.org", "sent", 9002, parsed(30_002, { from: "me@x.org", to: "P1@y.org", date: now }), plain);
  })();
  const began = performance.now();
  const wait = store.waiting(now - 21 * 24 * H);
  store.unanswered(now - 14 * 24 * H, now - 4 * 24 * H);
  const took = performance.now() - began;
  expect(wait.map((m) => m.subject).slice(0, 2)).toEqual(["S2", "S3"]);
  expect(took).toBeLessThan(250);
});

test("a to-do that lost its mail still belongs to its mailbox", async () => {
  const { engine, store, id } = await office("anthropic", (m) => { m.add("INBOX", letter(1)); m.add("INBOX", letter(2)); }, []);
  store.addTodo("a", null, id("Mail 1"));
  store.addTodo("mine", null, null);
  store.remove(id("Mail 1"));
  expect(store.todos(true).map((t) => [t.text, t.account]).sort()).toEqual([["a", "me@x.org"], ["mine", null]]);
  await engine.removeAccount({ email: "me@x.org" });
  expect(store.todos(true).map((t) => t.text)).toEqual(["mine"]);
});

test("looking for answers reads the summaries only, and stops when the mailbox is closed to it", async () => {
  const sent: any[] = [];
  let shut = () => {};
  const { engine, store } = await office("anthropic", (m) => { for (let i = 1; i <= 25; i++) m.add("INBOX", letter(i, { body: `SECRET ${i}` })); }, [], (q) => {
    if (sorts(q)) return digest(q, {});
    if (q.system.includes("leafed through")) return { ideas: [] };
    const p = JSON.parse(q.user);
    if (!Array.isArray(p)) return null;
    sent.push(...p); shut();
    return { mails: p.map((m: any) => ({ id: m.id, archive: false, recall: "x", rule: null, reply: "回一句" })) };
  });
  await until(() => store.digested().length === 25);
  store.db.exec("UPDATE digests SET json = json_remove(json, '$.reply'); UPDATE mails SET verified = 0 WHERE subject = 'Mail 25'");
  shut = () => void engine.setIdeas({ past: { "me@x.org": 0 } });
  await engine.setIdeas({ past: { "me@x.org": 25 }, now: true });
  expect(sent).toHaveLength(20);
  expect(JSON.stringify(sent)).not.toContain("SECRET");
  expect(sent.some((m) => m.subject === "Mail 25")).toBe(false);
});

test("a to-do that came while the AI was thinking is not made twice", async () => {
  const { engine, store, id } = await office("anthropic", (m) => { m.add("INBOX", letter(1)); }, [], (q) => {
    if (!q.system.includes("wants a to-do")) return null;
    store.addTodo("meanwhile", null, id("Mail 1"));
    return { todo: "mine", due: null };
  });
  expect(await engine.makeTodo({ id: id("Mail 1") })).toMatchObject({ text: "meanwhile", old: true });
  expect(store.todos(true)).toHaveLength(1);
});

test("the agent cannot open two finished to-dos of one mail, nor tick by an empty word", async () => {
  const o = await office("anthropic", (m) => { m.add("INBOX", letter(1)); }, [
    () => ({ calls: [["change_todos", { title: "x", change: [{ todo: 1, done: false }, { todo: 2, done: false }] }], ["tick_boxes", { on: false, words: [""] }], ["tick_boxes", { on: false, from: " " }], ["tick_boxes", { on: false, set: "" }]] }),
    (r) => { expect(r.map((x) => x.error)).toEqual([true, true, true, true]); return { text: "好" }; },
  ], (q) => (sorts(q) ? digest(q, { archive: true }) : null));
  for (const t of ["a", "b"]) { const n = o.store.addTodo(t, null, o.id("Mail 1")); o.engine.setTodo({ id: n, done: true }); }
  await o.say("都打开");
  expect(o.engine.spared.size).toBe(0);
  expect(o.store.todos(true).filter((t) => !t.done)).toEqual([]);
});

test("taking a label back reaches the copy that came since, and the user's no outlasts the AI's yes", async () => {
  const { engine, store, server, id } = await office("anthropic", (m) => { box(m, "Travel"); m.add("INBOX", letter(1)); m.add("Travel", letter(1)); m.add("INBOX", letter(2)); }, []);
  await engine.folders({ account: "me@x.org" });
  const { id: label } = engine.saveLabel({ name: "L", color: "#ff9f0a", rule: "" });
  const marks = engine.labelMail({ ids: [id("Mail 1")], label, on: true });
  await engine.sync({ folders: ["/Travel"], account: "me@x.org" });
  engine.putMarks({ marks });
  expect(store.marks(label)).toEqual([]);
  expect(store.examples(label)).toEqual([]);
  const a = id("Mail 1"), b = store.find({ folders: ["/Travel"] })[0].id;
  store.putMark({ mail: a, label, state: "no", at: 5 }); store.putMark({ mail: b, label, state: "ai" });
  store.inherit(a, b);
  expect(store.mark(b, label)).toBe("no");
  expect(server.boxes.size).toBeGreaterThan(0);
});

test("ideas are drawn only from what is allowed at that moment, and say no more than the first line", async () => {
  const seen: any[] = [], sent: any[] = [];
  let then = () => {};
  const { engine, store } = await office("anthropic", (m) => { for (let i = 1; i <= 25; i++) m.add("INBOX", letter(i, { body: `first ${i}\nSECOND ${i}` })); }, [], (q) => {
    if (sorts(q)) return digest(q, {});
    if (q.system.includes("leafed through")) { seen.push(q.user); return { ideas: [] }; }
    const p = JSON.parse(q.user);
    if (!Array.isArray(p)) return null;
    sent.push(...p); then();
    return { mails: p.map((m: any) => ({ id: m.id, archive: false, recall: "x", rule: null, reply: "回一句" })) };
  });
  await until(() => store.digested().length === 25);
  store.db.exec("UPDATE digests SET json = json_remove(json, '$.reply')");
  // Fewer mails while the first part is out: the rest stays here, and nothing of the answer is kept.
  then = () => { then = () => {}; void engine.setIdeas({ past: { "me@x.org": 5 } }); };
  await engine.setIdeas({ past: { "me@x.org": 25 }, now: true });
  expect(sent).toHaveLength(20);
  expect(store.db.query("SELECT count(*) n FROM digests WHERE json_extract(json, '$.reply') IS NOT NULL").get()).toEqual({ n: 0 });
  // The other question went out at the same moment, when all of it was still allowed.
  expect(seen).toHaveLength(1);
  store.db.exec("DELETE FROM digests");
  await engine.setIdeas({ past: { "me@x.org": 25 }, now: true });
  expect(seen.join()).toContain("first 3");
  expect(seen.join()).not.toContain("SECOND");
});

test("a mail goes out with the signature it was shown with", async () => {
  const { engine, server } = await office("anthropic", (m) => { m.add("INBOX", letter(1)); }, []);
  const sign = (l: string) => engine.saveSignature({ signature: { id: 1, name: "S", lines: [l], look: "plain", color: "#3b6ea5" }, use: ["me@x.org"] });
  sign("NEW");
  const mail = { account: "me@x.org", to: [{ name: "", email: "a@b.org" }], cc: [], bcc: [], subject: "s", html: "<p>hi</p>", text: "hi", files: [] };
  await engine.send({ ...mail, signature: null });
  await engine.send({ ...mail, signature: { id: 1, name: "S", lines: ["OLD"], look: "plain", color: "#3b6ea5" } });
  await engine.send(mail);
  expect(server.sent.map((m) => ["OLD", "NEW"].filter((w) => parse(Buffer.from(m.raw, "latin1")).text.includes(w)))).toEqual([[], ["OLD"], ["NEW"]]);
});

test("taking back what the agent did leaves a label the user has given anew", async () => {
  const o = await office("anthropic", (m) => { m.add("INBOX", letter(1)); }, [
    () => ({ calls: [["find_mail", { words: ["Mail 1"], show: "count" }]] }),
    () => ({ calls: [["change_mail", { do: "label", title: "x", label: "L", set: "S1" }]] }),
    () => ({ text: "好" }),
  ]);
  const { id: label } = o.engine.saveLabel({ name: "L", color: "#ff9f0a", rule: "" }), mine = o.id("Mail 1");
  await o.say("加标签");
  const did = o.engine.talk().items.findLast((i) => (i as any).undo)!;
  expect(o.store.mark(mine, label)).toBe("user");
  await Bun.sleep(3);
  o.engine.labelMail({ ids: [mine], label, on: false });
  o.engine.labelMail({ ids: [mine], label, on: true });
  o.engine.undo({ item: did.id });
  expect(o.store.mark(mine, label)).toBe("user");
});

test("mail to very many people comes in as many parts as it takes, and the newest answer about ticks wins", async () => {
  const { engine, store, id } = await office("anthropic", (m) => { m.add("INBOX", letter(1)); }, []);
  const cc = Array.from({ length: 350 }, (_, i) => ({ name: `Somebody With A Name ${i}`, email: `somebody.${i}@example.org` }));
  // Without a number: the server does not have these, and a look at it in the middle of the test would take them away again.
  for (let i = 0; i < 300; i++) store.add("me@x.org", "inbox", null, { messageId: `<b${i}@x>`, references: "", from: { name: "n", email: "n@x.org" }, to: [], cc, replyTo: [], subject: `Bulk ${i}`, text: "t", html: null, date: 1e12 + i, attachments: [], headers: new Map() } as any, { unread: false, starred: false, verified: null, partial: false });
  const got: number[] = [];
  for (;;) {
    const r = engine.list({ view: "inbox", limit: 500, offset: got.length });
    expect(JSON.stringify(r).length).toBeLessThan(8_000_000);
    got.push(...r.mails.map((m) => m.id));
    if (got.length >= r.total) break;
    expect(r.mails.length).toBeGreaterThan(0);
  }
  expect(new Set(got).size).toBe(301);
  const a = engine.spare({ ids: [id("Mail 1")], on: false }), b = engine.spare({ ids: [id("Mail 1")], on: true });
  expect([a.off, b.off, b.turn > a.turn]).toEqual([[id("Mail 1")], [], true]);
});

test("sent, but the receipt got lost: not sent twice when the server kept it, and the same mail when nobody knows", async () => {
  const mail = { account: "me@x.org", to: [{ name: "", email: "a@b.org" }], cc: [], bcc: [], subject: "s", html: "<p>hi</p>", text: "hi", files: [] };
  const kept = await office("anthropic", (m) => { m.add("INBOX", letter(1)); }, [], undefined, { server: new FakeMail("me@x.org", "pw", { keepsSent: true }) });
  kept.server.loseReceipt = 1;
  await kept.engine.send({ ...mail, attempt: "1" });
  expect(kept.server.sent).toHaveLength(1);
  const { engine, server } = await office("anthropic", (m) => { m.add("INBOX", letter(1)); }, []);
  server.loseReceipt = 1;
  const e: any = await engine.send({ ...mail, attempt: "1" }).catch((x) => x);
  expect(e.kind).toBe("unsure");
  // The sent folder may be late, so not at once.
  await expect(engine.send({ ...mail, attempt: "1" })).rejects.toMatchObject({ kind: "unsure" });
  expect(server.sent).toHaveLength(1);
  engine["options"].late = 0;
  await engine.send({ ...mail, attempt: "1" });
  const ids = () => new Set(server.sent.map((m) => m.raw.match(/^Message-ID: (.*)$/m)![1])).size;
  expect([server.sent.length, ids()]).toEqual([2, 1]);
  // Another mail that says the same is another mail.
  server.loseReceipt = 1;
  await engine.send({ ...mail, attempt: "2" }).catch(() => {});
  await engine.send({ ...mail, attempt: "3" });
  expect([server.sent.length, ids()]).toEqual([4, 3]);
});

test("a mail that went out is not called unsent because this computer could not note it", async () => {
  const { engine, server, store, events } = await office("anthropic", (m) => { m.add("INBOX", letter(1)); }, []);
  const add = store.add.bind(store);
  store.add = (...a: Parameters<typeof add>) => { if (a[1] === "sent" && a[2] === null) throw new Error("disk full"); return add(...a); };
  await engine.send({ account: "me@x.org", to: [{ name: "", email: "a@b.org" }], cc: [], bcc: [], subject: "s", html: "<p>hi</p>", text: "hi", files: [] });
  expect(server.sent).toHaveLength(1);
  expect(events.some((e) => e.event === "error" && e.message.includes("disk full"))).toBe(true);
});

test("where an answer goes is known without fetching a long mail in full", async () => {
  const { engine, server, id } = await office("anthropic", (m) => { m.add("INBOX", `From: Office <office@x.org>\nReply-To: private@x.org\nTo: me@x.org\nSubject: Long\nMessage-ID: <l@x>\nDate: Mon, 7 Dec 2026 10:00:00 +0100\n\n${"A line of a very long mail.\n".repeat(20000)}`); }, []);
  server.no = { at: /BODY.PEEK\[\]/, times: 1e9 };
  expect((await engine.body({ id: id("Long"), known: true })).replyTo).toMatchObject([{ email: "private@x.org" }]);
  await expect(engine.body({ id: id("Long") })).rejects.toThrow();
});

test("a long mail goes along whole when it is passed on without having been opened, or not at all", async () => {
  const body = `${"A line of a very long mail that goes on.\n".repeat(2200)}THE END\n`, pdf = "QUJD".repeat(160_000).replace(/(.{76})/g, "$1\n");
  const { engine, server, store, id } = await office("anthropic", (m) => { m.add("INBOX", `From: a@b.org\nTo: me@x.org\nSubject: Long\nMessage-ID: <l@x>\nDate: Mon, 7 Dec 2026 10:00:00 +0100\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="b"\n\n--b\nContent-Type: text/plain\n\n${body}--b\nContent-Type: application/pdf; name="x.pdf"\nContent-Disposition: attachment; filename="x.pdf"\nContent-Transfer-Encoding: base64\n\n${pdf}\n--b--\n`); }, []);
  expect(store.mail(id("Long"))!.partial).toBe(1);
  const mail = { account: "me@x.org", to: [{ name: "", email: "a@b.org" }], cc: [], bcc: [], subject: "Fwd: Long", html: "", text: "", quote: true, files: [], source: { id: id("Long"), kind: "forward" as const } };
  server.no = { at: /BODY.PEEK\[\]/, times: 1e9 };
  await expect(engine.send(mail)).rejects.toThrow();
  expect(server.sent).toHaveLength(0);
  server.no = null;
  await engine.send(mail);
  const got = parse(Buffer.from(server.sent[0].raw, "latin1"));
  expect(got.text).toContain("THE END");
  expect(got.attachments.map((x) => [x.name, x.size])).toEqual([["x.pdf", 480_000]]);
});

test("an answer or a forward never goes out without the original it promises", async () => {
  const { engine, server, store, id } = await office("anthropic", (m) => { m.add("INBOX", letter(1)); }, []);
  const mail = { account: "me@x.org", to: [{ name: "", email: "a@b.org" }], cc: [], bcc: [], subject: "s", html: "", text: "", files: [] }, mine = id("Mail 1");
  store.remove(mine);
  await expect(engine.send({ ...mail, quote: true, source: { id: mine, kind: "reply" } })).rejects.toThrow();
  await expect(engine.send({ ...mail, quote: false, source: { id: mine, kind: "forward" } })).rejects.toThrow();
  expect(server.sent).toHaveLength(0);
  await engine.send({ ...mail, quote: false, source: { id: mine, kind: "reply" } });
  expect(server.sent).toHaveLength(1);
  // What tells one try from another comes back with the draft.
  engine.saveDraft({ ...mail, attempt: "7" });
  expect(engine.drafts()[0].attempt).toBe("7");
});
