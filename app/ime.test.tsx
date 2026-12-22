import { expect, open, test } from "nsh/test";

// The system's own input path, with pinyin marked at the caret: `nsh test ime.test.tsx --target macos`.
test("composes pinyin in a real window", async () => {
  const app = await open("./App.tsx", { width: 1180, height: 760, storage: { ui: "zh", demo: "1" } });
  await app.waitFor("mail-2");
  await app.press("mail-2");
  await app.press("reply");
  await app.waitFor("composer");
  await app.type("composer", "谢谢");
  await app.waitFor("ghost");
  await app.compose("composer", "gao zhi");
  await app.wait(200);
  await app.screenshot(".nsh/shots/pinyin.png");
  expect(app.shows("ghost")).toBe(false);
  expect(app.value("composer")).toBe("谢谢");
  await app.compose("composer", "");
  await app.waitFor("ghost");
  await app.keyboard.press("tab");
  await app.waitUntil(() => app.value("composer") === "谢谢告知，我会准时参加。");
});
