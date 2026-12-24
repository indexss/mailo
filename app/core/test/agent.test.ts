import { expect, test } from "bun:test";
import { seedDemo } from "../demo";
import { Engine } from "../engine";
import { memory } from "../secrets";
import { Store } from "../store";
import { carry, check, TOOLS } from "../tools";
import { CALENDAR_ASKS, type TalkItem } from "../types";
import { ca, type FakeMail } from "./fake";
import { chase, letter, office, running, sound, until } from "./office";

test("the tools' own descriptions are sound", () => {
  expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
  for (const t of TOOLS) for (const r of t.input_schema.required ?? []) expect(Object.keys(t.input_schema.properties!)).toContain(r);
  const find = TOOLS.find((t) => t.name === "find_mail")!.input_schema;
  expect(check(find, { words: ["a"], unread: true })).toBeNull();
  expect(check(find, { word: "a" })).toContain('no "word"');
  expect(check(find, { unread: "yes" })).toContain("boolean");
  expect(check(find, { show: "all" })).toContain("one of");
});

for (const kind of ["anthropic", "openai"] as const) test(`finds, proposes, waits for the yes, and can take it back: ${kind}`, async () => {
  const { engine, say, plan, rest, bodies, server, events, id } = await office(kind, chase, [
    () => ({ text: "我找一下。", calls: [["find_mail", { from: "chase", newest: 30 }]] }),
    (r) => { expect(r[0].content).toContain("S1: 5 mails fit"); expect(r[0].content).not.toContain("Dinner"); return { calls: [["change_mail", { do: "trash", title: "Chase", set: "S1", notes: [{ mail: 1, note: "第一份", pick: false }] }]] }; },
    (r) => ({ text: r[0].content.includes("confirmed 2 of 5") ? "删了 2 封。" : `? ${r[0].content}` }),
  ]);
  await say("最近 Chase 的邮件给我看看，哪些可以删");
  const p = plan();
  expect(p).toMatchObject({ state: "waiting", plan: { do: "trash" } });
  expect(p.plan.items).toHaveLength(5);
  expect(engine.list({ view: "trash", limit: 9 }).total).toBe(0);
  const some = [id("Statement 1"), id("Statement 2")];
  const kept = () => some.map((i) => (engine.store.mail(i) as any).kept);
  expect(kept()).toEqual([0, 0]);
  engine.act({ ids: [some[1]], action: "keep" });
  engine.decide({ item: p.id, ids: [...some, id("Dinner")] });
  await rest();
  expect(engine.talk().items.filter((i) => i.kind === "agent").map((i) => i.kind === "agent" && i.text)).toEqual(["我找一下。", "删了 2 封。"]);
  expect(engine.list({ view: "trash", limit: 9 }).total).toBe(2);
  await until(() => server.boxes.get("Deleted Messages")!.mails.length === 2);
  // Answering twice does nothing more.
  engine.decide({ item: p.id, ids: [id("Statement 3")] });
  expect(engine.list({ view: "trash", limit: 9 }).total).toBe(2);
  engine.undo({ item: p.id });
  await until(() => server.boxes.get("INBOX")!.mails.length === 6);
  expect(engine.list({ view: "inbox", limit: 9 }).total).toBe(6);
  expect(plan()).toMatchObject({ undone: true, undo: false });
  // All as before: one still waits on the tidy page, the other stays kept.
  expect(kept()).toEqual([0, 1]);
  // The words came in while they were written.
  expect(events.filter((e) => e.event === "talk" && e.items.some((i) => i.kind === "agent" && i.text.length < 5)).length).toBeGreaterThan(0);
  expect(engine.talk().items.findLast((i) => i.kind === "used")).toMatchObject({ mails: 5 });
  if (kind === "anthropic") {
    sound(bodies.at(-1).messages);
    expect(bodies[0].tool_choice).toBeUndefined();
    // What was sent once is never changed later.
    bodies.slice(1).forEach((b, i) => { expect(b.messages.slice(0, bodies[i].messages.length)).toEqual(bodies[i].messages); expect(b.system).toBe(bodies[i].system); expect(b.tools).toEqual(bodies[i].tools); });
  }
});

test("looks at no more mail than the person allows, and not into a closed mailbox", async () => {
  const seen: string[] = [];
  const { say } = await office("anthropic", chase, [
    () => ({ calls: [["find_mail", { from: "chase" }], ["read_mail", { set: "S1" }], ["read_mail", { mails: [6] }]] }),
    (r) => { seen.push(...r.map((x) => x.content)); return { text: "ok" }; },
    () => ({ calls: [["find_mail", { from: "chase" }], ["read_mail", { mails: [1] }], ["change_mail", { do: "trash", title: "x", mails: [1] }]] }),
    (r) => { expect(r.every((x) => x.error)).toBe(true); expect(r[0].content).toContain("no mailbox"); return { text: "ok" }; },
  ]);
  await say("chase", 2);
  expect(seen[0]).toContain("5 mails fit");
  expect(seen[0].match(/^#\d/gm)).toHaveLength(2);
  expect(seen[0]).toContain("3 more are not shown");
  expect(seen[1].match(/<mail>/g)).toHaveLength(2);
  expect(seen[2]).not.toContain("Body");
  await say("chase", 0);
});

const many = (m: FakeMail) => { m.add("INBOX", letter(900, { subject: "Miete", body: "房租账单 850 EUR" })); m.add("INBOX", letter(901, { subject: "房租提醒" })); for (let i = 1; i <= 230; i++) m.add("INBOX", letter(i)); };
for (const search of ["good", "refuses", "blind"] as const) test(`finds old mail on the server, one that searches ${search === "good" ? "well" : search}`, async () => {
  const got: string[] = [];
  const { server, say, store, asked } = await office("anthropic", many, [
    () => ({ calls: [["find_mail", { words: ["房租", "rent\"s"], show: "lines" }]] }),
    (r) => { got.push(r[0].content); return { text: "ok" }; },
  ]);
  server.search = search;
  expect(store.find({ words: ["房租"] })).toHaveLength(0);
  const read = asked.length;
  await say("房租");
  expect(got[0]).toContain("房租提醒");
  // Letterheads alone do not show what is inside.
  expect(got[0].includes("Miete")).toBe(search === "good");
  // Old mail that a search brings in is not handed to the AI by itself, nor announced.
  await Bun.sleep(50);
  expect(asked.length).toBe(read);
});

test("finds by meaning, and reads a whole conversation", async () => {
  const { say } = await office("anthropic", (m) => { m.add("INBOX", letter(1, { subject: "Heizung", body: "kaputt" })); m.add("INBOX", letter(2, { subject: "Re: Heizung", refs: "<1@example.org>", body: "Techniker" })); m.add("INBOX", letter(3, { subject: "Sale" })); }, [
    () => ({ calls: [["find_mail", { meaning: "暖气坏了" }]] }),
    (r) => { expect(r[0].content).toContain("S1: 1 mails fit"); return { calls: [["read_mail", { set: "S1", conversation: true }], ["add_up", { items: [{ amount: "0.10", currency: "eur" }, { amount: "1,200.20", currency: "EUR" }, { amount: "-5", currency: "USD" }] }]] }; },
    (r) => { expect(r[0].content.indexOf("kaputt")).toBeLessThan(r[0].content.indexOf("Techniker")); expect(r[1].content).toContain("1200.30 EUR, -5.00 USD"); return { text: "ok" }; },
  ], (q) => (q.system.includes("by meaning") ? { ids: [...JSON.parse(q.user).filter((m: any) => m.subject === "Heizung").map((m: any) => m.id), 777] } : null));
  const items = await say("暖气");
  expect(items.filter((i) => i.kind === "wrong")).toEqual([]);
});

test("adding, finishing and reopening three to-dos together waits for confirmation", async () => {
  const { engine, steps, say, plan, rest } = await office("anthropic", chase, []);
  const open = engine.addTodo({ text: "交房租" })!;
  const done = engine.addTodo({ text: "订车票" })!;
  engine.setTodo({ id: done, done: true });
  const todos = () => Object.fromEntries(engine.todos().map((t) => [t.text, t.done]));
  const before = todos();
  steps.push(() => ({ calls: [["change_todos", { title: "改三条待办", add: [{ text: "买菜" }], change: [{ todo: open, done: true }, { todo: done, done: false }] }]] }));
  await say("加上买菜，交房租已完成，重新打开订车票");
  expect(todos()).toEqual(before);
  const p = plan();
  expect(p).toMatchObject({ state: "waiting", plan: { do: "todos" } });
  expect(p.plan.items).toHaveLength(3);
  engine.decide({ item: p.id, ids: p.plan.items.filter((i) => i.id !== done).map((i) => i.id) });
  await rest();
  expect(todos()).toEqual({ 买菜: false, 交房租: true, 订车票: true });
  engine.undo({ item: p.id });
  expect(todos()).toEqual(before);
});

for (const action of ["add", "finish", "reopen"]) test(`the person can decline a request to ${action} three to-dos`, async () => {
  const { engine, steps, say, plan, rest } = await office("anthropic", chase, []);
  const add = ["交房租", "订车票", "买菜"].map((text) => ({ text }));
  const change = action === "add" ? [] : add.map((item) => {
    const todo = engine.addTodo(item)!;
    if (action === "reopen") engine.setTodo({ id: todo, done: true });
    return { todo, done: action === "finish" };
  });
  const before = engine.todos();
  steps.push(() => ({ calls: [["change_todos", { title: "三条待办", ...(action === "add" ? { add } : { change }) }]] }));
  await say("处理这三条待办");
  expect(engine.todos()).toEqual(before);
  expect(plan()).toMatchObject({ state: "waiting", plan: { do: "todos" } });
  engine.decide({ item: plan().id, ids: null });
  await rest();
  expect(plan().state).toBe("declined");
  expect(engine.todos()).toEqual(before);
});

test("finishing the whole list waits for confirmation and can be undone", async () => {
  const { engine, steps, say, plan, rest } = await office("anthropic", chase, []);
  for (const text of ["交房租", "订车票", "买菜", "取快递"]) engine.addTodo({ text });
  const before = engine.todos();
  const change = before.map((t) => ({ todo: t.id, done: true }));
  steps.push(() => ({ calls: [["change_todos", { title: "全部完成", change }]] }));
  await say("把所有待办标为已完成");
  expect(engine.todos()).toEqual(before);
  const p = plan();
  expect(p).toMatchObject({ state: "waiting", plan: { do: "todos" } });
  engine.decide({ item: p.id, ids: p.plan.items.map((i) => i.id) });
  await rest();
  expect(engine.todos()).toEqual(before.map((t) => ({ ...t, done: true })));
  engine.undo({ item: p.id });
  expect(engine.todos()).toEqual(before);
});

test("two to-dos change at once and can be undone together", async () => {
  const { engine, steps, say } = await office("anthropic", chase, []);
  const todo = engine.addTodo({ text: "交房租" })!;
  const before = engine.todos();
  steps.push(() => ({ calls: [["change_todos", { title: "改两条待办", add: [{ text: "买菜" }], change: [{ todo, done: true }] }]] }));
  const items = await say("加上买菜，交房租已完成");
  expect(engine.todos()).toMatchObject([{ text: "买菜", done: false }, { text: "交房租", done: true }]);
  const did = items.find((i) => i.kind === "did" && i.tool === "change_todos")!;
  expect(did).toMatchObject({ state: "done", undo: true });
  engine.undo({ item: did.id });
  expect(engine.todos()).toEqual(before);
});

const addTodos = (...texts: string[]): [string, object] => ["change_todos", { title: texts.join("、"), add: texts.map((text) => ({ text })) }];

test("splitting a batch across calls in one turn still asks before the first change", async () => {
  const { engine, say, rest } = await office("anthropic", chase, [
    () => ({ calls: [addTodos("甲"), addTodos("乙"), addTodos("丙", "丁")] }),
  ]);
  const items = await say("加上甲乙丙丁");
  expect(engine.todos()).toEqual([]);
  const plans = items.filter((i) => i.kind === "plan" && i.state === "waiting" && i.plan.do === "todos");
  expect(plans.length).toBeGreaterThan(0);
  for (const p of plans) if (p.kind === "plan") engine.decide({ item: p.id, ids: p.plan.items.map((i) => i.id) });
  await rest();
  expect(engine.todos().map((t) => t.text).sort()).toEqual(["甲", "乙", "丙", "丁"].sort());
});

test("the two immediate to-dos are counted across rounds and start over with the next question", async () => {
  const { engine, say, plan, rest, steps } = await office("anthropic", chase, [
    () => ({ calls: [addTodos("甲", "乙")] }),
    () => ({ calls: [addTodos("丙", "丁")] }),
  ]);
  await say("加上甲乙丙丁");
  expect(engine.todos().map((t) => t.text).sort()).toEqual(["甲", "乙"].sort());
  expect(plan()).toMatchObject({ state: "waiting", plan: { do: "todos" } });
  engine.decide({ item: plan().id, ids: null });
  await rest();
  steps.push(() => ({ calls: [addTodos("戊"), addTodos("己"), addTodos("戊")] }));
  await say("再加戊和己");
  expect(engine.todos().map((t) => t.text).sort()).toEqual(["甲", "乙", "戊", "己"].sort());
});

test("confirming additions skips a mail that got a to-do while waiting", async () => {
  let answer = "";
  const { engine, store, say, plan, rest, steps, id } = await office("anthropic", chase, []);
  const mails = [1, 2, 3].map((n) => id(`Statement ${n}`));
  const at = { day: "2027-01-12", start: "10:00", end: "11:00" };
  const add = mails.map((mail, i) => ({ mail, text: `账单 ${i + 1}`, ...(i === 1 ? { at } : {}) }));
  steps.push(() => ({ calls: [["change_todos", { title: "三份账单", add }]] }), (r) => { answer = r[0].content; return { text: "好" }; });
  await say("这三份账单都加到待办");
  const p = plan();
  store.addTodo("已经记下", null, mails[0]);
  const before = engine.todos();
  engine.decide({ item: p.id, ids: p.plan.items.map((i) => i.id) });
  await rest();
  expect(plan()).toMatchObject({ state: "done", n: 2, undo: true });
  expect(answer).toContain(`mail #${mails[0]}`);
  expect(answer).toContain("open to-do");
  expect(engine.todos().map((t) => t.text).sort()).toEqual(["已经记下", "账单 2", "账单 3"].sort());
  expect(engine.todos().find((t) => t.mail === mails[1])?.at?.start).toBe(new Date("2027-01-12T10:00").getTime());
  expect(engine.todos().find((t) => t.mail === mails[2])?.at).toBeNull();
  engine.undo({ item: p.id });
  expect(engine.todos()).toEqual(before);
});

test("there is nothing to undo if the only chosen mail already has a to-do", async () => {
  const { engine, store, say, plan, rest } = await office("anthropic", chase, [
    () => ({ calls: [["change_todos", { title: "三条待办", add: [1, 2, 3].map((mail) => ({ mail, text: `账单 ${mail}` })) }]] }),
  ]);
  await say("把这三封加到待办");
  const p = plan();
  store.addTodo("已添加", null, 1);
  const before = engine.todos();
  engine.decide({ item: p.id, ids: [p.plan.items.find((i) => i.mail === 1)!.id] });
  await rest();
  expect(plan()).toMatchObject({ state: "done", n: 0 });
  expect(plan().undo).toBeFalsy();
  expect(engine.todos()).toEqual(before);
});

test("a stated preference changes the rules at once, and can be taken back", async () => {
  const { engine, store, say, plan, rest, bodies } = await office("anthropic", (m) => m.add("INBOX", letter(1, { subject: "todo login" })), [
    () => ({ calls: [["about_app", {}], ["list_todos", {}]] }),
    () => ({ calls: [["set_rules", { page: "todos", title: "登录提醒", rules: ["登录提醒不算待办"] }], ["change_todos", { title: "拿掉", change: [{ todo: 1, remove: true }] }], ["remember", { add: ["回答短一点"] }]] }),
    (r) => { expect(r[0].content).toContain("saved"); expect(r[0].content).toContain("#1 | 处理 todo login | from Person 1"); expect(r[0].content).toContain("change_todos"); return { text: "以后不会了。" }; },
    () => ({ calls: [["set_rules", { page: "briefing", title: "建议", rules: ["先写学校"], propose: true }]] }),
  ]);
  engine.setRules({ desk: "todos", rules: ["旧规则"] });
  await say("这种待办不该生成");
  // The rules hold already, while the to-do still waits for the yes.
  expect(store.rules.todos).toEqual(["登录提醒不算待办"]);
  const done = engine.talk().items.find((i) => i.kind === "plan" && i.plan.do === "rules") as TalkItem & { kind: "plan" };
  expect(done).toMatchObject({ state: "done", undo: true, plan: { lines: [{ mark: "-", text: "旧规则" }, { mark: "+", text: "登录提醒不算待办" }] } });
  expect(engine.todos()).toHaveLength(1);
  engine.decide({ item: plan().id, ids: [1] });
  await rest();
  expect(engine.todos()).toHaveLength(0);
  expect(store.memory.notes).toEqual(["回答短一点"]);
  engine.undo({ item: done.id });
  expect(store.rules.todos).toEqual(["旧规则"]);
  await say("简报该加什么规则？");
  expect(store.rules.briefing).toEqual([]);
  expect(plan().state).toBe("waiting");
  expect(JSON.stringify(bodies.at(-1).messages.at(-1))).toContain("回答短一点");
  engine.decide({ item: plan().id, ids: null });
  await rest();
  expect(store.rules.briefing).toEqual([]);
  expect(plan().state).toBe("declined");
});

test("can be stopped or left with an open question, and goes on soundly", async () => {
  const { engine, say, plan, bodies, rest } = await office("anthropic", chase, [
    () => new Response(new ReadableStream({ async start() { await Bun.sleep(1e6); } }), { headers: { "content-type": "text/event-stream" } }),
    () => ({ calls: [["change_mail", { do: "archive", title: "a", mails: [1, 2] }]] }),
    (r) => { expect(r[0].error).toBe(true); expect(r[0].content).toContain("something else"); return { text: "好的" }; },
    () => Response.json({ error: { message: "no such model" } }, { status: 404 }),
    () => ({ text: "又好了" }),
  ]);
  engine.say({ text: "一", past: { "me@x.org": 5 }, look: {} });
  expect(() => engine.say({ text: "二", past: {}, look: {} })).toThrow();
  await until(() => bodies.length === 1);
  engine.stopTalk();
  expect(engine.talk().busy).toBe(false);
  await say("归档");
  expect(plan().state).toBe("waiting");
  await say("算了，别的事");
  expect(plan().state).toBe("passed");
  engine.decide({ item: plan().id, ids: [1] });
  await rest();
  expect(engine.list({ view: "archive", limit: 5 }).total).toBe(0);
  await say("三");
  expect(engine.talk().items.at(-1)).toMatchObject({ kind: "wrong" });
  await say("四");
  expect(engine.talk().items.findLast((i) => i.kind === "agent")).toMatchObject({ text: "又好了" });
  bodies.forEach((b) => sound(b.messages));
  engine.newTalk();
  expect(engine.talk()).toEqual({ items: [], busy: false });
});

test("a plan outlives a restart, and a long pause does not cost the whole conversation again", async () => {
  const o = await office("anthropic", chase, [
    () => ({ calls: [["change_mail", { do: "archive", title: "a", mails: [1, 2] }]] }),
    (r) => ({ text: r[0].content }),
    () => ({ text: "新的" }),
  ]);
  await o.say("归档");
  const again = new Engine(o.store, memory(), () => {}, { ca });
  expect(again.talk().items.at(-2)).toMatchObject({ kind: "plan", state: "waiting" });
  o.engine.decide({ item: o.plan().id, ids: [1, 2] });
  await o.rest();
  const t = (o.engine as any).agent.t;
  t.size = 50_000;
  t.at = Date.now() - 3_600_000;
  await o.say("还有呢");
  expect(o.bodies.at(-1).messages).toHaveLength(1);
  expect(JSON.stringify(o.bodies.at(-1).messages)).toContain("record");
});

test("settings, labels and drafts: done at once, undone at once, nothing sent", async () => {
  const { engine, store, say, server, events } = await office("openai", chase, [
    () => ({ calls: [["change_settings", { card_size: "large", summary_language: "en", mailbox: "me@x.org", mailbox_color: "#112233" }], ["save_draft", { reply_to: 6, text: "好 <b>\n周六见" }], ["change_mail", { do: "star", title: "s", from: "x" }], ["send_mail", {}], ["show_in_app", { page: "todos" }]] }),
    (r) => { expect(r.map((x) => x.error)).toEqual([false, false, true, true, false]); return { text: "ok" }; },
  ]);
  await say("改一下");
  expect(store.language).toBe("en");
  expect(events.filter((e) => e.event === "look")).toEqual([{ event: "look", look: { card_size: "large" } }]);
  expect(events.some((e) => e.event === "show" && e.page === "todos")).toBe(true);
  const [d] = engine.drafts();
  expect(d).toMatchObject({ subject: "Re: Dinner", to: [{ email: "p9@example.org" }], quote: true });
  expect(d.html).toContain("&lt;b&gt;");
  expect(server.sent).toEqual([]);
  for (const i of engine.talk().items) if (i.kind === "did" && i.undo) engine.undo({ item: i.id });
  expect(store.language).toBe("zh");
  expect(engine.drafts()).toEqual([]);
  expect((await engine.state()).accounts[0].color).not.toBe("#112233");
  expect(events.filter((e) => e.event === "look").at(-1)).toEqual({ event: "look", look: { card_size: "medium" } });
});

test("learns from what the person does without asking the AI each time", async () => {
  const learned: any[] = [];
  const { engine, store, asked, server, id } = await office("anthropic", (m) => { for (let i = 1; i <= 6; i++) m.add("INBOX", letter(i, { from: "Helen <helen@uni.example>", subject: `todo ${i}` })); m.add("INBOX", letter(7, { subject: "Other" })); }, [], (q) => {
    if (q.system.includes("short memory")) { learned.push(JSON.parse(q.user)); return { notes: ["Helen 的邮件会加星标", "扔掉过的"] }; }
    if (q.system.includes("attentive colleague")) return { title: "t", blocks: [{ title: "小标题", text: "x", items: [] }] };
    if (q.system.includes("wants a to-do")) return { todo: "回复一下", due: "2026-12-30" };
    const m = JSON.parse(q.user);
    return { subject: m.subject, gist: "g", points: ["p"], todo: /todo/.test(m.subject) ? m.subject : null, due: null, archive: false, recall: "r", rule: null, labels: [], star: /again/.test(m.subject) };
  });
  const n = asked.length;
  const ids = [1, 2, 3, 4].map((i) => id(`todo ${i}`));
  engine.act({ ids, action: "star" });
  engine.act({ ids: [ids[3]], action: "unstar" });
  engine.removeTodo({ id: engine.todos().find((t) => t.text === "todo 5")!.id });
  engine.setTodo({ id: engine.todos().find((t) => t.text === "todo 6")!.id, due: "2027-01-01" });
  await engine.makeTodo({ id: id("Other") });
  expect(engine.todos().find((t) => t.text === "回复一下")).toMatchObject({ due: "2026-12-30", mail: id("Other") });
  expect(await engine.makeTodo({ id: id("Other") })).toMatchObject({ old: true });
  expect(await engine.makeTodo({ id: id("todo 5") })).toMatchObject({ old: false, text: "todo 5" });
  expect(store.db.query("SELECT what FROM habits ORDER BY id").all().map((h: any) => h.what)).toEqual(["star", "star", "star", "due", "todo"]);
  // Only making a to-do asked the AI, and only once.
  expect(asked.length).toBe(n + 1);

  store.set("forgotten", ["扔掉过的"]);
  const day = (h: number) => { const d = new Date(); d.setHours(h, 5, 0, 0); return d; };
  await engine.tick(day(9));
  expect(learned).toHaveLength(1);
  expect(store.memory.notes).toEqual(["Helen 的邮件会加星标"]);
  store.db.exec("DELETE FROM briefings");
  await engine.tick(day(14));
  expect(learned).toHaveLength(1);

  // The next mail of hers is read with what is known; a stranger's without her history.
  server.add("INBOX", letter(20, { from: "Helen <helen@uni.example>", subject: "again" }));
  server.add("INBOX", letter(21, { from: "S <s@elsewhere.example>", subject: "stranger" }));
  await until(() => ["again", "stranger"].every((s) => store.find({ words: [s] })[0]?.digest));
  const q = (s: string) => asked.find((x) => x.user.includes(`"subject":"${s}"`));
  expect(q("again").system).toContain("Helen 的邮件会加星标");
  expect(JSON.parse(q("again").user).earlier.length).toBeLessThanOrEqual(6);
  expect(JSON.parse(q("stranger").user).earlier).toBeUndefined();
  expect(store.mail(id("again"))!.starred).toBe(1);
  engine.act({ ids: [id("again")], action: "unstar" });
  expect(store.habits("helen@uni.example")[0].what).toBe("unstar");
  // What the person wrote stays, whatever is learned; switched off, nothing is noted or used.
  engine.setMemory({ notes: ["我自己写的"] });
  store.note(["新学的", "Helen 的邮件会加星标"], false);
  expect(store.memory.notes).toEqual(["我自己写的", "新学的"]);
  engine.setMemory({ on: false });
  const seen = store.memory.seen;
  engine.act({ ids: [id("Other")], action: "star" });
  expect(store.memory.seen).toBe(seen);
  expect(store.habits("helen@uni.example")).toEqual([]);
  engine.setMemory({ forget: true });
  expect(store.memory).toMatchObject({ notes: [], seen: 0 });
});

test("a briefing about chosen days, beside the two that come by themselves", async () => {
  const letters: any[] = [];
  const { engine } = await office("anthropic", (m) => { for (let i = 1; i <= 30; i++) m.add("INBOX", letter(i)); }, [], (q) => (q.system.includes("attentive colleague") ? (letters.push(q), { title: "t", blocks: [{ title: "[[1|房租]]要答复", text: `[[${JSON.parse(q.user).mails[0].id}|x]] ${letters.length}`, items: [] }] }) : null));
  const day = (h: number) => { const d = new Date(); d.setHours(h, 5, 0, 0); return d; };
  await engine.tick(day(9));
  expect(engine.briefing()[0].blocks[0].title).toBe("房租要答复");
  const since = Date.parse("2026-12-06T00:00:00"), until = Date.parse("2026-12-08T00:00:00");
  expect(engine.countBetween({ since, until }).total).toBe(30);
  const [b] = await engine.makeBriefing({ since, until, limit: 10 });
  expect(b).toMatchObject({ slot: "range", since, until });
  expect(JSON.parse(letters.at(-1).user).mails).toHaveLength(10);
  expect(letters.at(-1).system).toContain("Sun Dec 06 2026 to Mon Dec 07 2026");
  expect(Object.values(b.faces)[0].initials).toBeTruthy();
  expect(engine.briefing()[0].slot).toBe("range");
  // Put away, the one that comes by itself shows again.
  expect(engine.briefing({ after: b.created })[0].slot).not.toBe("range");
  expect(await engine.makeBriefing({ since: Date.parse("2020-01-01"), until: Date.parse("2020-01-02") }).then(() => 0, (e) => e.message)).toBeDefined();
  // The same one twice is asked for once; another one is written after it.
  const n = letters.length;
  await Promise.all([engine.makeBriefing({ since, until }), engine.makeBriefing({ since, until }), engine.makeBriefing({})]);
  expect(letters.length).toBe(n + 2);
});

test("the sample mailbox plays its set pieces with the real tools", async () => {
  const store = new Store(":memory:");
  seedDemo(store);
  const engine = new Engine(store, memory(), () => {});
  running.push({ engine });
  const past = Object.fromEntries(store.accounts().map((a) => [a.email, 50]));
  const say = async (text: string) => { engine.say({ text, past, look: {} }); await until(() => !engine.talk().busy); return engine.talk().items; };
  let items = await say("找出促销邮件");
  const p = items.findLast((i) => i.kind === "plan") as TalkItem & { kind: "plan" };
  expect(p.plan.items.map((i) => i.picked)).toEqual([true, true, false]);
  engine.decide({ item: p.id, ids: p.plan.items.filter((i) => i.picked).map((i) => i.id) });
  await until(() => !engine.talk().busy);
  expect(engine.list({ view: "trash", limit: 5 }).total).toBe(2);
  items = await say("GitHub 这种不该变成待办");
  expect(items.findLast((i) => i.kind === "plan" && i.plan.do === "rules")).toMatchObject({ state: "done", undo: true });
  expect(items.findLast((i) => i.kind === "plan")).toMatchObject({ state: "waiting", plan: { do: "todos", items: [{ from: "GitHub", todo: { remove: true } }] } });
  items = await say("有哪些账单要付？");
  expect(items.findLast((i) => i.kind === "agent")).toMatchObject({ text: expect.stringMatching(/\[\[[1-9]\d*\|PayPal\]\]/) });
  items = await say("你好");
  expect(items.filter((i) => i.kind === "wrong" || (i.kind === "did" && i.state === "failed"))).toEqual([]);
});

test("adds an event only on a yes, and knows the calendar only where there is one", async () => {
  const day = new Date(Date.now() + 3 * 86_400_000), name = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  const { engine, say, plan, rest, bodies } = await office("anthropic", chase, [
    () => ({ text: "没有日历。" }),
    () => ({ calls: [["see_calendar", { from: name }]] }),
    (r) => { expect(r[0].content).toContain("cannot tell yet"); return { calls: [["add_event", { title: "讨论论文", day: name, start: "25:00" }]] }; },
    (r) => { expect(r[0].content).toContain("not a time"); return { calls: [["add_event", { title: "讨论论文", day: name, start: "15:00", end: "15:40", where: "Room 3", people: [{ name: "Ann", email: "ann@example.org" }] }]] }; },
    (r) => ({ text: r[0].content.includes("on its way") ? "加上了。" : `? ${r[0].content}` }),
  ]);
  await say("周末有什么安排");
  await rest();
  expect(bodies[0].tools.map((t: { name: string }) => t.name)).not.toContain("add_event");
  const a = engine.store.accounts()[0];
  engine.store.set("sources", [{ id: "dav:one", kind: "dav", account: a.email, me: a.email, name: "", whose: a.email, home: "https://localhost:1/", shelves: [{ id: "main", name: "Main", may: true }] }]);
  const made: unknown[] = [];
  (engine as any).createEvent = async (m: unknown) => { made.push(m); return null; };
  await say("三天后下午三点和 Ann 讨论论文，发邀请");
  const p = plan(), start = new Date(`${name}T15:00`).getTime();
  expect(p).toMatchObject({ state: "waiting", plan: { do: "invite", title: "讨论论文", when: { start, end: start + 40 * 60_000 }, items: [], lines: [{ mark: "", text: "Room 3" }, { mark: "+", text: "Ann  ann@example.org" }] } });
  expect(made).toEqual([]);
  engine.decide({ item: p.id, ids: [] });
  await rest();
  await until(() => made.length === 1);
  expect(made).toMatchObject([{ of: "dav:one", title: "讨论论文", where: "Room 3", people: [{ email: "ann@example.org" }] }]);
  expect(engine.talk().items.filter((i) => i.kind === "agent").at(-1)).toMatchObject({ text: "加上了。" });
});

test("all that can be done to calendars can be asked for", async () => {
  const answers: string[] = [], next = (...calls: [string, object][]) => (r: { content: string }[]) => { answers.push(...r.map((x) => x.content)); return { calls }; };
  const { engine, say, plan, rest, bodies } = await office("anthropic", chase, [
    () => ({ calls: [["change_calendars", {}]] }),
    next(["change_calendars", { add_address: "file:///etc/passwd" }]),
    next(["change_calendars", { add_address: "webcal://calendars.example/holidays.ics", name: "Holidays" }]),
    (r) => { answers.push(r[0].content); return { text: "ok" }; },
  ]);
  // They are there before there is any calendar, to add the first.
  await say("订阅这个日历");
  await rest();
  expect(bodies[0].tools.map((t: { name: string }) => t.name)).toContain("change_calendars");
  expect(answers[0]).toContain("Give one of");
  expect(answers[1]).toContain("not an address");
  expect(plan()).toMatchObject({ state: "waiting", plan: { do: "calendar_add", title: "Holidays", lines: [{ mark: "+", text: "webcal://calendars.example/holidays.ics" }] } });
  const added: unknown[] = [];
  (engine as any).addCalendar = async (p: unknown) => { added.push(p); return { of: "web:1", names: ["Holidays"] }; };
  engine.decide({ item: plan().id, ids: [] });
  await until(() => added.length === 1);
  expect(added).toEqual([{ url: "webcal://calendars.example/holidays.ics", name: "Holidays" }]);
  await until(() => !engine.talk().busy);
});

test("the assistant looks after sample calendars: names, colors, and a new one", async () => {
  const store = new Store(":memory:");
  seedDemo(store);
  const engine = new Engine(store, memory(), () => {}, { demo: true } as never);
  running.push({ engine });
  const { of } = await engine.addCalendar({ url: "https://calendars.example/a.ics", name: "Races" });
  expect(engine.calendars().list.find((c) => c.of === of)).toMatchObject({ name: "Races", may: false, kind: "web" });
  const change = TOOLS.find((t) => t.name === "change_calendars")!, h = { engine, store, past: Object.fromEntries(store.accounts().map((a) => [a.email, 30])), look: {} } as never, c = () => engine.calendars().list.find((x) => x.of === of)!;
  const color = c().color, done = change.run(h, { calendar: "races", name: "Runs", color: "#34C759", hidden: true }) as { undo: { calendar: Parameters<Engine["setCalendar"]>[0] } };
  expect(c()).toMatchObject({ name: "Runs", color: "#34c759", hidden: true });
  engine.setCalendar(done.undo.calendar);
  expect(c()).toMatchObject({ name: "Races", color, hidden: false });
  expect(() => change.run(h, { calendar: "Races", new_events_here: true })).toThrow("read only");
  expect(() => change.run(h, { new_in: "Races", name: "More" })).toThrow("only looked at");
  expect(() => change.run(h, { calendar: "Races", color: "red" })).toThrow("not a color");
  expect(change.run(h, { calendar: "Races", remove: true })).toMatchObject({ plan: { do: "calendar_remove", title: "Races", lines: [{ mark: "-", text: "Races" }] } });
  const box = engine.calendars().offers[0].email;
  expect(change.run(h, { add_mailbox: box })).toMatchObject({ plan: { do: "calendar_add" }, work: { add: { email: box } } });
  const mine = await engine.addCalendar({ email: box });
  expect(change.run(h, { new_in: box, name: "Sport", color: "#34c759" })).toMatchObject({ plan: { do: "calendar_new", title: "Sport" }, work: { make: { of: mine.of, name: "Sport" } } });
  await engine.makeCalendar({ of: mine.of, name: "Sport", color: "#34c759" });
  expect(engine.calendars().list.find((x) => x.name === "Sport")).toMatchObject({ of: mine.of, may: true, color: "#34c759" });
});

test("mailo is brought up to date only where it can be, and only after a yes", async () => {
  const { engine, bodies, events, plan, rest, say } = await office("anthropic", chase, [
    () => ({ text: "ok" }),
    () => ({ calls: [["about_app", {}], ["update_app", { do: "check" }]] }),
    (r) => { expect(JSON.parse(r[0].content).mailo_itself).toEqual({ installed: "0.3.0", newer: "0.4.0", notes: "- One" }); return { calls: [["update_app", { do: "install" }]] }; },
    (r) => { expect(r[0].content).toContain("confirmed"); return { text: "好" }; },
  ]);
  const offered = () => bodies.at(-1).tools.some((t: any) => t.name === "update_app"), told = () => events.filter((e) => e.event === "update");
  await say("更新一下");
  expect(offered()).toBe(false);
  engine.say({ text: "更新一下", past: { "me@x.org": 5 }, look: { update: { installed: "0.3.0", newer: "0.4.0", notes: "- One" } } });
  await rest();
  expect(offered()).toBe(true);
  expect(plan()).toMatchObject({ state: "waiting", plan: { do: "update", title: "mailo 0.4.0", lines: [{ mark: "-", text: "0.3.0" }, { mark: "+", text: "0.4.0" }] } });
  expect(told()).toEqual([{ event: "update" }]);
  engine.decide({ item: plan().id, ids: [] });
  // The very version the card showed.
  expect(told().at(-1)).toEqual({ event: "update", install: "0.4.0" });
  expect(plan().state).toBe("done");
  await rest();
});

test("a version nobody knows yet is looked for, not put to the person", async () => {
  const { engine, events, plan, rest } = await office("anthropic", chase, [
    () => ({ calls: [["update_app", { do: "install" }]] }),
    (r) => { expect(r[0].content).toContain("nothing is installed"); return { text: "好" }; },
  ]);
  engine.say({ text: "更新一下", past: { "me@x.org": 5 }, look: { update: { installed: "0.3.0" } } });
  await rest();
  expect(plan()).toBeUndefined();
  expect(events.filter((e) => e.event === "update")).toEqual([{ event: "update" }]);
});

test("where mailo may not replace itself the person is led to the page, not asked for a yes", async () => {
  const { engine, events, plan, rest } = await office("anthropic", chase, [
    () => ({ calls: [["update_app", { do: "install" }]] }),
    (r) => { expect(r[0].content).toContain("nothing is installed"); expect(r[0].content).toContain("page to download"); return { text: "好" }; },
  ]);
  engine.say({ text: "更新一下", past: { "me@x.org": 5 }, look: { update: { installed: "0.3.0", newer: "0.4.0", by_hand: true } } });
  await rest();
  expect(plan()).toBeUndefined();
  expect(events.filter((e) => e.event === "update")).toEqual([{ event: "update" }]);
});

test("a Microsoft calendar can be asked for, and who has to allow it is said", async () => {
  const store = new Store(":memory:");
  seedDemo(store);
  const told: any[] = [], engine = new Engine(store, memory(), (e) => told.push(e), { demo: true } as never), box = store.accounts()[0].email;
  running.push({ engine });
  const all = engine.calendars.bind(engine);
  engine.calendars = () => { const c = all(); return { ...c, offers: c.offers.map((o) => (o.email === box ? { ...o, microsoft: true as const } : o)) }; };
  engine.addCalendar = async () => { throw Object.assign(new Error(CALENDAR_ASKS), { kind: "login" }); };
  const h = { engine, store, past: Object.fromEntries(store.accounts().map((a) => [a.email, 30])), look: {} } as never, change = TOOLS.find((t) => t.name === "change_calendars")!;
  expect(change.description).toContain("the first time the person has to allow the calendar themselves");
  const { work } = change.run(h, { add_mailbox: box }) as { work: Parameters<typeof carry>[1] };
  const done = carry(h, work, []);
  expect(done.content).toContain("Only the person can do that");
  done.after!();
  await until(() => told.some((e) => e.event === "error" && e.message === CALENDAR_ASKS));
  // Any other mailbox says nothing of it.
  const other = change.run(h, { add_mailbox: all().offers.find((o) => o.email !== box)!.email }) as { work: Parameters<typeof carry>[1] };
  expect(carry(h, other.work, []).content).not.toContain("Microsoft");
});

test("calendar reminders change only on this computer and undo just that rule", async () => {
  const { say, engine, events } = await office("anthropic", chase, [
    () => ({ calls: [["change_reminders", { timed: [30, 15, 15], days: [0] }]] }),
  ]);
  const items = await say("提前 15 和 30 分钟提醒我，全天日程当天早上提醒");
  const did = items.find((i) => i.kind === "did" && i.tool === "change_reminders")!;
  expect(events.filter((e) => e.event === "look").at(-1)).toMatchObject({ look: { reminder: { key: "all", rule: { timed: [15, 30], days: [0] } } } });
  engine.undo({ item: did.id });
  expect(events.filter((e) => e.event === "look").at(-1)).toEqual({ event: "look", look: { reminder: { key: "all", rule: {} } } });
});

test("calendar reminders target a named calendar or one unambiguous occurrence", async () => {
  const store = new Store(":memory:");
  seedDemo(store);
  const engine = new Engine(store, memory(), () => {}, { demo: true } as never);
  running.push({ engine });
  const { of } = await engine.addCalendar({ email: engine.calendars().offers[0].email });
  const tool = TOOLS.find((t) => t.name === "change_reminders")!, look = {}, h = { engine, store, look } as never;
  expect(check(tool.input_schema, { timed: [17] })).toContain("one of");
  tool.run(h, { calendar: "Personal", timed: [] });
  const from = Date.now(), to = from + 7 * 86_400_000;
  const event = engine.calendar({ from, to, quiet: true }).events.find((e) => e.title === "Plan the week" && "start" in e.when && e.when.start >= from)!;
  const d = new Date((event.when as { start: number }).start), day = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
  tool.run(h, { title: event.title, day, timed: [5] });
  expect(look).toEqual({ reminders: { [JSON.stringify([of, "personal"])]: { timed: [] }, [JSON.stringify([of, "personal", event.id])]: { timed: [5] } } });
  expect(() => tool.run(h, { title: event.title, days: [0], day })).toThrow("all-day");
  expect(() => tool.run(h, { title: "Unknown", day, timed: [0] })).toThrow("single");
  expect(() => tool.run(h, { snooze: true })).toThrow("one event");
});
