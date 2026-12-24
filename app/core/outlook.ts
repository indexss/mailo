// Speaks to the calendars of a Microsoft mailbox (Microsoft Graph), and turns events between the form they have there and mailo's own.
import type { Shelf } from "./dav";
import { inZone, next, onWall, plainUid } from "./invite";
import { type Answer, CALENDAR_ASKS, CALENDAR_HERE, type EventEdit, type Happening, type Made } from "./types";
import { MailError } from "./wire";

type Stamp = { dateTime?: string; timeZone?: string };
type Person = { emailAddress?: { name?: string; address?: string } };
export type GraphEvent = { id?: string; iCalUId?: string; subject?: string; isAllDay?: boolean; isCancelled?: boolean; isOrganizer?: boolean; seriesMasterId?: string | null; showAs?: string; type?: string; transactionId?: string | null; webLink?: string; responseRequested?: boolean; responseStatus?: { response?: string }; start?: Stamp; end?: Stamp; originalStartTimeZone?: string; location?: { displayName?: string }; organizer?: Person; attendees?: Person[]; onlineMeeting?: { joinUrl?: string } | null };

const HOUR = 3_600_000, DAY = 24 * HOUR;
const at = (s?: Stamp) => (s?.dateTime && (!s.timeZone || s.timeZone === "UTC") ? Date.parse(`${s.dateTime.slice(0, 19)}Z`) : NaN);
const ANSWERS: Record<string, Happening["answer"]> = { notResponded: "open", accepted: "accepted", tentativelyAccepted: "tentative", declined: "declined" };
const https = (s?: string | null) => (s && /^https:\/\/[^\s"<>]+$/.test(s) ? s : undefined);
/** Whether it is midnight there. Some zones have names only Outlook knows. */
const midnight = (zone: string, t: number) => { try { return onWall(zone, t) % DAY === 0; } catch { return false; } };

/** `zone`: the clock of the person, which helps to tell on which day a whole one begins. */
export function happening(raw: unknown, calendar: string, zone?: string): Happening | null { try { return shaped(raw, calendar, zone); } catch { return null; } }
function shaped(raw: unknown, calendar: string, zone?: string): Happening | null {
  const e = raw as GraphEvent | null, start = at(e?.start), end = at(e?.end);
  if (!e || typeof e !== "object" || typeof e.id !== "string" || !e.id || Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  // A whole day begins at midnight, though perhaps at that of another place. Best is to know which: where it was made, or where the person is.
  const place = start % DAY ? [e.originalStartTimeZone, zone].find((z) => !!z && midnight(z, start)) : undefined;
  // Else it is guessed: from 13 hours before that of UTC, in New Zealand, to 10 after.
  const day = (t: number) => new Date(place ? Math.round(onWall(place, t) / DAY) * DAY : Math.floor((t + 13 * HOUR) / DAY) * DAY).toISOString().slice(0, 10);
  const first = day(start), last = day(end), by = e.organizer?.emailAddress, link = https(e.onlineMeeting?.joinUrl), web = https(e.webLink);
  return {
    id: e.id, calendar, uid: plainUid(e.iCalUId ?? ""), title: (e.subject ?? "").replace(/\s+/g, " ").trim().slice(0, 300),
    when: e.isAllDay ? { day: first, until: last > first ? last : next(first) } : { start, end },
    where: (e.location?.displayName ?? "").slice(0, 300), ...(link ? { link } : {}), ...(web ? { web } : {}),
    organizer: by?.address ? { name: by.name || by.address, email: by.address } : null,
    invited: (e.attendees ?? []).flatMap((p) => p.emailAddress?.address?.toLowerCase() ?? []),
    mine: !!e.isOrganizer, answer: ANSWERS[e.responseStatus?.response ?? ""] ?? "own", off: !!e.isCancelled,
    free: e.showAs === "free" || e.showAs === "workingElsewhere", series: !!e.type && e.type !== "singleInstance",
  };
}

/** An event the way Graph wants it. `zone`: the clock of the person, for a day has no meaning without one. `id` keeps the server from making it twice. */
export function outgoing(m: Made, zone: string, id: string): object {
  return {
    subject: m.title, ...hours(m.when, zone), transactionId: id,
    ...(m.where ? { location: { displayName: m.where } } : {}),
    ...(m.people.length ? { attendees: m.people.map((p) => ({ type: "required", emailAddress: { address: p.email, name: p.name || p.email } })) } : {}),
  };
}
function hours(when: Made["when"], zone: string) {
  // On the clock of the person, so that everybody reads it as they do; but an hour that comes twice, or never, has no name there. Then beginning and end are both told in UTC.
  const HALF = HOUR / 2, clear = (at: number) => { const w = onWall(zone, at); return inZone(zone, w) === at && ![-2, -1, 1, 2].some((n) => onWall(zone, at + n * HALF) === w); };
  const named = "day" in when || (clear(when.start) && clear(when.end));
  const stamp = (at: number) => { const w = onWall(zone, at); return named ? { dateTime: new Date(w).toISOString().slice(0, 19), timeZone: zone } : { dateTime: new Date(at).toISOString().slice(0, 19), timeZone: "UTC" }; };
  const [start, end] = "day" in when ? [when.day, when.until].map((d) => ({ dateTime: `${d}T00:00:00`, timeZone: zone })) : [stamp(when.start), stamp(when.end)];
  return { start, end, isAllDay: "day" in when };
}
/** Only what the person changed: notes, reminders and those invited stay as they are. Null: nothing at all. */
export function changes(h: Happening, edit: EventEdit, zone: string): object | null {
  // White space is tidied on the way through the window, and what is very long is cut: neither is a change.
  const same = (a: string, b: string) => tidy(a) === tidy(b);
  const o = { ...(same(edit.title, h.title) ? {} : { subject: edit.title }), ...(same(edit.where, h.where) ? {} : { location: { displayName: edit.where } }), ...(JSON.stringify(sorted(edit.when)) === JSON.stringify(sorted(h.when)) ? {} : hours(edit.when, zone)) };
  return Object.keys(o).length ? o : null;
}
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
const sorted = (w: Happening["when"]) => ("day" in w ? [w.day, w.until] : [w.start, w.end]);

type Said = { status: number; body: any };
/** What is read of an event. */
const FIELDS = "id,iCalUId,subject,isAllDay,isCancelled,isOrganizer,seriesMasterId,showAs,type,transactionId,webLink,responseStatus,responseRequested,start,end,originalStartTimeZone,location,organizer,attendees,onlineMeeting";
const WAIT = 40_000;
/** The server looks at 1825 days at once. */
const SPAN = 1800 * DAY;
/** More pages than this are no list any more. */
const PAGES = 2000;
/** An old link of changes is worth nothing any more. */
const OLD = Symbol();
const codeOf = (body: any) => `${body?.error?.code ?? ""} ${body?.error?.innerError?.code ?? ""}`;
const gone = (s: number) => s === 404 || s === 410;

/** An answer nobody can read. What was asked may have been done all the same. */
export class Nonsense extends MailError { constructor(host: string) { super(`${host} gave an answer that makes no sense`, "network"); } }

export class Outlook {
  /** `use` lends a token to a piece of work, and once more a fresh one when it is refused with "login". */
  constructor(private base: string, private use: <T>(f: (token: string) => Promise<T>) => Promise<T>) {}
  private get host() { return new URL(this.base).hostname; }
  private nonsense() { return new Nonsense(this.host); }

  private async ask(where: string, o: { method?: string; body?: object; headers?: Record<string, string>; /** Answers that are no failure here. */ also?: (status: number, code: string) => boolean } = {}): Promise<Said> {
    let url: URL;
    try { url = new URL(where.startsWith("/") ? `${this.base}${where}` : where); } catch { throw this.nonsense(); }
    // The token goes to no other house, whatever the server says.
    if (url.origin !== new URL(this.base).origin) throw new MailError(`${this.host} points to another server`, "refused");
    return this.use(async (token) => {
      let r: Response, text: string;
      try {
        // Where a line that was open already breaks, some requests are quietly made again: whatever changes something gets a line of its own.
        r = await fetch(url, { method: o.method ?? "GET", ...(o.method ? { keepalive: false } : {}), redirect: "manual", signal: AbortSignal.timeout(WAIT), ...(o.body ? { body: JSON.stringify(o.body) } : {}), headers: { accept: "application/json", ...(o.body ? { "content-type": "application/json" } : {}), ...o.headers, authorization: `Bearer ${token}` } });
        text = await r.text();
      } catch (e) { throw new MailError((e as Error).name === "TimeoutError" ? `${this.host} does not answer` : `${this.host} cannot be reached`, "network"); }
      let body: any;
      try { body = text ? JSON.parse(text) : undefined; } catch { /* whoever needs it will miss it */ }
      if (r.ok || o.also?.(r.status, codeOf(body))) return { status: r.status, body };
      if (r.status === 401) throw new MailError(`${this.host} refuses the sign-in`, "login");
      const why = typeof body?.error?.message === "string" ? body.error.message.replaceAll(token, "…").split(/\r?\n/)[0].slice(0, 300) : `${this.host} says ${r.status}`;
      throw new MailError(`Microsoft: ${why}`, r.status >= 500 || r.status === 429 || r.status === 408 ? "network" : "refused");
    });
  }
  /** All pages of a list, one after the other, and the link for what changes afterwards. */
  private async *pages(where: string, headers?: Record<string, string>, also?: (status: number, code: string) => boolean): AsyncGenerator<{ rows: unknown[]; delta?: string } | typeof OLD> {
    const seen = new Set<string>();
    for (let url: string | undefined = where; url; ) {
      if (seen.has(url) || seen.size > PAGES) throw this.nonsense();
      seen.add(url);
      const { status, body } = await this.ask(url, { headers, also });
      if (status >= 400) { yield OLD; return; }
      const more = body?.["@odata.nextLink"], delta = body?.["@odata.deltaLink"];
      if (!Array.isArray(body?.value) || (more !== undefined && typeof more !== "string") || (delta !== undefined && typeof delta !== "string")) throw this.nonsense();
      yield { rows: body.value, ...(delta ? { delta } : {}) };
      url = more;
    }
  }
  private async list(where: string): Promise<{ rows: unknown[]; paged: boolean }> { const rows: unknown[] = []; let n = 0; for await (const p of this.pages(where)) if (p !== OLD) { rows.push(...p.rows); n++; } return { rows, paged: n > 1 }; }

  /** The calendars of the person. `foreign`: one of somebody else, who lets them see it. */
  async shelves(): Promise<Shelf[]> {
    let rows: { id: string; name?: string; hexColor?: string; canEdit?: boolean; isDefaultCalendar?: boolean; owner?: { address?: string } }[];
    // The token is good for calendars, and yet none may be seen.
    const { status, body } = await this.ask("/me/calendars?$top=100", { also: (s) => s === 403 });
    if (status === 403) throw new MailError(CALENDAR_ASKS, "login");
    if (!Array.isArray(body?.value)) throw this.nonsense();
    rows = body.value;
    if (body["@odata.nextLink"] !== undefined) { if (typeof body["@odata.nextLink"] !== "string") throw this.nonsense(); rows = [...rows, ...((await this.list(body["@odata.nextLink"])).rows as typeof rows)]; }
    // One nobody can tell apart from the others would look as if it were gone.
    if (rows.some((c) => typeof c?.id !== "string" || !c.id)) throw this.nonsense();
    const me = rows.find((c) => c.isDefaultCalendar)?.owner?.address?.toLowerCase();
    return rows.filter((c, i) => rows.findIndex((x) => x.id === c.id) === i).map((c) => {
      const by = c.owner?.address?.toLowerCase();
      return { id: c.id, name: String(c.name ?? "").replace(/\s+/g, " ").trim().slice(0, 100), ...(/^#[\da-f]{6}$/i.test(c.hexColor ?? "") ? { color: c.hexColor!.toLowerCase() } : {}), may: c.canEdit === true, ...(me && by && by !== me ? { foreign: true } : {}) };
    });
  }

  private view(calendar: string, from: number, to: number, more = "") { return `/me/calendars/${encodeURIComponent(calendar)}/calendarView${more}?startDateTime=${encodeURIComponent(new Date(from).toISOString())}&endDateTime=${encodeURIComponent(new Date(to).toISOString())}`; }
  private pieces(from: number, to: number) { const all: [number, number][] = []; for (let a = from; a < to; a += SPAN) all.push([a, Math.min(to, a + SPAN)]); return all; }
  /** All events of a time, a series one by one. `paged`: told in several pages, between which one may have slipped when something changed there meanwhile. */
  async events(calendar: string, from: number, to: number): Promise<{ rows: unknown[]; paged: boolean }> {
    const all = new Map<unknown, unknown>();
    let paged = false;
    // One that lies on the seam comes twice.
    for (const [a, b] of this.pieces(from, to)) {
      const l = await this.list(`${this.view(calendar, a, b)}&$top=500&$select=${FIELDS}`);
      paged ||= l.paged;
      for (const e of l.rows) { const id = (e as GraphEvent | null)?.id; all.set(typeof id === "string" && id ? id : Symbol(), e); }
    }
    return { rows: [...all.values()], paged };
  }
  /** A mark on a calendar as it is now, by which `moved` can tell later whether anything in that time changed. */
  async mark(calendar: string, from: number, to: number): Promise<string> {
    const links: string[] = [];
    for (const [a, b] of this.pieces(from, to)) { const r = await this.follow(this.view(calendar, a, b, "/delta")); if (!r) throw this.nonsense(); links.push(r.link); }
    return links.join("\n");
  }
  /** Whether something changed since, and the mark for the next time. Null: the server has forgotten that mark. What it tells of the events is not whole, and is not used. */
  async moved(mark: string): Promise<{ changed: boolean; mark: string } | null> {
    const links: string[] = [];
    let changed = false;
    for (const l of mark.split("\n")) { const r = await this.follow(l); if (!r) return null; changed ||= r.n > 0; links.push(r.link); }
    return { changed, mark: links.join("\n") };
  }
  private async follow(where: string): Promise<{ n: number; link: string } | null> {
    let n = 0, link: string | undefined;
    for await (const p of this.pages(where, { prefer: "odata.maxpagesize=200" }, (s, code) => s === 410 || /syncstate|resync/i.test(code))) { if (p === OLD) return null; n += p.rows.length; link = p.delta ?? link; }
    if (!link) throw this.nonsense();
    return { n, link };
  }

  /** One event as it is right now, and its version; null when it is not there any more. */
  async event(id: string): Promise<{ raw: GraphEvent; tag?: string } | null> {
    const { status, body } = await this.ask(`/me/events/${encodeURIComponent(id)}?$select=${FIELDS}`, { also: gone });
    if (status >= 400) return null;
    if (!body || typeof body !== "object" || body.id !== id) throw this.nonsense();
    return { raw: body, ...(typeof body["@odata.etag"] === "string" ? { tag: body["@odata.etag"] } : {}) };
  }
  /** The event that was made there under this number. */
  async made(calendar: string, when: Made["when"], number: string): Promise<GraphEvent | undefined> {
    const [from, to] = "day" in when ? [Date.parse(when.day), Date.parse(when.until)] : [when.start, when.end];
    return (await this.events(calendar, from - 2 * DAY, to + 2 * DAY)).rows.find((e): e is GraphEvent => (e as GraphEvent | null)?.transactionId === number);
  }
  /** Puts an event there; those invited hear of it from the server. "twice": it says that it has had this number before. */
  async create(calendar: string, m: Made, zone: string, number: string): Promise<unknown | "twice"> {
    const { status, body } = await this.ask(`/me/calendars/${encodeURIComponent(calendar)}/events`, { method: "POST", body: outgoing(m, zone, number), also: (s) => s === 409 });
    return status === 409 ? "twice" : body;
  }
  /** Changes, or takes away, only the version just read. Null: it has changed since, or is gone. */
  async change(id: string, what: object | null, tag?: string): Promise<{ raw: unknown } | null> {
    const { status, body } = await this.ask(`/me/events/${encodeURIComponent(id)}`, { method: what ? "PATCH" : "DELETE", ...(what ? { body: what } : {}), headers: tag ? { "if-match": tag } : {}, also: (s) => gone(s) || s === 409 || s === 412 });
    return status >= 400 ? null : { raw: body };
  }
  /** The organizer hears of it, if they asked for answers. */
  async answer(id: string, answer: Answer, send: boolean): Promise<boolean> {
    const word = ({ accepted: "accept", tentative: "tentativelyAccept", declined: "decline" } as const)[answer];
    const { status } = await this.ask(`/me/events/${encodeURIComponent(id)}/${word}`, { method: "POST", body: { sendResponse: send }, also: gone });
    return status < 400;
  }
  async make(name: string): Promise<Shelf> {
    const { status, body } = await this.ask("/me/calendars", { method: "POST", body: { name }, also: (s, code) => s === 409 || /FolderExists|NameExists|AlreadyExists/i.test(code) });
    if (status >= 400) throw new MailError(CALENDAR_HERE, "refused");
    if (typeof body?.id !== "string" || !body.id) throw this.nonsense();
    return { id: body.id, name: String(body.name || name).slice(0, 100), may: true };
  }
}
