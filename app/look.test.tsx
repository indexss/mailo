import { open, test } from "nsh/test";

// Pictures for a person to look at: `nsh test look.test.tsx --target macos`.
for (const colorScheme of ["light", "dark"] as const) {
  test(`looks: ${colorScheme}`, async () => {
    const app = await open("./App.tsx", { width: 1180, height: 760, storage: { ui: "zh", demo: "1" }, colorScheme });
    const shot = (name: string) => app.screenshot(`.nsh/shots/${colorScheme}-${name}.png`);
    await app.waitFor("mail-1");
    await app.press("mail-1");
    await app.wait(500);
    await shot("inbox");
    await app.press("mail-4");
    await app.wait(600);
    await shot("html-mail");
    for (const page of ["triage", "briefing", "todos"]) { await app.press(`nav-${page}`); await app.wait(350); await shot(page); }
    await app.press("nav-triage");
    await app.wait(200);
    await app.scroll("page-triage", 900);
    await app.wait(300);
    await shot("triage-end");
  });
}
test("looks: writing", async () => {
  const app = await open("./App.tsx", { width: 1180, height: 760, storage: { ui: "zh", demo: "1" }, colorScheme: "light" });
  await app.waitFor("mail-2");
  await app.press("mail-2");
  await app.wait(300);
  await app.press("reply-all");
  await app.wait(700);
  await app.type("composer", "谢谢");
  await app.waitFor("ghost");
  await app.window("compose-1").screenshot(".nsh/shots/compose.png");
});
test("looks: settings", async () => {
  const app = await open("./App.tsx", { width: 1180, height: 760, storage: { ui: "zh", demo: "1" }, colorScheme: "light" });
  await app.waitFor("mail-2");
  await app.keyboard.press("mod+,");
  await app.waitFor("tab-ai");
  for (const tab of ["general", "accounts", "ai", "rules", "memory"]) { await app.press(`tab-${tab}`); await app.wait(250); await app.window("settings").screenshot(`.nsh/shots/settings-${tab}.png`); }
});
test("looks: label", async () => {
  const app = await open("./App.tsx", { width: 1180, height: 760, storage: { ui: "zh", demo: "1" }, colorScheme: "light" });
  await app.waitFor("add-label");
  await app.press("add-label");
  await app.waitFor("label-name");
  await app.wait(300);
  await app.window("label-new").screenshot(".nsh/shots/label.png");
});
