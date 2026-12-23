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
