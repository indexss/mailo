// Events that an ordinary mail settles: found with the summary, offered beside the mail, put nowhere without a press.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { digest, settled } from "../ai";
import { Engine } from "../engine";
import { parse } from "../mime";
import { memory } from "../secrets";
import { Store } from "../store";
import { ca, FakeMail, fakeAi } from "./fake";
import { letter, office, type Step, until } from "./office";

const HOUR = 3_600_000, DAY = 24 * HOUR, NY = "America/New_York";
const day = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const said = (o: object = {}) => ({ title: "和 Helen 讨论论文", first_day: day(9), last_day: day(9), from: "15:00", to: "16:00", from_zone: "", to_zone: "", where: "Room 214", ...o });
const sum = (q: any, events: unknown) => { const m = JSON.parse(q.user); return { subject: `概括 ${m.subject}`, gist: "一句话说明这封信", points: ["一点内容"], todo: null, due: null, archive: false, reply: null, recall: "谁", rule: null, labels: [], star: false, events }; };
/** A mailbox whose one mail settles `events`. */
const with1 = (events: unknown, steps: Step[] = []) => office("anthropic", (m: FakeMail) => m.add("INBOX", letter(1, { subject: "Thesis" })), steps, (q) => sum(q, events));

test("an hour is the one on the clock the mail names, else on the person's", () => {
  const at = (o: object) => settled([{ ...said(), first_day: "2027-01-26", last_day: "2027-01-26", ...o }], NY)[0]?.when;
  expect(at({})).toEqual({ start: Date.UTC(2027, 0, 26, 20), end: Date.UTC(2027, 0, 26, 21) });
  expect(at({ from_zone: "Europe/Berlin", to_zone: "Europe/Berlin" })).toEqual({ start: Date.UTC(2027, 0, 26, 14), end: Date.UTC(2027, 0, 26, 15) });
  // A flight ends on another clock than it begins, and may land at an earlier hour than it left.
  expect(at({ from: "17:00", from_zone: "Asia/Tokyo", to: "15:30", to_zone: NY })).toEqual({ start: Date.UTC(2027, 0, 26, 8), end: Date.UTC(2027, 0, 26, 20, 30) });
  // An hour on a clock nobody knows is no hour: better none than a wrong one.
  expect(at({ from_zone: "Mars/Base" })).toBeUndefined();
  expect(at({ to: "" })).toEqual({ start: Date.UTC(2027, 0, 26, 20), end: Date.UTC(2027, 0, 26, 21) });
  expect(at({ from: "23:00", to: "01:00" })).toEqual({ start: Date.UTC(2027, 0, 27, 4), end: Date.UTC(2027, 0, 27, 6) });
  expect(at({ from: "", to: "", last_day: "2027-01-28" })).toEqual({ day: "2027-01-26", until: "2027-01-29" });
});

test("what is no event is left out, and the rest stays", () => {
  for (const bad of [null, "x", {}, [null, 3, "x"], [said({ title: " " })], [said({ first_day: "2027-02-30" })], [said({ first_day: "soon" })], [said({ last_day: day(3) })], [said({ from: "25:00" })]]) expect(settled(bad, NY)).toEqual([]);
  expect(settled([said({ first_day: "?" }), said(), said({ title: "x".repeat(900), where: "y".repeat(900), from: "18:00", to: "19:00" })], NY).map((e) => [e.title.length, e.where.length])).toEqual([[12, 8], [300, 300]]);
  expect(settled(Array.from({ length: 9 }, (_, i) => said({ from: `1${i}:00`, to: "" })), NY)).toHaveLength(3);
  // Said twice, it is one.
  expect(settled([said(), said()], NY)).toHaveLength(1);
});

test("they come with the summary, in one question, asked on the person's clock", async () => {
  const o = await with1([said()]);
  expect(o.asked).toHaveLength(1);
  expect(o.asked[0].system).toContain("- events:");
  expect(o.engine.offered({ id: o.id("Thesis") })).toEqual([{ key: expect.any(String), title: "和 Helen 讨论论文", when: expect.any(Object), where: "Room 214", there: false }]);
});

test("a forged mail and one that brings an invitation offer none, whatever the model says", async () => {
  const seen: any[] = [], ai = fakeAi((q) => { seen.push(q); return sum(q, [said()]); });
  const s = { kind: "anthropic" as const, baseUrl: `${ai.url}/v1`, model: "m", key: "k" }, m = { from: "a", to: "b", subject: "s", date: Date.now(), text: "t" }, how = { rules: { triage: [], todos: [] }, labels: [], language: "zh" as const, zone: NY };
  expect((await digest(s, { ...m, verified: null }, how)).events).toHaveLength(1);
  expect((await digest(s, { ...m, verified: false }, how)).events).toEqual([]);
  expect((await digest(s, { ...m, verified: true, invitation: true }, how)).events).toEqual([]);
  ai.stop();
});

test("one that is over is not offered", async () => {
  const o = await with1([said({ first_day: day(-3), last_day: day(-3) }), said()]);
  expect(o.engine.offered({ id: o.id("Thesis") })).toHaveLength(1);
});

test("one that was let go stays gone, also after a new summary, and can be brought back", async () => {
  const o = await with1([said()]), id = o.id("Thesis"), [e] = o.engine.offered({ id });
  o.engine.letGo({ id, key: e.key });
  expect(o.engine.offered({ id })).toEqual([]);
  // In the other language it is read anew.
  o.engine.setLanguage({ language: "en" });
  await until(() => o.store.digest(id));
  expect(o.store.digest(id)!.events).toHaveLength(1);
  expect(o.engine.offered({ id })).toEqual([]);
  o.engine.letGo({ id, key: e.key, back: true });
  expect(o.engine.offered({ id })).toHaveLength(1);
});

test("older mails are asked about only where and as far as the person said, and nothing else of them changes", async () => {
  const batches: any[] = [];
  const o = await office("anthropic", (m) => { for (let i = 1; i <= 5; i++) m.add("INBOX", letter(i, { subject: `Mail ${i}` })); }, [], (q) => {
    const x = JSON.parse(q.user);
    if (!Array.isArray(x)) return sum(q, []);
    batches.push(x);
    return { mails: x.map((m: any) => ({ id: m.id, events: [said()] })) };
  });
  // As summaries were before mailo looked for events.
  o.store.db.exec("UPDATE digests SET json = json_remove(json, '$.events')");
  const before = [1, 2, 3, 4, 5].map((i) => o.store.digest(o.id(`Mail ${i}`))!);
  expect(before.every((d) => d.events === undefined)).toBe(true);
  expect(batches).toEqual([]);
  await o.engine.findEvents({ "me@x.org": 2 });
  expect(batches.flat()).toHaveLength(2);
  const after = [1, 2, 3, 4, 5].map((i) => o.store.digest(o.id(`Mail ${i}`))!);
  expect(after.filter((d) => d.events?.length)).toHaveLength(2);
  expect(after.map(({ events, ...d }) => d)).toEqual(before);
  expect(o.events.findLast((e) => e.event === "ran")).toMatchObject({ found: "events", looked: 2, hits: 2 });
  // Those were asked about already.
  await o.engine.findEvents({ "me@x.org": 2 });
  expect(batches.flat()).toHaveLength(2);
});

test("the assistant can tell of an event in a mail, let it go with a way back, and look through older mail only after a yes", async () => {
  let id = 0;
  const o = await office("anthropic", (m) => { for (let i = 1; i <= 3; i++) m.add("INBOX", letter(i, { subject: `Thesis ${i}` })); }, [
    () => ({ calls: [["read_mail", { mails: [id] }]] }),
    (r) => { expect(r[0].content).toContain("Event 1 in it: 和 Helen 讨论论文"); return { calls: [["drop_event", { mail: id }]] }; },
    (r) => { expect(r[0].error).toBe(false); return { calls: [["find_events", { mailboxes: [{ mailbox: "me@x.org", mails: 500 }] }]] }; },
    () => ({ text: "好" }),
  ], (q) => { const x = JSON.parse(q.user); return Array.isArray(x) ? { mails: x.map((m: any) => ({ id: m.id, events: [said()] })) } : sum(q, [said()]); });
  id = o.id("Thesis 1");
  o.store.db.query("UPDATE digests SET json = json_remove(json, '$.events') WHERE mail <> ?").run(id);
  // The two others are the newest.
  o.store.db.query("UPDATE mails SET date = date - 1000 WHERE id = ?").run(id);
  const asked = o.asked.length;
  await o.say("这封里有日程吗", 2);
  expect(o.engine.offered({ id })).toEqual([]);
  // No more than the person has opened to the assistant, and nothing is read before the yes.
  expect(o.plan()).toMatchObject({ state: "waiting", plan: { do: "find_events", title: "2" } });
  expect(o.plan().plan.lines!.map((l) => l.text)).toEqual(["me@x.org  2"]);
  expect(o.asked).toHaveLength(asked);
  o.engine.decide({ item: o.plan().id, ids: [] });
  await until(() => o.events.some((e) => e.event === "ran" && e.found === "events"));
  const did = o.engine.talk().items.find((i) => i.kind === "did" && i.undo)!;
  o.engine.undo({ item: did.id });
  expect(o.engine.offered({ id })).toHaveLength(1);
});

const soon = Math.floor(Date.now() / HOUR) * HOUR + 50 * HOUR, when = { start: soon, end: soon + HOUR };
const shelf = (e: Engine, ...events: { id: string; title: string; when: object; where?: string }[]) =>
  e["shelves"].addSample({ kind: "dav", whose: "me@x.org", account: "me@x.org", shelves: [{ id: "main", name: "Main", may: true }] } as any, events.map((x) => ({ calendar: "main", uid: x.id, where: "", organizer: null, invited: [], mine: true, answer: "own", off: false, free: false, series: false, ...x })) as any);
/** One mail that settles these, and a calendar with those. */
function desk(mails: object[], ...has: Parameters<typeof shelf>[1][]) {
  const store = new Store(":memory:"), engine = new Engine(store, memory(), () => {}, { ca });
  const s = shelf(engine, ...has), { id } = store.add("me@x.org", "inbox", 1, parse(Buffer.from("From: Helen <helen@uni.example>\r\nTo: me@x.org\r\nSubject: Thesis\r\nMessage-ID: <1@uni.example>\r\nDate: Mon, 7 Dec 2026 10:00:00 +0100\r\n\r\nx\r\n")), { unread: true, starred: false, verified: null, partial: false });
  store.saveDigest(id, store.language, { subject: "s", gist: "g", points: [], todo: null, archive: false, recall: "r", rule: null, events: mails as any });
  return { store, engine, id, of: s.id, offered: () => engine.offered({ id }) };
}

test("a flight that lands on the day before it left is offered", () => {
  const found = settled([{ title: "HND-LAX NH106", where: "HND", first_day: "2027-01-27", last_day: "2027-01-26", from: "00:05", from_zone: "Asia/Tokyo", to: "17:00", to_zone: "America/Los_Angeles" }], NY);
  expect(found.map((e) => e.when)).toEqual([{ start: Date.parse("2027-01-26T15:05Z"), end: Date.parse("2027-01-27T01:00Z") }]);
});

test("until 24:00 is an end", () => {
  expect(settled([said({ from: "20:00", to: "24:00", first_day: "2027-01-26", last_day: "2027-01-26" })], NY).map((e) => e.when)).toEqual([{ start: Date.parse("2027-01-27T01:00Z"), end: Date.parse("2027-01-27T05:00Z") }]);
});

test("10:00 PM is not ten in the morning", () => {
  const [e] = settled([said({ from: "10:00 PM", to: "11:00 PM", first_day: "2027-01-26", last_day: "2027-01-26" })], NY);
  expect(e === undefined || (e.when as any).start === Date.parse("2027-01-27T03:00Z")).toBe(true);
});

test("an end that equals the beginning is not a day long", () => {
  const [e] = settled([said({ to: "15:00" })], NY);
  expect(e === undefined || (e.when as any).end - (e.when as any).start <= HOUR).toBe(true);
});

test("another meeting at that hour is a clash, not the same one", () => {
  const o = desk([{ title: "Meeting with Bob", when, where: "Room 214" }], { id: "a", title: "Meeting with Ann", when, where: "Room 108" });
  expect(o.offered().map((e) => e.there)).toEqual([false]);
});

test("a name inside Chinese without spaces is seen", () => {
  const has = { id: "a", title: "UA857 to Shanghai", when };
  expect(desk([{ title: "乘坐 UA857 飞上海", when, where: "" }], has).offered().map((e) => e.there)).toEqual([true]);
  expect(desk([{ title: "乘坐UA857飞上海", when, where: "" }], has).offered().map((e) => e.there)).toEqual([true]);
});

test("letting one go leaves the other that begins at the same time", () => {
  const w = { day: day(9), until: day(10) }, o = desk([{ title: "Hotel check-in", when: w, where: "" }, { title: "Conference", when: w, where: "" }]);
  const [a] = o.offered();
  o.engine.letGo({ id: o.id, key: a.key });
  expect(o.offered().map((e) => e.title)).toEqual(["Conference"]);
});

test("adding one does not say of the other that it is there", async () => {
  const w = { day: day(9), until: day(10) }, o = desk([{ title: "Hotel check-in", when: w, where: "" }, { title: "Conference", when: w, where: "" }]);
  const [a] = o.offered();
  await o.engine.createEvent({ of: o.of, calendar: "main", title: a.title, when: a.when, where: "", people: [], from: { id: o.id, key: a.key } });
  expect(o.offered().map((e) => [e.title, e.there])).toEqual([["Hotel check-in", true], ["Conference", false]]);
});

test("deleted from the calendar, it is not said to be there", async () => {
  const o = desk([{ title: "Dentist", when, where: "" }]), [a] = o.offered();
  await o.engine.createEvent({ of: o.of, calendar: "main", title: a.title, when: a.when, where: "", people: [], from: { id: o.id, key: a.key } });
  expect(o.offered()[0].there).toBe(true);
  const e = o.engine.calendar({ from: soon - DAY, to: soon + DAY }).events[0];
  await o.engine.changeEvent({ of: e.of, calendar: e.calendar, event: e.id, revision: e.revision!, remove: true } as any);
  expect(o.engine.calendar({ from: soon - DAY, to: soon + DAY }).events).toEqual([]);
  expect(o.offered()[0].there).toBe(false);
});

test("one in a hidden calendar is in a calendar", () => {
  const o = desk([{ title: "Dentist", when, where: "" }], { id: "a", title: "Dentist", when });
  expect(o.offered()[0].there).toBe(true);
  o.engine.setCalendar({ of: o.of, id: "main", hidden: true });
  expect(o.offered()[0].there).toBe(true);
});
const ics = (who: string) => Buffer.from(["BEGIN:VCALENDAR", "METHOD:REQUEST", "BEGIN:VEVENT", "UID:u1", `DTSTART:${day(9).replaceAll("-", "")}T150000Z`, `DTEND:${day(9).replaceAll("-", "")}T160000Z`, "SUMMARY:Thesis", "ORGANIZER:mailto:p1@example.org", `ATTENDEE:mailto:${who}`, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n")).toString("base64");
const inviting = (who: string) => `From: P <p1@example.org>\nTo: me@x.org\nSubject: Thesis\nMessage-ID: <1@example.org>\nDate: Mon, 7 Dec 2026 10:00:00 +0100\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary=q\n\n--q\nContent-Type: text/plain\n\nHi\n--q\nContent-Type: text/calendar; method=REQUEST; charset=utf-8; name=invite.ics\nContent-Disposition: attachment; filename=invite.ics\nContent-Transfer-Encoding: base64\n\n${ics(who)}\n--q--\n`;

for (const who of ["me@x.org", "team-list@example.org"]) test(`a mail with a real invitation to ${who} offers nothing of its own`, async () => {
  const o = await office("anthropic", (m) => m.add("INBOX", inviting(who)), [], (q) => sum(q, [said()])), id = o.id("Thesis");
  const first = o.engine.offered({ id }).length;
  // Read anew with a calendar connected.
  shelf(o.engine); o.store.db.exec("DELETE FROM digests"); await o.engine.digest({ id });
  expect((await o.engine.body({ id })).invite).toBeDefined();
  expect({ withoutCalendar: first, withCalendar: o.engine.offered({ id }).length }).toEqual({ withoutCalendar: 0, withCalendar: 0 });
});

test("an old mail with an invitation nobody noted offers nothing of its own", async () => {
  const o = await office("anthropic", (m) => m.add("INBOX", inviting("me@x.org")), [], (q) => { const x = JSON.parse(q.user); return Array.isArray(x) ? { mails: x.map((m: any) => ({ id: m.id, events: [said()] })) } : sum(q, []); }), id = o.id("Thesis");
  // As it was kept before invitations were noted, and summarized before events were looked for.
  o.store.db.exec("UPDATE mails SET invite = NULL"); o.store.db.exec("UPDATE digests SET json = json_remove(json, '$.events')");
  await o.engine.findEvents({ "me@x.org": 5 });
  expect((await o.engine.body({ id })).invite).toBeDefined();
  expect(o.engine.offered({ id })).toEqual([]);
});

test("one mail the model will not read does not keep the older ones from being looked at", async () => {
  const o = await office("anthropic", (m) => { for (let i = 1; i <= 15; i++) m.add("INBOX", letter(i, { subject: `Mail ${i}` }).replace("7 Dec 2026 10:00", `7 Dec 2026 10:${10 + i}`)); }, [], (q) => {
    const x = JSON.parse(q.user);
    if (!Array.isArray(x)) return sum(q, []);
    if (x.some((m: any) => m.subject === "Mail 12")) return Response.json({ stop_reason: "refusal", content: [] });
    return { mails: x.map((m: any) => ({ id: m.id, events: [said()] })) };
  });
  o.store.db.exec("UPDATE digests SET json = json_remove(json, '$.events')");
  // The newest first: 15 down to 6 are asked about together.
  for (let i = 1; i <= 15; i++) o.store.db.query("UPDATE mails SET date = ? WHERE id = ?").run(Date.parse("2026-12-07T09:00Z") + i * 60_000, o.id(`Mail ${i}`));
  const errors: string[] = [];
  for (let i = 0; i < 3; i++) await o.engine.findEvents({ "me@x.org": 15 }).catch((e) => errors.push(e.message));
  const done = Array.from({ length: 15 }, (_, i) => i + 1).filter((i) => o.store.digest(o.id(`Mail ${i}`))!.events);
  expect(done).toEqual(expect.arrayContaining([1, 2, 3, 4, 5]));
});

test("pressed in two windows, each mail is asked about once", async () => {
  const ids: number[] = [];
  const o = await office("anthropic", (m) => { for (let i = 1; i <= 3; i++) m.add("INBOX", letter(i)); }, [], (q) => { const x = JSON.parse(q.user); if (!Array.isArray(x)) return sum(q, []); ids.push(...x.map((m: any) => m.id)); return { mails: x.map((m: any) => ({ id: m.id, events: [] })) }; });
  o.store.db.exec("UPDATE digests SET json = json_remove(json, '$.events')");
  await Promise.all([o.engine.findEvents({ "me@x.org": 3 }), o.engine.findEvents({ "me@x.org": 3 })]);
  expect(ids.length).toBe(3);
});

test("let go stays gone when the new summary is read on another clock", async () => {
  const o = await office("anthropic", (m) => m.add("INBOX", letter(1, { subject: "Thesis" })), [], (q) => sum(q, [said()])), id = o.id("Thesis");
  const [e] = o.engine.offered({ id });
  o.engine.letGo({ id, key: e.key });
  o.store.set("zone", "Asia/Tokyo");
  o.engine.setLanguage({ language: "en" });
  await until(() => o.store.digest(id));
  expect(o.engine.offered({ id })).toEqual([]);
});

test("let go stays gone when the new summary names the hour a little otherwise", async () => {
  let hour = "15:00";
  const o = await office("anthropic", (m) => m.add("INBOX", letter(1, { subject: "Thesis" })), [], (q) => sum(q, [said({ from: hour })])), id = o.id("Thesis");
  const [e] = o.engine.offered({ id });
  o.engine.letGo({ id, key: e.key });
  hour = "14:45";
  o.engine.setLanguage({ language: "en" });
  await until(() => o.store.digest(id));
  expect(o.engine.offered({ id })).toEqual([]);
});

test("a long link to join is whole or not there", () => {
  const url = "https://eur01.safelinks.protection.example/?url=" + "a%2Fb".repeat(70) + "&reserved=0";
  const [e] = settled([said({ where: url })], NY);
  expect([url, ""]).toContain(e.where);
});

test("the numbers of read_mail hold while the assistant lets two of three go", async () => {
  let id = 0;
  const o = await with1([said({ title: "Alpha" }), said({ title: "Beta", first_day: day(10), last_day: day(10) }), said({ title: "Gamma", first_day: day(11), last_day: day(11) })], [
    () => ({ calls: [["read_mail", { mails: [id] }]] }),
    (r: any) => { expect(r[0].content).toContain("Event 1 in it: Alpha"); expect(r[0].content).toContain("Event 2 in it: Beta"); return { calls: [["drop_event", { mail: id, event: 1 }], ["drop_event", { mail: id, event: 2 }]] }; },
    () => ({ text: "ok" }),
  ]);
  id = o.id("Thesis");
  await o.say("Alpha and Beta are nothing for me");
  expect(o.engine.offered({ id }).map((e) => e.title)).toEqual(["Gamma"]);
});

test("drop_event offers an event again, as its description says", async () => {
  let id = 0, last: any;
  const o = await with1([said()], [
    () => ({ calls: [["drop_event", { mail: id }]] }),
    () => ({ text: "ok" }),
    () => ({ calls: [["drop_event", { mail: id, back: true }]] }),
    (r: any) => { last = r[0]; return { text: "ok" }; },
  ]);
  id = o.id("Thesis");
  await o.say("not this one");
  expect(o.engine.offered({ id })).toHaveLength(0);
  await o.say("I do want it after all, offer it again");
  expect(last).toMatchObject({ error: false });
  expect(o.engine.offered({ id })).toHaveLength(1);
});

test("the number of mails to be looked through is the number there is", async () => {
  const o = await with1([said()], [() => ({ calls: [["find_events", { mailboxes: [{ mailbox: "me@x.org", mails: 50 }] }]] }), (r) => { expect(r[0].error).toBe(true); return { text: "ok" }; }, () => ({ calls: [["find_events", { mailboxes: [{ mailbox: "me@x.org", mails: 50 }] }]] }), () => ({ text: "ok" })]);
  await o.say("look for events in my last 50 mails", 50);
  // One mail is there, and it was looked at already.
  expect(o.plan()).toBeUndefined();
  // One that was not.
  o.store.db.exec("UPDATE digests SET json = json_remove(json, '$.events')");
  await o.say("and now", 50);
  expect(o.plan().plan).toMatchObject({ title: "1", lines: [{ text: "me@x.org  1" }] });
});

test("names that share a word of no weight, or differ in who it is with, are two", () => {
  const there = (a: string, b: string, x = "", y = "") => desk([{ title: a, when, where: x }], { id: "a", title: b, when, where: y }).offered()[0].there;
  expect([there("和小明聚餐", "小明聚餐"), there("Dentist", "Dentist appointment"), there("Meeting", "Meeting"), there("Thesis", "Chapter two", "Room 214", "Building 5, Room 214")]).toEqual([true, true, true, true]);
  expect([there("张老师开会", "李老师开会"), there("和 Helen 讨论论文", "和 Bob 讨论论文"), there("Flight UA857", "Flight LH400"), there("Call", "Interview", "https://zoom.us/j/111", "https://zoom.us/j/222"), there("Team meeting", "Lunch", "Zoom", "Zoom")]).toEqual([false, false, false, false, false]);
});

test("changed in the calendar later, it is still said to be there", async () => {
  const o = desk([{ title: "Dentist", when, where: "" }]), [a] = o.offered();
  await o.engine.createEvent({ of: o.of, calendar: "main", title: a.title, when: a.when, where: "", people: [], from: { id: o.id, key: a.key } });
  const e = o.engine.calendar({ from: soon - DAY, to: soon + DAY }).events[0];
  await o.engine.changeEvent({ of: e.of, calendar: e.calendar, event: e.id, revision: e.revision!, edit: { title: "Teeth", where: "", when: { start: soon + 3 * HOUR, end: soon + 4 * HOUR } } });
  expect(o.offered()[0].there).toBe(true);
});

/** The form of the calendar page as its source has it, on signals that tell at once, as the window's do after an answer came. */
async function form() {
  const src = await Bun.file(join(import.meta.dir, "../../components/Calendar.tsx")).text(), part = (a: string, b: string) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));
  let now: (() => void) | null = null;
  const signal = (v: any = null) => { const heard = new Set<() => void>(); return Object.assign(() => { if (now) heard.add(now); return v; }, { set: (x: any) => { if (x === v) return; v = x; for (const f of [...heard]) f(); } }); };
  const effect = (f: () => void) => { const run = () => { const was = now; now = run; try { f(); } finally { now = was; } }; run(); }, untracked = (f: () => any) => { const was = now; now = null; try { return f(); } finally { now = was; } };
  const env = { signal, effect, untracked, at: signal(), again: signal(), filling: signal(), panel: signal(), letGo: new Set(), shelves: signal({ list: [], undone: [] }), attempt: () => {}, ask: () => {} };
  const code = [part("const chosen =", "/** It is drawn among"), part("const wish =", "const into ="), part("effect(() => { const f = again()", "  const doing ="), "return { words, plan, sure, failed, stopMaking };"].join("\n");
  return { ...env, ...new Function(...Object.keys(env), `${new Bun.Transpiler({ loader: "ts" }).transformSync(`function setup() {\n${code}\n}`)}\nreturn setup()`)(...Object.values(env)) };
}
test("one that failed is offered again whole after the one of a mail went in", async () => {
  const w = await form(), lost = { id: "lost", reason: "", made: { of: "a", calendar: "main", title: "Lost", when, where: "Nowhere", people: [] } };
  w.shelves.set({ list: [], undone: [lost] }); w.again.set(lost);
  const whole = () => ({ words: w.words(), title: w.plan()?.title, where: w.plan()?.where, sure: w.sure(), failed: w.failed()?.id });
  expect(whole()).toEqual({ words: "Lost", title: "Lost", where: "Nowhere", sure: true, failed: "lost" });
  // Another one is filled in from a mail: it is no try of the lost one.
  w.filling.set({ mail: 1, event: { key: "k", title: "Dinner", when, where: "Nopa", there: false } });
  expect(whole()).toEqual({ words: "Dinner", title: "Dinner", where: "Nopa", sure: true, failed: undefined });
  w.stopMaking();
  expect(whole()).toEqual({ words: "Lost", title: "Lost", where: "Nowhere", sure: true, failed: "lost" });
  // Given up, it does not come back.
  w.stopMaking();
  expect(w.words()).toBeNull();
});

test("words typed about whole days that are held do not lose the days", async () => {
  const { engine } = desk([]), whole = { day: day(9), until: day(11) };
  expect(await engine.planEvent({ text: "Summer school with Anna", quick: true, whole })).toMatchObject({ title: "Summer school with Anna", when: whole });
});
