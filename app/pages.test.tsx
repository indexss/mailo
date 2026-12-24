import { expect, open, test } from "nsh/test";

// Tidy up, briefing and to-dos: coming back to the place, choosing, and showing some accounts only.
const app0 = async (o: object = {}) => { const app = await open("./App.tsx", { width: 1180, height: 560, storage: { ui: "zh", demo: "1" }, ...o }); await app.waitFor("mail-1"); return app; };

test("comes back to exactly the line it left, which lights up", async () => {
  const app = await app0();
  await app.press("nav-triage");
  await app.waitFor("ask-4");
  await app.scroll("page-triage", 320);
  await app.wait(300);
  const line = "9";
  const before = app.layout(`ask-${line}`)!.y;
  await app.press(`open-${line}`);
  await app.waitFor("back");
  expect(app.shows("text:返回建议")).toBe(true);
  await app.waitFor("summary");
  await app.press("back");
  await app.waitUntil(() => !app.shows("back"));
  // The test goes on once the light has faded.
  expect(Math.abs(app.layout(`ask-${line}`)!.y - before)).toBeLessThan(1);
  await app.wait(1900);
  expect(app.viewStyle(`ask-${line}`)!.backgroundColor ?? null).toBeNull();
  // Escape goes back as well, from each page.
  await app.press("nav-todos");
  await app.press("todo-mail-2");
  await app.waitFor("text:返回待办");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("back"));
  expect(app.shows("page-todos")).toBe(true);
  await app.press("nav-briefing");
  await app.waitFor("letter");
  await app.press("text:Helen 把组会挪到了周四下午三点");
  await app.waitFor("text:返回简报");
  await app.press("back");
  await app.waitFor("letter");
});

test("archiving the open mail returns to the page; a key there touches nothing hidden", async () => {
  const app = await app0();
  await app.press("mail-1");
  await app.waitFor("summary");
  await app.press("nav-triage");
  await app.waitFor("ask-4");
  await app.keyboard.press("e");
  await app.wait(300);
  await app.press("open-4");
  await app.waitFor("back");
  await app.keyboard.press("e");
  await app.waitUntil(() => !app.shows("back") && !app.shows("ask-4"));
  await app.press("nav-inbox");
  await app.waitFor("mail-1");
});

test("chooses which mail to archive, and the other way round", async () => {
  const app = await app0();
  await app.press("nav-triage");
  await app.waitFor("text:归档选中的 6 封");
  await app.press("pick-4");
  await app.press("pick-6");
  await app.waitFor("text:归档选中的 4 封");
  await app.press("pick-flip");
  await app.waitFor("text:归档选中的 2 封");
  await app.press("archive-all");
  await app.waitUntil(() => !app.shows("ask-4") && !app.shows("ask-6"));
  await app.waitFor("text:归档选中的 0 封");
  expect(app.enabled("archive-all")).toBe(false);
  await app.press("pick-all");
  await app.waitFor("text:归档选中的 4 封");
  await app.press("pick-all");
  await app.waitFor("text:归档选中的 0 封");
});

test("each page shows the accounts chosen for it", async () => {
  const app = await app0();
  await app.press("nav-triage");
  await app.waitFor("text:归档选中的 6 封");
  await app.press("text:QQ 邮箱 >> nth=1");
  await app.waitFor("text:归档选中的 2 封");
  await app.press("nav-todos");
  await app.waitFor("todo-1");
  await app.press("nav-triage");
  await app.waitFor("text:归档选中的 2 封");
  await app.press("box-all");
  await app.waitFor("text:归档选中的 6 封");
});

test("translates a mail in its layout and shows the original again", async () => {
  const app = await app0();
  await app.press("mail-4");
  await app.waitFor("label:翻译");
  // The symbol says it: no words beside it.
  expect(app.shows("text:翻译")).toBe(false);
  await app.press("translate");
  await app.waitFor("label:显示原文");
  await app.wait(500);
  await app.screenshot(".nsh/shots/translated.png");
  await app.press("translate");
  await app.waitFor("label:翻译");
  // A mail in Chinese has no such button.
  await app.press("mail-5");
  await app.waitFor("summary");
  await app.wait(300);
  expect(app.shows("translate")).toBe(false);
});

test("a long subject is shown to its end", async () => {
  const app = await app0({ storage: { ui: "zh", demo: "1", list: "240", cards: "2" } });
  await app.keyboard.press("mod+,");
  await app.waitFor("summary-en");
  await app.press("summary-en");
  await app.wait(400);
  const one = app.layout("text:Promotion: 30% off whey")!.height;
  expect(app.layout("text:Group meeting moved to Thursday 3 pm")!.height).toBeGreaterThan(one + 15);
  await app.window("main").screenshot(".nsh/shots/narrow.png");
});

test("to-dos show one mailbox or all, the most urgent first, each with its deadline", async () => {
  const app = await app0({ height: 760 });
  await app.press("nav-todos");
  await app.waitFor("todo-1");
  type Node = { role?: string | null; name?: string | null; checked?: string | null; children?: Node[] };
  const flat = (n: Node): Node[] => [n, ...(n.children ?? []).flatMap(flat)];
  const on = () => [app.accessibility()].flat().flatMap((n) => flat(n as Node)).filter((n) => n.role === "radio" && n.checked === "true").map((n) => n.name);
  await app.press("box-me@qq.example");
  await app.waitUntil(() => !app.shows("todo-1"));
  await app.press("box-me@gmail.example");
  await app.waitFor("todo-1");
  // Choosing one lets go of the other.
  expect(on()).toEqual(["Gmail"]);
  await app.press("box-all");
  await app.waitUntil(() => on().join() === "全部");
  expect(app.texts().filter((x) => /^(\d+年)?\d+月\d+日 周.( \d\d:\d\d)?$/.test(x)).length).toBe(4);
  // One without a deadline comes last and can be given one.
  await app.type("new-todo", "买牛奶");
  await app.submit("new-todo");
  await app.waitFor("text:买牛奶");
  expect(app.texts().filter((x) => x === "设截止时间").length).toBe(2);
  // Nothing stands there until the line is pointed at.
  await app.screenshot(".nsh/shots/due-blank.png");
  // A click anywhere else on this computer closes the panel, as it should: then it is opened again.
  for (let left = 4; ; left--) {
    try {
      await app.press("text:设截止时间 >> nth=0");
      await app.waitFor("text:一");
      await app.wait(400);
      await app.screenshot(".nsh/shots/due.png");
      for (const name of ["一", "日", `${new Date().getMonth() + 1}月`, `${new Date().getFullYear()}年`]) expect(app.texts()).toContain(name);
      await app.press("text:15");
      break;
    } catch (e) { if (!left) throw e; }
  }
  await app.wait(200);
  if (app.shows("due-ok")) await app.press("due-ok");
  await app.waitUntil(() => app.texts().filter((x) => x === "设截止时间").length === 1);
  expect(app.texts().some((x) => /^\d+月15日 周.$/.test(x))).toBe(true);
  await app.wait(300);
  await app.press(app.shows("due-6") ? "due-6" : "due-7");
  await app.wait(300);
  await app.screenshot(".nsh/shots/due-set.png");
});

test("all mailboxes: their briefings one under the other, faces before the links", async () => {
  const app = await app0({ height: 900 });
  await app.press("nav-briefing");
  await app.waitFor("letter-me@gmail.example");
  await app.waitFor("letter-me@qq.example");
  expect(app.layout("letter-me@qq.example")!.y).toBeGreaterThan(app.layout("letter-me@gmail.example")!.y);
  expect(app.count("face-2")).toBeGreaterThan(0);
  await app.press("box-me@qq.example");
  await app.waitUntil(() => !app.shows("letter-me@gmail.example"));
  expect(app.shows("letter-me@qq.example")).toBe(true);
});

test("suggestions: turns one down, opens a draft, fills in a label", async () => {
  const app = await app0({ height: 900 });
  await app.press("nav-triage");
  await app.waitFor("text:等你回复");
  await app.waitFor("text:点子");
  await app.waitFor("text:可以归档");
  expect(app.shows("text:更适合留在收件箱")).toBe(false);
  const rows = () => app.texts().filter((x) => x === "不用回").length;
  const before = rows();
  expect(before).toBeGreaterThan(0);
  await app.press("text:不用回 >> nth=0");
  await app.waitUntil(() => rows() === before - 1);
  await app.press("text:起草回复 >> nth=0");
  await app.waitFor("draft-strip");
  await app.waitUntil(() => (app.value("composer") ?? "").length > 5);
  await app.window("compose-1").screenshot(".nsh/shots/idea-reply.png");
  await app.press("text:建这个标签");
  await app.waitFor("label-name");
  await app.waitUntil(() => app.value("label-name") === "快递收据");
});

test("a mail shows its to-do: ticked, taken off and brought back there", async () => {
  const LEFT = /^还有 \d+ 天$|^[今明]天截止$/;
  const app = await app0({ height: 760 });
  await app.press("mail-1");
  await app.waitFor("mail-todo");
  expect(app.shows("text:回复房东是否续租")).toBe(true);
  expect(app.layout("mail-todo")!.y).toBeGreaterThan(app.layout("summary")!.y);
  await app.wait(400);
  const row = app.layout("mail-todo")!;
  for (const id of ["mail-todo-tick", "mail-todo-text", "due-1", "mail-todo-remove"]) {
    const item = app.layout(id)!;
    expect(Math.abs(item.y + item.height / 2 - row.y - row.height / 2)).toBeLessThan(1.5);
  }
  expect(row.height).toBeLessThanOrEqual(44);
  await app.screenshot(".nsh/shots/mail-todo.png");
  // Ticked, it stays where it is and can be opened again.
  await app.press("mail-todo-tick");
  await app.waitUntil(() => !app.texts().some((x) => LEFT.test(x)));
  // Two presses within half a second count as one double click, which a box takes once.
  await app.wait(900);
  expect(app.shows("mail-todo")).toBe(true);
  await app.screenshot(".nsh/shots/mail-todo-done.png");
  await app.press("mail-todo-tick");
  await app.waitUntil(() => app.texts().some((x) => LEFT.test(x)));
  await app.press("mail-todo-remove");
  await app.waitUntil(() => !app.shows("mail-todo"));
  await app.press("undo");
  await app.waitFor("mail-todo");
  // A mail without one shows nothing.
  await app.press("mail-6");
  await app.waitUntil(() => app.shows("summary") && !app.shows("mail-todo"));
});

test("switching mail closes the deadline picker without changing the next to-do", async () => {
  const app = await app0({ height: 760 });
  // The first mail has a date, the third has none. The second must keep its date and hour.
  for (const [mail, key] of [[1, "j"], [3, "k"]] as const) {
    await app.press(`mail-${mail}`);
    await app.waitFor(`due-${mail}`);
    await app.press(`due-${mail}`);
    await app.waitFor("due-ok");
    await app.keyboard.press(key);
    await app.waitFor("due-2");
    const stayed = app.shows("due-ok");
    if (stayed) await app.keyboard.press("escape");
    await app.wait(200);
    expect(app.texts().some((x) => /周四 15:00$/.test(x))).toBe(true);
    expect(stayed).toBe(false);
  }
  await app.screenshot(".nsh/shots/mail-todo-switch.png");
});

test("the to-do of a mail shows whichever mailbox the page of to-dos is set to, and is the same one there", async () => {
  const app = await app0({ height: 760 });
  await app.press("nav-todos");
  await app.waitFor("todo-1");
  await app.press("box-me@qq.example");
  await app.waitUntil(() => !app.shows("todo-1"));
  await app.press("nav-inbox");
  await app.press("mail-1");
  await app.waitFor("mail-todo");
  await app.press("mail-todo-tick");
  await app.wait(300);
  await app.press("nav-todos");
  await app.waitFor("page-todos");
  expect(app.shows("todo-1")).toBe(false);
  await app.press("box-all");
  await app.press("done-fold");
  await app.waitFor("todo-1");
});

test("a to-do made out of an open mail appears in it, and its days open over the page of the mail", async () => {
  const app = await app0({ height: 760 });
  await app.press("mail-4");
  await app.waitFor("html-mail");
  expect(app.shows("mail-todo")).toBe(false);
  await app.press("make-todo");
  await app.waitFor("mail-todo");
  // A click anywhere else on this computer closes the panel, as it should: then it is opened again.
  for (let left = 4; ; left--) {
    try {
      await app.press("text:设截止时间");
      await app.waitFor("text:一");
      await app.wait(400);
      await app.screenshot(".nsh/shots/mail-todo-due.png");
      await app.press("text:15");
      break;
    } catch (e) { if (!left) throw e; }
  }
  await app.wait(200);
  // An outside click also saves the chosen day and can close the panel just before the press.
  if (app.shows("due-ok")) {
    try { await app.press("due-ok"); } catch (e) { if (app.shows("due-ok")) throw e; }
  }
  await app.waitUntil(() => app.texts().some((x) => /^\d+月15日 周.$/.test(x)));
});

const end = (app: Awaited<ReturnType<typeof app0>>, id: string) => app.layout(id)!.y + app.layout(id)!.height;
test("with room enough all of the head of a web mail shows, and the mail follows it", async () => {
  const app = await app0({ height: 760 });
  await app.press("mail-4");
  await app.waitFor("html-mail");
  await app.press("make-todo");
  await app.waitFor("mail-todo");
  await app.wait(400);
  const summary = app.layout("mail-summary")!, row = app.layout("mail-todo")!;
  expect(row.x).toBe(summary.x);
  expect(row.width).toBe(summary.width);
  expect(row.y - end(app, "mail-summary")).toBe(8);
  expect(app.layout("html-mail")!.y - end(app, "mail-todo")).toBe(8);
});

test("what was done in one mailbox cannot be taken back in another", async () => {
  const app = await app0({ height: 760 });
  await app.press("mail-1");
  await app.waitFor("mail-todo");
  await app.press("mail-todo-remove");
  await app.waitFor("undo");
  await app.press("use-mine");
  await app.waitFor("account-email");
  expect(app.shows("undo")).toBe(false);
});
