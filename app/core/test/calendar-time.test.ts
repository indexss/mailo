// Days and hours where clocks change, and days there are not.
import { afterEach, expect, test } from "bun:test";
import { heard } from "../saying";
import { feed } from "../feed";
import { read } from "../invite";
import { TOOLS } from "../tools";

const zone = "America/New_York", before = process.env.TZ;
afterEach(() => { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; });
const at = Date.parse;
const lines = (...data: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "METHOD:REQUEST", "BEGIN:VEVENT", "UID:meeting", ...data, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
const events = (...data: string[]) => feed(lines(...data), { zone, calendar: "one", from: at("2027-01-01"), to: at("2028-01-01") })!.events;
// overnight words and add_event preserve the end hour across spring DST.
test("overnight", () => {
  process.env.TZ = zone;
  const natural = heard("Night shift 2027-03-13 23:00-13:00", new Date(2027, 2, 10))!;
  const action = TOOLS.find(t => t.name === "add_event")!.run({ engine: { calendarOf: { may: true }, wouldMeet: () => [] } } as any,
    { title: "Night shift", day: "2027-03-13", start: "23:00", end: "13:00" }) as any;
  const want = { start: at("2027-03-14T04:00Z"), end: at("2027-03-14T17:00Z") };
  expect([natural.when, action.work.made.when]).toEqual([want, want]);
});
// an impossible explicit date with an hour must not turn into today.
test("invalid-day", () => {
  expect(heard("Exam 2027-02-30 10:00", new Date(2027, 0, 5, 8))).toBeNull();
});
// EXDATE cancels an explicit RDATE too.
test("exdate", () => {
  const list = events("DTSTART:20270301T120000Z", "RDATE:20270303T120000Z", "EXDATE:20270303T120000Z");
  expect(list.map(x => x.when)).toHaveLength(1);
});
// recurring nonexistent spring hour is skipped without consuming COUNT.
test("gap", () => {
  const list = events("DTSTART;TZID=America/New_York:20270313T023000", "DURATION:PT30M", "RRULE:FREQ=DAILY;COUNT=3");
  expect(list.map(e => new Date((e.when as { start: number }).start).toISOString().slice(0, 16)))
    .toEqual(["2027-03-13T07:30", "2027-03-15T06:30", "2027-03-16T06:30"]);
});
// one local calendar day of duration is 23 hours across spring DST.
test("duration", () => {
  const data = ["DTSTART;TZID=America/New_York:20270313T120000", "DURATION:P1D"];
  const want = { start: at("2027-03-13T17:00Z"), end: at("2027-03-14T16:00Z") };
  expect([events(...data)[0].when, read(lines(...data))!.when]).toEqual([want, want]);
});
// a weekly 9am occurrence on either side of DST stays at 9am.
test("weekly-control", () => {
  const list = events("DTSTART;TZID=America/New_York:20270307T090000", "DURATION:PT1H", "RRULE:FREQ=WEEKLY;COUNT=2");
  expect(list.map(e => (e.when as {start: number}).start)).toEqual([at("2027-03-07T14:00Z"), at("2027-03-14T13:00Z")]);
});
