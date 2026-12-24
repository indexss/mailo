import { expect, open, test } from "nsh/test";

const app0 = async (o: object = {}) => { const app = await open("./App.tsx", { width: 1180, height: 760, storage: { ui: "zh", demo: "1" }, ...o }); await app.waitFor("mail-1"); return app; };

test("a label has any color, and its own look-back for each mailbox", async () => {
  const app = await app0({ colorScheme: "dark" });
  await app.press("add-label");
  await app.waitFor("label-name");
  const w = app.window("label-new");
  await app.type("label-name", "快递");
  await app.type("label-rule", "快递和发货通知");
  await app.press("color-#ff2d92");
  await app.press("color-custom");
  await app.wait(400);
  await w.screenshot(".nsh/shots/label-color.png");
  const fields = app.count("text:封");
  expect(fields).toBe(2);
  await app.press("label-save");
  await app.waitFor("label-4");
  await app.rightClick("label-4");
  expect(app.menu()!.map((m: any) => m.label)).toContain("追溯过去的邮件…");
  await app.closeMenu();
});

test("rules are kept apart for the three pages", async () => {
  const app = await app0();
  await app.press("nav-todos");
  await app.press("rules-todos");
  await app.waitFor("rules");
  await app.type("rules", "快递都算待办");
  await app.press("rules-save");
  await app.wait(300);
  await app.window("settings").screenshot(".nsh/shots/rules-todos.png");
  await app.press("desk-briefing");
  await app.wait(200);
  expect(app.value("rules")).not.toContain("快递都算待办");
  await app.window("settings").screenshot(".nsh/shots/rules-briefing.png");
  await app.press("desk-todos");
  await app.wait(200);
  expect(app.value("rules")).toContain("快递都算待办");
});

test("an account changes its color everywhere", async () => {
  const app = await app0();
  await app.keyboard.press("mod+,");
  await app.waitFor("tab-accounts");
  await app.press("tab-accounts");
  await app.press("label:选颜色… >> nth=0");
  await app.waitFor("account-color");
  await app.press("color-#ff453a");
  await app.waitUntil(() => app.viewStyle("dot-2")!.backgroundColor === "#ff453aff");
  // Read mail has no dot.
  expect(app.shows("dot-1")).toBe(false);
  await app.window("settings").screenshot(".nsh/shots/account-color.png");
});

test("a mailbox goes by the name the user gives it", async () => {
  const app = await app0();
  const named = (name: string) => app.texts().filter((x) => x === name).length;
  // In order, and with the name beside the time of each mail.
  expect(app.layout("account-me@gmail.example")!.y).toBeLessThan(app.layout("account-me@qq.example")!.y);
  expect(app.shows("box-of-1")).toBe(true);
  const mails = named("Gmail");
  expect(mails).toBeGreaterThan(3);
  await app.press("account-me@gmail.example");
  await app.waitUntil(() => !app.shows("box-of-1"));
  await app.press("nav-inbox");
  await app.waitFor("box-of-1");
  await app.keyboard.press("mod+,");
  await app.waitFor("tab-accounts");
  await app.press("tab-accounts");
  await app.type("name-me@gmail.example", "学校");
  await app.wait(200);
  await app.window("settings").screenshot(".nsh/shots/account-name.png");
  expect(JSON.parse(app.storage().names)).toEqual({ "me@gmail.example": "学校" });
  expect(named("学校")).toBe(mails);
  // Only the button for adding an account still says Gmail.
  expect(named("Gmail")).toBe(1);
  await app.clear("name-me@gmail.example");
  await app.waitUntil(() => named("学校") === 0);
});

test("how fast a mailbox gets its mail can be read to the end in a narrow window", async () => {
  for (const ui of ["zh", "en"]) {
    const app = await open("./core/test/accounts.tsx", { width: 600, height: 200, storage: { ui, demo: "1" }, colorScheme: "light" });
    await app.waitFor("remove-me@qq.example");
    const lines = () => ["1.2", "45.0"].map((s) => app.texts().find((x) => x.includes(s))!);
    await app.waitUntil(() => lines().every((x) => x && app.count(`text:${x}`) === 2));
    await app.wait(300);
    // The settings come first, then the same line with all the room it wants. One that is cut has less room than its words take, over all its rows.
    const cut = () => lines().filter((x, i) => {
      const here = app.layout(`text:${x} >> nth=0`), whole = app.layout(`whole-${i}`)!;
      return !here || Math.round(here.height / whole.height) * here.width < whole.width - 1;
    });
    await app.window("settings").screenshot(`.nsh/shots/account-lines-${ui}.png`);
    expect(cut()).toEqual([]);
    // Nor while it asks whether to remove one, when there are more buttons.
    await app.press("remove-me@qq.example");
    await app.waitFor("remove-sure");
    await app.wait(200);
    await app.window("settings").screenshot(`.nsh/shots/account-lines-sure-${ui}.png`);
    expect(cut()).toEqual([]);
  }
});

test("the buttons of a mailbox stay on its card in a narrow window, also while it asks", async () => {
  for (const ui of ["zh", "en"]) {
    const app = await open("./core/test/accounts.tsx", { width: 600, height: 200, storage: { ui, demo: "1" }, colorScheme: "light" });
    await app.waitFor("remove-me@qq.example");
    await app.wait(300);
    // The window is 520 wide, with 24 beside the card and 14 inside it.
    const inside = (id: string) => { const b = app.layout(id)!; expect(b.x + b.width).toBeLessThan(520 - 24 - 14 + 1); };
    for (const id of ["signature-me@qq.example", "remove-me@qq.example"]) inside(id);
    await app.press("remove-me@qq.example");
    await app.waitFor("remove-sure");
    await app.wait(200);
    for (const id of ["remove-cancel", "remove-sure", "remove-me@gmail.example"]) inside(id);
    // Only the answers are left for this one, and the other keeps what it had.
    expect(app.shows("signature-me@qq.example")).toBe(false);
    expect(app.shows("signature-me@gmail.example")).toBe(true);
    await app.press("remove-cancel");
    await app.waitFor("signature-me@qq.example");
    expect(app.shows("remove-sure")).toBe(false);
  }
});

test("notifications can be turned off, and the settings say when the system shows none", async () => {
  const app = await app0();
  await app.keyboard.press("mod+,");
  await app.waitFor("notify-true");
  await app.wait(200);
  await app.window("settings").screenshot(".nsh/shots/notify.png");
  await app.press("notify-false");
  await app.waitUntil(() => app.storage().notify === "off");
  await app.press("notify-true");
  await app.waitUntil(() => app.storage().notify === "on");
});

test("a label on top of the inbox, and every folder of an account", async () => {
  const app = await app0();
  await app.press("add-label");
  await app.waitFor("label-name");
  await app.type("label-name", "我在意的");
  await app.type("label-rule", "导师和家人的信");
  await app.press("label-pinned-true");
  await app.press("label-save");
  await app.waitFor("part-4");
  await app.press("part-4");
  await app.waitUntil(() => !app.shows("mail-4"));
  await app.press("part-all");
  await app.waitFor("mail-4");
  await app.press("unfold-me@gmail.example");
  await app.waitFor("folder-me@gmail.example-/Uni");
  await app.waitFor("folder-me@gmail.example-/Uni/Thesis");
  await app.wait(300);
  await app.screenshot(".nsh/shots/folders.png");
  await app.press("folder-me@gmail.example-/Uni");
  await app.waitUntil(() => !app.shows("mail-4"));
  await app.press("folder-me@gmail.example-sent");
  await app.waitUntil(() => app.texts().some((x) => x.includes("已发送")));
});

test("mail dragged onto a label goes under it, onto a folder moves there, and comes back", async () => {
  const app = await app0({ height: 1000 });
  await app.press("unfold-me@gmail.example");
  await app.waitFor("folder-me@gmail.example-/Uni");
  await app.wait(300);
  const to = async (mail: string, target: string) => { await app.scroll(target, 0); if (app.layout(target)!.clipped) await app.scroll("add-label", 260); await app.wait(400); expect(app.layout(target)!.clipped).toBe(false); await app.drag(mail, target); };
  await to("mail-4", "label-2");
  await app.waitUntil(() => app.texts().some((x) => x.startsWith("已把 1 封放进「账单」")));
  await to("mail-4", "folder-me@gmail.example-/Uni");
  await app.waitUntil(() => !app.shows("mail-4"));
  expect(app.texts().some((x) => x.includes("移到「Uni」"))).toBe(true);
  await app.press("undo");
  await app.waitFor("mail-4");
  // A folder of another account does not take it.
  await app.press("unfold-me@qq.example");
  await app.waitFor("folder-me@qq.example-trash");
  await app.wait(300);
  await to("mail-4", "folder-me@qq.example-trash");
  await app.wait(400);
  expect(app.shows("mail-4")).toBe(true);
});

test("calendar reminders allow multiple times independently of new mail", async () => {
  const app = await app0();
  await app.keyboard.press("mod+,");
  await app.waitFor("default-timed-15");
  await app.press("notify-false");
  await app.press("default-timed-30");
  await app.press("default-days-0");
  await app.waitUntil(() => !!app.storage().demoReminders && JSON.parse(app.storage().demoReminders!).all.days?.includes(0));
  expect(JSON.parse(app.storage().demoReminders!).all).toEqual({ timed: [15, 30], days: [0] });
  expect(app.storage().notify).toBe("off");
  await app.window("settings").screenshot(".nsh/shots/reminder-settings.png");
  await app.press("default-timed--1");
  await app.waitUntil(() => !JSON.parse(app.storage().demoReminders!).all.timed.length);
});
