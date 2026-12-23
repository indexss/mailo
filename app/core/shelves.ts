// The calendars that were added to mailo: those of an account, read from its calendar server, and those somebody publishes at an address.
// What each looks like here is kept as well, for these and for all others.
import { randomUUID } from "node:crypto";
import { type Agenda, type Owner, type Range, sightOf, wishOf } from "./agenda";
import { address, type Copy, Dav, type Key, published, type Shelf } from "./dav";
import { answering, type Event, feed, uidOf, written } from "./feed";
import type { Secrets } from "./secrets";
import type { AccountRow, Store } from "./store";
import { type Answer, CALENDAR_HERE, CHANGED, type Happening, type Made, NO_CALENDARS, NOT_MADE_HERE } from "./types";
import { MailError } from "./wire";

const MINUTE = 60_000, DAY = 86_400_000;
/** What is kept at hand of each. Looking further asks for more. */
const BEHIND = 400 * DAY, AHEAD = 800 * DAY;
/** How often is asked whether something changed: a server says so in a word, a published file is fetched. */
const EVERY = { dav: 2 * MINUTE, web: 30 * MINUTE };
const GLANCE = 15_000;

type Source = { id: string; kind: "dav" | "web"; /** The mailbox here whose password opens it. */ account?: string; me: string | null; /** Their name, for invitations. */ name: string;
  /** What people know it by: an address, or the site. */ whose: string; home: string; shelves: Shelf[]; range?: Range; copy?: Omit<Copy, "text">; error?: string };
/** Where the calendars of the great providers are. The password mailo has for the mail opens them too. */
const SERVERS: [RegExp, (email: string) => string][] = [
  [/(^|\.)(gmail|googlemail|google)\.com$/, (e) => `https://www.google.com/calendar/dav/${encodeURIComponent(e)}/user`],
  [/(^|\.)(icloud|me|mac)\.com$/, () => "https://caldav.icloud.com/"],
  [/(^|\.)fastmail\.(com|fm)$|(^|\.)messagingengine\.com$/, () => "https://caldav.fastmail.com/.well-known/caldav"],
  [/(^|\.)yahoo\.com$/, () => "https://caldav.calendar.yahoo.com/.well-known/caldav"],
];
const serverOf = (email: string, host = "") => SERVERS.find(([r]) => r.test(host) || r.test(email.split("@")[1] ?? ""))?.[1](email);

export class Shelves {
  private going = new Map<string, Range>();
  private timer: ReturnType<typeof setInterval> | undefined;
  constructor(private store: Store, private secrets: Secrets, private agenda: () => Agenda, private o: { ca?: string; server?: (email: string) => string | undefined; zone: () => string; /** The password of a mailbox here. */ password: (email: string) => Promise<string> }) {
    this.timer = setInterval(() => this.check(), MINUTE);
    this.timer.unref?.();
  }
  close() { this.closed = true; clearInterval(this.timer); }
  private closed = false;

  private get all() { return this.store.get<Source[]>("sources", []); }
  private save(s: Source) { this.store.set("sources", [...this.all.filter((x) => x.id !== s.id), s].sort((a, b) => this.order(a.id) - this.order(b.id))); }
  /** In the order they came. */
  private order(id: string) { const i = this.all.findIndex((x) => x.id === id); return i < 0 ? Infinity : i; }
  private secret = (id: string) => `calendar:${id}`;
  private owner = (s: Source): Owner => ({ account: s.account ?? "", as: s.id, me: s.me });
  sources() { return this.all; }
  source(id: string) { return this.all.find((x) => x.id === id); }
  owners(account?: string): Owner[] { return this.all.filter((s) => !account || s.account === account).map(this.owner); }
  busy(id: string): Range | null { return this.going.get(id) ?? null; }
  /** Mailboxes whose calendars could be added with what mailo knows already. */
  offers(accounts: AccountRow[]) { return accounts.filter((a) => !a.microsoft && (a.kind === "demo" || this.startOf(a)) && !this.all.some((s) => s.account === a.email)).map((a) => ({ email: a.email, name: a.name })); }
  private startOf(a: Pick<AccountRow, "email"> & { imap?: { host: string } }) { return this.o.server?.(a.email) ?? serverOf(a.email, a.imap?.host); }

  /** Looks at what is due. */
  check(now = false) {
    for (const s of this.all) { const at = this.agenda().read(this.owner(s)); if (now || at === null || Date.now() - at > EVERY[s.kind]) this.agenda().poll(this.owner(s)); }
  }

  private glanced = new Map<string, number>();
  /** The person looks at the calendar: accounts are asked at once, but not again and again. */
  glance() {
    const now = Date.now();
    for (const s of this.all) if (s.kind === "dav" && !this.busy(s.id) && now - Math.max(this.glanced.get(s.id) ?? 0, this.agenda().read(this.owner(s)) ?? now) > GLANCE) { this.glanced.set(s.id, now); this.agenda().poll(this.owner(s)); }
  }

  private async key(s: Source): Promise<Key> {
    if (s.account) return { user: s.account, password: await this.o.password(s.account) };
    const kept = await this.secrets.get(this.secret(s.id));
    if (!kept) throw new MailError(`No password is stored for ${s.whose}`, "login");
    return JSON.parse(kept) as Key;
  }
  private async link(s: Source) { const url = await this.secrets.get(this.secret(s.id)); if (!url) throw new MailError(NO_CALENDARS, "refused"); return url; }

  async addAccount(p: { account?: AccountRow; user: string; password: string; server?: string; name: string }): Promise<Source> {
    const user = p.user.trim(), start = p.server?.trim() ? address(p.server) : p.account ? this.startOf(p.account) : this.o.server?.(user) ?? serverOf(user) ?? (user.includes("@") ? `https://${user.split("@")[1]}/.well-known/caldav` : undefined);
    if (!start) throw new MailError(NO_CALENDARS, "refused");
    const key = { user, password: p.password }, dav = new Dav(key, this.o.ca), home = await dav.home(start), shelves = await dav.shelves(home);
    if (!shelves.length) throw new MailError(NO_CALENDARS, "refused");
    if (this.all.some((s) => s.home === home && s.whose === user)) throw new MailError(CALENDAR_HERE, "refused");
    const s: Source = { id: `dav:${randomUUID().slice(0, 8)}`, kind: "dav", ...(p.account ? { account: p.account.email } : {}), me: user.includes("@") ? user.toLowerCase() : null, name: p.name, whose: user, home, shelves: shelves.map(({ tag: _, ...x }) => x) };
    if (!p.account) await this.secrets.set(this.secret(s.id), JSON.stringify(key));
    this.save(s);
    return s;
  }
  async addPublished(p: { url: string; name?: string }): Promise<Source> {
    const url = address(p.url), host = new URL(url).hostname;
    for (const s of this.all) if (s.kind === "web" && (await this.secrets.get(this.secret(s.id))) === url) throw new MailError(CALENDAR_HERE, "refused");
    const c = await published(url, {}, this.o.ca), id = `web:${randomUUID().slice(0, 8)}`, now = Date.now(), r = { from: now - BEHIND, to: now + AHEAD };
    const read = c && feed(c.text, { calendar: id, zone: this.o.zone(), ...r });
    if (!read) throw new MailError(NO_CALENDARS, "refused");
    const s: Source = { id, kind: "web", me: null, name: "", whose: host, home: "", shelves: [{ id, name: p.name?.trim().slice(0, 100) || read.name || host, may: false }], range: r, copy: { etag: c!.etag, modified: c!.modified } };
    await this.secrets.set(this.secret(id), url);
    this.save(s);
    this.agenda().fill(this.owner(s), id, read.events, r, now);
    this.agenda().looked(this.owner(s), [id], r, now, true);
    return s;
  }
  /** For the sample mailbox. */
  addSample(s: Omit<Source, "id" | "home" | "me" | "name">, events: Happening[]): Source {
    const one: Source = { ...s, id: `${s.kind}:sample${this.all.length}`, home: "", me: s.account ?? null, name: "" }, now = Date.now(), r = { from: now - BEHIND, to: now + AHEAD };
    if (one.kind === "web") one.shelves = [{ ...one.shelves[0], id: one.id }];
    this.save(one);
    for (const x of one.shelves) this.agenda().fill(this.owner(one), x.id, events.filter((e) => e.calendar === x.id || one.kind === "web").map((e) => ({ ...e, calendar: x.id })), r, now);
    this.agenda().looked(this.owner(one), one.shelves.map((x) => x.id), r, now, true);
    return one;
  }
  async remove(id: string) {
    this.agenda().forget(id);
    this.store.set("sources", this.all.filter((x) => x.id !== id));
    for (const kind of ["placing", "making"]) for (const [key] of this.store.under(`${kind}:${id}|`)) this.store.drop(key);
    await this.secrets.delete(this.secret(id));
  }

  /** Brings what is here up to date, for at least the time `r`. */
  async refresh(id: string, r: Range): Promise<void> {
    const s = this.source(id), now = Date.now();
    if (!s || this.going.has(id)) return;
    const range = { from: Math.min(now - BEHIND, r.from), to: Math.max(now + AHEAD, r.to) }, o = this.owner(s);
    // What is here already reaches far enough: then only what changed is fetched. The days pass, so after a week it is read anew.
    const enough = !!s.range && s.range.from <= r.from && s.range.to >= r.to && s.range.to > range.to - 7 * DAY, use = enough ? s.range! : range;
    this.going.set(id, use);
    try {
      if (id.includes(":sample")) { this.agenda().looked(o, s.shelves.map((x) => x.id), range, now, true); return; }
      const next: Source = { ...s, range: use, error: undefined };
      let whole = true;
      if (s.kind === "web") {
        const c = await published(await this.link(s), enough ? s.copy ?? {} : {}, this.o.ca);
        if (c) {
          const read = feed(c.text, { calendar: id, zone: this.o.zone(), ...use });
          if (!read) throw new MailError(NO_CALENDARS, "refused");
          if (!this.source(id)) return;
          this.agenda().fill(o, id, read.events, use, now);
          next.shelves = s.shelves.map((x) => ({ ...x, part: read.broken || undefined }));
          next.copy = { etag: c.etag, modified: c.modified };
        }
        whole = !next.shelves.some((x) => x.part);
      } else {
        const dav = new Dav(await this.key(s), this.o.ca), found = await dav.shelves(s.home);
        // An account that had some and now has none at all: that is no answer to believe.
        if (!found.length && s.shelves.length) throw new MailError(NO_CALENDARS, "refused");
        for (const x of found) {
          const was = s.shelves.find((y) => y.id === x.id);
          if (enough && x.tag && was?.tag === x.tag) { x.part = was.part; if (x.part) whole = false; continue; }
          const broken: string[] = [], { list, missing } = await dav.files(x.id, use.from, use.to);
          const events: Happening[] = list.flatMap((f) => {
            const read = feed(f.text, { calendar: x.id, me: s.me ?? undefined, zone: this.o.zone(), ...use });
            if (!read) missing.push(f.url);
            else if (read.broken) broken.push(f.url);
            return (read?.events ?? []).map(({ turn: _, ...e }: Event) => ({ ...e, file: f.url }));
          });
          if (!this.source(id)) return;
          // What could not be read is as it was, and is asked for again the next time.
          if (missing.length) { whole = false; x.tag = undefined; events.push(...this.agenda().all(o, x.id).filter((e) => e.file && missing.includes(e.file))); }
          // One that makes no sense will make none the next time either, until somebody changes it.
          if (broken.length) { whole = false; x.part = true; events.push(...this.agenda().all(o, x.id).filter((e) => e.file && broken.includes(e.file) && !events.some((y) => y.id === e.id))); }
          this.agenda().fill(o, x.id, events, use, now);
        }
        next.shelves = found;
      }
      // Taken away while it was read.
      if (!this.source(id)) return;
      this.save(next);
      this.agenda().looked(o, next.shelves.map((x) => x.id), use, now, whole);
    } catch (e) {
      if (this.source(id)) this.save({ ...this.source(id)!, error: (e as Error).message });
      throw e;
    } finally { this.going.delete(id); }
  }

  /** Where a new calendar is made for people of an account that lets no program do it. */
  page(s: Source) { return new URL(s.home || "https://x.invalid").hostname.endsWith(".google.com") ? "https://calendar.google.com/calendar/r/settings/createcalendar" : undefined; }
  /** Makes a calendar on the server of an account. */
  async make(id: string, name: string, color?: string) {
    const s = this.source(id);
    if (!s || s.kind !== "dav") throw new MailError(NOT_MADE_HERE, "refused");
    if (id.includes(":sample")) { this.save({ ...s, shelves: [...s.shelves, { id: name, name, ...(color ? { color } : {}), may: true }] }); return; }
    if (this.page(s)) throw new MailError(NOT_MADE_HERE, "refused");
    const dav = new Dav(await this.key(s), this.o.ca);
    // Without an answer nobody knows whether it was made. Tried once more it is the same one.
    const trying = `making:${id}|${name}`, before = this.store.get<string | null>(trying, null), url = before ?? new URL(`${randomUUID()}/`, s.home.endsWith("/") ? s.home : `${s.home}/`).href;
    this.store.set(trying, url);
    try { await dav.make(url, name, color, !!before); }
    catch (e) { if (!before && (e as MailError).kind !== "network") this.store.drop(trying); throw e; }
    this.store.drop(trying);
    const now = this.source(id);
    if (!now) return;
    // It is there, also if the server will not list it just now.
    this.save({ ...now, shelves: [...now.shelves.filter((x) => x.id !== url), { id: url, name, ...(color ? { color } : {}), may: true }] });
    this.agenda().poll(this.owner(s));
  }

  /** Puts an event into a calendar on a server. Those invited hear of it from there. */
  async create(id: string, calendar: string, m: Made, settled?: () => void): Promise<Happening> {
    const s = this.source(id), shelf = s?.shelves.find((x) => x.id === calendar);
    if (!s || !shelf?.may) throw new MailError("Nothing can be put into this calendar", "refused");
    if (m.people.length && !s.me) throw new MailError("Nobody can be invited from this calendar", "refused");
    // Without an answer nobody knows whether it was written. Tried once more it is the same event, and the server takes it only once.
    const trying = `placing:${id}|${calendar}|${wishOf(m)}`, before = this.store.get<string | null>(trying, null), uid = before ?? `${randomUUID()}@mailo`, sample = id.includes(":sample"), url = sample ? "" : new URL(`${uid.split("@")[0]}.ics`, calendar.endsWith("/") ? calendar : `${calendar}/`).href;
    const h: Happening = { id: uid, calendar, uid, title: m.title, when: m.when, where: m.where, organizer: null, invited: m.people.map((p) => p.email), mine: true, answer: "own", off: false, free: false, series: false, ...(sample ? {} : { file: url }) };
    if (!sample) {
      const dav = new Dav(await this.key(s), this.o.ca);
      this.store.set(trying, uid);
      let taken = false;
      try { taken = await dav.put(url, written(m, uid, { name: s.name, email: s.me ?? "" }), null, true); }
      // What was refused was not written. But that says nothing of the try before.
      catch (e) { if (!before && (e as MailError).kind !== "network") this.store.drop(trying); throw e; }
      // Something lies there already: the event of the last try, or one of somebody else.
      if (!taken && !(before && uidOf((await dav.file(url)).text) === uid)) { this.store.drop(trying); throw new MailError(`${s.whose} did not take the event`, "refused"); }
    }
    // Both or neither: without its number a second try would be a second event. It may have been taken out of mailo while it was written.
    const here = !!this.source(id);
    this.store.db.transaction(() => { this.store.drop(trying); if (here) this.agenda().put(this.owner(s), h); settled?.(); })();
    if (!here) return h;
    this.stale(s, calendar);
    return h;
  }
  /** Whether an event is there that was asked for before. */
  placed(id: string, calendar: string, m: Made) { return this.agenda().all({ account: "", as: id }, calendar).some((h) => h.mine && wishOf({ title: h.title, when: h.when, where: h.where, people: h.invited.map((email) => ({ name: "", email })) }) === wishOf(m)); }

  private turns = new Map<string, Promise<void>>();
  /** Writes the person's answer into the event; the server tells the organizer. One after the other: said twice at once, they would hear of it twice. */
  async respond(id: string, h: Happening, answer: Answer) {
    const key = `${id}|${h.file ?? h.id}`, mine = (this.turns.get(key) ?? Promise.resolve()).catch(() => {}).then(() => this.write(id, h, answer));
    this.turns.set(key, mine);
    try { await mine; } finally { if (this.turns.get(key) === mine) this.turns.delete(key); }
  }
  private async write(id: string, h: Happening, answer: Answer) {
    const s = this.source(id);
    if (!s?.me || (!h.file && !id.includes(":sample"))) throw new MailError("This invitation cannot be answered here", "refused");
    if (h.file) {
      const dav = new Dav(await this.key(s), this.o.ca);
      for (let tries = 0; ; tries++) {
        const f = await dav.file(h.file), text = answering(f.text, s.me, answer), day = "day" in h.when ? Date.parse(h.when.day) : h.when.start;
        // It is answered as the person saw it: another meeting, or another time, is for them to look at first.
        const is = feed(f.text, { calendar: h.calendar, me: s.me, zone: this.o.zone(), from: day - 2 * DAY, to: day + 2 * DAY })?.events.find((e) => e.id === h.id);
        if (!is || is.off || sightOf(is) !== sightOf(h)) { this.stale(s, h.calendar); throw new MailError(CHANGED, "refused"); }
        // It says so already, perhaps since a try whose answer got lost.
        if (is.answer === answer) break;
        // Without its version nobody could tell whether another one was overwritten.
        if (!text || !f.tag) throw new MailError("This invitation cannot be answered here", "refused");
        if (await dav.put(h.file, text, f.tag)) break;
        // Somebody else changed it in between: it is read again, once.
        if (tries) throw new MailError(`${s.whose}: the event changes all the time`, "refused");
      }
    }
    this.agenda().answered(this.owner(s), h.id, answer, h.calendar);
    this.stale(s, h.calendar);
  }
  /** It is read again soon, for the server may have added something of its own. */
  private stale(s: Source, calendar: string) {
    if (s.id.includes(":sample")) return;
    const now = this.source(s.id);
    // Taken out of mailo in the meantime.
    if (!now) return;
    this.save({ ...now, shelves: now.shelves.map((x) => (x.id === calendar ? { ...x, tag: undefined } : x)) });
    setTimeout(() => { if (!this.closed && this.source(s.id)) this.agenda().poll(this.owner(s)); }, 3000).unref?.();
  }
}
