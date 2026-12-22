import { expect, open, test } from "nsh/test";

// Without the sample mailbox, in a data folder of the test's own.
test("starts with signing in, and says what is wrong with an address it cannot reach", async () => {
  const app = await open("./App.tsx", { width: 1180, height: 760, storage: { ui: "zh" } });
  await app.waitFor("account-email");
  await app.screenshot(".nsh/shots/welcome.png");
  // Microsoft asks for the password itself, in the browser.
  await app.press("provider-outlook");
  await app.waitFor("sign-in");
  expect(app.shows("account-password")).toBe(false);
  expect(app.shows("account-email")).toBe(false);
  expect(app.shows("account-name")).toBe(true);
  await app.screenshot(".nsh/shots/outlook.png");
  await app.press("provider-other");
  await app.type("account-email", "me@localhost.test");
  await app.type("account-password", "not a password");
  await app.type("account-imap", "localhost:9");
  await app.type("account-smtp", "localhost:9");
  await app.press("sign-in");
  await app.waitFor("problem");
  expect(app.shows("sign-in")).toBe(true);
  await app.press("see-samples");
  await app.waitFor("mail-1");
});
