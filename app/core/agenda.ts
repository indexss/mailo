// The events of all calendars that were added, as far as they are known here. Their servers are always right: what is kept here is only a copy of
// what they last said. Nothing a mail says changes it.
import { plainUid } from "./invite";
import type { Store } from "./store";
import type { Dated, Day, Happening, Invite, Made } from "./types";

/** `as` names the owner here. `me`: the address they are invited at, where that is not the same; none for a calendar that is only looked at. */
export type Owner = { account: string; as: string; me?: string | null };
export type Range = { from: number; to: number };
type Span = Range & { /** When it was asked for, and when it came. */ asked: number; at: number; /** Every calendar was there, with all its events. */ whole: boolean };
type Kept = { spans: Span[]; };
type Own = { at: number; event: string; calendar?: string; answer?: Happening["answer"]; made?: Happening };

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** What is always kept at hand, and how old it may be when somebody looks at a day. The week that began before today is a whole one. */
const BEHIND = 8 * DAY, AHEAD = 60 * DAY, FRESH = 15 * MINUTE, LAG = 30_000;
const NONE: Set<string> = new Set();
export const meOf = (o: Owner) => (o.me === undefined ? o.as : o.me ?? undefined);
const covers = (s: Range, r: Range) => s.from <= r.from && s.to >= r.to;
/** What makes two wishes for an event the same one. The order of those invited does not. */
export const wishOf = (m: Made) => JSON.stringify(["day" in m.when ? [m.when.day, m.when.until] : [m.when.start, m.when.end], m.title, m.where, m.people.map((p) => p.email.toLowerCase()).sort()]);
/** What a person saw of an event when they answered it. */
export const sightOf = (h: Pick<Happening, "title" | "when" | "organizer">) => JSON.stringify(["day" in h.when ? [h.when.day, h.when.until] : [h.when.start, h.when.end], h.title, h.organizer?.email.toLowerCase() ?? ""]);
export const times = (h: Pick<Happening, "when">): Range => ("day" in h.when ? { from: Date.parse(h.when.day), to: Date.parse(h.when.until) } : { from: h.when.start, to: h.when.end });

const plain = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
/** Whether an invitation speaks of an event. Anybody can write the number and the organizer of a meeting into a mail of their own: unless it is `trusted` to come from the organizer, it has to say just what the calendar says. */
export const speaksOf = (i: Invite, h: Pick<Happening, "uid" | "organizer" | "title" | "when" | "series">, trusted: boolean) => {
  const by = i.organizer?.email.toLowerCase();
  return !!i.uid && plainUid(i.uid) === h.uid && (h.organizer?.email.toLowerCase() ?? by) === by
    // One time of a series need not be the first, and none can be answered here.
    && (trusted || (plain(i.title) === plain(h.title) && ((h.series && !!i.repeats) || ("day" in i.when ? "day" in h.when && i.when.day === h.when.day && i.when.until === h.when.until : "start" in i.when && "start" in h.when && i.when.start === h.when.start && i.when.end === h.when.end))));
};

export class Agenda {
  /** Days somebody waits for, and whether everything is to be taken again. */
  private wants = new Map<string, { days: Range[]; /** What somebody looks at right now. */ view: Range | null; all: boolean; timer?: ReturnType<typeof setTimeout>; rest: number; until: number }>();
  /** `ask` sends for the events between two times; `busy` says for which time an answer is still awaited. */
  constructor(private store: Store, private ask: (o: Owner, r: Range) => Promise<void>, private busy: (o: Owner) => Range | null, private changed: () => void) {}

  /** What this app has changed there a moment ago: a look that was asked for before does not know of it yet, and must not take it back. */
  private own(as: string) { return this.store.get<Own[]>(`own:${as}`, []); }
  private note(as: string, x: Omit<Own, "at">) { this.store.set(`own:${as}`, [...this.own(as).filter((y) => (y.event !== x.event || y.calendar !== x.calendar) && y.at > Date.now() - DAY), { ...x, at: Date.now() }]); }
  /** Taken away there since. */
  gone(o: Owner, event: string) { this.store.set(`own:${o.as}`, this.own(o.as).filter((x) => x.event !== event || !x.made)); }
  /** When an event was last answered from here, and how. */
  said(o: Owner, event: string) { return this.own(o.as).findLast((x) => x.event === event && !!x.answer); }

  private kept(as: string) { return this.store.get<Kept>(`agenda:${as}`, { spans: [] }); }
  private keep(as: string, k: Kept) { this.store.set(`agenda:${as}`, k); }
  private want(as: string) { let w = this.wants.get(as); if (!w) this.wants.set(as, (w = { days: [], view: null, all: false, rest: 0, until: 0 })); return w; }
  close() { for (const w of this.wants.values()) clearTimeout(w.timer); this.wants.clear(); }
  forget(as: string) { this.store.drop(`own:${as}`); clearTimeout(this.wants.get(as)?.timer); this.wants.delete(as); this.store.db.query("DELETE FROM events WHERE owner = ?").run(as); this.store.db.query("DELETE FROM settings WHERE key = ?").run(`agenda:${as}`); }

  private add(days: Range[], r: Range) { if (!days.some((d) => covers(d, r))) days.push(r); }
  /** Asks for what is wanted, one after the other. */
  next(o: Owner, wait = 0) {
    const w = this.want(o.as), now = Date.now();
    clearTimeout(w.timer);
    if ((!w.all && !w.days.length && !w.view) || this.busy(o)) return;
    wait = Math.max(wait, w.until - now);
    if (wait > 0) { w.timer = setTimeout(() => this.next(o), wait); w.timer.unref?.(); return; }
    // A day somebody looks at comes first.
    const day = w.view ?? w.days.shift(), r = day ?? { from: now - BEHIND, to: now + AHEAD };
    w.view = null;
    if (!day) w.all = false;
    void this.ask(o, r).catch(() => { if (day) this.add(w.days, day); else w.all = true; this.rest(o); });
  }
  /** No answer, or a bad one. Reading may be tried again, but ever more seldom. */
  rest(o: Owner) {
    const w = this.want(o.as);
    w.rest = Math.min(w.rest * 2 || 5 * MINUTE, 2 * HOUR);
    w.until = Date.now() + w.rest;
    this.changed();
    this.next(o);
  }
  /** The server itself is a little late with what has just been changed. */
  private recall(o: Owner, r: Range, asked: number, only: string) {
    for (const x of this.own(o.as)) if (x.at > asked - LAG) {
      if (x.answer) this.write(o, x.event, x.answer, x.calendar);
      else if (x.made && x.made.calendar === only && covers(r, times(x.made)) && !this.event(o, x.made.id, x.made.calendar) && !this.has(o, { ...x.made, people: x.made.invited.map((email) => ({ email })) })) this.insert(o, x.made);
    }
  }
  /** All events of one calendar in a time. */
  fill(o: Owner, calendar: string, events: Happening[], r: Range, asked: number) {
    this.store.db.transaction(() => {
      this.store.db.query("DELETE FROM events WHERE owner = ? AND calendar = ?").run(o.as, calendar);
      for (const h of events) this.insert(o, h);
      this.recall(o, r, asked, calendar);
    })();
  }
  /** Every calendar of an owner has been looked at: these are all there are. */
  looked(o: Owner, ids: string[], r: Range, asked: number, whole: boolean) {
    this.store.db.query("DELETE FROM events WHERE owner = ? AND calendar NOT IN (SELECT value FROM json_each(?))").run(o.as, JSON.stringify(ids));
    this.keep(o.as, { ...this.kept(o.as), spans: [{ ...r, asked, at: Date.now(), whole }] });
    const w = this.want(o.as);
    w.rest = w.until = 0;
    this.changed();
  }
  /** Has everything looked at again, unless it is resting from a failure. */
  poll(o: Owner) { this.want(o.as).all = true; this.next(o); }
  /** The calendars of an owner that hold anything. */
  private calendars(o: Owner) { return this.store.db.query<{ id: string }, [string]>("SELECT DISTINCT calendar id FROM events WHERE owner = ?").all(o.as); }
  /** When all of them were read last. */
  read(o: Owner): number | null { return this.kept(o.as).spans.reduce<number | null>((n, s) => Math.max(n ?? 0, s.at), null); }
  /** What the server confirmed is so, without waiting for it to say so again. */
  answered(o: Owner, event: string, answer: Happening["answer"], calendar?: string, by?: number) {
    this.note(o.as, { event, answer, calendar, ...(by ? { by } : {}) });
    this.write(o, event, answer, calendar);
    this.changed();
  }
  private write(o: Owner, event: string, answer: Happening["answer"], calendar?: string) {
    for (const h of this.rows("owner = ? AND id = ?", o.as, event)) if (calendar === undefined || h.calendar === calendar) this.store.db.query("UPDATE events SET json = ? WHERE owner = ? AND calendar = ? AND id = ?").run(JSON.stringify({ ...h, answer }), o.as, h.calendar, h.id);
  }

  /** An event the server has just made, until the calendar is read again. */
  put(o: Owner, h: Happening) {
    this.note(o.as, { event: h.id, made: h, calendar: h.calendar });
    this.insert(o, h);
    this.changed();
  }
  private insert(o: Owner, h: Happening) {
    const t = times(h);
    this.store.db.query("INSERT OR REPLACE INTO events (owner, calendar, id, uid, day, start, stop, json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(o.as, h.calendar, h.id, h.uid, +("day" in h.when), t.from, t.to, JSON.stringify(h));
  }
  /** What an event would meet, the longest first. */
  meets(o: Owner, when: Happening["when"], hide: Set<string> = NONE): { title: string; minutes: number }[] {
    if ("day" in when) return [];
    const seen = new Set<string>();
    return this.rows("owner = ? AND day = 0 AND start < ? AND stop > ?", o.as, when.end, when.start).filter((h) => !hide.has(h.calendar) && !h.free && !h.off && h.answer !== "declined" && !seen.has(h.uid || h.id) && !!seen.add(h.uid || h.id))
      .map((h) => { const t = times(h); return { title: h.title, minutes: Math.round((Math.min(t.to, when.end) - Math.max(t.from, when.start)) / MINUTE) }; }).sort((a, b) => b.minutes - a.minutes);
  }
  /** Whether an event that mailo made is there. One of somebody else, or in another calendar, that only looks like it does not count. */
  has(o: Owner, m: { title: string; when: Happening["when"]; people: { email: string }[]; where?: string; calendar?: string; }): boolean {
    const t = times(m);
    return this.rows("owner = ? AND start = ? AND stop = ?", o.as, t.from, t.to).some((h) => h.mine && (m.calendar === undefined || h.calendar === m.calendar) && h.title === m.title && (m.where === undefined || h.where === m.where) && [...h.invited].sort().join() === m.people.map((p) => p.email.toLowerCase()).sort().join());
  }
  /** Everything known of one calendar. */
  all(o: Owner, calendar: string) { return this.rows("owner = ? AND calendar = ?", o.as, calendar); }

  private rows(where: string, ...args: (string | number)[]) { return this.store.db.query<{ json: string }, (string | number)[]>(`SELECT json FROM events WHERE ${where} ORDER BY start, stop DESC, id`).all(...args).map((r) => JSON.parse(r.json) as Happening); }
  /** One event. The same may lie in several calendars: without the `calendar` it is any of those that are not hidden. */
  event(o: Owner, id: string, calendar?: string, hide: Set<string> = NONE): Happening | undefined { return this.rows("owner = ? AND id = ?", o.as, id).find((h) => (calendar === undefined ? !hide.has(h.calendar) : h.calendar === calendar)); }
  /** Invitations that wait for an answer, a series once. */
  open(o: Owner): Happening[] {
    const seen = new Set<string>();
    return this.rows("owner = ? AND stop > ?", o.as, Date.now()).filter((h) => h.answer === "open" && !h.off && !h.mine && !seen.has(h.uid) && !!seen.add(h.uid));
  }

  /** What is known of a time, and since when. What is old or not here is asked for, with `wide` around it. */
  private look(o: Owner, need: Range, wide: Range = need) {
    const last = this.kept(o.as).spans.filter((s) => covers(s, need)).sort((a, b) => b.asked - a.asked)[0];
    if (!last || Date.now() - last.at > FRESH) { const b = this.busy(o); if (!b || !covers(b, need)) { this.want(o.as).view = last ? need : wide; this.next(o); } }
    return last;
  }
  /** Whether what is known of a time is all there is: nothing was missing, then or later. */
  private whole(o: Owner, last: Span | undefined, r: Range) {
    return !!last?.whole && !this.kept(o.as).spans.some((s) => !s.whole && s.asked > last.asked && s.from < r.to && s.to > r.from);
  }
  private awaited(o: Owner, need: Range) { const b = this.busy(o), w = this.wants.get(o.as); return !!(b && covers(b, need)) || !!w && ((!!w.view && covers(w.view, need)) || w.days.some((d) => covers(d, need))); }
  /** All that lies between two times, for the page of the calendar; `quiet`: as it is known, without asking. What was declined is not shown. */
  between(o: Owner, r: Range, quiet = false, hide: Set<string> = NONE): { events: Omit<Dated, "account" | "of">[]; sure: boolean; at: number | null; asking: boolean } {
    const last = quiet ? this.kept(o.as).spans.find((s) => covers(s, r)) : this.look(o, r, { from: r.from - 14 * DAY, to: r.to + 28 * DAY });
    const seen = new Set<string>(), key = (h: Happening) => `${h.uid || h.id}|${JSON.stringify(h.when)}`;
    // Whole days have no hours, so those of the days next to it may count as well. The same event in two calendars is one.
    const events = this.rows("owner = ? AND start < ? AND stop > ?", o.as, r.to + DAY, r.from - DAY).filter((h) => !hide.has(h.calendar) && h.answer !== "declined" && !seen.has(key(h)) && !!seen.add(key(h)));
    return { events: events.map(({ invited, mine, file: _, ...h }) => ({ ...h, people: invited.length, sight: sightOf(h), ...this.may(o, { ...h, invited, mine }, [], meOf(o)) })), sure: this.whole(o, last, r), at: last?.at ?? null, asking: this.awaited(o, r) };
  }

  /** The day of an invitation, as far as it is known; `others`: whose events count as well. `ahead`: how far the clock of the person's computer is ahead of UTC then. */
  day(o: Owner, i: Invite, me: string | undefined, ahead: number, others: { o: Owner; hide: Set<string> }[] = [{ o, hide: NONE }], trusted = true): Day | null {
    const now = Date.now(), uid = plainUid(i.uid), same = uid ? this.rows("owner = ? AND uid = ?", o.as, uid).filter((h) => speaksOf(i, h, trusted)) : [];
    const starts = "start" in i.when ? i.when.start : null;
    const self = same.length === 1 ? same[0] : same.find((h) => "start" in h.when && h.when.start === starts);
    const when = self?.when ?? i.when;
    if ("says" in when) return null;
    const local = (t: number) => t + ahead, utc = (t: number) => t - ahead;
    // Whole days are the same everywhere, so their hours are those of the person's clock. Where this one shows the same it knows as well when it is changed.
    const alike = "day" in when && -new Date(`${when.day}T12:00`).getTimezoneOffset() * MINUTE === ahead, first = (day: string) => (alike ? new Date(`${day}T00:00`).getTime() : utc(Date.parse(day)));
    const mid = "day" in when ? { from: first(when.day), to: first(when.until) } : { from: when.start, to: when.end };
    if (mid.to <= now) return null;
    const midnight = "day" in when ? mid.from : utc(Math.floor(local(mid.from) / DAY) * DAY);
    const shown = "day" in when ? { from: midnight + 8 * HOUR, to: midnight + 20 * HOUR }
      : { from: utc(Math.floor(local(mid.from - 1.5 * HOUR) / HOUR) * HOUR), to: utc(Math.ceil(local(Math.min(mid.to, mid.from + 9 * HOUR) + 1.5 * HOUR) / HOUR) * HOUR) };
    const need = { from: Math.min(midnight, shown.from), to: Math.max(midnight + DAY, mid.to, shown.to) };
    const last = this.look(o, need);
    // What it meets may lie in any of them.
    const rest = others.filter((x) => x.o.as !== o.as && !(this.calendars(x.o).length && this.calendars(x.o).every((c) => x.hide.has(c.id)))).map((x) => this.whole(x.o, this.look(x.o, need), need));
    // The same event in two calendars is one.
    const seen = new Set<string>();
    const around = others.flatMap((x) => this.rows("owner = ? AND start < ? AND stop > ?", x.o.as, need.to + DAY, need.from - DAY).filter((h) => !x.hide.has(h.calendar)))
      .filter((h) => (!same.length || h.uid !== uid) && !h.off && h.answer !== "declined" && !seen.has(`${h.uid}|${JSON.stringify(h.when)}`) && !!seen.add(`${h.uid}|${JSON.stringify(h.when)}`));
    const span = (h: Happening): Range => ("day" in h.when ? { from: first(h.when.day), to: first(h.when.until) } : times(h));
    const meets = (h: Happening, r: Range) => { const t = span(h); return t.from < r.to && t.to > r.from; };
    const busy = around.filter((h) => !h.free && meets(h, mid));
    return {
      from: shown.from, to: shown.to, whole: "day" in when,
      blocks: around.filter((h) => !("day" in h.when) && meets(h, shown)).map((h) => ({ title: h.title, start: span(h).from, end: span(h).to, answer: h.answer, free: h.free })),
      all: around.filter((h) => "day" in h.when && meets(h, mid)).map((h) => h.title),
      clash: busy.map((h) => { const t = span(h); return { title: h.title, minutes: "day" in h.when || "day" in when ? 0 : Math.round((Math.min(t.to, mid.to) - Math.max(t.from, mid.from)) / MINUTE) }; }).sort((a, b) => b.minutes - a.minutes),
      sure: this.whole(o, last, need) && rest.every(Boolean), at: last?.at ?? null, asking: this.awaited(o, need),
      of: o.as, start: mid.from, end: mid.to,
      event: self ? { id: self.id, calendar: self.calendar, answer: self.answer, sight: sightOf(self), ...(self.web ? { web: self.web } : {}), ...(starts !== null && "start" in when && when.start !== starts ? { moved: true } : {}) } : null,
      ...this.may(o, self, same, me),
    };
  }
  /** Whether mailo can answer it, and why not. */
  private may(o: Owner, self: Happening | undefined, same: Happening[], me: string | undefined): Pick<Day, "may" | "why"> {
    const why: Day["why"] = !me || me !== meOf(o) ? "other" : !self ? "missing" : self.off ? "off" : self.mine ? "mine" : self.series || same.length > 1 ? "series" : self.answer === "own" || !self.invited.includes(me) ? "other" : undefined;
    return why ? { may: false, why } : { may: true };
  }
}
