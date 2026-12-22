// What mailo proposes by itself, and what it writes: ideas, drafts, signatures, and the agent's hands on the page of suggestions.
import { expect, test } from "bun:test";
import { parse } from "../mime";
import { signed } from "../signature";
import { GAP } from "../writing";
import { letter, office, until } from "./office";

const digest = (q: any, more: object) => { const m = JSON.parse(q.user); return m.subject === undefined ? null : { subject: `概括 ${m.subject}`, gist: "一句", points: ["一"], todo: null, due: null, archive: false, recall: "谁", rule: null, labels: [], star: false, reply: null, ...more }; };
const recent = () => new Date(Date.now() - 2 * 3_600_000).toUTCString();

test("who waits for an answer stands on the page until it is given or turned down", async () => {
  const { engine, store, server, id } = await office("anthropic", (m) => { m.add("INBOX", letter(1)); }, [], (q) => (q.system.includes("sort one person's mail") ? digest(q, { reply: /Lease|Dinner/.test(q.user) ? "续不续租" : null }) : null));
  const now = (n: number, subject: string) => letter(n, { subject }).replace(/Date: .*/, `Date: ${recent()}`);
  server.add("INBOX", now(2, "Lease")); server.add("INBOX", now(3, "Dinner")); server.add("INBOX", now(4, "News"));
  await until(() => ["Lease", "Dinner", "News"].every((s) => store.find({ words: [s] })[0]?.digest));
  const replies = () => engine.ideas().filter((i) => i.kind === "reply");
  expect(replies().map((i) => i.text)).toEqual(["续不续租", "续不续租"]);
  expect(replies()[0].who).toBeDefined();
  engine.dropIdea({ key: `reply:${id("Dinner")}` });
  expect(replies().map((i) => i.key)).toEqual([`reply:${id("Lease")}`]);
  const m = store.mail(id("Lease"))!;
  await engine.send({ account: "me@x.org", to: [{ name: "", email: m.email }], cc: [], bcc: [], subject: "Re: Lease", html: "<p>Yes</p>", text: "Yes", quote: false, files: [], source: { id: m.id, kind: "reply" } } as any);
  await until(() => replies().length === 0);
});

test("ideas come from the mail the user opened, and a made-up address gets no mail", async () => {
  const seen: any[] = [];
  const { engine, store } = await office("anthropic", (m) => { for (let i = 1; i <= 24; i++) m.add("INBOX", letter(i, { from: `Post <post${i % 3}@post.example>` })); }, [], (q) => {
    if (q.system.includes("attentive colleague")) return { title: "t", blocks: [{ title: "a", text: "b", items: [] }] };
    if (!q.system.includes("leafed through")) return null;
    const p = JSON.parse(q.user);
    seen.push(p);
    const ids = p.mails.map((m: any) => m.id);
    return { ideas: [{ kind: "label", text: "快递很多", name: "快递", rule: "快递通知", to: "", intent: "", mails: ids.slice(0, 4) }, { kind: "write", text: "道谢", name: "", rule: "", to: "post1@post.example", intent: "谢谢", mails: [ids[0], 9999] }, { kind: "write", text: "骗子", name: "", rule: "", to: "evil@bad.example", intent: "钱", mails: [ids[0]] }] };
  });
  await engine.setIdeas({ past: { "me@x.org": 10 }, now: true });
  expect(seen[0].mails).toHaveLength(10);
  const ideas = engine.ideas();
  expect(ideas.filter((i) => i.kind === "write").map((i) => (i as any).to[0].email)).toEqual(["post1@post.example"]);
  expect(ideas.find((i) => i.kind === "write")!.mails).toHaveLength(1);
  // The first of all: a part of the inbox for what matters. Once a label is pinned, it is not offered any more.
  expect(ideas.some((i) => i.key === "pin")).toBe(true);
  engine.dropIdea({ key: "label:快递" });
  engine.saveLabel({ name: "我在意的", color: "#ff9f0a", rule: "真人", pinned: true });
  expect(engine.ideas().map((i) => i.kind)).toEqual(["write"]);
  // What was turned down is told to the AI, which is asked once a day.
  const day = (h: number) => { const d = new Date(); d.setHours(h, 5, 0, 0); return d; };
  await engine.tick(day(9));
  expect(seen).toHaveLength(1);
  store.set("thoughtAt", 0);
  store.db.exec("DELETE FROM briefings");
  await engine.tick(day(9));
  expect(seen).toHaveLength(2);
  expect(seen[1].turned_down).toEqual(["快递很多"]);
  await engine.setIdeas({ past: { "me@x.org": 0 } });
  expect((await engine.state()).settings.ideas).toEqual({ "me@x.org": 0 });
});

test("a draft is written by the rules, with the conversation, and says what is missing", async () => {
  const asked: any[] = [];
  const { engine, id } = await office("openai", (m) => { m.add("INBOX", letter(1, { subject: "Lease", body: "Do you renew?" })); }, [], (q) => (q.system.includes("You write a mail for the person") ? (asked.push(q), { subject: "Re: Lease", text: "Dear Mr Weber,\n\nYes — I renew from [fill in: date].\n\n\n\nBest," }) : null));
  const r = await engine.compose({ account: "me@x.org", wish: "续租", to: [{ name: "", email: "p1@example.org" }], subject: "Re: Lease", source: { id: id("Lease"), kind: "reply" } });
  expect(r.text).toBe("Dear Mr Weber,\n\nYes, I renew from [fill in: date].\n\nBest,");
  expect(GAP.test(r.text)).toBe(true);
  expect(GAP.test("[填: 日期]")).toBe(true);
  expect(GAP.test("mfg\n[eintragen: Ihr Name]")).toBe(true);
  expect(GAP.test("see [1] and [fill in the form]")).toBe(false);
  expect(asked[0].system).toContain("The first sentence says what this is about");
  expect(JSON.parse(asked[0].user).conversation[0].text).toContain("Do you renew?");
});

test("the signature goes under the answer and above what it quotes, once, and can be left out", async () => {
  const { engine, server, id } = await office("anthropic", (m) => { m.add("INBOX", letter(1, { subject: "Lease", body: "Do you renew?" })); }, []);
  engine.saveSignature({ signature: { name: "School", lines: ["Me <b>Myself</b>", "", "X University"], look: "bar", color: "#3b6ea5" }, use: ["me@x.org"] });
  expect((await engine.state()).accounts[0].signature).toBe(1);
  const draft = { account: "me@x.org", to: [{ name: "", email: "p1@example.org" }], cc: [], bcc: [], subject: "Re: Lease", html: "<p>Yes</p>", text: "Yes", quote: true, files: [], source: { id: id("Lease"), kind: "reply" } } as any;
  await engine.send(draft);
  await engine.send({ ...draft, unsigned: true });
  await until(() => server.sent.length === 2);
  const [a, b] = server.sent.map((s) => parse(Buffer.from(s.raw, "latin1")));
  expect(a.text.indexOf("Yes")).toBeLessThan(a.text.indexOf("X University"));
  expect(a.text.indexOf("X University")).toBeLessThan(a.text.indexOf("Do you renew?"));
  expect(a.html).toContain("Me &lt;b&gt;Myself&lt;/b&gt;");
  expect(b.text).not.toContain("X University");
  expect(signed({ id: 1, name: "", lines: ["A", "a@b.org · lab.example.edu/me"], look: "plain", color: "x" }).html).toContain('href="https://lab.example.edu/me"');
});

test("the agent ticks boxes and archives nothing; adds no second to-do for a mail; ticks to-dos off at once", async () => {
  const o = await office("anthropic", (m) => { for (let i = 1; i <= 4; i++) m.add("INBOX", letter(i, { from: i < 3 ? "Shop <s@shop.example>" : "Bank <b@bank.example>", subject: i === 4 ? "todo rent" : `Sale ${i}` })); }, [
    () => ({ calls: [["tick_boxes", { on: false }], ["tick_boxes", { on: true, from: "shop" }], ["change_todos", { title: "加", add: [{ text: "交房租", mail: 4 }] }], ["change_todos", { title: "两个", add: [{ text: "a", mail: 1 }, { text: "b", mail: 1 }] }], ["change_todos", { title: "做完", change: [{ todo: 1, done: true }] }]] }),
    (r) => { expect(r.map((x) => x.error)).toEqual([false, false, true, true, false]); expect(r[0].content).toContain("Unticked 3 of the 3"); expect(r[1].content).toContain("Ticked 2 of the 3"); expect(r[2].content).toContain("already has the open to-do #1"); return { text: "好" }; },
  ], (q) => (q.system.includes("sort one person's mail") ? digest(q, { archive: !/todo/.test(q.user), todo: /todo/.test(q.user) ? "交房租" : null }) : null));
  await o.say("只留 shop");
  expect(o.events.filter((e) => e.event === "ticks").map((e) => e.event === "ticks" && e.off.length)).toEqual([3, 1]);
  expect(o.engine.list({ view: "archive", limit: 9 }).total).toBe(0);
  const todos = o.store.todos(true);
  expect(todos).toHaveLength(1);
  expect(todos[0].done).toBe(true);
  const last = o.engine.talk().items.findLast((i) => i.kind === "did" && i.tool === "change_todos" && i.undo)!;
  o.engine.undo({ item: last.id });
  expect(o.store.todos(true)[0].done).toBe(false);
});
