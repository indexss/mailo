import { expect, open, test } from "nsh/test";

for (const colorScheme of ["light", "dark"] as const) test(`shows an invitation above the mail it came in, ${colorScheme}`, async () => {
  const app = await open("./App.tsx", { width: 1180, height: 760, colorScheme, storage: { ui: "zh", demo: "1" } });
  await app.waitFor("invites-2");
  expect(app.shows("invites-1")).toBe(false);
  await app.press("mail-2");
  await app.waitFor("invitation");
  await app.waitFor("text:Group meeting");
  expect(app.texts().some((x) => /周四 {2}15:00 – 16:00$/.test(x))).toBe(true);
  expect(app.texts().some((x) => x.startsWith("Prof. Helen Moore 邀请 · 以 me@gmail.example 受邀"))).toBe(true);
  // The file itself is not listed again.
  expect(app.shows("attachment-0")).toBe(false);
  await app.screenshot(`.nsh/shots/invitation-${colorScheme}.png`);
  await app.press("mail-1");
  await app.waitUntil(() => !app.shows("invitation"));
  expect(app.shows("attachment-0")).toBe(true);
});

/** Adds the calendars of the sample mailbox. */
async function connect(app: Awaited<ReturnType<typeof open>>) {
  await app.press("nav-calendar");
  await app.waitFor("shelf-add");
  await app.press("shelf-add");
  await app.waitFor("shelf-box-me@gmail.example");
  await app.press("shelf-box-me@gmail.example");
  await app.waitUntil(() => !app.shows("shelf-adding"));
  await app.waitFor("shelves");
}

for (const colorScheme of ["light", "dark"] as const) test(`shows what lies around an invitation, and answers it, ${colorScheme}`, async () => {
  const app = await open("./App.tsx", { width: 1180, height: 760, colorScheme, storage: { ui: "zh", demo: "1" } });
  await app.waitFor("mail-2");
  await app.press("mail-2");
  await app.waitFor("invitation");
  expect(app.shows("hours")).toBe(false);
  await connect(app);
  await app.press("nav-inbox");
  await app.press("mail-2");
  await app.waitFor("text:和“Seminar”重叠 15 分钟");
  expect(app.shows("hours-self")).toBe(true);
  await app.window("main").screenshot(`.nsh/shots/around-${colorScheme}.png`);
  await app.press("accepted-invitation");
  await app.waitFor("text:已接受");
});

for (const colorScheme of ["light", "dark"] as const) test(`shows the calendar by the week and the day, ${colorScheme}`, async () => {
  const app = await open("./App.tsx", { width: 1280, height: 800, colorScheme, storage: { ui: colorScheme === "dark" ? "en" : "zh", demo: "1" } });
  await app.waitFor("mail-2");
  await connect(app);
  await app.waitFor("calendar-title");
  await app.waitFor("calendar-now");
  await app.waitUntil(() => app.texts().some((x) => x.includes("Seminar")) && app.texts().some((x) => x.includes("Swimming")));
  await app.window("main").screenshot(`.nsh/shots/calendar-${colorScheme}.png`);
  await app.press("calendar-after");
  await app.waitUntil(() => !app.shows("calendar-now"));
  await app.window("main").screenshot(`.nsh/shots/calendar-next-${colorScheme}.png`);
  await app.press("calendar-today");
  await app.waitFor("calendar-now");
  await app.press("calendar-day");
  await app.window("main").screenshot(`.nsh/shots/calendar-day-${colorScheme}.png`);
});

for (const colorScheme of ["light", "dark"] as const) test(`makes an event out of a sentence, ${colorScheme}`, async () => {
  const app = await open("./App.tsx", { width: 1280, height: 800, colorScheme, storage: { ui: colorScheme === "dark" ? "en" : "zh", demo: "1" } });
  await app.waitFor("mail-2");
  await connect(app);
  await app.waitFor("calendar-now");
  await app.press("calendar-new");
  await app.waitFor("event-words");
  await app.type("event-words", colorScheme === "dark" ? "Paper with Jonas tomorrow 3pm for 40 minutes" : "明天下午三点和 Jonas 讨论论文，40 分钟");
  // It is drawn while they type, but cannot be sent before all of it was understood.
  await app.waitFor("event-when");
  await app.waitFor("event-new");
  expect(app.shows("event-add")).toBe(false);
  await app.window("main").screenshot(`.nsh/shots/calendar-typing-${colorScheme}.png`);
  await app.keyboard.press("enter");
  await app.waitFor("event-add");
  await app.window("main").screenshot(`.nsh/shots/calendar-new-${colorScheme}.png`);
  await app.press("event-add");
  await app.waitUntil(() => !app.shows("making"));
  await app.waitUntil(() => app.texts().some((x) => x.includes(colorScheme === "dark" ? "is in the calendar" : "已加到日历")));
});

/** The page of the calendar, with the calendars of a mailbox. */
async function page(colorScheme: "light" | "dark") {
  const app = await open("./App.tsx", { width: 1280, height: 800, colorScheme, storage: { ui: colorScheme === "dark" ? "en" : "zh", demo: "1" } });
  await app.waitFor("mail-2");
  await connect(app);
  await app.waitFor("calendar-now");
  return app;
}
/** A day of the week after this one, where the sample has nothing. */
const free = (n: number) => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 7 + n); return `free-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

for (const colorScheme of ["light", "dark"] as const) test(`opens a deadline above the hours, its mail, and comes back, ${colorScheme}`, async () => {
  const app = await page(colorScheme), dark = colorScheme === "dark";
  // It is due on the next Thursday, which from that day on lies in the week after.
  if (![1, 2, 3].includes(new Date().getDay())) await app.press("calendar-after");
  // The sample mail may be in either language.
  const which = () => ["把进度更新发给 Helen", "Send Helen a progress update"].find((x) => app.shows(`text:${x}`));
  await app.waitUntil(() => !!which());
  const what = which()!;
  await app.press(`text:${what}`);
  await app.waitFor("todo-detail");
  expect(app.shows(`text:${dark ? "Deadline" : "截止时间"}`)).toBe(true);
  await app.window("main").screenshot(`.nsh/shots/calendar-due-${colorScheme}.png`);
  await app.press("todo-detail-mail");
  await app.waitFor("back");
  await app.press("back");
  // As it was left.
  await app.waitFor("todo-detail");
  await app.press("event-close");
  await app.waitUntil(() => !app.shows("todo-detail"));
  await app.press(`text:${what}`);
  await app.waitFor("todo-detail");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("todo-detail"));
});

for (const colorScheme of ["light", "dark"] as const) test(`makes a to-do by dragging over free hours, ${colorScheme}`, async () => {
  const app = await page(colorScheme), dark = colorScheme === "dark", said = (x: string) => app.texts().some((y) => y.includes(x));
  await app.press("calendar-after");
  await app.waitFor(free(3));
  // A press alone makes nothing.
  await app.drag(free(3), { x: 0, y: 2 });
  expect(app.shows("making")).toBe(false);
  await app.drag(free(3), { x: 0, y: 69 });
  await app.waitFor("event-words");
  await app.waitFor("event-new");
  await app.window("main").screenshot(`.nsh/shots/calendar-drag-${colorScheme}.png`);
  // Thought better of it, with the cursor still among the words.
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("event-words"));
  expect(app.shows("event-new")).toBe(false);
  await app.drag(free(3), { x: 0, y: 69 });
  await app.waitFor("event-words");
  await app.waitFor("making-from");
  expect(said("12:00")).toBe(true);
  expect(said("13:30")).toBe(true);
  await app.type("event-words", dark ? "Work on the paper for 45 minutes" : "改论文 45 分钟");
  await app.waitUntil(() => said("12:45"));
  await app.window("main").screenshot(`.nsh/shots/calendar-duty-new-${colorScheme}.png`);
  await app.keyboard.press("enter");
  await app.waitUntil(() => !app.shows("event-words"));
  const title = dark ? "Work on the paper" : "改论文";
  await app.waitFor(`text:${title}`);
  await app.press(`text:${title}`);
  await app.waitFor("todo-detail");
  await app.window("main").screenshot(`.nsh/shots/calendar-duty-${colorScheme}.png`);
  // By hand: another day takes the hours along. A click anywhere else on this computer closes the panel, then it is opened again.
  const other = Math.abs(Number(free(3).slice(-2)) - 12) < 8 ? 22 : 12;
  for (let left = 9; ; left--) {
    try {
      await app.press("todo-at-from");
      await app.waitFor("todo-at-from-ok");
      await app.press(`text:${other} >> nth=0`);
      break;
    } catch (e) { if (!left) throw e; await app.wait(400); }
  }
  await app.window("main").screenshot(`.nsh/shots/calendar-hand-${colorScheme}.png`);
  // What was chosen counts when it closes, however it does.
  try { await app.press("todo-at-from-ok"); } catch { expect(app.shows("todo-at-from-ok")).toBe(false); }
  await app.waitUntil(() => app.texts().filter((x) => (dark ? x.startsWith(`${other} `) : x.includes(`月${other}日`)) && / {2}12:(00|45)$/.test(x)).length === 2);
  await app.press("todo-detail-unplan");
  await app.waitUntil(() => !app.shows("todo-at-from"));
  await app.press("todo-detail-remove");
  await app.waitUntil(() => !app.shows("todo-detail"));
});

test("makes an event out of dragged hours, all by hand", async () => {
  const app = await page("light");
  await app.press("calendar-after");
  await app.waitFor(free(2));
  await app.drag(free(2), { x: 0, y: 46 });
  await app.waitFor("event-words");
  await app.press("making-event");
  await app.waitFor("event-where");
  await app.type("event-words", "和 Jonas 讨论论文");
  await app.type("event-where", "图书馆");
  await app.waitFor("event-new");
  await app.window("main").screenshot(".nsh/shots/calendar-by-hand.png");
  await app.press("event-add");
  await app.waitUntil(() => !app.shows("event-words"));
  await app.waitUntil(() => app.texts().some((x) => x.includes("和 Jonas 讨论论文")));
});

for (const colorScheme of ["light", "dark"] as const) test(`adds calendars, colors them, hides them and makes a new one, ${colorScheme}`, async () => {
  const app = await open("./App.tsx", { width: 1280, height: 800, colorScheme, storage: { ui: colorScheme === "dark" ? "en" : "zh", demo: "1" } }), dark = colorScheme === "dark";
  await app.waitFor("mail-2");
  await app.press("nav-calendar");
  await app.waitFor("calendar-now");
  await app.waitFor("shelf-add");
  await app.window("main").screenshot(`.nsh/shots/shelves-none-${colorScheme}.png`);
  await app.press("shelf-add");
  await app.waitFor("shelf-box-me@gmail.example");
  await app.window("main").screenshot(`.nsh/shots/shelves-add-${colorScheme}.png`);
  await app.press("shelf-box-me@gmail.example");
  await app.waitUntil(() => !app.shows("shelf-adding"));
  await app.waitFor("shelves");
  await app.press("shelf-add");
  await app.waitFor("shelf-adding");
  await app.press("shelf-way-other");
  await app.waitFor("shelf-password");
  await app.window("main").screenshot(`.nsh/shots/shelves-other-${colorScheme}.png`);
  await app.press("shelf-way-web");
  await app.waitFor("shelf-url");
  await app.type("shelf-url", "webcal://calendars.example/races.ics");
  await app.type("shelf-url-name", "Races");
  await app.press("shelf-subscribe");
  await app.waitUntil(() => !app.shows("shelf-adding"));
  await app.waitFor("text:Races");
  await app.wait(300);
  await app.window("main").screenshot(`.nsh/shots/shelves-${colorScheme}.png`);
  await app.press("id:shelf-new-dav:sample0");
  await app.waitFor("shelf-new-name");
  await app.type("shelf-new-name", "Sport");
  await app.window("main").screenshot(`.nsh/shots/shelves-new-${colorScheme}.png`);
  await app.press("shelf-make");
  await app.waitUntil(() => !app.shows("shelf-making"));
  await app.waitFor("shelf-open-Sport");
  await app.press("shelf-open-Sport");
  await app.waitFor("shelf-into");
  await app.press("shelf-into");
  await app.window("main").screenshot(`.nsh/shots/shelves-one-${colorScheme}.png`);
  await app.press("shelf-back");
  await app.waitFor("shelf-Sport");
  await app.press("shelf-Sport");
  // What is made goes where new ones go.
  await app.press("calendar-new");
  await app.waitFor("event-words");
  await app.press("making-event");
  await app.type("event-words", dark ? "Swim tomorrow 3pm" : "明天下午三点游泳");
  await app.keyboard.press("enter");
  await app.waitFor("event-into");
  await app.waitFor("text:Sport");
  await app.window("main").screenshot(`.nsh/shots/shelves-into-${colorScheme}.png`);
});
