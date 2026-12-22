import { expect, open, test } from "nsh/test";

// `nsh test App.test.tsx --target macos`: the sample mailbox in a real window, with the real core behind it.
const app0 = async () => { const app = await open("./App.tsx", { width: 1180, height: 760, storage: { ui: "zh", demo: "1" } }); await app.waitFor("mail-1"); return app; };

test("archives with a key, takes it back, and opens the next mail", async () => {
  const app = await app0();
  await app.press("mail-4");
  await app.waitFor("summary");
  await app.keyboard.press("e");
  await app.waitUntil(() => !app.shows("mail-4"));
  expect(app.shows("text:周末聚餐定在六点")).toBe(true);
  await app.press("undo");
  await app.waitFor("mail-4");
});

test("asks what can be archived, with the reason, and archives all at once", async () => {
  const app = await app0();
  await app.press("nav-triage");
  await app.waitFor("ask-4");
  expect(app.texts().some((x) => x.includes("符合你的规则：促销和打折一律不算待办，建议归档"))).toBe(true);
  await app.press("keep-4");
  await app.waitUntil(() => !app.shows("keep-4"));
  await app.press("archive-all");
  await app.waitUntil(() => !app.shows("archive-all"));
  await app.press("nav-archive");
  await app.waitFor("mail-6");
});

test("ticks a to-do, adds one, and opens the mail it came from", async () => {
  const app = await app0();
  await app.press("nav-todos");
  await app.waitFor("todo-1");
  await app.press("todo-1");
  await app.waitFor("text:已完成");
  // What is done is folded away until asked for.
  await app.waitUntil(() => !app.shows("todo-1"));
  await app.press("done-fold");
  await app.waitFor("todo-1");
  await app.press("done-fold");
  await app.waitUntil(() => !app.shows("todo-1"));
  await app.type("new-todo", "买牛奶");
  await app.submit("new-todo");
  await app.waitFor("text:买牛奶");
  await app.press("todo-mail-2");
  await app.waitFor("summary");
});

test("finds mail by label and by search", async () => {
  const app = await app0();
  await app.press("label-1");
  await app.waitUntil(() => !app.shows("mail-4") && app.shows("mail-2"));
  await app.press("nav-inbox");
  await app.waitFor("mail-4");
  await app.type("search", "PayPal");
  await app.waitUntil(() => !app.shows("mail-1") && app.shows("mail-6"));
});

test("makes a label from a description", async () => {
  const app = await app0();
  await app.press("add-label");
  await app.waitFor("label-name");
  await app.type("label-name", "快递");
  await app.type("label-rule", "快递和发货通知");
  await app.press("label-save");
  await app.waitFor("label-4");
});

test("links in the briefing open the mail", async () => {
  const app = await app0();
  await app.press("nav-briefing");
  await app.waitFor("letter");
  await app.press("text:Helen 把组会挪到了周四下午三点");
  await app.waitFor("text:组会改到周四下午 3 点");
  await app.waitFor("summary");
});

test("columns and cards change size and stay so", async () => {
  const app = await app0();
  const list = () => app.layout("mail-list")!.width;
  const before = list();
  const handles = app.count("label:调整栏宽");
  expect(handles).toBe(2);
  await app.drag("label:调整栏宽 >> nth=1", { x: 90, y: 0 });
  await app.wait(200);
  expect(Math.round(list() - before)).toBe(90);
  const card = app.layout("mail-1")!.height;
  await app.keyboard.press("mod+minus");
  await app.waitUntil(() => app.layout("mail-1")!.height < card);
  expect(app.storage().list).toBe(String(Math.round(list())));
  expect(app.storage().cards).toBe("0");
});

test("switches the interface to English and keeps Chinese summaries", async () => {
  const app = await app0();
  await app.keyboard.press("mod+,");
  await app.waitFor("tab-general");
  await app.press("ui-en");
  await app.waitFor("text:Inbox");
  expect(app.shows("text:组会改到周四下午 3 点")).toBe(true);
});

test("drafts are deleted with a right click or all at once, and come back", async () => {
  const app = await app0();
  for (const [i, words] of ["一", "二", "三"].entries()) {
    await app.keyboard.press("mod+n");
    await app.waitFor("composer");
    await app.type("subject", `草稿${words}`);
    await app.wait(100);
    await app.window(app.windowIds().find((w) => w !== "main")!).pressClose();
    await app.waitUntil(() => app.windowIds().length === 1);
    if (!i) await app.press("nav-drafts");
    await app.waitFor(`text:草稿${words}`);
  }
  const rows = () => app.count("text:/^草稿[一二三]$/");
  await app.rightClick("text:草稿二");
  await app.waitUntil(() => !!app.menu());
  expect(app.menu()!.map((m) => m.label)).toContain("删除");
  await app.chooseMenuItem("删除");
  await app.waitUntil(() => !app.shows("text:草稿二") && rows() === 2);
  await app.press("undo");
  await app.waitUntil(() => rows() === 3);
  await app.rightClick("text:草稿一");
  await app.waitUntil(() => !!app.menu());
  await app.chooseMenuItem("全选");
  await app.waitFor("text:选中 3 封草稿");
  await app.screenshot(".nsh/shots/drafts.png");
  await app.press("several-delete");
  await app.waitUntil(() => rows() === 0);
  expect(app.shows("text:选中 3 封草稿")).toBe(false);
});

test("several mails picked by hand can be dealt with together", async () => {
  const app = await app0();
  await app.rightClick("mail-4");
  await app.chooseMenuItem("全选");
  await app.waitFor("several");
  await app.screenshot(".nsh/shots/several.png");
  await app.press("several-archive");
  await app.waitUntil(() => !app.shows("mail-1") && !app.shows("mail-4"));
  await app.press("undo");
  await app.waitFor("mail-4");
});

test("a draft deleted while it is being written comes back with its last words", async () => {
  const app = await app0();
  await app.keyboard.press("mod+n");
  await app.waitFor("composer");
  await app.type("subject", "早先");
  await app.press("nav-drafts");
  await app.waitFor("draft-1");
  // Within the second before it saves by itself.
  await app.type("subject", "，最后");
  await app.rightClick("draft-1");
  await app.waitUntil(() => !!app.menu());
  await app.chooseMenuItem("删除");
  await app.waitUntil(() => app.windowIds().length === 1);
  await app.press("undo");
  await app.waitFor("text:早先，最后");
  expect(app.count("text:/^早先/")).toBe(1);
});
