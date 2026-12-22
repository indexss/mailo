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
