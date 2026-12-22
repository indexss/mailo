import { FakeMail } from "./fake";
import { letter, office } from "./office";
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Engine } from "../engine";
import { memory } from "../secrets";
import { Store } from "../store";

test("drafts go together, and their attachments once nothing can bring them back", async () => {
  const outbox = mkdtempSync(join(tmpdir(), "mailo-drafts-"));
  const store = new Store(":memory:"), engine = new Engine(store, memory(), () => {}, { outbox, release: 40 });
  const draft = (subject: string, file: string) => {
    writeFileSync(join(outbox, file), "x");
    return { account: "a@x.org", to: [], cc: [], bcc: [], subject, html: "", text: "", quote: false, files: [{ path: `outbox/${file}`, name: file, type: "text/plain", size: 1 }] };
  };
  const ids = ["one", "two", "three"].map((n) => engine.saveDraft(draft(n, `${n}.part`)).id);
  const back = engine.drafts().find((d) => d.subject === "two")!;
  engine.deleteDrafts({ ids: ids.slice(0, 2) });
  expect(engine.drafts().map((d) => d.subject)).toEqual(["three"]);
  // Taken back at once: its file has to be there still, and to stay.
  engine.saveDraft({ ...back, id: undefined });
  await Bun.sleep(120);
  expect(["one", "two", "three"].map((n) => existsSync(join(outbox, `${n}.part`)))).toEqual([false, true, true]);
});

test("a draft changed in two windows is kept in both versions, and nobody's own saving counts as another's", () => {
  const store = new Store(":memory:");
  const d = (text: string, o: object = {}) => ({ account: "a@x.org", to: [], cc: [], bcc: [], subject: "", html: text, text, quote: false, files: [], ...o });
  const first = store.saveDraft(d("one", { by: "A" }));
  const a = store.saveDraft(d("one by A", { id: first.id, updated: first.updated, by: "A" }));
  expect(a).toMatchObject({ id: first.id, apart: false });
  // A's answer got lost: it saves again from the version it knows.
  expect(store.saveDraft(d("two by A", { id: first.id, updated: first.updated, by: "A" }))).toMatchObject({ id: first.id, apart: false });
  const b = store.saveDraft(d("one by B", { id: first.id, updated: first.updated, by: "B" }));
  expect(b.apart).toBe(true);
  expect(store.drafts().map((x) => x.text).sort()).toEqual(["one by B", "two by A"]);
});

test("one draft goes out once, also when two windows send it or the answer got lost", async () => {
  const { engine, server } = await office("anthropic", (m) => { m.add("INBOX", letter(1)); }, [], undefined, { server: new FakeMail("me@x.org", "pw", { keepsSent: true }) });
  const file = { path: "outbox/none.part", name: "a.txt", type: "text/plain", size: 0 };
  const mail = { account: "me@x.org", to: [{ name: "", email: "a@b.org" }], cc: [], bcc: [], subject: "s", html: "<p>hi</p>", text: "hi", quote: false, files: [], attempt: "x" };
  const { id } = engine.saveDraft(mail);
  await Promise.all([engine.send({ ...mail, id }), engine.send({ ...mail, id })]);
  await engine.send({ ...mail, id });
  expect(server.sent).toHaveLength(1);
  // Another version of it is not taken for it, and says so.
  expect(await engine.send({ ...mail, text: "ho", files: [file] }).catch((e) => e.kind)).toBe("gone");
  expect(server.sent).toHaveLength(1);
  expect(await engine.send({ ...mail, to: [], bcc: mail.to }).catch((e) => e.kind)).toBe("gone");
  // Two different ones at the same time are both remembered.
  await Promise.all(["y", "z"].map((attempt) => engine.send({ ...mail, text: attempt, attempt })));
  await Promise.all(["y", "z"].map((attempt) => engine.send({ ...mail, text: attempt, attempt })));
  expect(server.sent).toHaveLength(3);
  // What another window saved while this one was being sent is not thrown away with it.
  const mine = engine.saveDraft({ ...mail, attempt: "w", by: "A" }), theirs = engine.saveDraft({ ...mail, text: "newer", attempt: "w", by: "B", id: mine.id, updated: mine.updated });
  await engine.send({ ...mail, attempt: "w", by: "A", id: mine.id, updated: mine.updated });
  expect(engine.drafts().map((d) => [d.id, d.text])).toEqual([[theirs.id, "newer"]]);
  // Also when this window did not hear yet which version its own was.
  await engine.send({ ...mail, text: "v", attempt: "v", by: "A", id: theirs.id });
  expect(engine.drafts().map((d) => d.text)).toEqual(["newer"]);
  expect(await engine.send({ ...mail, to: [{ name: "Bob", email: "a@b.org" }] }).catch((e) => e.kind)).toBe("gone");
  // The assistant's drafts have a mark of their own too, the same for every window.
  const { attempt, ...plain } = mail, made = engine.saveDraft(plain);
  expect(engine.drafts().find((d) => d.id === made.id)!.attempt).toBe(`draft-${made.id}`);
});
