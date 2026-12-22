import { expect, open, test } from "nsh/test";

// Held keys reach a press only without a real window: `nsh test test/pick.test.tsx`.
test("several mails are picked together, with the command key and with shift", async () => {
  const app = await open("./pick.tsx", { width: 340, height: 700, storage: { ui: "zh" } });
  await app.waitFor("mail-1");
  const on = () => [1, 2, 3, 4, 5, 6].filter((i) => app.viewStyle(`mail-${i}`)!.backgroundColor).join();
  const lines = () => [1, 2, 3, 4, 5, 6].filter((i) => app.viewStyle(`line-${i}`)!.backgroundColor).join();
  const held = async (key: string, id: string) => { await app.keyboard.down(key); await app.press(id); await app.keyboard.up(key); };
  await app.press("mail-2");
  expect(on()).toBe("2");
  // Neither the line below nor the one above the selected mail, and none at the end.
  expect(lines()).toBe("3,4,5");
  await held("mod", "mail-4");
  await held("mod", "mail-5");
  expect(on()).toBe("2,4,5");
  expect(app.shows("text:选中 3 封")).toBe(true);
  await held("mod", "mail-4");
  expect(on()).toBe("2,5");
  await app.press("mail-3");
  expect(on()).toBe("3");
  await held("shift", "mail-6");
  expect(on()).toBe("3,4,5,6");
  await held("shift", "mail-1");
  expect(on()).toBe("1,2,3");
  await app.keyboard.press("down");
  expect(on()).toBe("4");
  // From where the arrow keys have come to, not from the last press.
  await held("shift", "mail-6");
  expect(on()).toBe("4,5,6");
  await app.keyboard.press("escape");
  expect(on()).toBe("4");
  await app.keyboard.press("mod+a");
  expect(on()).toBe("1,2,3,4,5,6");
});
