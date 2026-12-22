import { expect, open, test } from "nsh/test";

// The assistant beside the list, picking several mails, to-dos out of a mail, chosen days and the memory. The sample mailbox plays its part.
const app0 = async (o: object = {}) => { const app = await open("./App.tsx", { width: 1180, height: 760, storage: { ui: "zh", demo: "1" }, ...o }); await app.waitFor("mail-1"); return app; };

for (const colorScheme of ["light", "dark"] as const) test(`finds the promotions, lets the user choose, deletes and takes back: ${colorScheme}`, async () => {
  const app = await app0({ colorScheme });
  await app.keyboard.press("mod+k");
  await app.waitFor("agent-input");
  await app.wait(500);
  await app.screenshot(`.nsh/shots/agent-empty-${colorScheme}.png`);
  await app.type("agent-input", "找出促销邮件，让我挑哪些删掉");
  await app.press("agent-send");
  await app.waitFor("text:促销和周报");
  await app.waitFor("text:删除 2 封");
  await app.wait(400);
  await app.screenshot(`.nsh/shots/agent-plan-${colorScheme}.png`);
  // The one it would rather keep can be checked as well, and one it would delete can be kept.
  await app.press("choose-4");
  await app.waitFor("text:删除 1 封");
  expect(app.shows("mail-4")).toBe(true);
  await app.press("text:删除 1 封");
  await app.waitFor("text:1 封已移到废纸篓");
  expect(app.shows("mail-4")).toBe(true);
  await app.press("text:撤销");
  await app.waitFor("text:已撤销");
  await app.wait(300);
  await app.screenshot(`.nsh/shots/agent-done-${colorScheme}.png`);
  await app.press("agent-close");
  await app.waitUntil(() => !app.shows("agent-input"));
  await app.wait(500);
  await app.screenshot(`.nsh/shots/agent-closed-${colorScheme}.png`);
  // The conversation is still there when it opens again.
  await app.press("open-agent");
  await app.waitFor("text:已撤销");
  await app.press("agent-new");
  await app.waitUntil(() => !app.shows("text:已撤销"));
});

test("a complaint changes the rules at once, and an answer shows a table with links", async () => {
  const app = await app0();
  await app.press("open-agent");
  await app.waitFor("agent_try_2");
  await app.press("agent_try_2");
  await app.submit("agent-input");
  await app.waitFor("text:规则已更新");
  await app.wait(300);
  // What is there of it already is proposed to go, in the same breath.
  await app.waitFor("text:删掉");
  await app.screenshot(".nsh/shots/agent-rules.png");
  await app.press("text:改这 1 条");
  await app.waitFor("text:以后软件自动发的提醒不会再变成待办。");
  await app.type("agent-input", "最近有哪些账单要付？");
  await app.submit("agent-input");
  await app.waitFor("text:合计 12.00 美元");
  await app.wait(400);
  await app.screenshot(".nsh/shots/agent-table.png");
  await app.press("text:PayPal >> nth=3");
  await app.waitFor("summary");
  // The page of the rules says the same.
  await app.press("nav-todos");
  await app.press("rules-todos");
  await app.waitFor("rules");
  expect(app.value("rules")).toContain("GitHub");
});

test("how much it may read is the user's choice", async () => {
  const app = await app0();
  await app.press("open-agent");
  await app.waitFor("agent-scope");
  await app.press("agent-scope");
  await app.waitFor("past-me@gmail.example");
  await app.clear("past-me@gmail.example");
  // More than it may ever be is brought down to that.
  await app.type("past-me@qq.example", "999");
  expect(app.value("past-me@qq.example")).toBe("1000");
  await app.clear("past-me@qq.example");
  await app.type("past-me@qq.example", "120");
  await app.wait(300);
  await app.screenshot(".nsh/shots/agent-scope.png");
  expect(JSON.parse(app.storage().past).agent["me@gmail.example"]).toBe(0);
});

test("no line sticks out above a selected mail", async () => {
  const app = await app0();
  await app.press("mail-2");
  await app.waitFor("summary");
  await app.wait(200);
  const line = (id: number) => app.viewStyle(`line-${id}`)!.backgroundColor ?? null;
  const ids = app.texts() && [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter((i) => app.shows(`mail-${i}`)).sort((a, b) => app.layout(`mail-${a}`)!.y - app.layout(`mail-${b}`)!.y);
  const at = ids.indexOf(2);
  expect(line(2)).toBeNull();
  if (at > 0) expect(line(ids[at - 1])).toBeNull();
  expect(ids.filter((i) => line(i)).length).toBeGreaterThan(0);
  await app.screenshot(".nsh/shots/line.png");
});

test("makes one to-do out of a mail, and says when there is one", async () => {
  const app = await app0();
  await app.press("mail-4");
  await app.waitFor("make-todo");
  await app.wait(300);
  await app.press("make-todo");
  await app.waitUntil(() => app.texts().some((x) => x.startsWith("已加到待办：")));
  await app.screenshot(".nsh/shots/make-todo.png");
  await app.press("make-todo");
  await app.waitUntil(() => app.texts().some((x) => x.startsWith("待办里已经有了：")));
});

/** Asks for a briefing about three days. A real click anywhere on this Mac closes the open panel, as it should, so it is opened again then. */
const threeDays = async (app: Awaited<ReturnType<typeof app0>>, choose: () => Promise<unknown>) => {
  for (let left = 4; ; left--) {
    try { await app.press("range"); await app.waitFor("range-write"); await choose(); await app.press("range-write"); return; }
    catch (e) { if (!left || app.shows("range-write")) throw e; }
  }
};

test("a briefing about chosen days, and the way back", async () => {
  const app = await app0();
  await app.press("nav-briefing");
  await app.waitFor("letter");
  await app.waitUntil(() => app.texts().some((x) => x.startsWith("早间简报")));
  await threeDays(app, async () => {
    await app.waitUntil(() => app.texts().some((x) => x.includes("本机有")));
    await app.press("text:最近三天");
    await app.wait(400);
    await app.screenshot(".nsh/shots/range.png");
  });
  await app.waitFor("regular");
  await app.wait(300);
  await app.screenshot(".nsh/shots/range-letter.png");
  // One mailbox has chosen days, the other its morning briefing: each then says when it is from.
  await app.press("regular");
  await app.waitUntil(() => !app.shows("regular"));
  await app.press("box-me@gmail.example");
  await app.waitUntil(() => !app.shows("letter-me@qq.example"));
  await threeDays(app, () => app.press("text:最近三天"));
  await app.waitFor("regular");
  expect(app.shows("letter-about")).toBe(true);
  await app.press("box-all");
  await app.waitFor("dated-me@qq.example");
  expect(app.shows("letter-about")).toBe(false);
  await app.wait(300);
  await app.screenshot(".nsh/shots/range-mixed.png");
  await app.press("regular");
  await app.waitUntil(() => !app.shows("regular") && app.texts().some((x) => x.startsWith("早间简报")));
});

test("what it learned can be read, changed and forgotten", async () => {
  const app = await app0();
  await app.keyboard.press("mod+,");
  await app.waitFor("tab-memory");
  await app.press("tab-memory");
  await app.waitFor("memory-notes");
  await app.type("memory-notes", "导师的邮件都加星标");
  await app.press("memory-save");
  await app.waitUntil(() => app.enabled("memory-save") === false);
  await app.wait(200);
  await app.window("settings").screenshot(".nsh/shots/memory.png");
  await app.press("memory-forget");
  await app.press("memory-sure");
  await app.waitUntil(() => !app.value("memory-notes"));
});

test("a search can be handed to the assistant; small windows keep everything in reach", async () => {
  const app = await app0({ width: 900 });
  await app.press("mail-1");
  await app.type("search", "最近有哪些账单");
  await app.waitFor("ask-agent");
  await app.wait(200);
  await app.screenshot(".nsh/shots/ask.png");
  await app.press("ask-agent");
  await app.waitFor("text:合计 12.00 美元");
  await app.wait(500);
  await app.screenshot(".nsh/shots/agent-small.png");
});
