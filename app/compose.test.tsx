import { expect, open, test } from "nsh/test";

const app0 = async () => { const app = await open("./App.tsx", { width: 1180, height: 760, storage: { ui: "zh", demo: "1" } }); await app.waitFor("mail-2"); return app; };

test("replies to all, takes a completion with Tab, and sends", async () => {
  const app = await app0();
  await app.press("mail-2");
  await app.press("reply-all");
  await app.waitFor("composer");
  expect(app.value("subject")).toBe("Re: Group meeting moved to Thursday");
  expect(app.count("to-chip")).toBe(1);
  expect(app.count("cc-chip")).toBe(1);
  await app.type("composer", "谢谢");
  await app.waitFor("ghost");
  await app.keyboard.press("tab");
  await app.waitUntil(() => app.value("composer") === "谢谢告知，我会准时参加。");
  await app.press("send");
  await app.waitUntil(() => app.windowIds().length === 1);
  await app.press("nav-sent");
  await app.waitFor("text:Re: Group meeting moved to Thursday");
});

test("a new mail suggests people and checks what is missing", async () => {
  const app = await app0();
  await app.keyboard.press("mod+n");
  await app.waitFor("to");
  await app.press("send");
  await app.waitFor("compose-error");
  await app.type("to", "Hel");
  await app.waitFor("to-hint-0");
  await app.submit("to");
  await app.waitUntil(() => app.count("to-chip") === 1);
  await app.type("composer", "Hello");
  await app.press("send");
  await app.waitFor("compose-error");
  expect(app.windowIds().length).toBe(2);
  await app.press("send");
  await app.waitUntil(() => app.windowIds().length === 1);
});

test("keeps an unfinished mail as a draft", async () => {
  const app = await app0();
  await app.press("compose");
  await app.waitFor("to");
  await app.type("subject", "周末计划");
  await app.type("composer", "还没写完");
  await app.window("compose-1").pressClose();
  await app.waitUntil(() => app.windowIds().length === 1);
  await app.press("nav-drafts");
  await app.waitFor("draft-1");
  await app.press("draft-1");
  await app.waitUntil(() => app.value("composer") === "还没写完");
  expect(app.value("subject")).toBe("周末计划");
});

test("drafts from a few words, keeps the user's text on undo, and asks about gaps", async () => {
  const app = await app0();
  await app.press("mail-5");
  await app.press("reply");
  await app.waitFor("composer");
  await app.type("composer", "第一句。第二句。第三句。第四句。");
  await app.press("draft");
  await app.waitFor("wish");
  await app.type("wish", "答应他，六点到");
  await app.submit("wish");
  await app.waitUntil(() => !["", "第一句。第二句。第三句。第四句。"].includes(app.value("composer") ?? ""));
  await app.waitFor("how-shorter");
  await app.window("compose-1").screenshot(".nsh/shots/draft.png");
  await app.keyboard.press("mod+z");
  await app.waitUntil(() => app.value("composer") === "第一句。第二句。第三句。第四句。");
  await app.type("composer", "周六见 [填: 时间]");
  await app.press("send");
  await app.waitFor("compose-error");
  expect(app.texts().some((x) => x.includes("[填: 时间]"))).toBe(true);
  expect(app.windowIds().length).toBe(2);
  await app.press("send");
  await app.waitUntil(() => app.windowIds().length === 1);
});

test("signatures: written by hand, designed after a few questions, and chosen for one mail", async () => {
  const app = await app0();
  await app.keyboard.press("mod+,");
  await app.waitFor("tab-accounts");
  await app.press("tab-accounts");
  await app.press("signature-me@gmail.example");
  await app.waitFor("designer");
  // Written by hand, it stands under the mail of that mailbox from now on.
  await app.press("signature-new");
  await app.waitFor("signature-text");
  await app.type("signature-text", "Lin  ·  物理系");
  await app.waitFor("signature");
  expect(app.shows("designer")).toBe(false);
  // The AI asks, shows several, and the one chosen joins the list.
  await app.press("signature-help");
  await app.waitFor("signature-wish");
  await app.wait(600);
  await app.press("signature-design");
  await app.waitFor("design-2");
  await app.wait(200);
  await app.window("signatures").screenshot(".nsh/shots/signature-designs.png");
  await app.press("choose-2");
  await app.waitFor("pick-2");
  await app.waitUntil(() => !app.shows("designer"));
  await app.wait(300);
  await app.window("signatures").screenshot(".nsh/shots/signature-edit.png");
  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.windowIds().includes("signatures"));
  await app.press("mail-2");
  await app.press("reply");
  await app.waitFor("signature");
  expect(app.texts().some((x) => x.startsWith("━━━"))).toBe(true);
  await app.window("compose-1").screenshot(".nsh/shots/signature.png");
  await app.press("unsign");
  await app.waitUntil(() => !app.shows("signature"));
  await app.press("sign");
});

test("the AI asks what it cannot know, and every question may be passed over", async () => {
  const app = await app0();
  await app.keyboard.press("mod+,");
  await app.waitFor("tab-accounts");
  await app.press("tab-accounts");
  await app.press("signature-me@gmail.example");
  await app.waitFor("signature-wish");
  await app.press("signature-design");
  await app.waitFor("question-2");
  await app.type("answer-0", "霍普金斯大学");
  await app.press("text:研究生");
  await app.window("signatures").screenshot(".nsh/shots/signature-questions.png");
  await app.press("signature-answer");
  await app.waitFor("design-3");
  await app.press("more-designs");
  await app.wait(500);
  await app.press("choose-0");
  await app.waitFor("signature-text");
  expect(app.value("signature-text")).toContain("霍普金斯大学");
});

test("a draft for a mail that was changed meanwhile waits, and a closed window takes none", async () => {
  const app = await app0();
  await app.press("compose");
  await app.waitFor("to");
  await app.type("composer", "一。二。三。四。");
  await app.press("draft");
  await app.waitFor("wish");
  await app.type("wish", "短一点");
  await app.submit("wish");
  await app.press("from-me@qq.example");
  await app.waitFor("use-draft");
  expect(app.value("composer")).toBe("一。二。三。四。");
  await app.press("use-draft");
  await app.waitUntil(() => app.value("composer") === "一。二。三。");
  // Closed while the AI is still at it: the draft is kept as it was.
  await app.type("composer", "五。六。七。八。");
  await app.press("how-shorter");
  await app.window("compose-1").pressClose();
  await app.waitUntil(() => app.windowIds().length === 1);
  await app.wait(700);
  await app.press("nav-drafts");
  await app.waitFor("draft-1");
  expect(app.count("draft-list")).toBe(1);
  await app.press("draft-1");
  await app.waitUntil(() => app.value("composer") === "五。六。七。八。一。二。三。");
});

test("what is missing in the subject is asked about too, and again when the mail was changed since", async () => {
  const app = await app0();
  await app.press("mail-5");
  await app.press("reply");
  await app.waitFor("composer");
  await app.type("composer", "周六见");
  await app.type("subject", "Meeting on [fill in: date]");
  await app.press("send");
  await app.waitFor("compose-error");
  await app.type("composer", "周日见");
  await app.press("send");
  await app.wait(300);
  expect(app.windowIds().length).toBe(2);
  await app.press("send");
  await app.waitUntil(() => app.windowIds().length === 1);
});

test("nothing gets into a mail that is on its way, and closing the window leaves no draft of it", async () => {
  const app = await app0();
  for (const close of [false, true]) {
    await app.press("mail-2");
    await app.press("reply");
    await app.waitFor("composer");
    await app.type("composer", "就这一句");
    await app.press("send");
    if (close) await app.window(app.windowIds().at(-1)!).pressClose();
    else await app.type("subject", "Something else").catch(() => {});
    await app.waitUntil(() => app.windowIds().length === 1);
  }
  await app.wait(700);
  await app.press("nav-drafts");
  await app.wait(300);
  expect(app.shows("draft-1") || app.shows("draft-2")).toBe(false);
  await app.press("nav-sent");
  await app.waitFor("text:Re: Group meeting moved to Thursday");
  expect(app.shows("text:Something else")).toBe(false);
});

test("somebody typed but not yet taken in gets the mail too", async () => {
  const app = await app0();
  await app.press("mail-2");
  await app.press("reply");
  await app.waitFor("composer");
  await app.type("to", "second@example.org");
  await app.type("composer", "你好");
  await app.press("send");
  await app.waitUntil(() => app.windowIds().length === 1);
  await app.press("nav-sent");
  await app.waitFor("text:Re: Group meeting moved to Thursday");
  await app.press("text:Re: Group meeting moved to Thursday");
  await app.waitUntil(() => app.texts().some((x) => x.includes("second")));
});

test("an address typed over an old suggestion is the one that counts", async () => {
  const app = await app0();
  await app.keyboard.press("mod+n");
  await app.waitFor("to");
  await app.type("to", "Hel");
  await app.waitFor("to-hint-0");
  await app.type("to", "Bob <bob@example.org>");
  await app.submit("to");
  await app.waitUntil(() => app.count("to-chip") === 1);
  expect(app.texts().some((x) => x.includes("bob@example.org"))).toBe(true);
});

test("a signature pasted in one piece keeps its lines when it is opened again", async () => {
  const app = await app0();
  await app.keyboard.press("mod+,");
  await app.waitFor("tab-accounts");
  await app.press("tab-accounts");
  await app.press("signature-me@gmail.example");
  await app.waitFor("designer");
  await app.press("signature-new");
  await app.waitFor("signature-text");
  const text = "Best regards,\n\n----------------\nMia Muster\nStudent, Physics";
  await app.paste("signature-text", { text, html: `<pre><code>${text}</code></pre>` });
  await app.wait(900);
  // To another one and back.
  await app.press("signature-new");
  await app.waitUntil(() => !app.value("signature-text"));
  await app.press("pick-1");
  await app.waitUntil(() => app.value("signature-text") === text);
});

test("what is being written can be copied and cut, with the keys and with a right click", async () => {
  // The clipboard of a test window is its own, not the one of this computer.
  const app = await app0();
  await app.press("mail-2");
  await app.press("reply-all");
  await app.waitFor("composer");
  await app.type("composer", "One two");
  await app.wait(300);
  await app.keyboard.press("mod+a");
  await app.keyboard.press("mod+c");
  await app.waitUntil(() => app.clipboard() === "One two");
  await app.type("composer", "Three four");
  await app.wait(300);
  await app.keyboard.press("mod+a");
  await app.rightClick("composer");
  await app.chooseMenuItem("拷贝");
  await app.waitUntil(() => app.clipboard() === "Three four");
  expect(app.value("composer")).toBe("Three four");
  await app.rightClick("composer");
  await app.chooseMenuItem("剪切");
  await app.waitUntil(() => !app.value("composer"));
  await app.rightClick("composer");
  await app.chooseMenuItem("粘贴");
  await app.waitUntil(() => app.value("composer") === "Three four");
});
