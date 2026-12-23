import { expect, test } from "bun:test";
import { inviteOf, read } from "../invite";
import { parse } from "../mime";

const file = (event: string[], more: { method?: string; zones?: string[] } = {}) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", ...(more.method === "" ? [] : [`METHOD:${more.method ?? "REQUEST"}`]), ...(more.zones ?? []), "BEGIN:VEVENT", "UID:one@example.org", ...event, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
const at = (iso: string) => Date.parse(iso);

test("reads an invitation as Google writes it", () => {
  const i = read(file([
    "DTSTART:20270105T113000Z", "DTEND:20270105T114500Z", "DTSTAMP:20261223T182713Z", "SEQUENCE:2", "STATUS:CONFIRMED",
    "ORGANIZER;CN=Helen Moore:mailto:helen@example.org",
    "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;CN=\"Me, my", "  self\";X-NUM-GUESTS=0:mailto:me@x.org",
    "X-GOOGLE-CONFERENCE:https://meet.example.org/abc", "LOCATION:Room 1\\, second floor", "SUMMARY:组会：进", " 度\\; 计划",
  ]))!;
  expect(i).toMatchObject({ uid: "one@example.org", sequence: 2, stamp: at("2026-12-23T18:27:13Z"), off: false, title: "组会：进度; 计划", where: "Room 1, second floor", link: "https://meet.example.org/abc" });
  expect(i.when).toEqual({ start: at("2027-01-05T11:30:00Z"), end: at("2027-01-05T11:45:00Z") });
  expect(i.organizer).toEqual({ name: "Helen Moore", email: "helen@example.org" });
  expect(i.invited).toEqual([{ name: "Me, my self", email: "me@x.org" }]);
  expect(i.repeats).toBeUndefined();
});

test("whole days stay dates, and the end is the day after the last", () => {
  expect(read(file(["DTSTART;VALUE=DATE:20270105", "DTEND;VALUE=DATE:20270106"]))!.when).toEqual({ day: "2027-01-05", until: "2027-01-06" });
  expect(read(file(["DTSTART;VALUE=DATE:20270131"]))!.when).toEqual({ day: "2027-01-31", until: "2027-02-01" });
  expect(read(file(["DTSTART;VALUE=DATE:20270105", "DURATION:P3D"]))!.when).toEqual({ day: "2027-01-05", until: "2027-01-08" });
});

test("counts a zone of the common list, over midnight and on both sides of the change of clocks", () => {
  const when = (tz: string, a: string, b: string) => read(file([`DTSTART;TZID=${tz}:${a}`, `DTEND;TZID=${tz}:${b}`]))!.when;
  expect(when("Asia/Tokyo", "20270106T090000", "20270106T093000")).toEqual({ start: at("2027-01-06T00:00:00Z"), end: at("2027-01-06T00:30:00Z") });
  expect(when("America/New_York", "20270105T233000", "20270106T003000")).toEqual({ start: at("2027-01-06T04:30:00Z"), end: at("2027-01-06T05:30:00Z") });
  expect(when("America/New_York", "20270313T120000", "20270314T120000")).toEqual({ start: at("2027-03-13T17:00:00Z"), end: at("2027-03-14T16:00:00Z") });
  expect(when("/freeassociation.sourceforge.net/Europe/Berlin", "20270701T100000", "20270701T110000")).toEqual({ start: at("2027-07-01T08:00:00Z"), end: at("2027-07-01T09:00:00Z") });
});

const eastern = (name: string) => ["BEGIN:VTIMEZONE", `TZID:${name}`,
  "BEGIN:STANDARD", "DTSTART:16010101T020000", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=1SU;BYMONTH=11", "END:STANDARD",
  "BEGIN:DAYLIGHT", "DTSTART:16010101T020000", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=2SU;BYMONTH=3", "END:DAYLIGHT", "END:VTIMEZONE"];

test("reads the zones Outlook names in its own way from the rules in the mail", () => {
  const when = (a: string) => (read(file([`DTSTART;TZID=Eastern Standard Time:${a}`, "DURATION:PT1H30M"], { zones: eastern("Eastern Standard Time") }))!.when as { start: number }).start;
  expect(when("20270104T113000")).toBe(at("2027-01-04T16:30:00Z"));
  expect(when("20270704T113000")).toBe(at("2027-07-04T15:30:00Z"));
  // The second Sunday in March, the first in November.
  expect(when("20270314T013000")).toBe(at("2027-03-14T06:30:00Z"));
  expect(when("20270314T033000")).toBe(at("2027-03-14T07:30:00Z"));
  expect(when("20271107T033000")).toBe(at("2027-11-07T08:30:00Z"));
  const plain = ["BEGIN:VTIMEZONE", "TZID:Greenwich Standard Time", "BEGIN:STANDARD", "DTSTART:16010101T000000", "TZOFFSETFROM:+0000", "TZOFFSETTO:+0000", "END:STANDARD", "END:VTIMEZONE"];
  expect(read(file(["DTSTART;TZID=\"Greenwich Standard Time\":20270104T113000", "DTEND;TZID=\"Greenwich Standard Time\":20270104T120000"], { zones: plain }))!.when).toEqual({ start: at("2027-01-04T11:30:00Z"), end: at("2027-01-04T12:00:00Z") });
  const last = eastern("Somewhere").map((l) => l.replace("BYDAY=1SU;BYMONTH=11", "BYDAY=-1SU;BYMONTH=10").replace("BYDAY=2SU;BYMONTH=3", "BYDAY=-1SU;BYMONTH=3"));
  const some = (a: string) => (read(file([`DTSTART;TZID=Somewhere:${a}`], { zones: last }))!.when as { start: number }).start;
  expect(some("20270327T120000")).toBe(at("2027-03-27T17:00:00Z"));
  expect(some("20270328T120000")).toBe(at("2027-03-28T16:00:00Z"));
  expect(some("20271031T120000")).toBe(at("2027-10-31T17:00:00Z"));
});

test("a clock nobody can place is shown as it was written", () => {
  expect(read(file(["DTSTART;TZID=Moon Base:20270104T113000", "DTEND;TZID=Moon Base:20270104T120000"]))!.when).toEqual({ says: "2027-01-04 11:30 (Moon Base) – 2027-01-04 12:00 (Moon Base)" });
  expect(read(file(["DTSTART:20270104T113000"]))!.when).toEqual({ says: "2027-01-04 11:30" });
});

test("tells a series, one time of it, and what was called off", () => {
  expect(read(file(["DTSTART:20270105T113000Z", "RRULE:FREQ=WEEKLY;COUNT=3"]))!.repeats).toBe("weekly");
  expect(read(file(["DTSTART:20270106T123000Z", "RECURRENCE-ID:20270106T113000Z"]))!.only).toBe(String(at("2027-01-06T11:30:00Z")));
  expect(read(file(["DTSTART:20270105T113000Z"], { method: "CANCEL" }))!.off).toBe(true);
});

test("takes nothing else for an invitation", () => {
  expect(read(file(["DTSTART:20270105T113000Z"], { method: "REPLY" }))).toBeNull();
  expect(read(file(["DTSTART:20270105T113000Z"], { method: "PUBLISH" }))).toBeNull();
  expect(read(file(["DTSTART:20270105T113000Z"], { method: "" }))).toBeNull();
  expect(read(file(["SUMMARY:No time"]))).toBeNull();
  expect(read("BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\n" + "BEGIN:X\r\n".repeat(5000))).toBeNull();
  expect(read("nonsense")).toBeNull();
  // Two different events in one file.
  expect(read(file(["DTSTART:20270105T113000Z", "END:VEVENT", "BEGIN:VEVENT", "UID:two@example.org", "DTSTART:20270105T113000Z"]))).toBeNull();
});

test("an address that is none, and text that would turn itself around, do no harm", () => {
  const i = read(file(["DTSTART:20270105T113000Z", "ORGANIZER;CN=X:javascript:alert(1)", "ATTENDEE:invalid", "SUMMARY:a\u202eb\\nc", "X-GOOGLE-CONFERENCE:http://plain.example.org/"]))!;
  expect(i).toMatchObject({ organizer: null, invited: [], title: "ab c" });
  expect(i.link).toBeUndefined();
});

test("finds the calendar part of a mail, named or not", () => {
  const ics = Buffer.from(file(["DTSTART:20270105T113000Z", "SUMMARY:Kaffee"])).toString("base64");
  const m = (type: string) => parse(`From: a@b.org\r\nSubject: x\r\nContent-Type: multipart/mixed; boundary=q\r\n\r\n--q\r\nContent-Type: text/plain\r\n\r\nHi\r\n--q\r\nContent-Type: ${type}\r\nContent-Transfer-Encoding: base64\r\n\r\n${ics}\r\n--q--\r\n`);
  expect(inviteOf(m("text/calendar; charset=utf-8; method=REQUEST").attachments)!.title).toBe("Kaffee");
  expect(inviteOf(m("application/ics; name=\"invite.ics\"").attachments)!.title).toBe("Kaffee");
  expect(inviteOf(m("application/pdf; name=\"a.pdf\"").attachments)).toBeNull();
});
