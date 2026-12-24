// Calendars that are added: files somebody publishes, and the calendars of an account on its server.
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { due } from "../../reminders";
import { address, xml } from "../dav";
import { Engine, strong } from "../engine";
import { seedDemo } from "../demo";
import { answering, feed, turns, written } from "../feed";
import { parse } from "../mime";
import { memory } from "../secrets";
import { Store } from "../store";
import { carry, type Hands, TOOLS } from "../tools";
import { dayName } from "../saying";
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
    if (r.method === "REPORT") return answer([...this.files].filter(([p, t]) => p.startsWith(u.pathname) && t).map(([p, t]) => ok(p, `<D:getetag>"${t.length}"</D:getetag><C:calendar-data>${t.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</C:calendar-data>`)));
    if (r.method === "GET") return new Response(this.files.get(u.pathname), { headers: { etag: `"${this.files.get(u.pathname)!.length}"` } });
    if (r.method === "DELETE") {
      const had = this.files.get(u.pathname);
      if (!had || this.clash-- > 0 || r.headers.get("if-match") !== `"${had.length}"`) return new Response("", { status: 412 });
      this.files.delete(u.pathname); this.bump(u.pathname.split("/")[3]);
      return new Response(null, { status: 204 });
    }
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

test("editing the original file keeps guests and alarms, deletion removes only that file", async () => {
  const { dav, engine, soon, range, put, titles, said } = place(), path = "/cal/me/main/a.ics";
  put(path, "SUMMARY:Lunch", "LOCATION:Park", "DESCRIPTION:Notes", "SEQUENCE:3", "ORGANIZER:mailto:me@x.org", "ATTENDEE:mailto:jo@x.org",
    "BEGIN:VALARM", "TRIGGER:-PT15M", "ACTION:DISPLAY", "SUMMARY:Reminder", "END:VALARM");
  put("/cal/me/other/b.ics", "SUMMARY:Other");
  const { of } = await engine.addCalendar({ user: "me@x.org", password: "good" });
  await until(() => titles().length === 2);
  const current = () => engine.calendar(range).events.find((e) => e.id === path)!;
  const { calendar, id: event } = current(), key = { of, calendar, event, revision: current().revision! };
  const edit = { title: "Coffee, later", where: "A; B", when: { start: soon + HOUR, end: soon + 2 * HOUR } };
  const agenda = (engine as any).agenda, owner = { as: of, account: "" }, before = agenda.event(owner, event, calendar), asked = Date.now() - 1;
  await engine.changeEvent({ ...key, edit });
  const text = dav.files.get(path)!;
  expect(dav.files.size).toBe(2);
  expect(text).toContain("SEQUENCE:4");
  expect(text).toContain("DESCRIPTION:Notes");
  expect(text).toContain("SUMMARY:Reminder");
  expect(feed(text, { ...range, zone: "UTC", calendar, me: "me@x.org" })!.events[0]).toMatchObject({ ...edit, id: path, invited: ["jo@x.org"] });
  expect(current()).toMatchObject(edit);
  agenda.fill(owner, calendar, [before], range, asked);
  expect(current()).toMatchObject(edit);
  await expect(engine.changeEvent({ ...key, remove: true })).rejects.toThrow("has changed");
  expect(dav.files.has(path)).toBe(true);
  const n = said.length;
  await engine.changeEvent({ ...key, revision: current().revision!, remove: true });
  expect(said.slice(n).some((e) => e.event === "agenda")).toBe(true);
  expect(dav.files.has(path)).toBe(false);
  agenda.fill(owner, calendar, [before], range, asked);
  expect(titles()).toEqual(["Other"]);
});

test("an edit opened just after creating or saving survives the next calendar refresh", async () => {
  const { engine, soon, range } = place();
  const { of } = await engine.addCalendar({ user: "me@x.org", password: "good" });
  await until(() => !engine["shelves"].busy(of) && engine.calendars().list[0].at);
  const calendar = engine.calendars().list[0].id, when = { start: soon, end: soon + HOUR };
  await engine.createEvent({ of, calendar, title: "Walk", when, where: "", people: [] });
  for (const [title, where] of [["Run", "https://meet.example.org/run"], ["Hike", "Room 1"]]) {
    const e = engine.calendar(range).events[0], owner = { account: "", as: of };
    expect(engine["agenda"].event(owner, e.id, calendar)?.fileTag).toBeUndefined();
    // The scheduled refresh gets the tag while the editor still has the first revision.
    await Bun.sleep(2);
    await engine["shelves"].refresh(of, range);
    expect(engine["agenda"].event(owner, e.id, calendar)?.fileTag).toBeTruthy();
    await engine.changeEvent({ of, calendar, event: e.id, revision: e.revision!, edit: { title, when, where } });
    expect(engine.calendar(range).events[0].title).toBe(title);
  }
});

test("an assistant edit of a newly created meeting can be confirmed after sync", async () => {
  const { engine, store, soon, range, titles } = place();
  const { of } = await engine.addCalendar({ user: "me@x.org", password: "good" });
  await until(() => !engine["shelves"].busy(of) && engine.calendars().list[0].at);
  const link = "https://meet.example.org/team", title = "Team meeting";
  await engine.createEvent({ of, title, when: { start: soon, end: soon + HOUR }, where: link, people: [{ name: "Jo", email: "jo@x.org" }] });
  const h = { engine, store } as Hands, tool = TOOLS.find((x) => x.name === "change_event")!;
  const plan = await tool.run(h, { action: "edit", day: dayName(new Date(soon)), title, new_title: "Team review", where: "Room 2" });
  await Bun.sleep(2);
  await engine["shelves"].refresh(of, range);
  expect(titles()).toEqual([title]);
  carry(h, plan.work!, []).after!();
  await until(() => titles()[0] === "Team review");
  expect(engine.calendar(range).events[0]).toMatchObject({ link, where: "Room 2" });
});

test("adding or changing a room keeps the meeting link stored in the location", async () => {
  const { dav, engine, range, put, titles } = place(), path = "/cal/me/main/a.ics";
  const link = "https://meet.example.org/join/123?room=5&key=abc";
  put(path, "SUMMARY:Hybrid", `LOCATION:${link}`);
  await engine.addCalendar({ user: "me@x.org", password: "good" });
  await until(() => titles().length === 1);
  expect(engine.calendar(range).events[0]).toMatchObject({ where: "", link });
  for (const where of ["Room 3", "Room 4", ""]) {
    const e = engine.calendar(range).events[0];
    await engine.changeEvent({ of: e.of, calendar: e.calendar, event: e.id, revision: e.revision!, edit: { title: e.title, when: e.when, where } });
    const text = dav.files.get(path)!;
    expect(feed(text, { ...range, calendar: e.calendar, zone: "UTC" })!.events[0]).toMatchObject({ where, link });
    expect(text.replace(/\r\n /g, "").split(link)).toHaveLength(2);
  }
});

test("an event without a duration can be renamed without rewriting its times", async () => {
  const { dav, engine, range, soon, stamp, titles } = place();
  for (const id of ["instant", "same"]) {
    dav.files.set(`/cal/me/main/${id}.ics`, file(ev(id, "SUMMARY:Call", `DTSTART:${stamp(soon)}`, ...(id === "same" ? [`DTEND:${stamp(soon)}`] : []))));
  }
  await engine.addCalendar({ user: "me@x.org", password: "good" });
  await until(() => titles().length === 2);
  for (const e of engine.calendar(range).events) {
    expect(e.when).toEqual({ start: soon, end: soon });
    const key = { of: e.of, calendar: e.calendar, event: e.id, revision: e.revision! };
    const edit = { title: "Check in", where: "Office", when: e.when };
    await expect(engine.changeEvent({ ...key, edit: { ...edit, when: { start: soon, end: soon - HOUR } } })).rejects.toThrow("beginning");
    await engine.changeEvent({ ...key, edit });
    const text = dav.files.get(`/cal/me/main/${e.id}.ics`)!;
    expect(text.includes("DTEND:")).toBe(e.id === "same");
    expect(feed(text, { ...range, calendar: e.calendar, zone: "UTC" })!.events[0]).toMatchObject(edit);
  }
});

test("a changed event or a failed write cannot be overwritten or removed", async () => {
  const { dav, engine, range, put, titles } = place(), path = "/cal/me/main/a.ics";
  put(path, "SUMMARY:Walk", "LOCATION:Park");
  await engine.addCalendar({ user: "me@x.org", password: "good" });
  await until(() => titles().length === 1);
  const e = engine.calendar(range).events[0], key = { of: e.of, calendar: e.calendar, event: e.id, revision: e.revision! };
  const edit = { title: "Run", where: "Park", when: e.when };
  for (const change of [{ edit }, { remove: true as const }]) {
    dav.clash = 1;
    await expect(engine.changeEvent({ ...key, ...change })).rejects.toThrow("has changed");
    expect(dav.clash).toBe(0);
    expect(titles()).toEqual(["Walk"]);
  }
  // A newer version may have changed only a field the editor does not show.
  put(path, "SUMMARY:Walk", "LOCATION:Park", "DESCRIPTION:New notes");
  await expect(engine.changeEvent({ ...key, remove: true })).rejects.toThrow("has changed");
  put(path, "SUMMARY:Walk", "LOCATION:Lake");
  const n = dav.asked.length;
  await expect(engine.changeEvent({ ...key, edit })).rejects.toThrow("has changed");
  await expect(engine.changeEvent({ ...key, remove: true })).rejects.toThrow("has changed");
  expect(dav.asked.slice(n).every((x) => x === `GET ${path}`)).toBe(true);
  expect(dav.files.get(path)).toContain("LOCATION:Lake");
  await expect(engine.changeEvent({ ...key, edit: { ...edit, when: { day: "2027-02-30", until: "2027-03-03" } } })).rejects.toThrow("beginning");
});

test("subscriptions, read-only calendars, invitations and series cannot be edited or deleted", async () => {
  const { dav, engine, range, put, titles, soon, stamp } = place();
  put("/cal/me/main/a.ics", "SUMMARY:Invitation", "ORGANIZER:mailto:jo@x.org", "ATTENDEE:mailto:me@x.org");
  put("/cal/me/main/r.ics", "SUMMARY:Series", "RRULE:FREQ=DAILY;COUNT=2");
  put("/cal/me/main/c.ics", "SUMMARY:Cancelled", "STATUS:CANCELLED");
  put("/cal/me/other/b.ics", "SUMMARY:Read only");
  dav.web = file(ev("web", `DTSTART:${stamp(soon)}`, "SUMMARY:Web"));
  await engine.addCalendar({ user: "me@x.org", password: "good" });
  await engine.addCalendar({ url: `${dav.url}/public.ics` });
  await until(() => titles().length === 6);
  for (const e of engine.calendar(range).events) {
    expect(e.revision).toBeUndefined();
    const key = { of: e.of, calendar: e.calendar, event: e.id, revision: "" };
    await expect(engine.changeEvent({ ...key, remove: true })).rejects.toThrow("has changed");
    await expect(engine.changeEvent({ ...key, edit: { title: "No", where: "", when: { start: soon, end: soon + HOUR } } })).rejects.toThrow("has changed");
  }
  expect(dav.asked.some((x) => /^(PUT|DELETE)/.test(x))).toBe(false);
});

test("a tool prepares an all-day change or deletion and waits for confirmation", async () => {
  const { dav, engine, store, soon, range, titles } = place(), path = "/cal/me/main/a.ics";
  const day = dayName(new Date(soon)), tomorrow = dayName(new Date(new Date(soon).setDate(new Date(soon).getDate() + 1)));
  dav.files.set(path, file(ev("day", `DTSTART;VALUE=DATE:${day.replace(/-/g, "")}`, "SUMMARY:Trip")));
  await engine.addCalendar({ user: "me@x.org", password: "good" });
  await until(() => titles().length === 1);
  const h = { engine, store, look: {} } as Hands, tool = TOOLS.find((x) => x.name === "change_event")!;
  const reminders = TOOLS.find((x) => x.name === "change_reminders")!;
  await reminders.run(h, { day, title: "Trip", days: [0] });
  const atNine = (date: string) => due(engine.calendar(range).events, h.look.reminders!, {}, Date.parse(`${date}T09:00`));
  expect(tool.effect).toBe("ask");
  const r = await tool.run(h, { action: "edit", day, title: "Trip", new_day: tomorrow, new_title: "Away" });
  expect(r.plan?.do).toBe("event_edit");
  const yes = carry(h, r.work!, []);
  expect(titles()).toEqual(["Trip"]);
  expect(atNine(day).ring).toHaveLength(1);
  yes.after!();
  await until(() => titles()[0] === "Away");
  expect(engine.calendar(range).events[0].when).toMatchObject({ day: tomorrow });
  expect(atNine(day).ring).toHaveLength(0);
  expect(atNine(day).next).toBe(Date.parse(`${tomorrow}T09:00`));
  expect(dav.files.get(path)).toContain(`DTSTART;VALUE=DATE:${tomorrow.replace(/-/g, "")}`);
  const remove = await tool.run(h, { action: "delete", day: tomorrow, title: "Away" });
  expect(remove.plan?.do).toBe("event_delete");
  expect(dav.files.has(path)).toBe(true);
  expect(atNine(tomorrow).ring).toHaveLength(1);
  carry(h, remove.work!, []).after!();
  await until(() => !titles().length);
  expect(dav.files.has(path)).toBe(false);
  expect(atNine(tomorrow).ring).toHaveLength(0);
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

test("a calendar tells when its next events are, and its last ones when none is ahead", async () => {
  const { dav, engine, soon, stamp, put, titles } = place();
  put("/cal/me/main/a.ics", "SUMMARY:Now");
  const lesson = (n: number, at: number, ...more: string[]) => { const path = `/cal/me/other/${n}.ics`; dav.files.set(path, file(ev(path, `DTSTART:${stamp(at)}`, `DTEND:${stamp(at + HOUR)}`, `SUMMARY:Lesson ${n}`, ...more))); };
  // Nothing of it lies in the week that is shown first.
  for (let n = 1; n <= 7; n++) lesson(n, soon + (30 + n) * DAY);
  lesson(8, soon + 20 * DAY, "STATUS:CANCELLED");
  lesson(9, soon - 20 * DAY);
  dav.bump("other");
  const { of } = await engine.addCalendar({ user: "me@x.org", password: "good" });
  await until(() => titles().length === 1);
  const [main, other] = engine.calendars().list, near = () => engine.near({ of, id: other.id });
  await until(() => near().events.length > 0);
  expect(near()).toMatchObject({ past: false, events: [1, 2, 3, 4, 5].map((n) => ({ title: `Lesson ${n}`, of, calendar: other.id })) });
  expect(engine.near({ of, id: main.id }).events.map((e) => e.title)).toEqual(["Now"]);
  // A hidden one is asked about as well: that is how one finds out what is in it.
  engine.setCalendar({ of, id: other.id, hidden: true });
  expect(near().events.length).toBe(5);
  for (let n = 1; n <= 8; n++) dav.files.delete(`/cal/me/other/${n}.ics`);
  lesson(10, soon - 40 * DAY);
  dav.bump("other");
  engine.wake({ lost: true });
  await until(() => near().past && near().events.length === 2);
  expect(near().events.map((e) => e.title)).toEqual(["Lesson 9", "Lesson 10"]);
  expect(engine.near({ of, id: "gone" })).toEqual({ events: [], past: false });
  expect(engine.near({ of: "gone", id: "" })).toEqual({ events: [], past: false });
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

test("an event a mail settles is said to be there once a calendar has it, not when another one lies at that hour", async () => {
  const { engine, store, soon, put, titles } = place();
  put("/cal/me/main/a.ics", "SUMMARY:Thesis talk with Helen");
  const { of } = await engine.addCalendar({ user: "me@x.org", password: "good" });
  await until(() => titles().length === 1);
  const { id } = store.add("me@x.org", "inbox", 1, parse(Buffer.from("From: Helen <helen@uni.example>\r\nTo: me@x.org\r\nSubject: Thesis\r\nMessage-ID: <1@uni.example>\r\nDate: Mon, 7 Dec 2026 10:00:00 +0100\r\n\r\nx\r\n")), { unread: true, starred: false, verified: null, partial: false });
  store.saveDigest(id, store.language, { subject: "s", gist: "g", points: [], todo: null, archive: false, recall: "r", rule: null });
  const when = { start: soon, end: soon + HOUR };
  const mail = (...events: { title: string; when: object; where: string }[]) => { store.judge(id, store.language, { events: events as any }); return engine.offered({ id }); };
  expect(mail({ title: "和 Helen 讨论论文", when, where: "" })[0].there).toBe(true);
  expect(mail({ title: "Dentist", when, where: "" })[0].there).toBe(false);
  expect(mail({ title: "Thesis talk with Helen", when: { start: soon + HOUR, end: soon + 2 * HOUR }, where: "" })[0].there).toBe(false);
  // Put in from the mail, it stays there under whatever name and hour the person gave it.
  const [e] = mail({ title: "Dentist", when: { start: soon + 5 * HOUR, end: soon + 6 * HOUR }, where: "Main St" });
  await engine.createEvent({ of, title: "Teeth", when: { start: soon + 7 * HOUR, end: soon + 8 * HOUR }, where: "", people: [], from: { id, key: e.key } });
  expect(titles()).toContain("Teeth");
  expect(engine.offered({ id })[0].there).toBe(true);
});

test("an event put in from a mail and then deleted from the calendar can be added again", async () => {
  const { engine, store, soon, range, titles } = place();
  const { of } = await engine.addCalendar({ user: "me@x.org", password: "good" });
  const { id } = store.add("me@x.org", "inbox", 1, parse(Buffer.from("From: Helen <helen@uni.example>\r\nTo: me@x.org\r\nSubject: Thesis\r\nMessage-ID: <1@uni.example>\r\n\r\nx\r\n")), { unread: true, starred: false, verified: null, partial: false });
  store.saveDigest(id, store.language, { subject: "s", gist: "g", points: [], todo: null, archive: false, recall: "r", rule: null, events: [{ title: "Dentist", when: { start: soon, end: soon + HOUR }, where: "" }] });
  const [e] = engine.offered({ id });
  await engine.createEvent({ of, title: e.title, when: e.when, where: "", people: [], from: { id, key: e.key } });
  await until(() => engine.calendar(range).events.some((x) => x.title === "Dentist" && x.revision));
  expect(engine.offered({ id })[0].there).toBe(true);
  const x = engine.calendar(range).events.find((x) => x.title === "Dentist")!;
  await engine.changeEvent({ of, calendar: x.calendar, event: x.id, revision: x.revision!, remove: true });
  await until(() => !titles().includes("Dentist"));
  expect(engine.offered({ id }).map((e) => e.there)).toEqual([false]);
});

test("another event made from the same mail does not mark the offered one as added", async () => {
  const { engine, store, soon, titles } = place();
  await engine.addCalendar({ user: "me@x.org", password: "good" });
  store.saveAccount({ email: "me@x.org", name: "Me", kind: "demo", imap: { host: "", port: 0 }, smtp: { host: "", port: 0 } });
  const { id } = store.add("me@x.org", "inbox", 1, parse(Buffer.from("From: Helen <helen@uni.example>\r\nTo: me@x.org\r\nSubject: Thesis\r\nMessage-ID: <1@uni.example>\r\n\r\nx\r\n")), { unread: true, starred: false, verified: null, partial: false });
  store.saveDigest(id, store.language, { subject: "s", gist: "g", points: [], todo: null, archive: false, recall: "r", rule: null, events: [{ title: "Dentist", when: { start: soon, end: soon + HOUR }, where: "" }] });
  const h = { engine, store, past: { "me@x.org": 50 }, look: {}, sets: new Map(), seen: new Set(), signal: new AbortController().signal } as unknown as Hands;
  const later = new Date(soon + 4 * DAY), p = (n: number) => String(n).padStart(2, "0");
  const r = TOOLS.find((t) => t.name === "add_event")!.run(h, { title: "Fill in the forms", day: `${later.getFullYear()}-${p(later.getMonth() + 1)}-${p(later.getDate())}`, start: "09:00", mail: id }) as any;
  await carry(h, r.work, []).after!();
  await until(() => titles().includes("Fill in the forms"));
  await Bun.sleep(50);
  expect(titles()).not.toContain("Dentist");
  expect(engine.offered({ id }).map((e) => e.there)).toEqual([false]);
});
