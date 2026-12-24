import { expect, open, test } from "nsh/test";

const app0 = async (storage: object = {}) => { const app = await open("./update.tsx", { width: 1180, height: 760, storage: { ui: "zh", demo: "1", ...storage } }); await app.waitFor("mail-1"); await app.keyboard.press("mod+,"); await app.waitFor("update-check"); return app; };

test("a newer mailo is found, described, fetched and started from the settings", async () => {
  const app = await app0();
  expect(app.shows("text:mailo 0.3.0")).toBe(true);
  await app.press("update-check");
  await app.waitFor("update-wrong");
  expect(app.shows("text:没查成。请看看网络，再试一次。")).toBe(true);
  await app.press("update-check");
  await app.waitFor("update-install");
  expect(app.shows("text:有新版 0.4.0")).toBe(true);
  expect(app.shows("update-wrong")).toBe(false);
  expect(app.texts().some((x) => x.includes("Long invitations open whole."))).toBe(true);
  await app.window("settings").screenshot(".nsh/shots/update-there.png");
  await app.press("update-install");
  await app.waitUntil(() => app.shows("text:正在下载 45%"));
  await app.waitUntil(() => app.shows("text:正在打开新版…"));
  expect(app.storage().did).toBe("check,check,check,download,install");
});

test("a version found by itself is told of once, and leads to the settings", async () => {
  const start = async (storage: object) => { const app = await open("./update.tsx", { width: 1180, height: 760, storage: { ui: "zh", demo: "1", daily: "1", ...storage } }); await app.waitFor("mail-1"); return app; };
  const app = await start({});
  await app.waitFor("notice-more");
  expect(app.shows("text:mailo 有新版 0.4.0")).toBe(true);
  await app.screenshot(".nsh/shots/update-told.png");
  expect(app.storage().updateTold).toBe("0.4.0");
  await app.press("notice-more");
  await app.waitFor("update-install");
  expect(app.storage().did).toBe("check");
  const again = await start({ updateTold: "0.4.0" });
  await again.waitUntil(() => again.storage().did === "check");
  await again.wait(500);
  expect(again.shows("notice-more")).toBe(false);
});

test("the way back from what was just done stays, and the newer version is told of after it", async () => {
  const app = await open("./update.tsx", { width: 1180, height: 760, storage: { ui: "zh", demo: "1", daily: "undo" } });
  await app.waitFor("undo");
  await app.waitUntil(() => app.storage().did === "check");
  await app.wait(500);
  expect(app.shows("text:草稿已删除")).toBe(true);
  expect(app.shows("notice-more")).toBe(false);
  await app.press("undo");
  expect(app.storage().did).toBe("check,undo");
  await app.waitUntil(() => app.shows("notice-more"), { timeout: 10_000 });
  expect(app.shows("undo")).toBe(false);
});

test("one can look again when a version is known already", async () => {
  const app = await app0({ newer: "1" });
  await app.press("update-check");
  await app.waitFor("update-wrong");
  await app.press("update-check");
  await app.waitFor("update-again");
  await app.press("update-again");
  await app.waitUntil(() => app.shows("text:有新版 0.4.1"));
  expect(app.storage().did).toBe("check,check,check");
});

test("a yes to an older version does not install the one that took its place", async () => {
  const app = await app0({ card: "1" });
  await app.waitFor("update-wrong");
  expect(app.shows("text:最新版现在是 0.4.1。要装这一版，请点上面的按钮。")).toBe(true);
  expect(app.storage().did).toBe("check");
  await app.window("settings").screenshot(".nsh/shots/update-changed.png");
  await app.press("update-install");
  await app.waitUntil(() => app.storage().did === "check,check,download,install");
});

test("a mailo that is brought up to date in another way does not speak of it", async () => {
  const app = await open("../App.tsx", { width: 1180, height: 760, storage: { ui: "zh", demo: "1" } });
  await app.waitFor("mail-1");
  await app.keyboard.press("mod+,");
  await app.waitFor("ui-zh");
  expect(app.shows("update-check")).toBe(false);
});

test("mailo does not close over a mail that is being written", async () => {
  const app = await app0({ writing: "1" });
  await app.press("update-check");
  await app.waitFor("update-wrong");
  await app.press("update-check");
  await app.waitFor("update-install");
  await app.press("update-install");
  await app.waitUntil(() => app.texts().some((x) => x.startsWith("还有正在写的信")));
  expect(app.storage().did).toBe("check,check");
  await app.window("settings").screenshot(".nsh/shots/update-writing.png");
});
