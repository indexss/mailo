import { expect, open, test } from "nsh/test";

// `nsh test speed.test.tsx --target macos --release --fps -v` logs the frame times once a second.
const large = async () => { const app = await open("./App.tsx", { width: 1180, height: 760, storage: { ui: "zh", demo: "834" } }); await app.waitFor("mail-1", { timeout: 20000 }); return app; };

test("scrolls 10,000 mails", async () => {
  const app = await large();
  expect(app.shows("text:10,008 封邮件")).toBe(true);
  for (let i = 0; i < 10; i++) await app.scroll("mail-list", i % 5 === 4 ? -2400 : 1500);
});

test("opens mails with the arrow keys", async () => {
  const app = await large();
  await app.press("mail-1");
  // What a key press costs in the test itself: this key does nothing.
  const idle = Date.now();
  for (let i = 0; i < 5; i++) await app.keyboard.press("f5");
  console.log(`a key that does nothing: ${(Date.now() - idle) / 5} ms`);
  for (let i = 0; i < 12; i++) {
    const start = Date.now();
    await app.keyboard.press("down");
    console.log(`mail ${i + 1} opened in ${Date.now() - start} ms`);
  }
});
