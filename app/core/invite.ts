// Reads the invitation a mail brings (iCalendar, RFC 5545 and 5546). A stranger wrote it: it is only ever shown, nothing here changes a calendar.
import { parseAddresses } from "./mime";
import type { Address, Attachment, Invite } from "./types";

export type Line = { name: string; params: Record<string, string>; value: string };
export type Part = { name: string; lines: Line[]; parts: Part[] };

const LONGEST = 1_000_000;
const MINUTE = 60_000, DAY = 86_400_000;

function line(s: string): Line | null {
  const m = s.match(/^([\w-]+)((?:;[\w-]+=(?:"[^"]*"|[^";:,]*)(?:,(?:"[^"]*"|[^";:,]*))*)*):(.*)$/s);
  if (!m) return null;
  const params: Record<string, string> = {};
  for (const p of m[2].matchAll(/;([\w-]+)=((?:"[^"]*"|[^";])*)/g)) params[p[1].toUpperCase()] = p[2].replace(/"/g, "");
  return { name: m[1].toUpperCase(), params, value: m[3] };
}
export function tree(text: string, longest = LONGEST): Part {
  const top: Part = { name: "", lines: [], parts: [] }, open = [top];
  for (const s of text.slice(0, longest).replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    const l = line(s), now = open.at(-1)!;
    if (!l) continue;
    if (l.name === "BEGIN" && open.length < 8) { const p: Part = { name: l.value.trim().toUpperCase(), lines: [], parts: [] }; now.parts.push(p); open.push(p); }
    else if (l.name === "END") { if (open.length > 1) open.pop(); }
    else now.lines.push(l);
  }
  return top;
}
export const of = (p: Part, name: string) => p.lines.find((l) => l.name === name);
export const words = (l?: Line, most = 300) => (l?.value ?? "").replace(/\\([\\;,nN])/g, (_, c) => (/n/i.test(c) ? "\n" : c)).replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim().slice(0, most);
export const person = (l?: Line): Address | null => {
  const email = l?.value.replace(/^mailto:/i, "").trim() ?? "";
  return parseAddresses(email).length ? { name: words({ ...l!, value: l!.params.CN ?? "" }, 100) || email, email } : null;
};

/** A time as it stands on a wall clock, counted as if that clock showed UTC. */
export const wall = (s: string) => { const m = s.match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?)?/); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) : NaN; };
const offset = (s: string) => { const m = s.match(/^([+-])(\d\d)(\d\d)/); return m ? (m[1] === "-" ? -1 : 1) * (+m[2] * 60 + +m[3]) * MINUTE : NaN; };

/** What a clock in a zone of the IANA list shows, minus UTC. */
const clocks = new Map<string, Intl.DateTimeFormat>();
function ahead(zone: string, at: number): number {
  let f = clocks.get(zone);
  if (!f) clocks.set(zone, (f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })));
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at / 1000) * 1000;
}
export const known = (zone: string) => { try { new Intl.DateTimeFormat("en-US", { timeZone: zone }); return !/^[+-]/.test(zone); } catch { return false; } };

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
/** When a rule of a zone (`FREQ=YEARLY;BYMONTH=3;BYDAY=2SU`) begins in a year, on the wall clock. */
function onset(rule: Record<string, string>, first: number, year: number): number {
  const d = new Date(first), month = rule.BYMONTH ? +rule.BYMONTH - 1 : d.getUTCMonth(), clock = first % DAY + (first < 0 && first % DAY ? DAY : 0);
  const by = rule.BYDAY?.match(/^([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)$/);
  if (!by) return Date.UTC(year, month, rule.BYMONTHDAY ? +rule.BYMONTHDAY : d.getUTCDate()) + clock;
  const want = DAYS.indexOf(by[2]), nth = +(by[1] ?? 1);
  if (nth > 0) { const start = new Date(Date.UTC(year, month, 1)).getUTCDay(); return Date.UTC(year, month, 1 + ((want - start + 7) % 7) + (nth - 1) * 7) + clock; }
  const last = new Date(Date.UTC(year, month + 1, 0));
  return Date.UTC(year, month, last.getUTCDate() - ((last.getUTCDay() - want + 7) % 7) + (nth + 1) * 7) + clock;
}
/** What the mail itself says of a zone, for the names only Outlook knows. */
function told(zone: Part, at: number): { is: number; /** The clocks went forward then, past this very hour. */ never: boolean } | null {
  let best: { at: number; to: number; from: number } | null = null, before: { at: number; from: number } | null = null;
  const year = new Date(at).getUTCFullYear();
  for (const p of zone.parts) {
    const first = wall(of(p, "DTSTART")?.value ?? ""), to = offset(of(p, "TZOFFSETTO")?.value ?? ""), from = offset(of(p, "TZOFFSETFROM")?.value ?? "");
    if (Number.isNaN(first) || Number.isNaN(to)) continue;
    const rule = Object.fromEntries((of(p, "RRULE")?.value ?? "").split(";").map((x) => x.split("=")));
    const until = rule.UNTIL ? wall(rule.UNTIL) : Infinity;
    const times = rule.FREQ === "YEARLY" ? [year - 1, year].map((y) => onset(rule, first, y)).filter((t) => t >= first && t <= until + DAY) : [first, ...p.lines.filter((l) => l.name === "RDATE").flatMap((l) => l.value.split(",").map(wall))];
    if (!before || first < before.at) before = { at: first, from: Number.isNaN(from) ? to : from };
    for (const t of times) if (t <= at && (!best || t > best.at)) best = { at: t, to, from: Number.isNaN(from) ? to : from };
  }
  return best ? { is: best.to, never: at < best.at + best.to - best.from } : before ? { is: before.from, never: false } : null;
}

/** When an hour on the wall of a zone is. Twice, for the hour the clocks change. */
export const inZone = (zone: string, w: number) => w - ahead(zone, w - ahead(zone, w));
/** What the wall of a zone shows at a moment. */
export const onWall = (zone: string, at: number) => at + ahead(zone, at);
/** What a line with a time says on the wall, and which moment an hour on that wall is: null on a clock nobody can place. */
export type Clock = { wall: number; day: boolean; name: string; at: (w: number) => number | null; /** Whether an hour is ever on that wall: in spring one is left out. */ there: (w: number) => boolean };
export function clock(l: Line | undefined, zones: Part[]): Clock | null {
  const s = l?.value.trim() ?? "", w = wall(s);
  if (!l || Number.isNaN(w)) return null;
  if (l.params.VALUE === "DATE" || /^\d{8}$/.test(s)) return { wall: w, day: true, name: "", at: (x) => x, there: () => true };
  if (/Z$/.test(s)) return { wall: w, day: false, name: "UTC", at: (x) => x, there: () => true };
  const name = l.params.TZID ?? "", zone = zones.find((z) => of(z, "TZID")?.value.trim() === name);
  const bare = name.replace(/^\/[^/]+\/(?:[^/]*_\d+\/)?/, "");
  if (bare && known(bare)) return { wall: w, day: false, name, at: (x) => inZone(bare, x), there: (x) => onWall(bare, inZone(bare, x)) === x };
  return { wall: w, day: false, name, at: (x) => { const by = zone ? told(zone, x) : null; return by === null ? null : x - by.is; }, there: (x) => !(zone && told(zone, x)?.never) };
}
type Time = { at: number } | { day: string } | { says: string };
function time(l: Line | undefined, zones: Part[]): Time | null {
  const c = clock(l, zones), at = c?.at(c.wall);
  if (!c) return null;
  if (c.day) return { day: new Date(c.wall).toISOString().slice(0, 10) };
  // A clock nobody can place: it is shown as it was written.
  return typeof at === "number" ? { at } : { says: `${new Date(c.wall).toISOString().slice(0, 16).replace("T", " ")}${c.name ? ` (${c.name.slice(0, 60)})` : ""}` };
}
/** How many days on the wall a length has, which need not be 24 hours each. */
export const daysOf = (s = "") => { const m = s.match(/^\+?P(?:(\d+)W)?(?:(\d+)D)?/); return m ? +(m[1] ?? 0) * 7 + +(m[2] ?? 0) : 0; };
/** `PT1H30M`, `P1D`. */
export const length = (s = "") => { const m = s.match(/^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/); return m ? (+(m[1] ?? 0) * 7 + +(m[2] ?? 0)) * DAY + (+(m[3] ?? 0) * 60 + +(m[4] ?? 0)) * MINUTE + +(m[5] ?? 0) * 1000 : 0; };
export const next = (day: string, by = 1) => new Date(Date.parse(day) + by * DAY).toISOString().slice(0, 10);

export const link = (e: Part) => {
  for (const n of ["X-GOOGLE-CONFERENCE", "X-MICROSOFT-SKYPETEAMSMEETINGURL", "X-MICROSOFT-ONLINEMEETINGEXTERNALLINK", "LOCATION"]) {
    const url = words(of(e, n), 2000).match(/https:\/\/[^\s<>"]+/)?.[0];
    if (url) return url;
  }
};

/** The invitation in a calendar file, or its being called off; null for anything else, as an answer or a list of events. */
export function read(text: string): Invite | null {
  const calendar = tree(text).parts.find((p) => p.name === "VCALENDAR");
  const method = calendar && of(calendar, "METHOD")?.value.trim().toUpperCase();
  if (!calendar || (method !== "REQUEST" && method !== "CANCEL")) return null;
  const events = calendar.parts.filter((p) => p.name === "VEVENT"), e = events.find((p) => !of(p, "RECURRENCE-ID")) ?? events[0];
  const uid = e && of(e, "UID")?.value.trim();
  // One invitation is about one event, however many exceptions it has.
  if (!e || !uid || uid.length > 1000 || events.some((x) => of(x, "UID")?.value.trim() !== uid)) return null;
  const zones = calendar.parts.filter((p) => p.name === "VTIMEZONE");
  const start = time(of(e, "DTSTART"), zones), first = clock(of(e, "DTSTART"), zones);
  if (!start) return null;
  const end = time(of(e, "DTEND"), zones), lasts = length(of(e, "DURATION")?.value), days = daysOf(of(e, "DURATION")?.value);
  const when: Invite["when"] = "day" in start ? { day: start.day, until: end && "day" in end && end.day > start.day ? end.day : next(start.day, Math.max(1, Math.round(lasts / DAY))) }
    : "at" in start ? { start: start.at, end: end && "at" in end && end.at >= start.at ? end.at : (first!.at(first!.wall + days * DAY) ?? start.at + days * DAY) + lasts - days * DAY }
    : { says: end && "says" in end ? `${start.says} – ${end.says}` : start.says };
  const only = of(e, "RECURRENCE-ID"), one = only && time(only, zones);
  const freq = of(e, "RRULE")?.value.match(/FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)/)?.[1].toLowerCase() as Invite["repeats"];
  const url = link(e), where = words(of(e, "LOCATION"));
  return {
    uid, sequence: Number(of(e, "SEQUENCE")?.value) || 0, stamp: ((t) => (t && "at" in t ? t.at : 0))(time(of(e, "DTSTAMP"), zones)),
    off: method === "CANCEL" || of(e, "STATUS")?.value.trim().toUpperCase() === "CANCELLED",
    title: words(of(e, "SUMMARY")), when, where: where === url ? "" : where, ...(url ? { link: url } : {}),
    organizer: person(of(e, "ORGANIZER")),
    invited: e.lines.filter((l) => l.name === "ATTENDEE").slice(0, 500).flatMap((l) => person(l) ?? []),
    ...(freq || of(e, "RDATE") ? { repeats: freq ?? "other" } : {}),
    ...(one ? { only: "at" in one ? String(one.at) : "day" in one ? one.day : one.says } : {}),
  };
}

const CALENDAR = /^(?:text\/calendar|application\/ics)$/i;
/** Whether a mail has a calendar file, as far as its list of attachments tells. */
export const maybe = (files: Pick<Attachment, "type">[]) => files.some((f) => CALENDAR.test(f.type));
export function inviteOf(files: { type: string; content: Buffer }[]): Invite | null {
  for (const f of files.filter((x) => CALENDAR.test(x.type)).sort((x, y) => +/^application/i.test(x.type) - +/^application/i.test(y.type))) {
    try { const i = read(f.content.toString("utf8").replace(/^\ufeff/, "")); if (i) return i; } catch {}
  }
  return null;
}

const HEAD = "040000008200E00074C5B7101A82E008", FOREIGN = "7643616C2D55696401000000";
/** One name for an event, whichever way its number is written. Outlook wraps the number of an invitation from outside in one of its own, and writes the date of one time of a series into it. */
export function plainUid(uid: string): string {
  const u = uid.trim();
  if (!u.toUpperCase().startsWith(HEAD) || !/^[0-9a-f]+$/i.test(u)) return u;
  const hex = u.toUpperCase(), at = hex.indexOf(FOREIGN);
  if (at > 0) return Buffer.from(hex.slice(at + FOREIGN.length), "hex").toString("utf8").replace(/\0+$/, "");
  return `${hex.slice(0, 32)}00000000${hex.slice(40)}`;
}
