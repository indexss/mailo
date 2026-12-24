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

test("offers edit and delete on an existing event in a writable mailbox calendar", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 800, colorScheme: "light", storage: { ui: "zh", demo: "1" } });
  await app.waitFor("mail-2");
  await app.press("nav-calendar");
  await app.waitFor("shelf-add");
  await app.press("shelf-add");
  await app.waitFor("shelf-box-me@gmail.example");
  await app.press("shelf-box-me@gmail.example");
  await app.waitUntil(() => !app.shows("shelf-adding"));
  await app.waitFor("shelves");
  // Parents visit is a single event of our own on the next Saturday.
  if ([0, 6].includes(new Date().getDay())) await app.press("calendar-after");
  await app.waitFor("event-parents");
  await app.press("event-parents");
  await app.waitFor("event-detail");
  await app.waitFor("event-shelf");
  await app.window("main").screenshot(".nsh/shots/calendar-event-actions.png");
  const actions = ["编辑", "删除"];
  expect(actions.filter((label) => app.shows(`label:${label}`))).toEqual(actions);
});

test("edits a mailbox event in place and deletes it only after confirmation", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 800, colorScheme: "light", storage: { ui: "zh", demo: "1" } });
  await app.waitFor("mail-2");
  await app.press("nav-calendar");
  await app.waitFor("shelf-add");
  await app.press("shelf-add");
  await app.waitFor("shelf-box-me@gmail.example");
  await app.press("shelf-box-me@gmail.example");
  await app.waitUntil(() => !app.shows("shelf-adding"));
  await app.waitFor("shelves");
  if ([0, 6].includes(new Date().getDay())) await app.press("calendar-after");
  await app.waitFor("event-parents");
  await app.press("event-parents");
  await app.waitFor("event-edit");
  const event = JSON.stringify(["dav:sample0", "family", "parents"]);
  const times = () => JSON.parse(app.storage().demoReminders ?? "{}")[event]?.timed;
  await app.press("event-timed-30");
  await app.waitUntil(() => times()?.includes(30));
  await app.press("event-edit");
  await app.waitFor("edit-title");
  expect(app.value("edit-title")).toBe("Parents visit");
  await app.type("edit-where", "车站");
  await app.press("edit-cancel");
  await app.press("event-edit");
  await app.waitFor("edit-where");
  expect(app.value("edit-where")).toBe("");
  await app.clear("edit-title");
  await app.type("edit-title", "接爸妈");
  await app.type("edit-where", "火车站");
  await app.waitFor("edit-from");
  await app.waitFor("edit-to");
  await app.window("main").screenshot(".nsh/shots/calendar-event-edit.png");
  await app.press("edit-save");
  await app.waitFor("event-delete");
  await app.waitFor("text:火车站");
  await app.press("event-close");
  await app.waitFor("text:接爸妈");
  await app.press("event-parents");
  await app.waitFor("text:火车站");
  await app.press("event-timed-15");
  await app.waitUntil(() => times()?.length === 1);
  expect(times()).toEqual([30]);
  await app.window("main").screenshot(".nsh/shots/reminder-edit.png");
  await app.press("event-delete");
  await app.waitFor("event-delete-confirm");
  await app.press("edit-cancel");
  expect(app.shows("event-parents")).toBe(true);
  await app.press("event-delete");
  await app.waitFor("event-delete-confirm");
  await app.window("main").screenshot(".nsh/shots/calendar-event-delete.png");
  await app.press("event-delete-confirm");
  await app.waitUntil(() => !app.shows("event-parents") && !app.shows("event-detail"));
});

test("edits an all-day event and never offers to delete a series", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 800, colorScheme: "dark", storage: { ui: "en", demo: "1" } });
  await app.waitFor("mail-2");
  await app.press("nav-calendar");
  await app.waitFor("shelf-add");
  await app.press("shelf-add");
  await app.waitFor("shelf-box-me@gmail.example");
  await app.press("shelf-box-me@gmail.example");
  await app.waitUntil(() => !app.shows("shelf-adding"));
  await app.waitFor("shelves");
  await app.press("calendar-new");
  await app.waitFor("event-words");
  await app.type("event-words", "Holiday tomorrow");
  await app.keyboard.press("enter");
  await app.waitFor("event-add");
  await app.press("event-add");
  await app.waitUntil(() => !app.shows("making"));
  await app.waitFor("text:Holiday");
  await app.press("text:Holiday >> nth=0");
  await app.waitFor("event-edit");
  await app.press("event-edit");
  await app.waitFor("edit-from");
  await app.waitFor("edit-to");
  await app.type("edit-where", "Home");
  await app.press("edit-save");
  await app.waitFor("text:Home");
  await app.waitFor("text:Plan the week");
  await app.press("text:Plan the week >> nth=0");
  await app.waitFor("text:Repeats");
  expect(app.shows("event-edit")).toBe(false);
  expect(app.shows("event-delete")).toBe(false);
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
  // Nobody is told that no sign-in is ever needed, and Outlook is named only where a mailbox signs in there.
  expect(app.texts()).toContain(dark ? "mailo uses the sign-in it has for the mail." : "直接用收信的登录信息。");
  expect(app.texts().some((x) => x.includes("Outlook"))).toBe(false);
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
  await app.waitFor(dark ? "text:No events found in it" : "text:这个日历里还没有日程");
  await app.waitFor("shelf-into");
  // A calendar that can be read asks for no permission.
  expect(app.shows("shelf-allow")).toBe(false);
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

test("a calendar shows its next events, and a press goes there", async () => {
  // Sunday evening: this week has nothing more of it.
  const sunday = new Date();
  sunday.setDate(sunday.getDate() + (7 - sunday.getDay()) % 7);
  sunday.setHours(20, 0, 0, 0);
  const app = await open("./App.tsx", { width: 1280, height: 800, clock: { time: sunday }, colorScheme: "light", storage: { ui: "zh", demo: "1" } });
  await app.waitFor("mail-2");
  await app.press("nav-calendar");
  await app.waitFor("shelf-add");
  await app.press("shelf-add");
  await app.waitFor("shelf-box-me@gmail.example");
  await app.press("shelf-box-me@gmail.example");
  await app.waitFor("shelf-family");
  await app.press("shelf-family");
  expect(app.shows("event-swimming#1")).toBe(false);
  await app.press("shelf-open-family");
  await app.waitFor("near-swimming#1");
  await app.waitFor("text:接下来的日程");
  await app.window("main").screenshot(".nsh/shots/shelf-near.png");
  // It was hidden: whoever wants to see one of its events sees it.
  await app.press("near-swimming#1");
  await app.waitFor("event-swimming#1");
  await app.waitFor("event-detail");
});

test("calendar reminders can be changed for one calendar and one occurrence", async () => {
  const sunday = new Date();
  sunday.setDate(sunday.getDate() + (7 - sunday.getDay()) % 7);
  sunday.setHours(20, 0, 0, 0);
  const app = await open("./App.tsx", { width: 1280, height: 800, clock: { time: sunday }, colorScheme: "light", storage: { ui: "zh", demo: "1" } });
  await app.waitFor("mail-2");
  await app.press("nav-calendar");
  await app.waitFor("shelf-add");
  await app.press("shelf-add");
  await app.waitFor("shelf-box-me@gmail.example");
  await app.press("shelf-box-me@gmail.example");
  await app.waitFor("shelf-open-personal");
  await app.press("shelf-open-personal");
  await app.waitFor("shelf-timed-30");
  await app.press("shelf-timed-30");
  await app.press("shelf-days-1");
  const rules = () => JSON.parse(app.storage().demoReminders ?? "{}");
  const shelf = JSON.stringify(["dav:sample0", "personal"]);
  await app.waitUntil(() => rules()[shelf]?.days?.includes(1));
  expect(rules()[shelf].timed).toEqual([15, 30]);
  await app.window("main").screenshot(".nsh/shots/reminder-calendar.png");
  await app.press("shelf-back");
  await app.press("calendar-after");
  await app.waitFor("event-statistics#1");
  await app.press("event-statistics#1");
  await app.waitFor("event-timed-15");
  await app.press("event-timed-15");
  const event = JSON.stringify(["dav:sample0", "personal", "statistics#1"]);
  await app.waitUntil(() => rules()[event]?.timed?.length === 1);
  expect(rules()[event].timed).toEqual([30]);
  await app.waitFor("remind-later");
  await app.window("main").screenshot(".nsh/shots/reminder-event.png");
  await app.press("remind-later");
  await app.waitUntil(() => !!rules()[event].later);
  expect(rules()[event].later.at - sunday.getTime()).toBeGreaterThanOrEqual(300_000);
  await app.press("remind-later");
  await app.waitUntil(() => !rules()[event].later);
  await app.press("event-timed-reset");
  await app.waitUntil(() => !rules()[event]);
  expect(rules()[shelf].timed).toEqual([15, 30]);
});

/** The sample mailbox with a calendar of its own, and the mail about a dinner open. */
const dinner = async (o: object = {}, root = "./App.tsx") => {
  const app = await open(root, { width: 1180, height: 760, storage: { ui: "zh", demo: "1" }, ...o });
  await app.waitFor("mail-5");
  await app.press("mail-5");
  await app.waitFor("mail-todo");
  // Without a calendar there is nowhere to put it, and nothing is offered.
  expect(app.shows("settles")).toBe(false);
  await app.press("nav-calendar");
  await app.waitFor("shelf-add");
  await app.press("shelf-add");
  await app.waitFor("shelf-box-me@gmail.example");
  await app.press("shelf-box-me@gmail.example");
  await app.waitUntil(() => !app.shows("shelf-adding"));
  await app.press("nav-inbox");
  await app.waitFor("mail-5");
  await app.press("mail-5");
  await app.waitFor("settles-0");
  return app;
};
const making = (app: Awaited<ReturnType<typeof dinner>>) => app.waitFor("making");

for (const colorScheme of ["light", "dark"] as const) test(`an event a mail settles is offered above it and goes into the calendar with a press, ${colorScheme}`, async () => {
  const app = await dinner({ colorScheme });
  expect(app.shows("text:和小明聚餐")).toBe(true);
  expect(app.texts().some((x) => /周六 {2}18:00 – 20:00 {2}· {2}老地方$/.test(x))).toBe(true);
  await app.screenshot(`.nsh/shots/settles-${colorScheme}.png`);
  await app.press("settles-add-0");
  await app.waitFor("settles-there-0");
  await app.waitUntil(() => app.shows("text:已在日历里"));
  expect(app.shows("settles-add-0")).toBe(false);
  // Looked at again it is still so, and other mails offer nothing.
  await app.press("mail-1");
  await app.waitUntil(() => !app.shows("settles"));
  await app.press("mail-5");
  await app.waitFor("settles-there-0");
});

test("it can be changed before it goes in, and is let go for good with a way back", async () => {
  const app = await dinner();
  await app.press("settles-edit-0");
  await making(app);
  expect(app.value("event-words")).toBe("和小明聚餐");
  expect(app.value("event-where")).toBe("老地方");
  await app.screenshot(".nsh/shots/settles-form.png");
  await app.clear("event-where");
  await app.type("event-where", "新地方");
  await app.press("event-add");
  await app.waitUntil(() => !app.shows("making"));
  await app.press("nav-inbox");
  await app.waitFor("mail-5");
  await app.press("mail-5");
  await app.waitFor("settles-there-0");
  const other = await dinner({ width: 900 });
  await other.screenshot(".nsh/shots/settles-narrow.png");
  await other.press("settles-drop-0");
  await other.waitUntil(() => !other.shows("settles"));
  await other.press("undo");
  await other.waitFor("settles-0");
});

test("one for whole days keeps its days, its place and its button while its name is changed", async () => {
  const app = await dinner({}, "./test/settles.tsx");
  await app.waitUntil(() => app.shows("text:Summer school"));
  await app.press("settles-edit-0");
  await making(app);
  expect([app.value("event-words"), app.value("event-where")]).toEqual(["Summer school", "Berlin"]);
  await app.keyboard.press("enter");
  await app.wait(500);
  expect([app.shows("event-when"), app.shows("event-add")]).toEqual([true, true]);
  await app.type("event-words", " with Anna");
  await app.wait(500);
  expect([app.shows("event-when"), app.shows("event-add"), app.value("event-where")]).toEqual([true, true, "Berlin"]);
  expect([app.shows("making-from"), app.shows("making-to")]).toEqual([true, true]);
  await app.screenshot(".nsh/shots/settles-days.png");
  await app.press("event-add");
  await app.waitUntil(() => !app.shows("making"));
  await app.waitUntil(() => app.shows("text:Summer school with Anna"));
});
