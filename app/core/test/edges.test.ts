// Hours that exist twice or not at all, and other corners of calendar files and of what is said.
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { heard } from "../saying";
import { feed } from "../feed";
import { read } from "../invite";
import { TOOLS } from "../tools";
const zone = "America/New_York", before = process.env.TZ;
afterEach(() => { setSystemTime(); if (before === undefined) delete process.env.TZ; else process.env.TZ = before; });
const at = Date.parse;
const lines = (...data: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "METHOD:REQUEST", "BEGIN:VEVENT", "UID:meeting", ...data, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
const events = (...data: string[]) => feed(lines(...data), { zone, calendar: "one", from: at("2027-01-01"), to: at("2028-01-01") })!.events;
const action = (day: string, start: string, end?: string) => (TOOLS.find(t => t.name === "add_event")!.run({ engine: { calendarOf: { may: true }, wouldMeet: () => [] } } as any, { title: "Review", day, start, end }) as any).work.made;

test("rdate-duration", () => {
  const list = events("DTSTART;TZID=America/New_York:20270301T120000", "DURATION:P1D", "RDATE;TZID=America/New_York:20270313T120000");
  expect(list[1].when).toEqual({ start: at("2027-03-13T17:00Z"), end: at("2027-03-14T16:00Z") });
});

test("rdate-period", () => {
  const list = events("DTSTART:20270301T120000Z", "DURATION:PT1H", "RDATE;VALUE=PERIOD:20270313T120000Z/20270313T150000Z");
  expect(list[1].when).toEqual({ start: at("2027-03-13T12:00Z"), end: at("2027-03-13T15:00Z") });
});

test("custom-zone-gap", () => {
  const data = lines("DTSTART;TZID=Office:20270313T023000", "DURATION:PT30M", "RRULE:FREQ=DAILY;COUNT=3")
    .replace("BEGIN:VEVENT", ["BEGIN:VTIMEZONE", "TZID:Office", "BEGIN:STANDARD", "DTSTART:20261101T020000", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "END:STANDARD",
      "BEGIN:DAYLIGHT", "DTSTART:20270314T020000", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "END:DAYLIGHT", "END:VTIMEZONE", "BEGIN:VEVENT"].join("\r\n"));
  const list = feed(data, { zone: "UTC", calendar: "one", from: at("2027-03-10"), to: at("2027-03-20") })!.events;
  expect(list.map(e => new Date((e.when as any).start).toISOString().slice(0, 16))).toEqual(["2027-03-13T07:30", "2027-03-15T06:30", "2027-03-16T06:30"]);
});

test("duration-seconds", () => {
  const data = ["DTSTART:20270313T120000Z", "DURATION:PT90S"];
  const want = { start: at("2027-03-13T12:00Z"), end: at("2027-03-13T12:01:30Z") };
  expect([events(...data)[0].when, read(lines(...data))!.when]).toEqual([want, want]);
});

test("overnight-02", () => {
  process.env.TZ = zone;
  const natural = heard("Shift 2027-03-12 23:00-02:00", new Date(2027, 2, 10))!;
  expect(natural.when).toEqual(action("2027-03-12", "23:00", "02:00").when);
});

test("spring-input", () => {
  process.env.TZ = zone;
  const now = new Date(2027, 2, 10);
  const natural = heard("Exam 2027-03-14 02:30", now);
  const tool = (() => { try { return action("2027-03-14", "02:30"); } catch { return null; } })();
  expect([natural?.when ?? null, tool?.when ?? null]).toEqual([null, null]);
});

test("invalid-tool-day", () => {
  process.env.TZ = zone;
  expect(() => action("2027-02-30", "09:00")).toThrow();
});
