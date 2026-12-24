import { expect, open, test } from "nsh/test";

test("the panel says in plain words what went wrong, what was left, and what it waits for", async () => {
  const app = await open("./panel.tsx", { width: 360, height: 640, storage: { ui: "zh", demo: "1" } });
  await app.waitFor("agent-wrong");
  for (const words of ["AI 服务没接上，重试", "整理邮件  账单  12 封  2 封邮箱服务器没有同意，已恢复原样", "改待办  三条待办  已撤销，有 1 项你后来改过，没有动", "已撤销，有 2 项你后来改过，没有动",
    "AI 服务连不上或太忙，过一会儿再试。", "529: overloaded", "内容太多，模型一次装不下。少看几封，或者开新对话。", "404: no such model", "正在搜邮箱服务器  …"]) expect(app.shows(`text:${words}`)).toBe(true);
  // A stroke before the bar of a link in a table is not for reading.
  expect(app.shows("text:房东的信")).toBe(true);
  expect(app.texts().some((x) => x.includes("836"))).toBe(false);
  expect(app.shows("agent-thinking")).toBe(false);
  await app.screenshot(".nsh/shots/panel.png");
});

test("a long to-do stays fully framed above the web mail in a small window", async () => {
  const app = await open("./reader.tsx", { width: 420, height: 500, storage: { ui: "zh", demo: "1" } });
  await app.waitFor("html-mail");
  await app.waitFor("mail-todo");
  await app.wait(500);
  await app.screenshot(".nsh/shots/mail-head-small.png");
  const end = (id: string) => app.layout(id)!.y + app.layout(id)!.height;
  const text = app.layout("mail-todo-text")!, row = app.layout("mail-todo")!;
  expect(text.height).toBeGreaterThan(40);
  expect(text.y).toBeGreaterThanOrEqual(row.y + 8);
  expect(app.layout("due-900")!.y).toBeGreaterThanOrEqual(end("mail-todo-text"));
  expect(end("due-900")).toBeLessThanOrEqual(end("mail-todo") - 8);
  expect(row.y - end("mail-summary")).toBe(8);
  expect(end("mail-todo")).toBeLessThanOrEqual(500);
  expect(app.layout("html-mail")!.y - end("mail-todo")).toBe(8);
});

test("even a ten-line to-do fits its frame and leaves the web mail reachable", async () => {
  const taskText = "把乳清蛋白粉的价格和另外三家店比较一遍，算上运费和会员折扣，再决定这个周末要不要下单。".repeat(5);
  const app = await open("./reader.tsx", { width: 420, height: 500, storage: { ui: "zh", demo: "1", taskText } });
  await app.waitFor("mail-todo");
  await app.wait(400);
  await app.screenshot(".nsh/shots/mail-todo-full.png");
  const row = app.layout("mail-todo")!, title = app.layout("mail-todo-text")!, due = app.layout("due-900")!;
  expect(title.height).toBeGreaterThanOrEqual(200);
  expect(due.y).toBeGreaterThanOrEqual(title.y + title.height);
  expect(due.y + due.height).toBeLessThanOrEqual(row.y + row.height - 8);
  expect(row.y + row.height).toBeLessThanOrEqual(500);
  // Scrolling over the text moves the mail and the whole to-do together.
  await app.scroll("mail-todo-text", 1000);
  await app.wait(300);
  expect(app.layout("mail-todo-text")!.y - app.layout("mail-todo")!.y).toBe(title.y - row.y);
  const web = app.layout("html-mail")!;
  expect(web.y + web.height).toBeLessThanOrEqual(500);
  expect(web.height).toBeGreaterThanOrEqual(160);
  await app.setViewport(640, 760);
  await app.wait(300);
  const wide = app.layout("mail-todo")!, full = app.layout("mail-todo-text")!;
  expect(full.height).toBeGreaterThan(100);
  expect(wide.height).toBeGreaterThanOrEqual(full.height + 16);
  expect(app.layout("html-mail")!.height).toBeGreaterThan(200);
});

test("a narrow reader fits the deadline below the to-do", async () => {
  const app = await open("./reader.tsx", { width: 300, height: 640, colorScheme: "light", storage: { ui: "en", demo: "1" } });
  await app.waitFor("mail-todo");
  await app.wait(400);
  await app.screenshot(".nsh/shots/mail-todo-narrow.png");
  const row = app.layout("mail-todo")!, title = app.layout("mail-todo-text")!, due = app.layout("due-900")!;
  expect(row.width).toBeLessThan(300);
  const menu = app.layout("more")!, summary = app.layout("mail-summary")!;
  expect(app.layout("make-todo")!.x).toBeGreaterThan(0);
  expect(menu.x + menu.width).toBeLessThan(300);
  expect(row.y - summary.y - summary.height).toBe(8);
  expect(due.y).toBeGreaterThanOrEqual(title.y + title.height);
  expect(due.x + due.width).toBeLessThanOrEqual(app.layout("mail-todo-remove")!.x);
  expect(row.y + row.height + 8).toBeLessThanOrEqual(app.layout("html-mail")!.y);
});
