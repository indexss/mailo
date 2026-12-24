// The calendars that were added to mailo: those of an account, read from its calendar server or from Microsoft, and those somebody publishes at an address.
// What each looks like here is kept as well, for these and for all others.
import { randomUUID } from "node:crypto";
import { type Agenda, type Owner, type Range, revisionOf, sightOf, wishOf } from "./agenda";
import { address, type Copy, Dav, type Key, published, type Shelf } from "./dav";
import { answering, type Event, feed, revised, savedLocation, uidOf, written } from "./feed";
import { changes, happening, Nonsense, type Outlook } from "./outlook";
import type { Secrets } from "./secrets";
import type { AccountRow, Store } from "./store";
import { type Answer, CALENDAR_HERE, CHANGED, type EventChange, type EventEdit, type Happening, type Made, NO_CALENDARS, NOT_MADE_HERE } from "./types";
import { MailError } from "./wire";

const MINUTE = 60_000, DAY = 86_400_000;
/** What is kept at hand of each. Looking further asks for more. */
const BEHIND = 400 * DAY, AHEAD = 800 * DAY;
/** How often is asked whether something changed: a server says so in a word, a published file is fetched. */
const EVERY = { dav: 2 * MINUTE, ms: 2 * MINUTE, web: 30 * MINUTE };
const GLANCE = 15_000;
/** So long a server may still tell what was before. */
const LAG = 30_000;
/** So often a long list is read again when something changed under it. */
const AGAIN = 3;

/** An event that was sent to Outlook and got no answer. `number`: under which, and when. `shown`: how it looked when a look brought it in. */
type Placing = { number: string; at: number; shown?: string };
/** A calendar that was, and the color it is to have. */
type Making = { color?: string };
const told = (rows: unknown[]) => rows.map((r) => (r as { id?: unknown } | null)?.id).sort().join("\n");
const looks = (h: Happening) => JSON.stringify([sightOf(h), h.where]);

type Source = { id: string; kind: "dav" | "ms" | "web"; /** The mailbox here whose password, or sign-in with Microsoft, opens it. */ account?: string; me: string | null; /** Their name, for invitations. */ name: string;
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
  constructor(private store: Store, private secrets: Secrets, private agenda: () => Agenda, private o: { ca?: string; server?: (email: string) => string | undefined; zone: () => string; /** The password of a mailbox here. */ password: (email: string) => Promise<string>; /** The calendars of a mailbox that signs in with Microsoft. */ outlook: (email: string) => Outlook; /** Gives a calendar a color that is kept here. */ paint: (of: string, id: string, color: string) => void }) {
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
  offers(accounts: AccountRow[]) { return accounts.filter((a) => (a.kind === "demo" || a.microsoft || this.startOf(a)) && !this.all.some((s) => s.account === a.email && (s.kind === "ms") === !!a.microsoft)).map((a) => ({ email: a.email, name: a.name, ...(a.microsoft ? { microsoft: true as const } : {}) })); }
  private startOf(a: Pick<AccountRow, "email"> & { imap?: { host: string } }) { return this.o.server?.(a.email) ?? serverOf(a.email, a.imap?.host); }

  /** Looks at what is due. */
  check(now = false) {
    for (const s of this.all) { const at = this.agenda().read(this.owner(s)); if (now || at === null || Date.now() - at > EVERY[s.kind]) this.agenda().poll(this.owner(s)); }
  }

  private glanced = new Map<string, number>();
  /** The person looks at the calendar: accounts are asked at once, but not again and again. */
  glance() {
    const now = Date.now();
    for (const s of this.all) if (s.kind !== "web" && !this.busy(s.id) && now - Math.max(this.glanced.get(s.id) ?? 0, this.agenda().read(this.owner(s)) ?? now) > GLANCE) { this.glanced.set(s.id, now); this.agenda().poll(this.owner(s)); }
  }

  private async key(s: Source): Promise<Key> {
    // A mailbox that signs in with Microsoft has nothing to show here: its calendars of before go on with the password of then.
    if (s.account && !this.store.accounts().some((a) => a.email === s.account && a.microsoft)) return { user: s.account, password: await this.o.password(s.account) };
    const kept = await this.secrets.get(this.secret(s.id));
    if (!kept) throw new MailError(`No password is stored for ${s.whose}`, "login");
    return JSON.parse(kept) as Key;
  }
  /** A mailbox turns to Microsoft. The password it had still opens the calendars that were added with it, and is kept for them alone. */
  async keepPassword(email: string, password: string) { for (const s of this.all) if (s.account === email && s.kind === "dav") await this.secrets.set(this.secret(s.id), JSON.stringify({ user: email, password } satisfies Key)); }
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
  /** The calendars of a mailbox that signs in with Microsoft. `with`: the sign-in the person has just made for this; `keep` puts it in the place of the old one, once it has opened the calendar.
   *  Where they are here already, that renews the permission and has them read again. */
  async addOutlook(account: AccountRow, given?: { with: Outlook; keep: () => Promise<void> }): Promise<Source> {
    const email = account.email, here = () => this.all.find((s) => s.account === email && s.kind === "ms");
    if (!given && here()) throw new MailError(CALENDAR_HERE, "refused");
    const shelves = await (given?.with ?? this.o.outlook(email)).shelves();
    if (!shelves.length) throw new MailError(NO_CALENDARS, "refused");
    await given?.keep();
    // The mailbox was taken out of mailo meanwhile.
    if (!this.store.accounts().some((a) => a.email === email)) throw new MailError(NO_CALENDARS, "refused");
    // Added twice at once it is here by now.
    const was = here();
    if (was) {
      const { error: _, ...s } = was;
      this.save(s);
      this.renewed.set(s.id, ++this.count);
      this.agenda().wake(this.owner(s));
      return s;
    }
    const s: Source = { id: `ms:${randomUUID().slice(0, 8)}`, kind: "ms", account: email, me: email.toLowerCase(), name: account.name, whose: email, home: "", shelves };
    this.save(s);
    return s;
  }
  /** Permissions given anew, so that a look with the old one does not count as a failure. */
  private renewed = new Map<string, number>();
  private count = 0;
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
    for (const kind of ["placing", "making", "answering"]) for (const [key] of this.store.under(`${kind}:${id}|`)) this.store.drop(key);
    await this.secrets.delete(this.secret(id));
  }

  /** Brings what is here up to date, for at least the time `r`. */
  async refresh(id: string, r: Range): Promise<void> {
    const s = this.source(id), now = Date.now();
    if (!s || this.going.has(id)) return;
    const range = { from: Math.min(now - BEHIND, r.from), to: Math.max(now + AHEAD, r.to) }, o = this.owner(s);
    // What is here already reaches far enough: then only what changed is fetched. The days pass, so after a week it is read anew.
    const enough = !!s.range && s.range.from <= r.from && s.range.to >= r.to && s.range.to > range.to - 7 * DAY, use = enough ? s.range! : range;
    const began = this.count;
    let again = false;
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
      } else if (s.kind === "ms") {
        const read = await this.readOutlook(s, use, enough, now);
        if (!read) return;
        next.shelves = read.shelves;
        next.error = read.error;
        whole = read.whole;
      } else {
        const dav = new Dav(await this.key(s), this.o.ca), found = await dav.shelves(s.home);
        // An account that had some and now has none at all: that is no answer to believe.
        if (!found.length && s.shelves.length) throw new MailError(NO_CALENDARS, "refused");
        for (const x of found) {
          const was = s.shelves.find((y) => y.id === x.id);
          if (enough && x.tag && was?.tag === x.tag) { x.part = was.part; if (x.part) whole = false; continue; }
          const broken: string[] = [], { list, missing } = await dav.files(x.id, use.from, use.to);
          const events: Happening[] = list.flatMap((f) => {
            const read = feed(f.text, { calendar: x.id, me: s.me ?? "", zone: this.o.zone(), ...use });
            if (!read) missing.push(f.url);
            else if (read.broken) broken.push(f.url);
            return (read?.events ?? []).map(({ turn: _, ...e }: Event) => ({ ...e, file: f.url, fileTag: f.tag }));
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
      // The person has allowed it while this was asked with the old permission.
      if ((this.renewed.get(id) ?? 0) > began) again = true;
      else {
        if (this.source(id)) this.save({ ...this.source(id)!, error: (e as Error).message });
        throw e;
      }
    } finally { this.going.delete(id); }
    if (again) await this.refresh(id, r);
  }
  /** What changed in the calendars of a Microsoft mailbox. Null: they were taken out of mailo meanwhile. */
  private async readOutlook(s: Source, use: Range, enough: boolean, now: number): Promise<{ shelves: Shelf[]; whole: boolean; error?: string } | null> {
    const outlook = this.o.outlook(s.account!), o = this.owner(s), found = await outlook.shelves(), failed: MailError[] = [], bad = (e: unknown): e is MailError => e instanceof Nonsense || (e instanceof MailError && e.kind === "refused");
    let whole = true;
    // As with the others: none at all is no answer to believe.
    if (!found.length && s.shelves.length) throw new MailError(NO_CALENDARS, "refused");
    for (const x of found) {
      const was = s.shelves.find((y) => y.id === x.id);
      try {
        const unless = (e: unknown) => { if (bad(e)) return null; throw e; };
        const since = enough && was?.tag ? await outlook.moved(was.tag).catch(unless) : null;
        x.tag = since?.mark;
        if (since && !since.changed && !was!.again) { if (was!.part) { x.part = true; whole = false; } continue; }
        // Taken before the events are read: what changes meanwhile shows the next time. A calendar without such marks is read in full every time.
        if (!since) x.tag = (await outlook.mark(x.id, use.from, use.to).catch(unless)) ?? undefined;
        let { rows, paged } = await outlook.events(x.id, use.from, use.to), still = true;
        // Where one goes away between two pages, the next page begins one too late. So a long list counts only when nothing changed under it.
        for (let n = 1; paged && x.tag; n++) {
          const after = await outlook.moved(x.tag).catch(unless), before = told(rows);
          if (after?.changed && n === AGAIN) { still = false; break; }
          x.tag = after?.mark;
          if (!after?.changed) break;
          ({ rows, paged } = await outlook.events(x.id, use.from, use.to));
          // Told the same twice, nothing slipped.
          if (told(rows) === before) break;
        }
        const events: Happening[] = [], broken: unknown[] = [], numbers = new Map<string, Happening>();
        for (const raw of rows) {
          const h = happening(raw, x.id, this.o.zone()), number = (raw as { transactionId?: unknown } | null)?.transactionId;
          if (h) events.push(this.seen(s, x, h)); else broken.push((raw as { id?: unknown } | null)?.id);
          if (h && typeof number === "string") numbers.set(number, h);
        }
        if (!this.source(s.id)) return null;
        // What is missing may only have slipped. The old mark has it all read again the next time.
        if (!still) { whole = false; const known = new Set(events.map((e) => e.id)); events.push(...this.agenda().all(o, x.id).filter((e) => !known.has(e.id))); }
        // What makes no sense stays as it was. Without its number it may be any of those that are missing.
        if (broken.length) { whole = false; x.part = true; const known = new Set(events.map((e) => e.id)), any = broken.some((id) => typeof id !== "string"); events.push(...this.agenda().all(o, x.id).filter((e) => !known.has(e.id) && (any || broken.includes(e.id)))); }
        this.agenda().fill(o, x.id, events, use, now);
        // One that was made without an answer has arrived, for the person to see.
        for (const [key, p] of this.store.under<Placing>(`placing:${s.id}|${x.id}|`)) { const h = numbers.get(p.number); if (h && !p.shown) this.store.set(key, { ...p, shown: looks(h) }); }
      } catch (e) {
        // One calendar that is refused, or cannot be understood, does not keep the others from being read. What is known of it stays.
        if (!bad(e)) throw e;
        failed.push(e);
        whole = false;
        x.part = true;
        x.tag = undefined;
      }
    }
    if (found.length && failed.length === found.length) throw failed[0];
    // What mailo did in the meantime.
    const by = this.source(s.id);
    if (!by) return null;
    for (const x of found) { const at = by.shelves.find((y) => y.id === x.id)?.again; if (at && now <= at + LAG) x.again = at; }
    const made = by.shelves.filter((x) => !s.shelves.some((y) => y.id === x.id) && !found.some((y) => y.id === x.id));
    // A new one whose making got no answer comes with the color it was to have.
    for (const [key, m] of this.store.under<Making>(`making:${s.id}|`)) { const x = found.find((y) => `making:${s.id}|${y.name}` === key); if (x && m.color && !s.shelves.some((y) => y.id === x.id)) this.o.paint(s.id, x.id, m.color); }
    return { shelves: [...found, ...made], whole, ...(failed.length ? { error: failed[0].message } : {}) };
  }
  /** An event as it is for the person: in a calendar of somebody else that one is asked, not they; and an invitation in their own is theirs, whichever of their addresses it went to. */
  private seen(s: Source, x: Shelf, h: Happening): Happening {
    if (h.mine || h.answer === "own") return h;
    if (x.foreign) return { ...h, answer: "own" };
    return !s.me || h.invited.includes(s.me) ? h : { ...h, invited: [...h.invited, s.me] };
  }

  /** Where a new calendar is made for people of an account that lets no program do it. */
  page(s: Source) { return new URL(s.home || "https://x.invalid").hostname.endsWith(".google.com") ? "https://calendar.google.com/calendar/r/settings/createcalendar" : undefined; }
  /** Whether a calendar of this name was asked for there, and nobody has heard yet what came of it. */
  unheard(id: string, name: string) { return this.source(id)?.kind === "ms" && !!this.store.get<Making | null>(`making:${id}|${name}`, null); }
  /** Makes a calendar on the server of an account. */
  async make(id: string, name: string, color?: string): Promise<void> {
    const s = this.source(id);
    if (s?.kind === "ms") return this.once(`make|${id}|${name.toLowerCase()}`, () => this.makeOutlook(s, name, color));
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

  private async makeOutlook(s: Source, name: string, color?: string): Promise<void> {
    // Without an answer nobody knows whether it was made. No two there have the same name, so on the second try one that has it is the one.
    const outlook = this.o.outlook(s.account!), trying = `making:${s.id}|${name}`, before = this.store.get<Making | null>(trying, null);
    let made = before && (await outlook.shelves()).find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!made) {
      this.store.set(trying, { ...(color ? { color } : {}) } satisfies Making);
      try { made = await outlook.make(name); }
      catch (e) { if ((e as MailError).kind !== "network") this.store.drop(trying); this.agenda().poll(this.owner(s)); throw e; }
    }
    this.store.drop(trying);
    const now = this.source(s.id), one = made;
    if (!now) return;
    this.save({ ...now, shelves: [...now.shelves.filter((x) => x.id !== one.id), one] });
    if (color) this.o.paint(s.id, one.id, color);
    this.agenda().poll(this.owner(s));
  }
  private doing = new Map<string, Promise<unknown>>();
  /** The same thing asked for twice at once is done once. */
  private async once<T>(key: string, work: () => Promise<T>): Promise<T> {
    const going = this.doing.get(key) as Promise<T> | undefined;
    if (going) return going;
    const mine = work().finally(() => this.doing.delete(key));
    this.doing.set(key, mine);
    return mine;
  }

  /** Puts an event into a calendar on a server. Those invited hear of it from there. */
  async create(id: string, calendar: string, m: Made, settled?: () => void): Promise<Happening> {
    const s = this.source(id), shelf = s?.shelves.find((x) => x.id === calendar);
    if (!s || !shelf?.may) throw new MailError("Nothing can be put into this calendar", "refused");
    if (m.people.length && !s.me) throw new MailError("Nobody can be invited from this calendar", "refused");
    if (s.kind === "ms") return this.allowed(s, this.createOutlook(s, calendar, m, settled));
    // Without an answer nobody knows whether it was written. Tried once more it is the same event, and the server takes it only once.
    const trying = `placing:${id}|${calendar}|${wishOf(m)}`, before = this.store.get<string | null>(trying, null), uid = before ?? `${randomUUID()}@mailo`, sample = id.includes(":sample"), url = sample ? "" : new URL(`${uid.split("@")[0]}.ics`, calendar.endsWith("/") ? calendar : `${calendar}/`).href;
    const h: Happening = { id: uid, calendar, uid, title: m.title, when: m.when, where: m.where, organizer: null, invited: m.people.map((p) => p.email), mine: true, answer: "own", off: false, free: false, series: false, ...(sample ? {} : { file: url }) };
    if (!sample) {
      const dav = new Dav(await this.key(s), this.o.ca);
      this.store.set(trying, uid);
      let taken = false;
      const text = written(m, uid, { name: s.name, email: s.me ?? "" });
      if (m.where.includes("https://")) Object.assign(h, savedLocation(text));
      try { taken = await dav.put(url, text, null, true); }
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
  private async createOutlook(s: Source, calendar: string, m: Made, settled?: () => void): Promise<Happening> {
    const outlook = this.o.outlook(s.account!), trying = `placing:${s.id}|${calendar}|${wishOf(m)}`, was = this.store.get<Placing | null>(trying, null);
    // Nobody heard how the last try ended. Whether Outlook says so when it gets the same number again is not promised: so it is looked for first.
    let raw: unknown = was && (await outlook.made(calendar, m.when, was.number));
    const is = raw && happening(raw, calendar, this.o.zone());
    // The person has seen it since. If it was moved, renamed or deleted after that, this is a wish for another one.
    const over = !!was?.shown && (!raw || (!!is && looks(is) !== was.shown)), before = over ? null : was;
    if (over) raw = undefined;
    let number = before?.number ?? randomUUID();
    if (!raw) {
      // After a day this is a new wish: the one of then would have shown.
      if (before && Date.now() - before.at > DAY) number = randomUUID();
      this.store.set(trying, { number, at: number === before?.number ? before.at : Date.now() });
      let taken = false;
      try {
        raw = await outlook.create(calendar, m, this.o.zone(), number);
        taken = raw !== "twice";
        if (raw === "twice" || !happening(raw, calendar)) {
          const twice = raw === "twice";
          raw = await outlook.made(calendar, m.when, number);
          // It has the event, or had it, but does not show it: then one more could be one too many.
          if (!raw && twice) throw new MailError(before ? `${s.whose} may have this event already` : `${s.whose} did not take the event`, before ? "network" : "refused");
        }
      } catch (e) { if ((e as MailError).kind === "network") this.stale(s, calendar); else if (!before && !taken) this.store.drop(trying); throw e; }
    }
    const h: Happening = happening(raw, calendar, this.o.zone()) ?? { id: number, calendar, uid: "", title: m.title, when: m.when, where: m.where, organizer: null, invited: m.people.map((p) => p.email), mine: true, answer: "own", off: false, free: false, series: false };
    const here = !!this.source(s.id);
    this.store.db.transaction(() => { this.store.drop(trying); if (here) this.agenda().put(this.owner(s), h); settled?.(); })();
    if (here) this.stale(s, calendar);
    return h;
  }
  /** Lets something be done there. Where Microsoft wants to be asked first, that shows at the calendar as well: there the person can allow it. */
  private async allowed<T>(s: Source, work: Promise<T>): Promise<T> {
    try { return await work; }
    catch (e) { if ((e as MailError).kind === "login" && this.source(s.id)) this.agenda().wake(this.owner(s)); throw e; }
  }
  /** Whether an event is there that was asked for before. */
  placed(id: string, calendar: string, m: Made) { return this.agenda().all({ account: "", as: id }, calendar).some((h) => h.mine && wishOf({ title: h.title, when: h.when, where: h.where, people: h.invited.map((email) => ({ name: "", email })) }) === wishOf(m)); }

  /** Applies an edit or a deletion to the very event the person saw. */
  change(p: EventChange, edit: EventEdit | null): Promise<void> { return this.once(JSON.stringify(["change", p.of, p.calendar, p.event, p.revision, edit]), () => this.turn(`${p.of}|${p.event}`, () => this.changing(p, edit))); }
  private async changing(p: EventChange, edit: EventEdit | null) {
    const { of, calendar, event, revision } = p, s = this.source(of);
    const changed = () => new MailError(CHANGED, "refused");
    if (!s || s.kind === "web" || !s.shelves.some((c) => c.id === calendar && c.may)) throw changed();
    const o = this.owner(s), h = this.agenda().event(o, event, calendar);
    if (!h?.mine || h.series || h.off || revisionOf(h) !== revision) throw changed();
    let after = edit && { ...h, ...edit, fileTag: undefined } as Happening | null;
    if (s.kind === "ms") {
      const outlook = this.o.outlook(s.account!), what = edit && changes(h, edit, this.o.zone());
      try {
        const is = await this.allowed(s, outlook.event(event)), current = is && happening(is.raw, calendar, this.o.zone());
        if (!is || !current?.mine || current.off || current.series || revisionOf(current) !== revision || !this.source(of)) throw changed();
        if (after && !what) return;
        const done = await this.allowed(s, outlook.change(event, what, is.tag));
        if (!done) throw changed();
        // As the server has it now.
        const now = after && happening(done.raw, calendar, this.o.zone());
        if (now?.id === event) after = now;
      } finally { this.stale(s, calendar); }
    } else if (!of.includes(":sample")) {
      if (!h.file || !h.file.startsWith(calendar.endsWith("/") ? calendar : `${calendar}/`) || new URL(h.file).pathname.endsWith("/")) throw changed();
      const dav = new Dav(await this.key(s), this.o.ca);
      try {
        const f = await dav.file(h.file), day = "day" in h.when ? Date.parse(h.when.day) : h.when.start;
        const current = feed(f.text, { calendar, me: s.me ?? "", zone: this.o.zone(), from: day - DAY, to: day + DAY })?.events[0];
        if (!current?.mine || current.off || current.series || !f.tag || !/^"[^"]*"$/.test(f.tag) || !this.source(of)) throw changed();
        if ((h.fileTag && h.fileTag !== f.tag) || revisionOf(current) !== revision) throw changed();
        const text = revised(f.text, h, edit);
        if (!text) throw changed();
        if (after && after.where !== h.where && (h.link || after.where.includes("https://"))) Object.assign(after, savedLocation(text));
        if (!(after ? await dav.put(h.file, text, f.tag) : await dav.remove(h.file, f.tag))) throw changed();
      } finally { this.stale(s, calendar); }
    }
    if (!this.source(of)) return;
    if (after) this.agenda().put(o, after);
    else this.agenda().remove(o, calendar, event);
  }

  private turns = new Map<string, Promise<void>>();
  /** Writes the person's answer into the event; the server tells the organizer. One after the other: said twice at once, they would hear of it twice. */
  async respond(id: string, h: Happening, answer: Answer) {
    await this.turn(`${id}|${h.file ?? h.id}`, () => this.write(id, h, answer));
  }
  private async turn(key: string, work: () => Promise<void>) {
    const mine = (this.turns.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
    this.turns.set(key, mine);
    try { await mine; } finally { if (this.turns.get(key) === mine) this.turns.delete(key); }
  }
  private async write(id: string, h: Happening, answer: Answer) {
    const s = this.source(id);
    if (s?.kind === "ms") return this.allowed(s, this.writeOutlook(s, h, answer));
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
  private async writeOutlook(s: Source, h: Happening, answer: Answer) {
    // Said just now, by the same press or another window.
    const said = this.agenda().event(this.owner(s), h.id, h.calendar) ?? this.agenda().said(this.owner(s), h.id);
    if (said?.answer === answer) return;
    const outlook = this.o.outlook(s.account!), trying = `answering:${s.id}|${h.id}`, before = this.store.get<Answer | null>(trying, null), is = await outlook.event(h.id), current = is && happening(is.raw, h.calendar, this.o.zone());
    const changed = () => { this.stale(s, h.calendar); return new MailError(CHANGED, "refused"); };
    // What is declined leaves the calendar: then the last try, whose answer got lost, did get there.
    if (is || before !== "declined" || answer !== "declined") {
      if (!is || !current || current.off || current.mine || current.series || sightOf(current) !== sightOf(h)) throw changed();
      // It says so already, perhaps since a try whose answer got lost.
      if (current.answer !== answer) {
        this.store.set(trying, answer);
        try { if (!(await outlook.answer(h.id, answer, is.raw.responseRequested !== false))) throw changed(); }
        catch (e) { if ((e as MailError).kind !== "network") this.store.drop(trying); else this.stale(s, h.calendar); throw e; }
      }
    }
    this.store.drop(trying);
    this.agenda().answered(this.owner(s), h.id, answer, h.calendar);
    this.stale(s, h.calendar);
  }
  /** It is read again soon, for the server may have added something of its own. */
  private stale(s: Source, calendar: string) {
    if (s.id.includes(":sample")) return;
    const now = this.source(s.id);
    // Taken out of mailo in the meantime.
    if (!now) return;
    this.save({ ...now, shelves: now.shelves.map((x) => (x.id !== calendar ? x : s.kind === "ms" ? { ...x, again: Date.now() } : { ...x, tag: undefined })) });
    setTimeout(() => { if (!this.closed && this.source(s.id)) this.agenda().poll(this.owner(s)); }, 3000).unref?.();
  }
}
