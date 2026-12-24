import { expect, open, test } from "nsh/test";

const start = async (storage: object = {}) => { const app = await open("./asked.tsx", { width: 1180, height: 760, storage: { ui: "zh", demo: "1", ...storage } }); await app.waitFor("mail-1"); return app; };
const ASKS = "微软要你先允许 mailo 使用日历。", RAW = "Microsoft wants";

for (const [says, words] of [["created", "“Run”没有加上。"], ["responded", "对“Meeting”的答复没有成功。"], ["shelved", "日历“Sport”没有建成。"]]) test(`what Microsoft has to be asked for is said in the language of the window (${says})`, async () => {
  const app = await start({ says });
  await app.waitUntil(() => app.texts().some((x) => x.startsWith(words)));
  expect(app.texts().find((x) => x.startsWith(words))).toContain(ASKS);
  expect(app.texts().some((x) => x.includes(RAW))).toBe(false);
});

test("an event that is offered again says why in the language of the window, and the calendar can be allowed", async () => {
  const app = await start();
  await app.press("nav-calendar");
  await app.waitFor("event-again");
  expect(app.texts().some((x) => x.includes(ASKS))).toBe(true);
  expect(app.texts().some((x) => x.includes(RAW))).toBe(false);
  await app.press("making-close");
  await app.waitFor("shelf-open-main");
  await app.press("shelf-open-main");
  await app.waitFor("shelf-allow");
  await app.press("shelf-allow");
  await app.waitUntil(() => app.texts().some((x) => x.includes("started with")));
  expect(app.texts().find((x) => x.includes("started with"))).toContain("--calendar --hint=me@gmail.example");
});

test("signing in again in the settings asks for the mail alone, for a calendar that is not allowed must not keep it out", async () => {
  const app = await start();
  await app.keyboard.press("mod+,");
  await app.waitFor("tab-accounts");
  await app.press("tab-accounts");
  if (!app.shows("provider-outlook")) await app.press("add-account");
  await app.waitFor("provider-outlook");
  await app.press("provider-outlook");
  await app.waitFor("sign-in");
  await app.press("sign-in");
  await app.waitUntil(() => app.texts().some((x) => x.includes("started with")));
  expect(app.texts().find((x) => x.includes("started with"))).not.toContain("--calendar");
});
