import { expect, test } from "bun:test";
import { Agenda } from "../agenda";
import { Store } from "../store";
import type { Dated, Reminders } from "../types";
import { due, eventKey, later, ruleFor, shelfKey, startOf, type Receipts } from "../../reminders";

const minute = 60_000, start = new Date(2026, 2, 8, 14).getTime();
const meeting = { of: "one", calendar: "work", uid: "a", id: "a#1", when: { start, end: start + 60 * minute }, answer: "own", series: true } as Dated;
const shelf = shelfKey("one", "work"), key = eventKey(meeting);
const run = (before: number, rules: Reminders = {}, receipts: Receipts = {}, events = [meeting]) => due(events, rules, receipts, start - minute * before);

test("calendar and occurrence choices replace defaults independently, including off", () => {
  expect(run(16).next).toBe(start - 15 * minute);
  expect(due([meeting], {}, {}, start - 5 * minute, new Set()).ring).toHaveLength(0);
  expect(due([meeting], {}, {}, start - 5 * minute, new Set([shelf])).ring).toHaveLength(1);
  expect(run(15).ring).toHaveLength(1);
  const r = { all: { timed: [30], days: [1] }, [shelf]: { timed: [] }, [key]: { timed: [10, 5] } };
  expect(ruleFor(r, shelf, key)).toMatchObject({ timed: [10, 5], days: [1] });
  expect(run(15, r).next).toBe(start - 10 * minute);
  expect(run(0, r, {}, [{ ...meeting, id: "a#2" }]).ring).toHaveLength(0);
  expect(run(30, r, {}, [{ ...meeting, calendar: "other" }]).ring).toHaveLength(1);
});

test("one catch-up on wake, no repeats on refresh, another reminder at the start", () => {
  const r = { all: { timed: [30, 15, 0] } };
  const { ring, next } = run(7, r);
  expect(ring).toHaveLength(1);
  expect(next).toBe(start);
  const seen = { [ring[0].key]: ring[0].receipt };
  expect(run(6, r, seen).ring).toHaveLength(0);
  expect(run(0, r, seen).ring).toHaveLength(1);
  expect(run(-1, r).ring).toHaveLength(0);
  expect(run(-0.1).ring).toHaveLength(0);
  expect(run(3, r, seen, [{ ...meeting, id: "other", calendar: "other" }]).ring).toHaveLength(0);
});

test("snooze once for five minutes, discard it on reschedule or cancellation", () => {
  const r = { [key]: later(meeting, start - 12 * minute) };
  expect(run(11, r).next).toBe(start - 7 * minute);
  const { ring } = run(7, r);
  expect(ring).toHaveLength(1);
  expect(run(6, r, { [ring[0].key]: ring[0].receipt }).ring).toHaveLength(0);
  for (const patch of [{ off: true }, { answer: "declined" }]) expect(run(6, r, {}, [{ ...meeting, ...patch } as Dated]).ring).toHaveLength(0);
  const moved = { ...meeting, when: { start: start + 60 * minute, end: start + 90 * minute } };
  expect(run(6, r, {}, [moved]).next).toBe(start + 45 * minute);
  expect(run(6, r, {}, [moved]).ring).toHaveLength(0);
});

test("all day reminders use the local calendar day, including across daylight saving", () => {
  const e = { ...meeting, when: { day: "2026-03-08", until: "2026-03-10" } };
  const nine = (day: number) => new Date(2026, 2, day, 9).getTime();
  expect(startOf(e)).toBe(new Date(2026, 2, 8).getTime());
  expect(due([e], {}, {}, nine(8)).ring).toHaveLength(0);
  const r = { all: { days: [1, 0] } };
  expect(due([e], r, {}, nine(6)).next).toBe(nine(7));
  expect(due([e], r, {}, nine(7)).next).toBe(nine(8));
  expect(due([e], r, {}, nine(8)).ring).toHaveLength(1);
  expect(due([e], r, {}, nine(9)).ring).toHaveLength(0);
});

test("two distinct events at the same time, and a copy in a second calendar", () => {
  const copy = { ...meeting, calendar: "copy" }, other = { ...meeting, uid: "b", id: "b" };
  const { ring } = run(15, {}, {}, [meeting, copy, other]);
  expect(ring.map((n) => n.receipt.event)).toEqual([key, eventKey(other)]);
  expect(ring[0].receipt.id).not.toBe(ring[1].receipt.id);
  const saved = JSON.parse(JSON.stringify({ [ring[0].key]: ring[0].receipt }));
  const moved = { ...meeting, when: { start: start + 10 * minute, end: start + 70 * minute } };
  expect(run(10, {}, saved, [moved]).next).toBe(start - 5 * minute);
  expect(run(5, {}, saved, [moved]).ring).toHaveLength(1);
});

test("snoozing a delivered reminder survives wake and does not cancel later alerts", () => {
  const { ring } = run(15), saved = { [ring[0].key]: ring[0].receipt };
  const r = { [key]: { ...later(meeting, start - 15 * minute), timed: [15, 0] } };
  const wake = run(3, r, saved);
  expect(wake.ring[0].receipt.id).toBe(ring[0].receipt.id);
  expect(wake.next).toBe(start);
  expect(run(1, r, { [ring[0].key]: wake.ring[0].receipt }).ring).toHaveLength(0);
  expect(run(1, { [key]: { timed: [] } }, saved).ring).toHaveLength(0);
});

test("refreshing either copy of a meeting keeps its calendar and occurrence reminders", () => {
  const store = new Store(":memory:"), agenda = new Agenda(store, async () => {}, () => null, () => {});
  const owner = { account: "me@example.org", as: "one" }, range = { from: start - 60 * minute, to: start + 90 * minute };
  const fill = (calendar: string) => agenda.fill(owner, calendar, [{
    id: meeting.id, uid: meeting.uid, calendar, when: meeting.when, title: "Weekly meeting", where: "",
    organizer: null, invited: [], mine: true, answer: "own", off: false, free: false, series: true,
  }], range, start - 60 * minute);
  const read = (hidden?: Set<string>) => agenda.between(owner, range, true, hidden).events.map((e) => ({ ...e, of: owner.as, account: owner.account }));
  try {
    fill("A"); fill("B");
    const first = read()[0], event = eventKey(first), calendar = shelfKey(first.of, first.calendar);
    const snooze = later(first, start - 12 * minute);
    for (const name of ["A", "B"]) {
      fill(name);
      const events = read();
      expect(run(10, { [event]: { timed: [] } }, {}, events).ring).toHaveLength(0);
      expect(run(10, { [event]: { timed: [5] } }, {}, events).next).toBe(start - 5 * minute);
      expect(run(10, { [event]: snooze }, {}, events).next).toBe(start - 7 * minute);
      expect(run(30, { [calendar]: { timed: [30] } }, {}, events).ring).toHaveLength(1);
      expect(events.map(eventKey)).toEqual([event]);
    }
    expect(read(new Set(["A"])).map((e) => e.calendar)).toEqual(["B"]);
  } finally { agenda.close(); store.db.close(); }
});
