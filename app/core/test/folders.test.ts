// The user's own folders, labels that learn, and what is older than this computer keeps.
import { expect, test } from "bun:test";
import { letter, office, until } from "./office";
import { FakeMail } from "./fake";

const DAY = 86_400_000;
const box = (m: FakeMail, name: string, flags = "\\HasNoChildren") => m.boxes.set(name, { flags, mails: [], next: 1, validity: 7 });

test("every folder of the server is there, is read when somebody looks, and mail moves in and out", async () => {
  const { engine, store, server } = await office("anthropic", (m) => {
    box(m, "Uni", "\\HasChildren"); box(m, "Uni/Thesis"); box(m, "Lists", "\\Noselect"); box(m, "Lists/Rust"); box(m, "&U,BTFw-");
    m.add("INBOX", letter(1)); m.add("Uni/Thesis", letter(2, { subject: "Chapter two" })); m.add("Uni", letter(3));
  }, []);
  await engine.folders({ account: "me@x.org" });
  const own = (await engine.state()).accounts[0].folders;
  expect(own.map((f) => [f.id, f.name, f.depth])).toContainEqual(["/Uni/Thesis", "Thesis", 1]);
  expect(own.map((f) => f.name)).toContain("Lists/Rust");
  expect(own.map((f) => f.name)).not.toContain("Lists");
  const at = (view: any) => engine.list({ view, account: "me@x.org", limit: 20 } as any).mails.map((m) => m.subject);
  expect(at("/Uni/Thesis")).toEqual([]);
  await engine.sync({ folders: ["/Uni/Thesis"], account: "me@x.org" });
  expect(at("/Uni/Thesis")).toEqual(["Chapter two"]);
  // What only lies in a folder of the user's own is no mail of the inbox, and no AI reads it.
  expect(at("inbox")).toEqual(["Mail 1"]);
  const id = store.find({ words: ["Mail 1"] })[0].id;
  engine.act({ ids: [id], action: "/Uni/Thesis" });
  expect(at("/Uni/Thesis").sort()).toEqual(["Chapter two", "Mail 1"]);
  await until(() => server.boxes.get("Uni/Thesis")!.mails.length === 2);
  engine.act({ ids: [id], action: "inbox" });
  await until(() => server.boxes.get("INBOX")!.mails.length === 1);
  expect(at("inbox")).toEqual(["Mail 1"]);
  // Gone from the server, gone here.
  server.boxes.delete("Uni/Thesis");
  await engine.folders({ account: "me@x.org" });
  expect((await engine.state()).accounts[0].folders.map((f) => f.id)).not.toContain("/Uni/Thesis");
});

test("scrolling on fetches older mail, a hundred at a time, and says when there is no more", async () => {
  const { engine, store } = await office("anthropic", (m) => { box(m, "Old"); m.add("INBOX", letter(1)); for (let i = 1; i <= 330; i++) m.add("Old", letter(1000 + i)); }, []);
  await engine.folders({ account: "me@x.org" });
  const count = () => store.find({ folders: ["/Old"], accounts: ["me@x.org"] }).length;
  await engine.sync({ folders: ["/Old"], account: "me@x.org" });
  expect(count()).toBe(100);
  expect(await engine.older({ folder: "/Old", account: "me@x.org" })).toEqual({ more: true });
  expect(count()).toBe(200);
  // Looking again does not forget how far back it reaches.
  await engine.sync({ folders: ["/Old"], account: "me@x.org" });
  expect(await engine.older({ folder: "/Old", account: "me@x.org" })).toEqual({ more: true });
  expect(await engine.older({ folder: "/Old", account: "me@x.org" })).toEqual({ more: false });
  expect(count()).toBe(330);
  expect(await engine.older({ folder: "/Old", account: "me@x.org" })).toEqual({ more: false });
});

test("a pinned label learns from what is put in and taken out one by one, not from a hundred at once", async () => {
  const { engine, store, server, asked, id } = await office("anthropic", (m) => { for (let i = 1; i <= 12; i++) m.add("INBOX", letter(i, { from: `P${i} <p${i}@example.org>` })); }, []);
  const { id: label } = engine.saveLabel({ name: "我在意的", color: "#ff9f0a", rule: "真人写给我的", pinned: true });
  engine.labelMail({ ids: [id("Mail 3")], label, on: true });
  engine.labelMail({ ids: [id("Mail 4")], label, on: false });
  engine.labelMail({ ids: [5, 6, 7, 8, 9, 10].map((n) => id(`Mail ${n}`)), label, on: true });
  expect(engine.list({ view: "inbox", limit: 1 }).pinned).toEqual({ [label]: 7 });
  server.add("INBOX", letter(50, { subject: "Fresh" }));
  await until(() => store.find({ words: ["Fresh"] })[0]?.digest);
  const q = asked.find((x) => x.user.includes('"subject":"Fresh"')).user as string;
  // The examples are strangers' words: they stand beside the mail, not among the instructions.
  expect(asked.some((x) => x.system.includes("p3@example.org"))).toBe(false);
  expect(q).toContain("p3@example.org");
  expect(q).toContain("p4@example.org");
  expect(q).not.toContain("p7@example.org");
  // Switched off, it goes by its rule alone.
  engine.saveLabel({ id: label, name: "我在意的", color: "#ff9f0a", rule: "真人写给我的", learns: false });
  expect(store.taught()[0].examples).toEqual([]);
  expect(store.labels()[0].pinned).toBe(true);
});

test("the agent moves mail into the user's folders and back, and finds what lies there", async () => {
  const o = await office("anthropic", (m) => { box(m, "Travel"); m.add("INBOX", letter(1, { subject: "Ticket" })); m.add("Travel", letter(2, { subject: "Hotel" })); }, [
    () => ({ calls: [["find_mail", { folder: "travel" }], ["find_mail", { folder: "nowhere" }], ["change_mail", { do: "move", folder: "Travel", title: "Move", mails: [1] }]] }),
    (r) => { expect(r[0].content).toContain("Hotel"); expect(r[0].content).toContain("folder Travel"); expect(r[1].content).toContain("The folders: inbox"); return { text: "ok" }; },
  ]);
  await o.engine.folders({ account: "me@x.org" });
  await o.say("把票放到旅行");
  const p = o.plan();
  expect(p.plan).toMatchObject({ do: "/Travel", name: "Travel" });
  o.engine.decide({ item: p.id, ids: p.plan.items.map((i) => i.id) });
  await o.rest();
  expect(o.store.mail(o.id("Ticket"))!.folder).toBe("/Travel");
  o.engine.undo({ item: p.id });
  expect(o.store.mail(o.id("Ticket"))!.folder).toBe("inbox");
});
