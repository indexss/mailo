// The user's signatures: kept, chosen, drawn with characters, designed by the AI.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { parse } from "../mime";
import { signed, tidy } from "../signature";
import { Store } from "../store";
import { temporary } from "./fake";
import { letter, office, until } from "./office";

const mail = { account: "me@x.org", to: [{ name: "", email: "p1@example.org" }], cc: [], bcc: [], subject: "Hi", html: "<p>Yes</p>", text: "Yes", quote: false, files: [], source: null } as any;
const one = (name: string, ...lines: string[]) => ({ name, lines, look: "plain" as const, color: "#3b6ea5" });

test("several are kept; a mail takes the one of its mailbox, another one, or none", async () => {
  const { engine, store, server } = await office("anthropic", (m) => m.add("INBOX", letter(1)), []);
  const a = engine.saveSignature({ signature: one("School", "Me", "X University"), use: ["me@x.org"] }), b = engine.saveSignature({ signature: one("Private", "Me, at home") });
  expect([a.id, b.id]).toEqual([1, 2]);
  await engine.send(mail);
  await engine.send({ ...mail, sign: 2 });
  await engine.send({ ...mail, sign: 9 });
  await engine.send({ ...mail, sign: 2, unsigned: true });
  await until(() => server.sent.length === 4);
  const texts = server.sent.map((s) => parse(Buffer.from(s.raw, "latin1")).text);
  expect(texts.map((x) => [/X University/.test(x), /at home/.test(x)])).toEqual([[true, false], [false, true], [true, false], [false, false]]);
  engine.saveSignature({ signature: { ...a, lines: ["Me", "Y University"] } });
  expect(store.signatures.map((s) => s.lines[1])).toEqual(["Y University", undefined]);
  // A number is never given twice, and a mailbox whose signature goes has none.
  engine.deleteSignature({ id: 2 });
  engine.deleteSignature({ id: 1 });
  expect((await engine.state()).accounts[0].signature).toBeUndefined();
  expect(engine.saveSignature({ signature: one("New", "N") }).id).toBe(3);
  engine.useSignature({ email: "me@x.org", id: 7 });
  expect((await engine.state()).accounts[0].signature).toBeUndefined();
  engine.useSignature({ email: "me@x.org", id: 3 });
  expect((await engine.state()).accounts[0].signature).toBe(3);
});

test("a design made of characters keeps its blanks, weights are kept, and nothing gets through as HTML", () => {
  const s = { id: 1, ...one("C", "━━━━", "  Me   ·  Lab", "", "me@b.org"), look: "mono" as const };
  const out = signed(s);
  expect(out.text).toBe("-- \n━━━━\n  Me   ·  Lab\n\nme@b.org");
  expect(out.html).toContain("&nbsp; Me&nbsp;&nbsp; ·&nbsp; Lab");
  expect(out.html).toContain("Menlo");
  expect(out.html).toContain('<div style="color:#3b6ea5">━━━━</div>');
  const rich = tidy({ ...one("R", "ignored"), rich: [[], [{ text: "Me ", bold: true }, { text: "<img src=x>", italic: true }, { text: "\u202e  " }], [{ text: "a\tb" }], []], look: "neon" as any, color: "red" });
  expect(rich).toEqual({ name: "R", lines: ["Me <img src=x>", "a    b"], rich: [[{ text: "Me ", bold: true }, { text: "<img src=x>", italic: true }], [{ text: "a    b" }]], look: "plain", color: "#5b6470" });
  expect(signed({ id: 1, ...rich }).html).toContain("<i>&lt;img src=x&gt;</i>");
});

test("breaks inside one piece begin lines, with the weight they had", () => {
  const s = tidy({ ...one("A", "ignored"), rich: [[{ text: "Me\n\nX ", bold: true }, { text: "University\r\n-----" }]] });
  expect(s.lines).toEqual(["Me", "", "X University", "-----"]);
  expect(s.rich).toEqual([[{ text: "Me", bold: true }], [], [{ text: "X ", bold: true }, { text: "University" }], [{ text: "-----" }]]);
  expect(tidy(one("B", "Me\nX University")).lines).toEqual(["Me", "X University"]);
});

test("the AI asks first, then gives several; the looks are mailo's own", async () => {
  const asked: any[] = [];
  const { engine } = await office("openai", (m) => m.add("INBOX", letter(1)), [], (q) => {
    if (q.system.includes("Before you design any")) return { questions: [{ ask: "哪个学校？", options: [] }, { ask: "身份？", options: ["学生", "老师"] }, { ask: "", options: ["x"] }] };
    if (!q.system.includes("You design signatures")) return null;
    asked.push(JSON.parse(q.user));
    return { signatures: [{ name: "正式", look: "formal", color: "#1F3A5F", lines: [[{ text: "Me", bold: true, italic: false }], [{ text: "X University", bold: false, italic: false }]] }, { name: "?", look: "neon", color: "red", lines: [[{ text: "Me", bold: false, italic: true }]] }, { name: "空", look: "mono", color: "#000000", lines: [[{ text: "━━━", bold: false, italic: false }]] }] };
  });
  expect(await engine.askSignature({ email: "me@x.org", wish: "" })).toEqual([{ ask: "哪个学校？", options: [] }, { ask: "身份？", options: ["学生", "老师"] }]);
  const r = await engine.designSignatures({ email: "me@x.org", wish: "", answers: [{ ask: "哪个学校？", answer: "X University" }], seen: [["Old"]] });
  expect(r).toEqual([{ name: "正式", look: "formal", color: "#1f3a5f", lines: ["Me", "X University"], rich: [[{ text: "Me", bold: true }], [{ text: "X University" }]] }, { name: "?", look: "plain", color: "#5b6470", lines: ["Me"], rich: [[{ text: "Me", italic: true }]] }]);
  expect(asked[0]).toMatchObject({ answers: [{ answer: "X University" }], address: "me@x.org", seen: [["Old"]] });
});

test("what was one signature for each mailbox becomes a list, and the model its successor", () => {
  const file = join(temporary, "old-signature.sqlite");
  new Store(file).db.close();
  const db = new Database(file);
  db.exec("PRAGMA user_version = 7");
  const add = (email: string, more: object) => db.query("INSERT INTO accounts VALUES (?, ?)").run(email, JSON.stringify({ email, name: "Me", kind: "imap", imap: {}, smtp: {}, ...more }));
  add("a@x.org", { signature: { lines: ["A", "Lab"], look: "bar", color: "#3b6ea5" } });
  add("b@x.org", {});
  add("c@x.org", { signature: { lines: ["C"], look: "plain", color: "#000000" } });
  db.query("INSERT INTO settings VALUES ('ai', ?)").run(JSON.stringify({ kind: "anthropic", baseUrl: "https://api.anthropic.com", model: "claude-sonnet-5" }));
  db.close();
  for (let i = 0; i < 2; i++) {
    const s = new Store(file);
    expect(s.signatures).toEqual([{ id: 1, name: "A", lines: ["A", "Lab"], look: "bar", color: "#3b6ea5" }, { id: 2, name: "C", lines: ["C"], look: "plain", color: "#000000" }]);
    expect(s.accounts().map((a) => a.signature)).toEqual([1, undefined, 2]);
    expect(s.ai.model).toBe("claude-sonnet-5-6");
    s.db.close();
  }
});
