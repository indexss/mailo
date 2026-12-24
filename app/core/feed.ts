// Reads and writes calendars as files (iCalendar, RFC 5545): those that are subscribed to, and those a calendar server hands out.
// What repeats is written there once; here every time of it becomes an event of its own.
import { type Clock, clock, daysOf, inZone, length, link, next, of, onWall, type Part, person, tree, wall, words, plainUid } from "./invite";
import type { Answer, EventEdit, Happening, Made } from "./types";

const MINUTE = 60_000, DAY = 86_400_000;
const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
/** A calendar with more than that is not read to its end, and an event is not repeated more often. */
export const LARGEST = 20_000_000;
const TIMES = 20_000, STEPS = 100_000;

type By = { day: number; nth: number };
const numbers = (s: string | undefined) => (s ? s.split(",").map(Number).filter((n) => Number.isInteger(n)) : []);
const dayOf = (y: number, m: number, d: number) => { const t = Date.UTC(y, m, d); return new Date(t).getUTCMonth() === ((m % 12) + 12) % 12 ? t : NaN; };

/** The times a rule names, on the wall clock, from `first` on; null for a rule mailo does not know. What lies before `from` may be left out. An hour that is never `there` is none of them. */
export function* turns(first: number, rule: string, from: number, to: number, there: (w: number) => boolean = () => true): Generator<number> {
  const r = Object.fromEntries(rule.toUpperCase().split(";").map((x) => x.split("=") as [string, string])), every = Math.max(1, Number(r.INTERVAL) || 1), most = r.COUNT ? Number(r.COUNT) : Infinity;
  const by: By[] = (r.BYDAY ?? "").split(",").flatMap((x) => { const m = x.match(/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/); return m ? { day: DAYS.indexOf(m[2]), nth: Number(m[1] ?? 0) } : []; });
  const months = numbers(r.BYMONTH), dates = numbers(r.BYMONTHDAY), places = numbers(r.BYSETPOS), hour = ((first % DAY) + DAY) % DAY, start = first - hour, f = new Date(start);
  const week = r.WKST ? DAYS.indexOf(r.WKST) : 1;
  const fits = (t: number) => { const d = new Date(t), last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); return (!months.length || months.includes(d.getUTCMonth() + 1)) && (!dates.length || dates.includes(d.getUTCDate()) || dates.includes(d.getUTCDate() - last - 1)); };
  /** The days of a stretch that fall on the weekdays asked for, the `nth` of them where one is given. */
  const inside = (a: number, b: number) => by.flatMap(({ day, nth }) => {
    const l: number[] = [];
    for (let t = a + ((day - new Date(a).getUTCDay() + 7) % 7) * DAY; t < b; t += 7 * DAY) l.push(t);
    return nth ? l.slice(nth > 0 ? nth - 1 : nth).slice(0, 1).filter(() => Math.abs(nth) <= l.length) : l;
  });
  const month = (y: number, m: number): number[] => {
    const a = Date.UTC(y, m, 1), b = Date.UTC(y, m + 1, 1);
    if (by.length) return inside(a, b).filter(fits);
    if (dates.length) return dates.map((d) => (d > 0 ? dayOf(y, m, d) : dayOf(y, m, new Date(b - DAY).getUTCDate() + d + 1))).filter((t) => t >= a && t < b);
    const t = dayOf(y, m, f.getUTCDate());
    return Number.isNaN(t) ? [] : [t];
  };
  const y0 = f.getUTCFullYear(), m0 = f.getUTCMonth(), monday = start - ((f.getUTCDay() - week + 7) % 7) * DAY;
  // Each gives the days of one turn, and how long a turn lasts at least.
  const kinds: Record<string, { days: (k: number) => number[]; at: (k: number) => number; long: number }> = {
    DAILY: { days: (k) => { const t = start + k * DAY; return fits(t) && (!by.length || by.some((b) => b.day === new Date(t).getUTCDay())) ? [t] : []; }, at: (k) => start + k * DAY, long: DAY },
    WEEKLY: { days: (k) => { const a = monday + k * 7 * DAY; return (by.length ? by.map((b) => a + ((b.day - week + 7) % 7) * DAY) : [a + (start - monday)]).filter(fits); }, at: (k) => monday + k * 7 * DAY, long: 7 * DAY },
    MONTHLY: { days: (k) => month(y0, m0 + k).filter(fits), at: (k) => Date.UTC(y0, m0 + k, 1), long: 28 * DAY },
    YEARLY: { days: (k) => (by.length && !months.length && !dates.length ? inside(Date.UTC(y0 + k, 0, 1), Date.UTC(y0 + k + 1, 0, 1)) : (months.length ? months.map((m) => m - 1) : dates.length || by.length ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : [m0]).flatMap((m) => month(y0 + k, m))), at: (k) => Date.UTC(y0 + k, 0, 1), long: 365 * DAY },
  };
  const kind = kinds[r.FREQ];
  // Rules by the hour, the week of the year or its day are so rare that only the first time is shown.
  if (!kind || r.BYWEEKNO || r.BYYEARDAY || (r.BYHOUR ?? "").includes(",") || (r.BYMINUTE ?? "").includes(",")) { yield first; return; }
  let n = 0, k = most === Infinity && from > start ? Math.max(0, Math.floor((from - start) / (kind.long * 1.15) / every) - 1) * every : 0;
  for (let steps = 0; steps < STEPS && kind.at(k) <= to; steps++, k += every) {
    let days = [...new Set(kind.days(k))].sort((a, b) => a - b);
    if (places.length) days = places.flatMap((p) => days.at(p > 0 ? p - 1 : p) ?? []).sort((a, b) => a - b);
    for (const d of days) {
      if (d + hour < first || !there(d + hour)) continue;
      if (++n > most || d + hour > to) return;
      yield d + hour;
    }
  }
}

export type Event = Happening & { /** Which time of a series it is, as the file names it. */ turn: string };
type Look = { calendar: string; /** Whose calendar it is: their answer is looked for. */ me?: string; /** The clock for times that name none. */ zone: string; from: number; to: number };

/** A meeting link at the front of LOCATION is shown separately from the room. */
function location(e: Part) {
  const url = link(e), value = words(of(e, "LOCATION"), (url?.length ?? 0) + 301);
  const meeting = url && (value === url || value.startsWith(`${url} `)) ? url : "";
  return { url, meeting, where: value.slice(meeting.length).trim().slice(0, 300) };
}

/** The events of a calendar file between two times. `name`: what the file calls itself. */
export function feed(text: string, o: Look): { name: string; events: Event[]; /** Something in it could not be read. */ broken: boolean } | null {
  const calendar = tree(text.replace(/^\ufeff/, ""), LARGEST).parts.find((p) => p.name === "VCALENDAR");
  if (!calendar) return null;
  const zones = calendar.parts.filter((p) => p.name === "VTIMEZONE"), named = of(calendar, "X-WR-TIMEZONE")?.value.trim(), out: Event[] = [];
  const zone = named && clock({ name: "", params: { TZID: named }, value: "20200101T000000" }, [])!.at(0) !== null ? named : o.zone;
  const at = (c: Clock, w: number) => c.at(w) ?? inZone(zone, w), there = (c: Clock) => (w: number) => (c.at(w) === null ? onWall(zone, inZone(zone, w)) === w : c.there(w));
  let broken = false;
  const groups = new Map<string, Part[]>();
  for (const [i, e] of calendar.parts.filter((p) => p.name === "VEVENT").entries()) { const uid = of(e, "UID")?.value.trim().slice(0, 1000) || `${i}`; groups.set(uid, [...(groups.get(uid) ?? []), e]); }
  for (const [uid, all] of groups) {
    const put = (e: Part, start: number, day: boolean, long: number, turn: string, series: boolean) => {
      if (start > o.to || start + long < o.from || out.length >= TIMES) return;
      const { url, where } = location(e), by = person(of(e, "ORGANIZER"));
      const people = e.lines.filter((l) => l.name === "ATTENDEE").slice(0, 500), self = o.me ? people.find((l) => l.value.replace(/^mailto:/i, "").trim().toLowerCase() === o.me) : undefined;
      const mine = o.me !== undefined && (of(e, "ORGANIZER") ? !!by && by.email.toLowerCase() === o.me : !people.length), says = (self?.params.PARTSTAT ?? "NEEDS-ACTION").toUpperCase(), iso = (t: number) => new Date(t).toISOString().slice(0, 10);
      out.push({
        id: turn ? `${uid}#${turn}` : uid, calendar: o.calendar, uid: plainUid(uid), turn, title: words(of(e, "SUMMARY")),
        when: day ? { day: iso(start), until: iso(start + Math.max(DAY, long)) } : { start, end: start + long },
        where, ...(url ? { link: url } : {}), organizer: people.length || (by && !mine) ? by : null,
        invited: people.flatMap((l) => person(l)?.email.toLowerCase() ?? []), mine,
        answer: !self || mine ? "own" : says === "ACCEPTED" ? "accepted" : says === "TENTATIVE" ? "tentative" : says === "DECLINED" ? "declined" : "open",
        off: of(e, "STATUS")?.value.trim().toUpperCase() === "CANCELLED", free: of(e, "TRANSP")?.value.trim().toUpperCase() === "TRANSPARENT", series,
      });
    };
    const read = (e: Part) => {
      const c = clock(of(e, "DTSTART"), zones);
      if (!c) { broken = true; return null; }
      const end = clock(of(e, "DTEND"), zones), start = at(c, c.wall);
      const long = c.day ? (end?.day && end.wall > c.wall ? end.wall - c.wall : Math.max(DAY, length(of(e, "DURATION")?.value))) : end && !end.day ? Math.max(0, at(end, end.wall) - start) : length(of(e, "DURATION")?.value);
      // A day is one on the wall, also when the clocks change in it.
      const days = c.day || end ? 0 : daysOf(of(e, "DURATION")?.value);
      return { c, start, long, lasts: (w: number, t: number) => (days ? at(c, w + days * DAY) + long - days * DAY - t : long) };
    };
    // One time of a series may have been moved or called off by itself.
    const changed = new Map<string, Part>(), master = all.filter((e) => !of(e, "RECURRENCE-ID")).at(-1), series = !!master && master.lines.some((l) => l.name === "RRULE" || l.name === "RDATE");
    for (const e of all) { const r = clock(of(e, "RECURRENCE-ID"), zones); if (r) changed.set(String(at(r, r.wall)), e); }
    for (const [turn, e] of changed) { const r = read(e); if (r) put(e, r.start, r.c.day, r.lasts(r.c.wall, r.start), turn, series || !master); }
    const m = master && read(master);
    if (!m) continue;
    if (!series) { put(master, m.start, m.c.day, m.lasts(m.c.wall, m.start), "", false); continue; }
    const lines = (name: string) => master.lines.filter((l) => l.name === name).flatMap((l) => l.value.split(",").flatMap((value) => clock({ ...l, value: value.split("/")[0] }, zones) ?? []));
    const not = new Set(lines("EXDATE").map((c) => at(c, c.wall))), rule = of(master, "RRULE")?.value.trim(), until = rule?.match(/UNTIL=(\d{8}(?:T\d{6})?)(Z?)/i);
    const last = until ? (until[2] && !m.c.day ? wall(until[1]) : wall(until[1]) + (until[1].length === 8 ? DAY - 1 : 0)) : Infinity, seen = new Set<number>();
    const turn = (w: number) => {
      const t = at(m.c, w);
      if (seen.has(t) || not.has(t) || changed.has(String(t)) || (until && (until[2] ? t : w) > last)) return;
      seen.add(t);
      put(master, t, m.c.day, m.lasts(w, t), String(t), true);
    };
    if (rule) for (const w of turns(m.c.wall, rule, o.from - m.long - 2 * DAY, o.to + DAY, there(m.c))) turn(w); else turn(m.c.wall);
    // Such a time may bring an end, or a length, of its own.
    for (const l of master.lines.filter((x) => x.name === "RDATE")) for (const value of l.value.split(",")) {
      const [from, to = ""] = value.trim().split("/"), c = clock({ ...l, value: from }, zones), end = /^\d/.test(to) ? clock({ ...l, value: to }, zones) : null;
      if (!c) { broken = true; continue; }
      const t = at(c, c.wall), long = end ? at(end, end.wall) - t : length(to) || m.lasts(c.wall, t);
      if (!seen.has(t) && !not.has(t) && !changed.has(String(t))) { seen.add(t); put(master, t, m.c.day, Math.max(0, long), String(t), true); }
    }
  }
  return { name: words(of(calendar, "X-WR-CALNAME"), 100), events: out, broken };
}

const safe = (s: string) => s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").replace(/[\\;,]/g, "\\$&").replace(/\n/g, "\\n");
/** No line longer than 75 bytes, and none cut within a letter. */
const fold = (l: string) => { let out = "", n = 0; for (const c of l) { const b = Buffer.byteLength(c); if (n + b > 74) { out += "\r\n "; n = 1; } out += c; n += b; } return out; };
const utc = (t: number) => new Date(t).toISOString().replace(/[-:]|\.\d+/g, "");

const dates = (w: Happening["when"]) => "day" in w ? [`DTSTART;VALUE=DATE:${w.day.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${w.until.replace(/-/g, "")}`] : [`DTSTART:${utc(w.start)}`, ...(w.end === w.start ? [] : [`DTEND:${utc(w.end)}`])];
const eventOf = (text: string) => tree(text, LARGEST).parts.find((p) => p.name === "VCALENDAR")?.parts.find((p) => p.name === "VEVENT");

/** Keep the local copy of a newly written location as it will be read on refresh. */
export function savedLocation(text: string) {
  const { where, url } = location(eventOf(text)!);
  return { where, link: url };
}

/** Change only the fields the person touched. Alarms, invitees, notes and time zones stay intact. */
export function revised(text: string, h: Happening, edit: EventEdit | null): string | null {
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  // A delete removes the whole resource, including any exceptions to a series.
  if (lines.filter((l) => /^BEGIN:VEVENT\s*$/i.test(l)).length !== 1 || lines.some((l) => /^(RECURRENCE-ID[;:]|BEGIN:(VTODO|VJOURNAL|VFREEBUSY))/i.test(l))) return null;
  const start = lines.findIndex((l) => /^BEGIN:VEVENT$/i.test(l)), end = lines.findIndex((l) => /^END:VEVENT$/i.test(l));
  const e = eventOf(text);
  if (!e || start < 0 || end <= start || of(e, "UID")?.value.trim() !== h.id) return null;
  if (!edit) return text;
  const now = utc(Date.now()), replace = new Map<string, string[]>([["DTSTAMP", [`DTSTAMP:${now}`]], ["LAST-MODIFIED", [`LAST-MODIFIED:${now}`]]]);
  if (edit.title !== h.title) replace.set("SUMMARY", [`SUMMARY:${safe(edit.title)}`]);
  if (edit.where !== h.where) {
    const { meeting } = location(e);
    const value = meeting === edit.where ? meeting : [meeting, edit.where].filter(Boolean).join("\n");
    replace.set("LOCATION", value ? [`LOCATION:${safe(value)}`] : []);
  }
  if (JSON.stringify(edit.when) !== JSON.stringify(h.when)) {
    replace.set("DTSTART", dates(edit.when));
    replace.set("DTEND", []);
    replace.set("DURATION", []);
  }
  const keep: string[] = [];
  let depth = 0, sequence = 0;
  for (const l of lines.slice(start + 1, end)) {
    const key = l.split(/[;:]/, 1)[0].toUpperCase();
    if (!depth && ["RRULE", "RDATE", "RECURRENCE-ID"].includes(key)) return null;
    if (!depth && key === "SEQUENCE") { sequence = Number(l.split(":")[1]) || 0; continue; }
    if (depth || !replace.has(key)) keep.push(l);
    if (key === "BEGIN") depth++;
    if (key === "END") depth--;
  }
  if (depth) return null;
  return [...lines.slice(0, start + 1), ...Array.from(replace.values()).flat(), `SEQUENCE:${sequence + 1}`, ...keep, ...lines.slice(end)].map(fold).join("\r\n");
}

/** An event as a calendar server wants it. Whoever is invited hears of it from that server. */
export function written(m: Made, uid: string, me: { name: string; email: string }): string {
  const mail = (p: { name: string; email: string }) => `;CN="${(p.name || p.email).replace(/["\r\n\u0000-\u001f]/g, "")}"`;
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//mailo//mailo//EN", "BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${utc(Date.now())}`,
    ...dates(m.when),
    `SUMMARY:${safe(m.title)}`, ...(m.where ? [`LOCATION:${safe(m.where)}`] : []),
    ...(m.people.length ? [`ORGANIZER${mail(me)}:mailto:${me.email}`, `ATTENDEE${mail(me)};PARTSTAT=ACCEPTED;ROLE=REQ-PARTICIPANT:mailto:${me.email}`, ...m.people.map((p) => `ATTENDEE${mail(p)};PARTSTAT=NEEDS-ACTION;ROLE=REQ-PARTICIPANT;RSVP=TRUE:mailto:${p.email}`)] : []),
    "END:VEVENT", "END:VCALENDAR", ""].map(fold).join("\r\n");
}
/** The number of the event in a file. */
export const uidOf = (text: string) => { const e = eventOf(text); return e && of(e, "UID")?.value.trim(); };
/** The same file with the person's answer in it; null when they are not among those invited. */
export function answering(text: string, me: string, answer: Answer): string | null {
  let found = false;
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/).map((l) => {
    if (!/^ATTENDEE[;:]/i.test(l) || !l.toLowerCase().endsWith(`mailto:${me}`)) return l;
    found = true;
    // A name in quotes may hold anything, a colon too.
    const [, head, tail] = l.match(/^((?:[^":]|"[^"]*")*)(:.*)$/) ?? [];
    if (head === undefined) return l;
    return `${head.replace(/;(?:PARTSTAT|RSVP)=(?:"[^"]*"|[^;"]*)/gi, "")};PARTSTAT=${{ accepted: "ACCEPTED", tentative: "TENTATIVE", declined: "DECLINED" }[answer]}${tail}`;
  });
  return found ? lines.map(fold).join("\r\n") : null;
}
