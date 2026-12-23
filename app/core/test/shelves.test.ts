// Calendars that are added: files somebody publishes, and the calendars of an account on its server.
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { address, xml } from "../dav";
import { Engine, strong } from "../engine";
import { seedDemo } from "../demo";
import { answering, feed, turns, written } from "../feed";
import { parse } from "../mime";
import { memory } from "../secrets";
import { Store } from "../store";
import type { Event } from "../types";
import { ca, key, temporary } from "./fake";
import { until } from "./office";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const on = (s: string) => Date.parse(`${s}Z`);
const all = (first: string, rule: string, to = "2030-01-01T00:00", from = first) => [...turns(on(first), rule, on(from), on(to))].map((t) => new Date(t).toISOString().slice(0, 16));
const days = (first: string, rule: string, to?: string) => all(first, rule, to).map((x) => x.slice(5, 10));

test("rules of repeating come out as the days they mean", () => {
  expect(days("2026-01-05T09:00", "FREQ=DAILY;COUNT=3")).toEqual(["01-05", "01-06", "01-07"]);
  expect(days("2026-01-05T09:00", "FREQ=DAILY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR;COUNT=4")).toEqual(["01-05", "01-07", "01-09", "01-13"]);
  expect(days("2026-01-05T09:00", "FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4")).toEqual(["01-05", "01-07", "01-12", "01-14"]);
  // Of the first week only what lies behind the beginning.
  expect(days("2026-01-07T09:00", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=3")).toEqual(["01-07", "01-19", "01-21"]);
  // The two examples of RFC 5545 for the day a week begins on.
  expect(days("1997-08-05T09:00", "FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=MO")).toEqual(["08-05", "08-10", "08-19", "08-24"]);
  expect(days("1997-08-05T09:00", "FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=SU")).toEqual(["08-05", "08-17", "08-19", "08-31"]);
  // A month without a 31st is left out.
  expect(days("2026-01-31T09:00", "FREQ=MONTHLY;COUNT=3")).toEqual(["01-31", "03-31", "05-31"]);
  expect(days("2026-01-31T09:00", "FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=3")).toEqual(["01-31", "02-28", "03-31"]);
  expect(days("2026-01-13T09:00", "FREQ=MONTHLY;BYDAY=2TU;COUNT=3")).toEqual(["01-13", "02-10", "03-10"]);
  expect(days("2026-01-30T09:00", "FREQ=MONTHLY;BYDAY=-1FR;COUNT=3")).toEqual(["01-30", "02-27", "03-27"]);
  expect(days("2026-01-30T09:00", "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=3")).toEqual(["01-30", "02-27", "03-31"]);
  expect(days("2026-02-13T09:00", "FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13;COUNT=3")).toEqual(["02-13", "03-13", "11-13"]);
  expect(all("2024-02-29T00:00", "FREQ=YEARLY", "2033-01-01T00:00").map((x) => x.slice(0, 10))).toEqual(["2024-02-29", "2028-02-29", "2032-02-29"]);
  expect(days("2026-11-26T09:00", "FREQ=YEARLY;BYMONTH=11;BYDAY=4TH;COUNT=2")).toEqual(["11-26", "11-25"]);
  // Of what began long ago only the present is counted out.
  expect(all("1990-01-01T08:00", "FREQ=DAILY", "2026-01-02T00:00", "2026-01-01T00:00").at(-1)).toBe("2026-01-01T08:00");
  expect(all("1990-06-15T08:00", "FREQ=MONTHLY", "2026-07-01T00:00", "2026-06-01T00:00").at(-1)).toBe("2026-06-15T08:00");
  // One mailo cannot follow is at least there once, and none goes on for ever.
  expect(all("2026-01-05T09:00", "FREQ=HOURLY")).toEqual(["2026-01-05T09:00"]);
  expect(all("2026-01-05T09:00", "FREQ=MONTHLY;BYMONTH=2;BYMONTHDAY=30")).toEqual([]);
});

const file = (...events: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:Uni\\, rooms", ...events, "END:VCALENDAR", ""].join("\r\n");
const ev = (uid: string, ...lines: string[]) => ["BEGIN:VEVENT", `UID:${uid}`, ...lines, "END:VEVENT"].join("\r\n");
const look = { calendar: "c", zone: "Europe/Berlin", from: on("2026-01-01T00:00"), to: on("2027-01-01T00:00") };

test("a calendar file is read, with what repeats and what was changed of it", () => {
  const { name, events } = feed(file(
    ev("one", "DTSTART;TZID=America/New_York:20260310T150000", "DTEND;TZID=America/New_York:20260310T160000", "SUMMARY:Talk", "LOCATION:Room 1"),
    // Every week at nine, over the day the clocks change; one is left out, one moved, one called off.
    ev("two", "DTSTART;TZID=Europe/Berlin:20260320T090000", "DURATION:PT30M", "RRULE:FREQ=WEEKLY;COUNT=5", "EXDATE;TZID=Europe/Berlin:20260327T090000", "SUMMARY:Weekly"),
    ev("two", "RECURRENCE-ID;TZID=Europe/Berlin:20260403T090000", "DTSTART;TZID=Europe/Berlin:20260404T100000", "DURATION:PT1H", "SUMMARY:Weekly, moved"),
    ev("two", "RECURRENCE-ID;TZID=Europe/Berlin:20260410T090000", "DTSTART;TZID=Europe/Berlin:20260410T090000", "STATUS:CANCELLED", "SUMMARY:Weekly"),
    ev("three", "DTSTART;VALUE=DATE:20260501", "RRULE:FREQ=YEARLY", "SUMMARY:Holiday", "TRANSP:TRANSPARENT"),
    // No zone at all: the person's own clock.
    ev("four", "DTSTART:20260601T080000", "DTEND:20260601T090000", "SUMMARY:Floating"),
    ev("old", "DTSTART:20200101T080000Z", "SUMMARY:Long ago")), look)!;
  expect(name).toBe("Uni, rooms");
  const of = (uid: string) => events.filter((e) => e.uid === uid).sort((a, b) => (a.when as any).start - (b.when as any).start);
  expect(of("one")[0]).toMatchObject({ title: "Talk", where: "Room 1", when: { start: on("2026-03-10T19:00"), end: on("2026-03-10T20:00") }, answer: "own", series: false });
  expect(of("two").map((e) => [new Date((e.when as any).start).toISOString().slice(0, 16), e.title, e.off])).toEqual([["2026-03-20T08:00", "Weekly", false], ["2026-04-04T08:00", "Weekly, moved", false], ["2026-04-10T07:00", "Weekly", true], ["2026-04-17T07:00", "Weekly", false]]);
  expect(new Set(of("two").map((e) => e.id)).size).toBe(4);
  expect(of("three").map((e) => e.when)).toEqual([{ day: "2026-05-01", until: "2026-05-02" }]);
  expect(of("three")[0].free).toBe(true);
  expect(of("four")[0].when).toEqual({ start: on("2026-06-01T06:00"), end: on("2026-06-01T07:00") });
  expect(of("old")).toEqual([]);
  expect(feed("<html></html>", look)).toBeNull();
});

test("an end of a series counts in the clock it is given in", () => {
  const n = (until: string) => feed(file(ev("u", "DTSTART;TZID=Asia/Shanghai:20260105T070000", "DTEND;TZID=Asia/Shanghai:20260105T080000", `RRULE:FREQ=DAILY;UNTIL=${until}`)), look)!.events.length;
  // Seven in Shanghai is eleven at night the day before in UTC.
  expect(n("20260106T230000Z")).toBe(3);
  expect(n("20260106T225959Z")).toBe(2);
  expect(n("20260107")).toBe(3);
});

test("whom an invitation is for, and the answer in it", () => {
  const text = file(ev("i", "DTSTART:20260310T150000Z", "DTEND:20260310T160000Z", "SUMMARY:Lunch", "ORGANIZER;CN=Jo:mailto:jo@x.org", "ATTENDEE;CN=\"Me: the \"\";PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:Me@x.org".replace('""', '"'), "ATTENDEE;PARTSTAT=ACCEPTED:mailto:jo@x.org"));
  const one = (t: string, me = "me@x.org") => feed(t, { ...look, me })!.events[0];
  expect(one(text)).toMatchObject({ answer: "open", mine: false, invited: ["me@x.org", "jo@x.org"], organizer: { name: "Jo", email: "jo@x.org" } });
  expect(one(text, "jo@x.org")).toMatchObject({ answer: "own", mine: true });
  const yes = answering(text, "me@x.org", "accepted")!;
  expect(one(yes).answer).toBe("accepted");
  expect(yes).not.toContain("RSVP");
  expect(yes.match(/ATTENDEE/g)).toHaveLength(2);
  expect(answering(text, "other@x.org", "accepted")).toBeNull();
});

test("an event that is written can be read again", () => {
  const made = { title: "讨论论文；第一章, 很长的标题要折行才放得下所以多写一些字", when: { start: on("2026-03-10T15:00"), end: on("2026-03-10T16:00") }, where: "Room; 1\\2", people: [{ name: 'A "B"\r\nX:1', email: "a@x.org" }] };
  const text = written(made, "u1", { name: "Me", email: "me@x.org" });
  expect(text.split("\r\n").every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
  expect(text).not.toContain("\nX:1");
  expect(feed(text, { ...look, me: "me@x.org" })!.events[0]).toMatchObject({ title: made.title, when: made.when, where: made.where, mine: true, answer: "own", invited: ["me@x.org", "a@x.org"] });
  expect(feed(written({ title: "Day", when: { day: "2026-03-10", until: "2026-03-12" }, where: "", people: [] }, "u2", { name: "", email: "" }), look)!.events[0].when).toEqual({ day: "2026-03-10", until: "2026-03-12" });
});

test("addresses of published calendars, and what servers write", () => {
  expect(address("webcal://example.org/a.ics")).toBe("https://example.org/a.ics");
  expect(address(" example.org/a.ics ")).toBe("https://example.org/a.ics");
  expect(address(`https://calendar.google.com/calendar/u/0?cid=${Buffer.from("abc@group.calendar.google.com").toString("base64")}`)).toBe("https://calendar.google.com/calendar/ical/abc%40group.calendar.google.com/public/basic.ics");
  for (const bad of ["", "ftp://x.org/a", "file:///etc/passwd", "nothing"]) expect(() => address(bad)).toThrow();
  const x = xml('<?xml version="1.0"?><D:a xmlns:D="DAV:"><D:b x="1>2"/><c>a &lt;b&gt; &#20013;</c><d><![CDATA[<raw>&amp;]]></d></D:a>').nodes[0];
  expect([x.name, ...x.nodes.map((n) => [n.name, n.text])]).toEqual(["a", ["b", ""], ["c", "a <b> 中"], ["d", "<raw>&amp;"]]);
});

/** A calendar server with two calendars and a list of to-dos, and beside it a published file. */
class FakeDav {
  files = new Map<string, string>([["/cal/me/main/a.ics", ""], ["/cal/me/other/b.ics", ""]]);
  tags = new Map([["main", 1], ["other", 1]]);
  names = new Map([["main", "Work &amp; home"], ["other", "Shared"]]);
  /** Lets no program make a calendar. */
  fixed = false;
  asked: string[] = [];
  password = "good"; web = ""; version = 1; clash = 0; down = false;
  server = Bun.serve({ port: 0, tls: { cert: ca, key }, fetch: async (r) => {
    const u = new URL(r.url), body = await r.text(), answer = (l: string[]) => new Response(`<?xml version="1.0"?><D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">${l.join("")}</D:multistatus>`, { status: 207 });
    this.asked.push(`${r.method} ${u.pathname}`);
    if (this.down) return new Response("", { status: 503 });
    if (u.pathname === "/public.ics") return r.headers.get("if-none-match") === `"${this.version}"` ? new Response(null, { status: 304 }) : new Response(this.web, { headers: { etag: `"${this.version}"` } });
    if (u.pathname === "/moved.ics") return Response.redirect(`${this.url}/public.ics`, 302);
    if (u.pathname === "/page") return new Response("<html>Sign in</html>");
    if (u.pathname === "/away") return Response.redirect("https://example.org/", 302);
    if (r.headers.get("authorization") !== `Basic ${Buffer.from(`me@x.org:${this.password}`).toString("base64")}`) return new Response("", { status: 401 });
    const ok = (href: string, prop: string) => `<D:response><D:href>${href}</D:href><D:propstat><D:prop>${prop}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat><D:propstat><D:prop><D:sync-token/></D:prop><D:status>HTTP/1.1 404 Not Found</D:status></D:propstat></D:response>`;
    if (r.method === "PROPFIND" && u.pathname === "/start") return answer([ok("/start", "<D:current-user-principal><D:href>/who</D:href></D:current-user-principal>")]);
    if (r.method === "PROPFIND" && u.pathname === "/who") return answer([ok("/who", "<C:calendar-home-set><D:href>/cal/me/</D:href></C:calendar-home-set>")]);
    if (r.method === "MKCALENDAR") { if (this.fixed) return new Response("", { status: 403 }); const n = u.pathname.split("/")[3]; this.tags.set(n, 1); this.names.set(n, body.match(/displayname>(.*?)</)![1]); return new Response("", { status: 201 }); }
    if (r.method === "PROPFIND") return answer([ok("/cal/me/", "<D:resourcetype><D:collection/></D:resourcetype>"),
      ...[...this.tags].map(([n, t]) => ok(`/cal/me/${n}/`, `<D:resourcetype><D:collection/><C:calendar/></D:resourcetype><D:displayname>${this.names.get(n)}</D:displayname><x:calendar-color xmlns:x="a">#FF0000FF</x:calendar-color><x:getctag xmlns:x="b">${t}</x:getctag><C:supported-calendar-component-set><C:comp name="VEVENT"/></C:supported-calendar-component-set><D:current-user-privilege-set><D:privilege><D:read/></D:privilege>${n !== "other" ? "<D:privilege><D:write/></D:privilege>" : ""}</D:current-user-privilege-set>`)),
      ok("/cal/me/todo/", '<D:resourcetype><C:calendar/></D:resourcetype><C:supported-calendar-component-set><C:comp name="VTODO"/></C:supported-calendar-component-set>')]);
    if (r.method === "REPORT") return answer([...this.files].filter(([p, t]) => p.startsWith(u.pathname) && t).map(([p, t]) => ok(p, `<C:calendar-data>${t.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</C:calendar-data>`)));
    if (r.method === "GET") return new Response(this.files.get(u.pathname), { headers: { etag: `"${this.files.get(u.pathname)!.length}"` } });
    if (r.method === "PUT") {
      const had = this.files.get(u.pathname);
      if (this.clash-- > 0 || (r.headers.get("if-none-match") ? had !== undefined : r.headers.get("if-match") !== `"${had!.length}"`)) return new Response("", { status: 412 });
      this.files.set(u.pathname, body); this.bump(u.pathname.split("/")[3]);
      return new Response("", { status: 201 });
    }
    return new Response("", { status: 405 });
  } });
  url = `https://localhost:${this.server.port}`;
  bump(n: string) { this.tags.set(n, this.tags.get(n)! + 1); }
}
const open: { engine: Engine; dav: FakeDav }[] = [];
afterEach(async () => { for (const o of open.splice(0)) { await o.engine.close(100); o.dav.server.stop(true); } });
function place() {
  const dav = new FakeDav(), said: Event[] = [], secrets = memory(), store = new Store(join(mkdtempSync(join(temporary, "shelves-")), "mail.sqlite"));
  const engine = new Engine(store, secrets, (e) => said.push(e), { ca, dav: () => `${dav.url}/start` });
  open.push({ engine, dav });
  const soon = Math.floor(Date.now() / HOUR) * HOUR + 26 * HOUR, stamp = (t: number) => new Date(t).toISOString().replace(/[-:]|\.\d+/g, ""), range = { from: soon - DAY, to: soon + 6 * DAY };
  const put = (path: string, ...lines: string[]) => { dav.files.set(path, file(ev(path, `DTSTART:${stamp(soon)}`, `DTEND:${stamp(soon + HOUR)}`, ...lines))); dav.bump(path.split("/")[3]); };
  const titles = () => engine.calendar(range).events.map((e) => e.title).sort();
  return { dav, engine, store, secrets, said, soon, stamp, range, put, titles };
}

test("the calendars of an account come in, and what is made here goes there", async () => {
  const { dav, engine, soon, range, put, titles, said } = place();
  put("/cal/me/main/a.ics", "SUMMARY:Mine");
  put("/cal/me/other/b.ics", "SUMMARY:Invited", "ORGANIZER:mailto:jo@x.org", "ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:me@x.org");
  await expect(engine.addCalendar({ user: "me@x.org", password: "bad" })).rejects.toMatchObject({ kind: "login" });
  expect(engine.calendars().list).toEqual([]);
  const { of, names } = await engine.addCalendar({ user: "me@x.org", password: "good" });
  expect(names).toEqual(["Work & home", "Shared"]);
  await until(() => titles().length === 2);
  await expect(engine.addCalendar({ user: "me@x.org", password: "good" })).rejects.toThrow("here already");
  const [main, other] = engine.calendars().list;
  expect([main, other].map((c) => [c.color, c.may, c.into, c.whose])).toEqual([["#ff0000", true, true, "me@x.org"], ["#ff0000", false, false, "me@x.org"]]);
  // An answer goes into the event itself.
  const e = engine.calendar(range).events.find((x) => x.title === "Invited")!;
  expect(e).toMatchObject({ of, calendar: other.id, may: true, answer: "open" });
  expect(engine.waiting().map((w) => w.title)).toEqual(["Invited"]);
  dav.clash = 1;
  await engine.respond({ of, event: e.id, answer: "accepted" });
  expect(dav.files.get("/cal/me/other/b.ics")).toContain("PARTSTAT=ACCEPTED");
  expect(engine.calendar(range).events.find((x) => x.title === "Invited")!.answer).toBe("accepted");
  // A new event is there at once, and only once.
  const made = { title: "Lunch", when: { start: soon + 3 * HOUR, end: soon + 4 * HOUR }, where: "", people: [{ name: "Jo", email: "jo@x.org" }], of, calendar: main.id };
  await Promise.all([engine.createEvent(made), engine.createEvent(made)]);
  expect([...dav.files].filter(([, t]) => t.includes("SUMMARY:Lunch"))).toHaveLength(1);
  expect(titles()).toEqual(["Invited", "Lunch", "Mine"]);
  expect(said.filter((x) => x.event === "created")).toMatchObject([{ ok: true }]);
  await expect(engine.createEvent({ ...made, title: "No", calendar: other.id })).rejects.toThrow("Nothing can be put");
  // What meets it is looked for in every calendar.
  expect(engine.wouldMeet({ start: soon, end: soon + 30 * 60_000 }).map((x) => x.title).sort()).toEqual(["Invited", "Mine"]);
});

test("an invitation in the mail is held against all calendars, and is answered as it was seen", async () => {
  const { dav, engine, store, soon, stamp, put, titles } = place();
  const lines = ["UID:/cal/me/main/a.ics", `DTSTART:${stamp(soon)}`, `DTEND:${stamp(soon + HOUR)}`, "SUMMARY:Invited", "ORGANIZER:mailto:jo@x.org", "ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:me@x.org"];
  put("/cal/me/main/a.ics", ...lines.slice(3));
  dav.web = file(ev("talk", `DTSTART:${stamp(soon + HOUR / 2)}`, `DTEND:${stamp(soon + HOUR)}`, "SUMMARY:Talk"));
  store.saveAccount({ email: "me@x.org", kind: "imap", name: "Me", imap: { host: "localhost", port: 1 }, smtp: { host: "localhost", port: 1 } });
  const mail = parse(Buffer.from(["From: jo@x.org", "To: me@x.org", "Subject: Invited", "Message-ID: <1@x.org>", "Content-Type: text/calendar; method=REQUEST", "", "BEGIN:VCALENDAR", "METHOD:REQUEST", "BEGIN:VEVENT", ...lines, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n")));
  const { id } = store.add("me@x.org", "inbox", 1, mail, { unread: true, starred: false, verified: true, partial: false });
  const { of } = await engine.addCalendar({ user: "me@x.org", password: "good" });
  await engine.addCalendar({ url: `${dav.url}/public.ics` });
  await until(() => titles().length === 2);
  const day = () => engine.day({ mail: id, ahead: 0 })!;
  await until(() => day().sure);
  expect(day()).toMatchObject({ may: true, event: { answer: "open" }, clash: [{ title: "Talk", minutes: 30 }] });
  // It comes by mail already, so it is not listed as waiting as well.
  expect(engine.waiting()).toEqual([]);
  const { id: event, calendar, sight } = day().event!;
  // Moved on the server in the meantime: nothing is said to the organizer.
  dav.files.set("/cal/me/main/a.ics", dav.files.get("/cal/me/main/a.ics")!.replace(`DTSTART:${stamp(soon)}`, `DTSTART:${stamp(soon - HOUR)}`));
  await expect(engine.respond({ of, event, calendar, sight, answer: "accepted" })).rejects.toThrow("has changed");
  expect(dav.files.get("/cal/me/main/a.ics")).toContain("NEEDS-ACTION");
});

test("an event that did not get there is offered again, and made once", async () => {
  const { dav, engine, soon, titles } = place();
  const { of } = await engine.addCalendar({ user: "me@x.org", password: "good" }), calendar = engine.calendars().list[0].id;
  const made = { of, calendar, title: "Paper", when: { start: soon, end: soon + HOUR }, where: "", people: [] };
  dav.down = true;
  const e = await engine.createEvent(made).catch((x) => x);
  expect(e).toBeInstanceOf(Error);
  engine.notMade(made, e.message);
  dav.down = false;
  const undone = engine.calendars().undone[0].id;
  // Pressed in two windows.
  await Promise.allSettled([1, 2].map(() => engine.createEvent({ ...made, undone })));
  expect(engine.calendars().undone).toEqual([]);
  expect([...dav.files.values()].filter((x) => x.includes("SUMMARY:Paper")).length).toBe(1);
  await until(() => titles().join() === "Paper");
  await expect(engine.createEvent({ ...made, undone })).rejects.toThrow("dealt with");
});

test("only what changed is fetched again", async () => {
  const { dav, engine, put, titles } = place();
  put("/cal/me/main/a.ics", "SUMMARY:One");
  const { of } = await engine.addCalendar({ user: "me@x.org", password: "good" });
  await until(() => titles().length === 1);
  const reports = () => dav.asked.filter((x) => x.startsWith("REPORT")), again = async () => { const n = dav.asked.length; engine.wake({ lost: true }); await until(() => dav.asked.length > n && !(engine as any).shelves.busy(of)); };
  expect(reports()).toHaveLength(2);
  await again();
  expect(reports()).toHaveLength(2);
  put("/cal/me/main/a.ics", "SUMMARY:Two");
  await again();
  expect(reports().slice(2)).toEqual(["REPORT /cal/me/main/"]);
  expect(titles()).toEqual(["Two"]);
  // A calendar that is gone there is gone here; one that cannot be read stays as it was.
  dav.down = true;
  await again();
  expect(titles()).toEqual(["Two"]);
  expect(engine.calendars().list[0].error).toContain("503");
});

test("a published calendar is looked at, looks as one likes, and goes again", async () => {
  const { dav, engine, soon, stamp, titles, secrets, store, range } = place(), event = (title: string) => file(ev("w", `DTSTART:${stamp(soon)}`, `DTEND:${stamp(soon + HOUR)}`, `SUMMARY:${title}`));
  dav.web = event("Match");
  for (const bad of [`${dav.url}/page`, `${dav.url}/nothing`]) await expect(engine.addCalendar({ url: bad })).rejects.toThrow("There is no calendar at this address");
  const { of, names } = await engine.addCalendar({ url: `${dav.url}/public.ics` });
  expect(names).toEqual(["Uni, rooms"]);
  expect(titles()).toEqual(["Match"]);
  // Its address may be a secret: it is kept with the passwords and told to nobody.
  expect(JSON.stringify([engine.calendars(), store.db.query("SELECT * FROM settings").all()])).not.toContain("public.ics");
  expect(await secrets.get(`calendar:${of}`)).toContain("public.ics");
  await expect(engine.addCalendar({ url: `${dav.url}/public.ics` })).rejects.toThrow("here already");
  const c = () => engine.calendars().list[0];
  expect(c()).toMatchObject({ may: false, into: false, hidden: false, kind: "web", whose: "localhost" });
  expect(engine.calendar(range).events[0]).toMatchObject({ may: false, of, calendar: c().id });
  const color = c().color;
  engine.setCalendar({ of, id: c().id, color: "#123456", name: "Sport" });
  expect(c()).toMatchObject({ color: "#123456", name: "Sport" });
  expect(color).not.toBe("#123456");
  engine.setCalendar({ of, id: c().id, name: "" });
  expect(c().name).toBe("Uni, rooms");
  engine.setCalendar({ of, id: c().id, hidden: true });
  expect(titles()).toEqual([]);
  expect(engine.wouldMeet({ start: soon, end: soon + HOUR })).toEqual([]);
  engine.setCalendar({ of, id: c().id, hidden: false });
  const again = async () => { const n = dav.asked.length; engine.wake({ lost: true }); await until(() => dav.asked.length > n && !(engine as any).shelves.busy(of)); };
  dav.web = event("Final"); await again();
  expect(titles()).toEqual(["Match"]);
  dav.version = 2; await again();
  expect(titles()).toEqual(["Final"]);
  await engine.removeCalendar({ of });
  expect([titles(), engine.calendars().list, await secrets.get(`calendar:${of}`)]).toEqual([[], [], null]);
  expect(engine.hasCalendar).toBe(false);
  // It may have moved to another place.
  expect((await engine.addCalendar({ url: `${dav.url}/moved.ics`, name: "Moved" })).names).toEqual(["Moved"]);
});

test("a password goes to no other house", async () => {
  const { engine, dav } = place();
  await expect(engine.addCalendar({ user: "me@x.org", password: "good", server: `${dav.url}/away` })).rejects.toThrow("No calendars were found");
});

test("a new calendar is made on the server of the account", async () => {
  const { engine, dav, soon, said, titles } = place();
  const { of } = await engine.addCalendar({ user: "me@x.org", password: "good" });
  await until(() => !(engine as any).shelves.busy(of) && engine.calendars().list[0].at);
  expect(engine.calendars().homes).toEqual([{ of, whose: "me@x.org" }]);
  await engine.makeCalendar({ of, name: " Sport & <fun> ", color: "#34c759" });
  const c = engine.calendars().list.find((x) => x.name === "Sport & <fun>")!;
  expect(c).toMatchObject({ may: true, of });
  expect(said.filter((e) => e.event === "shelved")).toMatchObject([{ ok: true, name: "Sport & <fun>" }]);
  await engine.createEvent({ of, calendar: c.id, title: "Run", when: { start: soon, end: soon + HOUR }, where: "", people: [] });
  expect(titles()).toContain("Run");
  expect([...dav.files.keys()].some((p) => p.startsWith(new URL(c.id).pathname))).toBe(true);
  await expect(engine.makeCalendar({ of, name: "sport & <fun>" })).rejects.toThrow("here already");
  dav.fixed = true;
  await expect(engine.makeCalendar({ of, name: "More" })).rejects.toThrow("lets no program");
});

test("pale colors of a server are made to be seen", () => {
  expect(strong("#9fe1e7")).toBe("#33bfcc");
  expect(strong("#34c759")).toBe("#34c759");
  expect(strong("#ffffff")).toBe("#808080");
});

test("whoever opens the calendar sees what is there now", async () => {
  const { engine, dav, put, titles } = place();
  put("/cal/me/main/a.ics", "SUMMARY:One");
  const { of } = await engine.addCalendar({ user: "me@x.org", password: "good" });
  await until(() => titles().length === 1 && !(engine as any).shelves.busy(of));
  put("/cal/me/main/a.ics", "SUMMARY:Two");
  // Looked at a moment ago: that will do.
  const n = dav.asked.length;
  expect(titles()).toEqual(["One"]);
  await Bun.sleep(100);
  expect(dav.asked.length).toBe(n);
  try {
    setSystemTime(new Date(Date.now() + 16_000));
    await until(() => titles()[0] === "Two");
    await Bun.sleep(50);
    // Asked once, however often the window looks.
    expect(dav.asked.slice(n).filter((x) => x.startsWith("PROPFIND"))).toHaveLength(1);
  } finally { setSystemTime(); }
});

test("the sample mailbox has calendars that take events, answers and new calendars", async () => {
  const store = new Store(":memory:"), events: Event[] = [];
  seedDemo(store);
  const engine = new Engine(store, memory(), (e) => events.push(e));
  try {
    const { of } = await engine.addCalendar({ email: "me@gmail.example" });
    const start = Math.floor(Date.now() / HOUR) * HOUR + 2 * DAY, shown = () => engine.calendar({ from: start - 7 * DAY, to: start + 7 * DAY }).events;
    const main = engine.calendars().list.find((c) => c.into)!;
    expect(main.of).toBe(of);
    await engine.createEvent({ of, calendar: main.id, title: "Paper", when: { start, end: start + HOUR }, where: "", people: [] });
    expect(shown().filter((e) => e.title === "Paper")).toHaveLength(1);
    const asked = shown().find((e) => e.title === "Group meeting")!;
    expect(asked.answer).toBe("open");
    await engine.respond({ of, event: asked.id, calendar: asked.calendar, answer: "accepted" });
    expect(shown().find((e) => e.title === "Group meeting")!.answer).toBe("accepted");
    await engine.makeCalendar({ of, name: "Sport" });
    expect(engine.calendars().list.map((c) => c.name)).toContain("Sport");
    expect(events.filter((e) => "ok" in e && !e.ok)).toEqual([]);
  } finally { engine.close(); }
});

test("an event that reached the server before mailo ended is the same one when it is tried again", async () => {
  const { engine, dav, titles } = place();
  const { of } = await engine.addCalendar({ user: "me@x.org", password: "good" });
  await until(() => !(engine as any).shelves.busy(of) && engine.calendars().list[0].at);
  const start = Math.floor(Date.now() / HOUR) * HOUR + 2 * DAY, made = { of, calendar: engine.calendars().list.find((c) => c.may)!.id, title: "Paper", when: { start, end: start + HOUR }, where: "", people: [] };
  const agenda = (engine as any).agenda, put = agenda.put.bind(agenda), n = dav.files.size;
  // It ends just before the event is written down here.
  agenda.put = () => { throw new Error("ended"); };
  await expect(engine.createEvent(made)).rejects.toThrow("ended");
  expect(dav.files.size).toBe(n + 1);
  agenda.put = put;
  await engine.createEvent(made);
  expect(dav.files.size).toBe(n + 1);
  expect(titles()).toContain("Paper");
});

test("an address in a sentence is taken whole or not at all", async () => {
  const { engine } = place();
  await engine.addCalendar({ user: "me@x.org", password: "good" });
  const who = async (text: string) => { const p = (await engine.planEvent({ text: `${text} tomorrow 3pm`, quick: true }))!; return [p.people.map((x) => x.email), p.unclear.map((x) => x.name)]; };
  expect(await who("Lunch with ann@example.org")).toEqual([["ann@example.org"], []]);
  expect(await who("和ann@example.org吃饭，")).toEqual([["ann@example.org"], []]);
  expect(await who("Lunch with Ann (ann@example.org.)")).toEqual([["ann@example.org"], []]);
  expect(await who("Lunch with müller@example.org")).toEqual([[], ["müller@example.org"]]);
  expect(await who("Lunch with pat(work)@example.org")).toEqual([[], ["pat(work)@example.org"]]);
  expect(await who("Lunch with ann@müller.example and bob@example.org")).toEqual([["bob@example.org"], ["ann@müller.example"]]);
});
