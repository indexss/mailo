// mailo without its windows: keeps the mail in step with the servers, asks the AI about new mail, and answers the interface.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Agent } from "./agent";
import * as ai from "./ai";
import { image, logo } from "./avatars";
import { darken } from "./dark";
import { drawable } from "./icon";
import { foreign, translate, translated } from "./translate";
import { DEMO_WORDS, demoAgent, demoBriefing, demoCompose, demoQuestions, demoSignatures, demoThoughts, sampleShelf } from "./demo";
import { inZone, maybe, onWall, plainUid } from "./invite";
import { build, escapeHtml, hidden, parse, type Parsed, reachable } from "./mime";
import { download, leaf } from "./files";
import { signed, tidy } from "./signature";
import type { Secrets } from "./secrets";
import { alike, avatarOf, same, type AccountRow, type Find, type Found, type Row, type Spot, type Store, type Way } from "./store";
import { relink } from "./links";
import type { Signature, Account, Action, Address, Api, Arrival, Body, Briefing, Calendar, Calendars, Dated, Day, Draft, Event, Folder, Idea, Invite, Known, Waiting, Mark, Near, Server, Settled, Offered, Past, Made, OneCalendar, Planned, Undone } from "./types";
import { CALENDAR_ASKS, CALENDAR_GONE, CALENDAR_HERE, CHANGED, DEALT_WITH, IMAP_OFF, NO_CALENDARS, NO_ORIGINAL, NOT_SENT, OTHER_ACCOUNT, SIGN_IN_AGAIN, TOO_BIG, TWICE } from "./types";
import { Agenda, meOf, sameEvent, type Owner, type Range, sightOf, speaksOf, wishOf } from "./agenda";
import { Outlook } from "./outlook";
import { Shelves } from "./shelves";
import { dayName, heard } from "./saying";
import { barred, kept as lasting, lastingOf, MICROSOFT, MOST, type Place as Microsoft, post, Tokens } from "./microsoft";
import { HEAD, Imap, MailError, Smtp, type Fetched, type Query } from "./wire";

const PROVIDERS: Record<string, [imap: string, smtp: string]> = {
  "gmail.com": ["imap.gmail.com", "smtp.gmail.com"], "googlemail.com": ["imap.gmail.com", "smtp.gmail.com"],
  "qq.com": ["imap.qq.com", "smtp.qq.com"], "foxmail.com": ["imap.qq.com", "smtp.qq.com"], "vip.qq.com": ["imap.qq.com", "smtp.qq.com"],
  "163.com": ["imap.163.com", "smtp.163.com"], "126.com": ["imap.126.com", "smtp.126.com"], "yeah.net": ["imap.yeah.net", "smtp.yeah.net"],
};
const WINDOW: Record<string, number> = { inbox: 200, sent: 100, archive: 100, trash: 50, spam: 50 };
const FIVE: Known[] = ["inbox", "sent", "archive", "trash", "spam"];
/** What the server calls a folder. */
const called = (names: Names, f: Folder) => (f[0] === "/" ? f.slice(1) : names[f as Known]);
/** Whether an action marks a mail, and with what; everything else moves it. */
const MARK = /^(?:un)?(read|star)$/;
const DAY = 86_400_000;
type Owed = { made: Undone["made"] };
/** How long the sent folder of a server may take to show a mail. */
const LATE = 3 * 60_000;
const UNKNOWN = "Whether this mail went out is not known yet";
/** An address in the person's own words. Chinese may stand right against it; a letter such as "ü" belongs to it, and then it is not one that is known here. */
const LETTER = "(?:(?![\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}])[\\p{L}\\p{M}])", INSIDE = "[\\w.!#$%&'*+\\/=?^`{|}~-]";
const ADDRESS = new RegExp(`(?<!${INSIDE}|${LETTER})${INSIDE}+@[\\w-]+(?:\\.[\\w-]+)*\\.[a-z]{2,}(?![\\w@-]|${LETTER}|\\.[\\w\\p{L}\\p{M}-])`, "giu");const WHOLE = 512 * 1024;
/** And of one that a search brings: the words are at the beginning, and the rest comes when it is opened. */
const GLANCE = 128 * 1024;
/** A connection only for searching. */
type Finder = { imap: Imap; names: Names };
const BATCH = 10;

type Async<A> = { [K in keyof A]: A[K] extends (p: infer P) => infer R ? (p: P) => R | Promise<R> : never };
/** What a mail server is still to be told: sent when all is written down, dropped when it is not. */
type Held = { tell: () => unknown; drop: () => void };
type Place = Spot & Way & { account: string; /** How often it was cut off, and until when it is left alone. */ tries: number; rest: number; waiting: number; /** The moves asked for, and the line of the agent's conversation each belongs to. */ asked: { action: Folder; item: number }[]; /** The latest change of each mark. */ last: Record<string, number> };
/** The connection that waits for new mail; `highest` is the newest mail's number in the inbox. */
type Watch = { imap: Imap | null; highest: number; waiting: (() => void)[]; stop: boolean; rest: (() => void) | null; silent: boolean; /** How often the line broke right after it was told to wait. */ broken: number };
type Names = Partial<Record<Known, string>>;
type Link = { imap: Imap | null; folders: Names; queue: Promise<unknown>; seen: boolean; push: boolean | null; delay?: number; status: Account["status"]; error?: string };

/** Whether a letterhead from the server is this mail. Without a Message-ID the time it came must fit too. */
class Refusal extends Error {}
const isThis = (m: Row, f: Fetched) => !!f.raw && alike(m, parse(f.raw)) && (!!m.msgid || f.date === m.date);

const print = (key: string) => createHash("sha256").update(key).digest("hex");

/** Servers send colors meant for dark letters on them, Google's are pale: the same hue, to be seen on white and under a white tick. */
export function strong(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255), top = Math.max(r, g, b), low = Math.min(r, g, b), light = (top + low) / 2;
  if (light <= 0.65) return color;
  const deep = 0.5, spread = top - low, full = spread / (1 - Math.abs(2 * light - 1) || 1), c = (1 - Math.abs(2 * deep - 1)) * full;
  return `#${[r, g, b].map((x) => Math.round((deep - c / 2 + (spread ? (x - low) / spread : 0.5) * c) * 255).toString(16).padStart(2, "0")).join("")}`;
}

export class Engine implements Async<Omit<Api, "server" | "tryServer" | "useServer" | "leaveServer">> {
  private links = new Map<string, Link>();
  private watches = new Map<string, Watch>();
  private closed = false;
  /** When the server last carried out something asked of a mail: a listing older than that is out of date. */
  private settled = new Map<number, number>();
  /** Where the server has a mail the user is moving, while the interface already shows it moved. */
  private moving = new Map<number, Place>();
  private reading = 0;
  private readingNow: Promise<void> | null = null;
  private refused = new Set<number>();
  private pause = 0;
  private shown = new Set<string>();
  private composing: { key: string | symbol; done: Promise<Briefing[]> } | null = null;
  private agent: Agent;
  private agenda: Agenda;
  private shelves: Shelves;
  private tokens: Tokens;

  constructor(private store: Store, private secrets: Secrets, private emit: (e: Event) => void, private options: { ca?: string; downloads?: string; outbox?: string; late?: number; idle?: number; release?: number; patience?: number; /** Writes down how long things took, never what they were about. */ note?: (line: string) => void; /** Where the calendars of an address are; for the tests. */ dav?: (email: string) => string | undefined; microsoft?: Microsoft } = {}) {
    this.tokens = new Tokens(options.microsoft ?? MICROSOFT, secrets);
    this.agenda = new Agenda(store, (o, r) => this.look(o, r), (o) => this.shelves.busy(o.as), () => this.emit({ event: "agenda" }));
    this.shelves = new Shelves(store, secrets, () => this.agenda, { ca: options.ca, server: options.dav, zone: () => this.zone, password: (email) => this.password(this.account(email)), outlook: (email) => new Outlook(this.tokens.place.graph, async (f) => {
      const a = this.account(email);
      // It signs in with a password by now, which opens nothing there.
      if (!a.microsoft) throw new MailError(NO_CALENDARS, "refused");
      return this.withToken(a, "calendar", f);
    }), paint: (of, id, color) => { const k = `${of}#${id}`, l = this.looks; this.store.set("shelf", { ...l, [k]: { ...l[k], color } }); } });
    this.agent = new Agent(this, store, emit, () => this.service(), () => (this.demo ? demoAgent(store) : null));
    this.redeem();
    for (const { mail, ...at } of store.moves()) this.moving.set(mail, { ...at, tries: 0, rest: 0, waiting: 0, asked: [], last: {} });
  }
  /** Reports something to the window. */
  tell(e: Event) { this.emit(e); }
  /** Writes down how long something took. */
  note(line: string) { this.options.note?.(line); }

  // ---- connections

  private link(email: string): Link {
    let l = this.links.get(email);
    if (!l) this.links.set(email, (l = { imap: null, folders: {}, queue: Promise.resolve(), seen: false, push: null, status: "ok" }));
    return l;
  }
  /** Opens a connection to the account's mail, with its password or a token. */
  private async enter(a: AccountRow): Promise<Imap> {
    const server = { ...a.imap, ca: this.options.ca };
    if (!a.microsoft) return Imap.login(server, a.email, await this.password(a));
    // Refused with a token just made: the mailbox itself lets nobody in this way.
    return this.withToken(a, "mail", (token) => Imap.loginAny(server, a.microsoft!, { token }, this.options.ca ? 150 : 4000)).catch((e) => { throw e instanceof MailError && e.kind === "login" && e.message !== SIGN_IN_AGAIN ? new MailError(IMAP_OFF, "login") : e; });
  }
  private async password(a: AccountRow): Promise<string> {
    const p = await this.secrets.get(a.email);
    // The sign-in with Microsoft is kept in the same place, and is for nobody else.
    if (!p || a.microsoft || lastingOf(p)) throw new MailError("No password is stored for this account", "login");
    return p;
  }
  /** Shows a token, and once more a fresh one when it is refused: it may have been called back before its time. */
  private async withToken<T>(a: AccountRow, what: "mail" | "graph" | "calendar", use: (token: string) => Promise<T>): Promise<T> {
    // That the calendar is not allowed, or not any more, is no matter of the mailbox.
    const wrong = what === "calendar" ? (e: unknown) => (e instanceof MailError && e.kind === "login" ? new MailError(CALENDAR_ASKS, "login") : e) : barred;
    try { return await use(await this.tokens.get(a.email, what)); }
    catch (e) {
      if (!(e instanceof MailError) || e.kind !== "login" || e.message === SIGN_IN_AGAIN || e.message === CALENDAR_ASKS) throw wrong(e);
      return await use(await this.tokens.get(a.email, what, true)).catch((x) => { throw wrong(x); });
    }
  }
  /** Runs `work` on the account's one connection, after everything asked of it before. */
  private on<T>(account: AccountRow, work: (imap: Imap, folders: Link["folders"]) => Promise<T>): Promise<T> {
    const l = this.link(account.email);
    const run = async () => {
      let skip = false;
      for (let attempt = 0; ; attempt++) {
        const reused = !!l.imap?.open;
        try {
          if (!l.imap?.open) {
            const imap = await this.enter(account);
            // Meanwhile the user may have removed the account, or set it up anew: then nothing may be done in its name any more.
            if (this.links.get(account.email) !== l) { imap.close(); throw new MailError("The account was removed", "network"); }
            l.imap = imap;
            l.folders = await this.know(account.email, l.imap);
          }
          // What is left from before must not keep what is asked for now from being done: when it breaks a fresh connection, it waits.
          if (!skip) try { await this.resume(account, l.imap, l.folders); } catch {
            l.imap.close();
            l.imap = null;
            skip = !reused;
            attempt--;
            continue;
          }
          return await work(l.imap, l.folders);
        } catch (e) {
          if (e instanceof MailError && e.kind === "refused") throw e;
          l.imap?.close();
          l.imap = null;
          // A connection that went quiet between two syncs is only found dead when it is used.
          if (!reused || attempt) throw e;
        }
      }
    };
    const result = l.queue.then(run, run);
    l.queue = result.catch(() => {});
    return result;
  }
  /** Asks which folders there are, and keeps the person's own. */
  private async know(email: string, imap: Imap): Promise<Names> {
    const { names, own } = await imap.folders();
    if (this.store.accounts().some((a) => a.email === email) && this.store.setOwn(email, own)) { this.emit({ event: "state" }); this.emit({ event: "changed" }); }
    return names;
  }
  private account(email: string): AccountRow {
    const a = this.store.accounts().find((x) => x.email === email);
    if (!a) throw new Error(`Unknown account ${email}`);
    return a;
  }

  // ---- receiving

  /** Keeps one connection per account on its inbox, so that the server can say the moment a mail arrives. */
  private async watch(a: AccountRow) {
    if (this.watches.has(a.email)) return;
    const w: Watch = { imap: null, highest: 0, waiting: [], stop: false, rest: null, silent: false, broken: 0 };
    this.watches.set(a.email, w);
    const l = this.link(a.email);
    let wait = 0, since = 0;
    while (!w.stop && !this.closed) {
      const asked = w.waiting.splice(0);
      try {
        if (!w.imap?.open) {
          w.imap = await this.enter(a);
        }
        if (w.broken >= 3) w.imap.deaf = true;
        for (let first = true; !w.stop; first = false) {
          if (first || w.waiting.length) {
            asked.push(...w.waiting.splice(0));
            await this.pull(a, w.imap, "inbox", "INBOX", w);
            if (!this.store.start(a.email) && this.watches.get(a.email) === w) this.store.setStart(a.email);
            l.push = w.imap.pushes && !w.silent;
            this.status(l, "ok");
            // What was cut off when mailo ended.
            if (first) void this.pickUp(a.email).catch(() => {});
            for (const f of asked.splice(0)) f();
            // The server is there again: what could not be moved without it is moved now.
            if (!l.imap?.open && [...this.moving].some(([id, p]) => p.account === a.email && this.store.going(id))) void this.on(a, async () => {}).catch(() => {});
          }
          if (w.waiting.length) continue;
          // With push the connection lies still until the server speaks; it is only renewed before servers and routers drop it. Without push there is nothing but to ask.
          since = Date.now();
          const { arrived, changed, missed } = await w.imap.idle(this.options.idle ?? (w.imap.pushes && !w.silent ? 9 : 1) * 60_000);
          // Only a connection that lasts counts as one.
          wait = since = 0;
          if (w.imap.pushes) w.broken = 0;
          if (arrived) await this.arrive(a, w);
          if (missed && arrived && w.imap.pushes) { w.silent = true; l.push = false; this.emit({ event: "state" }); }
          // Once it may just have been slow: it is believed again when it speaks up by itself.
          else if (arrived && !missed && w.silent) { w.silent = false; l.push = true; this.emit({ event: "state" }); }
          if (changed) w.waiting.push(() => {});
        }
      } catch (e) {
        w.imap?.close();
        w.imap = null;
        for (const f of asked) f();
        if (w.stop || this.closed) break;
        if (since && Date.now() - since > 30_000) wait = w.broken = 0; else if (since) w.broken++;
        since = 0;
        // Microsoft now and then turns away a good token, and that locks nothing: only a new sign-in is worth a long wait.
        const refused = e instanceof MailError && (e.kind === "locked" || (e.kind === "login" && (!a.microsoft || e.message === SIGN_IN_AGAIN)));
        // One dropped connection is normal: it is only worth telling when the next try fails too.
        if (wait || refused || !(e instanceof MailError)) this.status(l, "error", ((a.microsoft ? barred(e) : e) as Error).message);
        // Knocking on with a password the server refuses can lock the account.
        await new Promise<void>((r) => { const t = setTimeout(r, refused ? 10 * 60_000 : wait); w.rest = () => { clearTimeout(t); r(); }; if (w.waiting.length && !refused) w.rest(); });
        w.rest = null;
        wait = Math.min(wait * 2 || 1000, 5 * 60_000);
      }
    }
    w.imap?.close();
    for (const f of w.waiting.splice(0)) f();
    if (this.watches.get(a.email) === w) this.watches.delete(a.email);
  }
  private status(l: Link, status: Account["status"], error?: string) {
    if (l.status === status && l.error === error) return;
    l.status = status;
    l.error = error;
    this.emit({ event: "state" });
  }
  private unwatch(email: string) {
    const w = this.watches.get(email);
    if (!w) return;
    w.stop = true;
    w.imap?.close();
    w.rest?.();
    this.watches.delete(email);
  }
  /** Brings in what has just arrived with a single question to the server. */
  private async arrive(a: AccountRow, w: Watch) {
    const got = (await w.imap!.fetch(`${w.highest + 1}:*`, `UID FLAGS RFC822.SIZE INTERNALDATE BODY.PEEK[]<0.${WHOLE}>`, true)).filter((f) => f.uid > w.highest);
    this.keep(a, "inbox", got, true);
    // The server notes the time to the second.
    const newest = Math.max(0, ...got.map((f) => f.date ?? 0));
    if (newest) { this.link(a.email).delay = Math.max(0, Date.now() - newest); this.emit({ event: "state" }); }
    w.highest = Math.max(w.highest, ...got.map((f) => f.uid));
  }
  wake({ lost }: { lost: boolean }) {
    if (lost) this.shelves.check(true);
    for (const w of this.watches.values()) {
      // After sleep or on another network the old connections are dead without knowing it.
      if (lost) w.imap?.close(); else w.imap?.stir();
      w.rest?.();
    }
    if (lost) { for (const l of this.links.values()) l.imap?.close(); for (const e of [...this.finders.keys()]) this.dropFinder(e); }
    void this.read();
    return null;
  }

  async sync({ folders, account }: { folders?: Folder[]; account?: string } = {}) {
    if (this.closed) return null;
    this.shelves.check();
    const some = folders ?? FIVE;
    await Promise.all(this.store.accounts().filter((a) => a.kind === "imap" && (!account || a.email === account)).map(async (a) => {
      const l = this.link(a.email);
      if (!l.seen) { l.seen = true; this.status(l, "syncing"); }
      void this.watch(a);
      const w = this.watches.get(a.email);
      const inbox = some.includes("inbox") && w ? new Promise<void>((r) => { w.waiting.push(r); w.imap?.stir(); w.rest?.(); }) : null;
      const rest = async () => { for (const f of some) if (f !== "inbox") await this.on(a, (imap, names) => this.pull(a, imap, f, called(names, f))); };
      await Promise.all([inbox, rest().catch((e) => this.status(l, "error", (e as Error).message))]);
    }));
    void this.read();
    return null;
  }

  async folders({ account }: { account: string }) {
    const a = this.account(account);
    if (a.kind === "imap") await this.on(a, async (imap) => { this.link(a.email).folders = await this.know(a.email, imap); });
    return null;
  }
  /** Fetches the hundred mails below the oldest one that is here. */
  async older({ folder, account }: { folder: Folder; account?: string }) {
    const said = await Promise.all(this.store.accounts().filter((a) => a.kind === "imap" && (!account || a.email === account)).map((a) => this.on(a, async (imap, names) => {
      const name = called(names, folder), began = Date.now();
      if (!name) return false;
      const db = this.store.db;
      const at = () => db.query<{ low: number | null; validity: number }, [string, string]>("SELECT low, validity FROM folders WHERE account = ? AND folder = ?").get(a.email, folder);
      if (!at()?.low) await this.pull(a, imap, folder, name);
      const { exists } = await this.open(a, imap, folder, name);
      const now = at();
      // Built anew in between: the next look begins again.
      if (!now?.low) return exists > 0;
      // The server counts from the oldest: what is not here yet are the first ones.
      const last = exists - (await imap.within(`${now.low}:*`)).filter((u) => u >= now.low!).length;
      if (last < 1) { await this.clear(a, imap, folder, false, began); return false; }
      const there = await imap.fetch(`${Math.max(1, last - 99)}:${last}`, "UID", false);
      if (!there.length) return false;
      await this.take(a, imap, folder, there.map((f) => f.uid));
      db.query("UPDATE folders SET low = ? WHERE account = ? AND folder = ?").run(Math.min(...there.map((f) => f.uid)), a.email, folder);
      if (last <= 100) await this.clear(a, imap, folder, false, began);
      return last > 100;
    })));
    return { more: said.some(Boolean) };
  }

  private async pull(a: AccountRow, imap: Imap, folder: Folder, name: string | undefined, w?: Watch) {
    if (!name || !this.store.accounts().some((x) => x.email === a.email)) return;
    const db = this.store.db;
    const began = Date.now();
    const { exists } = await this.open(a, imap, folder, name);
    const known = db.query<{ low: number | null; top: number | null }, [string, string]>("SELECT low, top FROM folders WHERE account = ? AND folder = ?").get(a.email, folder);

    const there = exists ? await imap.fetch(`${Math.max(1, exists - (folder === "inbox" ? Math.max(WINDOW.inbox, this.store.depth(a.email)) : WINDOW[folder] ?? 100) + 1)}:*`, "UID FLAGS RFC822.SIZE INTERNALDATE", false) : [];
    if (w) w.highest = Math.max(0, ...there.map((f) => f.uid));
    const uids = new Map(there.map((f) => [f.uid, f]));
    const oldest = there.length === exists ? 0 : Math.min(...uids.keys());
    // From `low` on the folder is here without a gap, unless more came since than one look covers.
    const low = Math.min(...uids.keys()), top = Math.max(...uids.keys());
    const reach = !there.length ? null : known?.low && known.top && known.top >= low ? Math.min(known.low, low) : low;
    let changed = false;
    const here = new Set<number>();
    for (const m of db.query<Pick<Row, "id" | "uid" | "unread" | "starred">, [string, string]>("SELECT id, uid, unread, starred FROM mails WHERE account = ? AND folder = ? AND uid > 0").all(a.email, folder)) {
      here.add(m.uid!);
      if (this.moving.has(m.id) || (this.settled.get(m.id) ?? 0) >= began) continue;
      const f = uids.get(m.uid!);
      if (f) {
        const [unread, starred] = [+!f.flags.includes("\\seen"), +f.flags.includes("\\flagged")];
        if (unread !== m.unread || starred !== m.starred) { db.query("UPDATE mails SET unread = ?, starred = ? WHERE id = ?").run(unread, starred, m.id); changed = true; }
      } else if (m.uid! >= oldest) { this.store.remove(m.id); changed = true; }
    }
    // Mail on its way elsewhere is still in this folder on the server.
    for (const p of this.moving.values()) if (p.account === a.email && p.folder === folder && p.uid) here.add(p.uid);
    if (changed) this.emit({ event: "changed" });

    const fresh = there.filter((f) => !here.has(f.uid) && !f.flags.includes("\\deleted")).sort((x, y) => y.uid - x.uid);
    for (let i = 0; i < fresh.length; i += BATCH) {
      const part = fresh.slice(i, i + BATCH);
      const small = part.filter((f) => f.size <= WHOLE);
      const got: Fetched[] = small.length ? await imap.fetch(small.map((f) => f.uid).join(","), "UID BODY.PEEK[]", true) : [];
      for (const f of part) if (f.size > WHOLE) got.push(...(await imap.fetch(String(f.uid), "UID BODY.PEEK[]<0.65536>", true)));
      this.keep(a, folder, got.flatMap((g) => { const f = uids.get(g.uid); return f ? [{ ...f, raw: g.raw }] : []; }), folder === "inbox" && !!this.store.start(a.email));
    }
    db.query("UPDATE folders SET low = ?, top = ? WHERE account = ? AND folder = ?").run(reach, there.length ? top : null, a.email, folder);
    await this.clear(a, imap, folder, there.length === exists, began);
  }
  /** Opens a folder. After it was built anew on the server, no old number is used in it. */
  private async open(a: AccountRow, imap: Imap, folder: Folder, name: string) {
    const s = await imap.select(name);
    this.store.renumber(a.email, folder, s.validity, name);
    return s;
  }
  /** Looks for the mail of the open folder whose number is not known any more, and drops what the server does not have. `whole`: everything in the folder has just been compared. */
  private async clear(a: AccountRow, imap: Imap, folder: Folder, whole: boolean, began: number) {
    const lost = this.store.db.query<Row, [string, string]>("SELECT * FROM mails WHERE account = ? AND folder = ? AND uid < 0 ORDER BY date DESC").all(a.email, folder).filter((m) => !this.moving.has(m.id) && (this.settled.get(m.id) ?? 0) < began);
    if (!lost.length) return;
    for (const m of whole ? lost : lost.slice(0, 30)) {
      // Its place may be taken by a copy that has the number already.
      const known = this.store.copies(m.id).map((id) => this.store.mail(id)!).filter((c) => c.folder === folder && c.uid && c.uid > 0);
      const { list: there, sure } = known.length === 1 ? { list: [known[0].uid!], sure: false } : whole ? { list: [], sure: true } : await this.find(imap, m);
      const now = this.store.mail(m.id);
      if (!now || now.folder !== folder || now.uid !== m.uid || this.moving.has(m.id)) continue;
      if (there.length === 1) this.store.place(m.id, folder, there[0]);
      else if (!there.length && sure) this.store.remove(m.id);
    }
    this.emit({ event: "changed" });
  }
  /** The numbers of the mails in the open folder that are this one, those that came at the same time first. They must say the same too: a letterhead can stand on different mails. `sure`: there are no others. */
  private async find(imap: Imap, m: Row): Promise<{ list: number[]; sure: boolean }> {
    const { list, sure } = await imap.heads(m.msgid), like = list.filter((f) => isThis(m, f)).slice(-10);
    if (!like.length) return { list: [], sure };
    const said = new Map((await imap.fetch(like.map((f) => f.uid).join(","), `UID BODY.PEEK[]<0.${WHOLE}>`, true)).map((f) => [f.uid, f.raw]));
    const there = like.filter((f) => { const raw = said.get(f.uid); return raw && same(m, readable(raw), raw.length < WHOLE); });
    return { list: there.sort((x, y) => +(y.date === m.date) - +(x.date === m.date)).map((f) => f.uid), sure };
  }
  /** `tell`: whether the user hears of what is new and unread among it. */
  private keep(a: AccountRow, folder: Folder, got: Fetched[], tell = false, most = WHOLE) {
    if (!got.length || !this.store.accounts().some((x) => x.email === a.email)) return;
    const news: number[] = [];
    this.store.db.transaction(() => {
      for (const f of got) {
        if (!f.raw || this.store.db.query("SELECT 1 FROM mails WHERE account = ? AND folder = ? AND uid = ?").get(a.email, folder, f.uid)) continue;
        const m = readable(f.raw);
        const { id, fresh } = this.store.add(a.email, folder, f.uid, m, { unread: !f.flags.includes("\\seen"), starred: f.flags.includes("\\flagged"), verified: verified(m, a), partial: f.size > most, date: f.date });
        const row = fresh && tell && !f.flags.includes("\\seen") && this.store.mail(id);
        // What was only moved back to the inbox is no news.
        if (row && row.date > Date.now() - 86_400_000) news.push(id);
      }
    })();
    this.emit({ event: "changed" });
    if (news.length) void this.announce(news);
    if (folder === "inbox") void this.read();
  }

  // ---- calendars

  /** Asks for the events between two times. */
  private async look({ account, as }: Owner, r: Range) {
    const o = { account, as };
    try { await this.shelves.refresh(o.as, r); } finally { setTimeout(() => { if (!this.closed && this.shelves.source(o.as)) this.agenda.next(o); }, 0); }
  }
  day({ mail, ahead }: { mail: number; ahead: number }): Day | null {
    const m = this.need(mail);
    if (!m.invite) return null;
    const i = JSON.parse(m.invite) as Invite, all = this.everyone().filter((x) => meOf(x)), here = all.filter((o) => o.account === m.account), names = i.invited.map((x) => x.email.toLowerCase());
    if (i.off) return null;
    // The calendar of the address that is invited, else any there is.
    const o = all.find((x) => x.account === m.account && names.includes(meOf(x)!)) ?? all.find((x) => names.includes(meOf(x)!)) ?? here[0] ?? all[0];
    return o ? this.agenda.day(o, i, names.includes(meOf(o)!) || this.demo ? meOf(o) : undefined, ahead * 60_000, this.everyone().map((x) => ({ o: x, hide: this.hidden(x) })), this.fromHost(i, m) || this.demo) : null;
  }
  /** Whether an invitation surely comes from the one who invites. */
  private fromHost(i: Invite, m: { email: string; verified: number | null }) { return !!m.verified && m.email.toLowerCase() === i.organizer?.email.toLowerCase(); }
  /** The mails that invite to something, and the newest of them that speaks of an event. */
  private get inviting() { const l = this.store.accounts().flatMap((a) => this.store.invitedTo(a.email)).map((x) => ({ ...x, sure: this.fromHost(x.invite, x) || this.demo })), by = Map.groupBy(l, (x) => plainUid(x.invite.uid)); return (h: Pick<Happening, "uid" | "organizer" | "title" | "when" | "series">) => by.get(h.uid)?.findLast((x) => speaksOf(x.invite, h, x.sure))?.mail; }
  waiting(): Waiting[] {
    const mailOf = this.inviting;
    return this.everyone().flatMap((o) => this.agenda.open(o).filter((h) => !mailOf(h)).map(({ id, calendar, title, when, where, organizer, web, series }) => ({ id, calendar, title, when, where, organizer, web, series, of: o.as, sight: sightOf({ title, when, organizer }) })));
  }
  calendar({ from, to, quiet }: { from: number; to: number; quiet?: boolean }): Calendar {
    if (!quiet) this.shelves.glance();
    const mailOf = this.inviting;
    const writable = this.writable();
    const all = this.everyone().map((o) => ({ o, ...this.agenda.between(o, { from, to }, quiet, this.hidden(o), writable.get(o.as)) }));
    const events = all.flatMap(({ o, events }) => events.map((h): Dated => { const mail = h.uid ? mailOf(h) : undefined; return { ...h, account: o.account, of: o.as, ...(mail ? { mail } : {}) }; }));
    // The same event in two calendars is one: the one that can be answered.
    const best = new Map<string, Dated>(), key = (e: Dated) => `${e.uid || e.id}|${JSON.stringify(e.when)}`;
    for (const e of events) { const b = best.get(key(e)); if (!b || (!b.may && (e.may || (!b.revision && e.revision)))) best.set(key(e), e); }
    return {
      events: events.filter((e) => best.get(key(e)) === e),
      sure: all.every((x) => x.sure), at: !all.length || all.some((x) => x.at === null) ? null : Math.min(...all.map((x) => x.at!)), asking: all.some((x) => x.asking),
    };
  }
  /** The calendars whose events can be changed, by their account. */
  private writable() { return new Map(this.shelves.sources().filter((s) => s.kind !== "web").map((s) => [s.id, new Set(s.shelves.filter((c) => c.may).map((c) => c.id))])); }
  near({ of, id }: { of: string; id: string }): Near {
    const o = this.everyone().find((x) => x.as === of);
    if (!o) return { events: [], past: false };
    const { events, past } = this.agenda.near(o, id, this.writable().get(of));
    return { events: events.map((h) => ({ ...h, account: o.account, of })), past };
  }
  // An event in the person's own words
  get hasCalendar() { return this.everyone().length > 0; }
  /** Where new events go. */
  get calendarOf(): OneCalendar | undefined { return this.calendars().list.find((c) => c.into); }
  /** What a time would meet in all calendars that are shown. */
  wouldMeet(when: Made["when"]) { const seen = new Set<string>(); return this.everyone().flatMap((o) => this.agenda.meets(o, when, this.hidden(o))).filter((x) => { const k = `${x.title}|${x.minutes}`; return !seen.has(k) && !!seen.add(k); }).sort((a, b) => b.minutes - a.minutes); }
  private everyone(): Owner[] { return this.shelves.owners(); }
  private get looks() { return this.store.get<Record<string, Looks>>("shelf", {}); }
  private hidden(o: Owner) { return new Set(Object.entries(this.looks).flatMap(([k, l]) => (l.hidden && k.startsWith(`${o.as}#`) ? [k.slice(o.as.length + 1)] : []))); }
  calendars(): Calendars {
    const looks = this.looks;
    const raw: (Omit<OneCalendar, "color" | "hidden" | "into"> & { own?: string })[] = this.shelves.sources().flatMap((s) => s.shelves.map((c) => ({ of: s.id, id: c.id, name: c.name, whose: s.whose, may: c.may, kind: s.kind === "web" ? "web" as const : "account" as const, at: this.agenda.read({ account: "", as: s.id }), own: c.color && strong(c.color), ...(s.error ? { error: s.error } : {}) })));
    // One without a color of its own gets one nobody has, and keeps it.
    const taken = raw.flatMap((c) => looks[`${c.of}#${c.id}`]?.color ?? looks[`${c.of}#${c.id}`]?.given ?? c.own ?? []);
    let gave = false;
    const colored = raw.map(({ own, ...c }) => {
      const k = `${c.of}#${c.id}`, l = looks[k];
      let color = l?.color ?? own ?? l?.given;
      if (!color) { color = SHELVES.find((x) => !taken.includes(x)) ?? SHELVES[taken.length % SHELVES.length]; taken.push(color); looks[k] = { ...l, given: color }; gave = true; }
      return { ...c, name: l?.name || c.name || c.whose, color, hidden: !!l?.hidden };
    });
    if (gave) this.store.set("shelf", looks);
    const wish = this.store.get("into", ""), into = colored.find((c) => c.may && `${c.of}#${c.id}` === wish) ?? colored.find((c) => c.may && !c.hidden) ?? colored.find((c) => c.may);
    const homes = this.shelves.sources().filter((s) => s.kind !== "web").map((s) => { const page = this.shelves.page(s); return { of: s.id, whose: s.whose, ...(page ? { page } : {}), ...(s.kind === "ms" ? { microsoft: true as const } : {}) }; });
    return { list: colored.map((c) => ({ ...c, into: c === into })), offers: this.shelves.offers(this.store.accounts()), homes, undone: this.undone };
  }
  async addCalendar(p: Parameters<Api["addCalendar"]>[0]) {
    const box = p.email ? this.account(p.email) : undefined;
    let s;
    if (this.demo) s = this.shelves.addSample(p.url ? { kind: "web", whose: "calendar.example.org", shelves: [{ id: "", name: p.name?.trim() || "Holidays", may: false }] } : { kind: "dav", ...(box ? { account: box.email } : {}), whose: box?.email ?? p.user ?? "", shelves: [{ id: "personal", name: "Personal", color: "#0a84ff", may: true }, { id: "family", name: "Family", color: "#34c759", may: true }] }, sampleShelf(!!p.url, box?.email));
    else if (p.url) s = await this.shelves.addPublished({ url: p.url, name: p.name });
    else if (p.microsoft && !box?.microsoft) throw new MailError(NO_CALENDARS, "refused");
    else if (box?.microsoft) s = await this.addOutlook(box, p.microsoft);
    else if (box) s = await this.shelves.addAccount({ account: box, user: box.email, password: await this.password(box), name: box.name, server: p.server });
    else if (p.user && p.password) s = await this.shelves.addAccount({ user: p.user, password: p.password, server: p.server, name: p.name?.trim() || p.user });
    else throw new Error("Give email, user and password, or url");
    if (s.kind !== "web") this.agenda.poll({ account: s.account ?? "", as: s.id });
    this.emit({ event: "calendars" });
    this.emit({ event: "agenda" });
    return { of: s.id, names: s.shelves.map((x) => x.name) };
  }
  /** `given`: the sign-in with which the person has just allowed the calendar. The one the mail goes on with is only replaced when this one opens it. */
  private async addOutlook(box: AccountRow, given?: { user: string; refresh: string; personal?: boolean }) {
    if (!given) return this.shelves.addOutlook(box);
    const user = given.user.trim().toLowerCase(), email = box.email;
    if (user !== box.microsoft!.toLowerCase() && user !== email.toLowerCase()) throw new MailError(OTHER_ACCOUNT, "refused");
    const token = await this.tokens.tried(given.refresh, "calendar"), refused = (e: unknown) => { throw e instanceof MailError && e.kind === "login" ? new MailError(CALENDAR_ASKS, "login") : e; };
    return this.shelves.addOutlook(box, {
      with: new Outlook(this.tokens.place.graph, (f) => f(token).catch(refused)),
      keep: async () => {
        await this.opens(box, given);
        // Taken out of mailo meanwhile: then nothing of it is kept.
        const here = () => this.store.accounts().some((a) => a.email === email && !!a.microsoft), gone = () => new MailError(NO_CALENDARS, "refused");
        if (!here()) throw gone();
        const before = await this.secrets.get(email);
        try { await this.secrets.set(email, lasting(given.refresh)); }
        catch (e) { if (before && here()) await this.secrets.set(email, before).catch(() => {}); throw e; }
        if (!here()) { await this.secrets.delete(email); throw gone(); }
        // It is good for the mail as well, which may have been waiting for a new one.
        this.tokens.forget(email);
        this.barredAt.delete(email);
        this.watches.get(email)?.rest?.();
      },
    });
  }
  /** Whether a sign-in opens this very mailbox: the same address can be that of two accounts, one of work and one of the person's own. */
  private async opens(box: AccountRow, given: { refresh: string; personal?: boolean }) {
    const { smtp, smtpWork } = this.tokens.place;
    if (given.personal !== undefined && smtp.host !== smtpWork.host && given.personal !== (box.smtp.host === smtp.host)) throw new MailError(OTHER_ACCOUNT, "refused");
    for (let tries = 0; ; tries++) {
      const token = await this.tokens.tried(given.refresh, "mail");
      try { (await Imap.loginAny({ ...box.imap, ca: this.options.ca }, box.microsoft!, { token }, this.options.ca ? 150 : 4000)).close(); return; }
      catch (e) {
        if (!(e instanceof MailError) || e.kind !== "login") throw e;
        // Microsoft now and then turns away a good one.
        if (!tries) continue;
        // Where the mail comes in with the old one, the mailbox itself is not closed.
        const shut = barred(e) as MailError;
        throw shut.message === IMAP_OFF && !this.watches.get(box.email)?.imap?.open ? shut : new MailError(OTHER_ACCOUNT, "refused");
      }
    }
  }
  async makeCalendar({ of, name, color }: Parameters<Api["makeCalendar"]>[0]) {
    const called = name.replace(/\s+/g, " ").trim().slice(0, 100);
    if (!called) throw new Error("A calendar needs a name");
    if (color !== undefined && !/^#[\da-f]{6}$/i.test(color)) throw new Error("A color looks like #34c759");
    // One whose making got no answer may be here by now: asked for again, that is the one.
    if (!this.shelves.unheard(of, called) && this.calendars().list.some((c) => c.of === of && c.name.toLowerCase() === called.toLowerCase())) throw new MailError(CALENDAR_HERE, "refused");
    await this.shelves.make(of, called, color);
    this.emit({ event: "shelved", ok: true, name: called });
    this.emit({ event: "calendars" });
    return null;
  }
  setCalendar({ of, id, name, color, hidden, into }: Parameters<Api["setCalendar"]>[0]) {
    const c = this.calendars().list.find((x) => x.of === of && x.id === id), k = `${of}#${id}`;
    if (!c) throw new Error("This calendar is not here any more");
    if (color !== undefined && !/^#[\da-f]{6}$/i.test(color)) throw new Error("A color looks like #34c759");
    if (into && !c.may) throw new Error("Nothing can be put into this calendar");
    this.store.set("shelf", { ...this.looks, [k]: { ...this.looks[k], ...(name === undefined ? {} : { name: name.replace(/\s+/g, " ").trim().slice(0, 100) }), ...(color === undefined ? {} : { color }), ...(hidden === undefined ? {} : { hidden }) } });
    if (into) this.store.set("into", k);
    this.emit({ event: "calendars" });
    this.emit({ event: "agenda" });
    return null;
  }
  async removeCalendar({ of }: { of: string }) {
    if (!this.shelves.source(of)) throw new Error("This calendar is not here any more");
    await this.shelves.remove(of);
    this.store.set("shelf", Object.fromEntries(Object.entries(this.looks).filter(([k]) => !k.startsWith(`${of}#`))));
    this.emit({ event: "calendars" });
    this.emit({ event: "agenda" });
    return null;
  }
  private get zone() { return this.store.get<string>("zone", "") || Intl.DateTimeFormat().resolvedOptions().timeZone; }
  async planEvent({ text, quick, slot, hold, whole }: Parameters<Api["planEvent"]>[0]): Promise<Planned | null> {
    const c = this.calendarOf, o = this.everyone().find((x) => x.as === c?.of), said = text.trim().slice(0, 1000);
    if (whole) slot = { start: new Date(`${whole.day}T00:00`).getTime(), end: new Date(`${whole.until}T00:00`).getTime() };
    if (!said && !slot) return null;
    const h = heard(said, new Date(), slot), emails = (said.match(ADDRESS) ?? []).map((x) => x.toLowerCase());
    let p: { title: string; when: Made["when"]; where: string; people: { name: string; email: string }[] } | null = h && { title: h.rest.replace(new RegExp(`(?:邀请|和|跟|与|\\b(?:invite|with|and)\\b)?\\s*${ADDRESS.source}`, "giu"), "").trim() || said, when: h.when, where: "", people: emails.map((email) => ({ name: "", email })) };
    const s = quick || !said || this.demo ? null : await this.service();
    if (s) {
      try { p = (await ai.event(s, { text: said, now: new Date(), zone: this.zone, slot })) ?? p; }
      // The rules have understood enough to go on with.
      catch (e) { if (!p) throw e; }
    }
    if (!p) return null;
    if (whole || (slot && hold)) p = { ...p, when: whole ?? slot! };
    // What looks like an address and is none that mail can go to is shown as not understood, never as the part of it that is one.
    const people: Address[] = [], unclear: Planned["unclear"] = [...new Set(said.replace(ADDRESS, " ").match(/[^\s,;，；、。<>（）]+@[^\s,;，；、。<>（）]*\.[^\s,;，；、。<>（）]+/gu) ?? [])].map((name) => ({ name, maybe: [] }));
    for (const { name, email } of p.people) {
      // An address counts only if the person wrote it themselves.
      if (email && emails.includes(email.toLowerCase())) { people.push({ name, email: email.toLowerCase() }); continue; }
      if (!name) continue;
      const maybe = this.store.contacts(name).filter((x) => !o || (x.email !== meOf(o) && x.email !== o.account));
      // One and only one goes by it: that is who is meant.
      if (maybe.length === 1) people.push(maybe[0]); else if (!unclear.some((x) => x.name === name)) unclear.push({ name, maybe });
    }
    const once = people.filter((x, i) => people.findIndex((y) => y.email === x.email) === i);
    return { of: o?.as ?? "", calendar: c?.id ?? "", title: p.title, when: p.when, where: p.where, people: once, unclear, clash: this.wouldMeet(p.when), past: "day" in p.when ? p.when.until <= dayName(new Date()) : p.when.end <= Date.now() };
  }
  async changeEvent(p: Parameters<Api["changeEvent"]>[0]) {
    const o = this.shelves.owners().find((x) => x.as === p.of);
    if (!o || !p.calendar || this.hidden(o).has(p.calendar)) throw new MailError(CHANGED, "refused");
    if ("edit" in p) {
      const { title, where, when } = p.edit;
      const valid = (d: string) => /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
      const sound = "day" in when ? valid(when.day) && valid(when.until) && when.day < when.until
        : Number.isSafeInteger(when.start) && Number.isSafeInteger(when.end) && when.start >= -8.64e15 && when.end <= 8.64e15 && when.start <= when.end;
      if (!title.trim() || title.length > 300 || where.length > 300 || !sound) throw new Error("An event needs a title, a beginning and an end");
      const time = "day" in when ? { day: when.day, until: when.until } : { start: when.start, end: when.end };
      await this.shelves.change(p, { title: title.replace(/\s+/g, " ").trim(), where: where.replace(/\s+/g, " ").trim(), when: time });
    } else if (p.remove === true) await this.shelves.change(p, null);
    else throw new Error("No change was given");
    return null;
  }
  async createEvent({ of, calendar, undone, from, ...m }: Parameters<Api["createEvent"]>[0]) {
    const o = this.everyone().find((x) => x.as === of), title = m.title.replace(/\s+/g, " ").trim().slice(0, 300);
    if (!o) throw new Error("No calendar is connected");
    const sound = "day" in m.when ? /^\d{4}-\d\d-\d\d$/.test(m.when.day) && /^\d{4}-\d\d-\d\d$/.test(m.when.until) && m.when.day < m.when.until : m.when.start < m.when.end;
    if (!title || !sound) throw new Error("An event needs a title, a beginning and an end");
    for (const p of m.people) if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(p.email) || !reachable(p.email)) throw new MailError(`Not a mail address: ${p.email}`, "refused");
    const made: Made = { title, when: m.when, where: m.where.trim().slice(0, 300), people: m.people };
    // Tried again or let go in another window.
    if (undone && (this.claimed.has(undone) || !this.undone.some((x) => x.id === undone))) throw new MailError(DEALT_WITH, "refused");
    if (undone) this.claimed.add(undone);
    // Should mailo end on the way, it is this version that is offered again.
    if (undone) this.store.set("undone", this.undone.map((x) => (x.id === undone ? { ...x, made: { ...made, of, calendar } } : x)));
    // Only once it is there is it offered no more.
    const settled = () => this.forgetMade((x, id) => id === undone || (x.of === of && (x.calendar || "") === (calendar || "") && wishOf(x) === wishOf(made)));
    const put = (id: string) => { if (from) { this.store.set("eventsPut", [...this.put.filter((x) => x.key !== from.key), { key: from.key, of, id, made: { title, when: made.when, where: made.where } }].slice(-1000)); this.emit({ event: "changed" }); } };
    try {
      const into = this.shelves.source(of)!.shelves, shelf = into.find((x) => x.id === calendar) ?? (calendar ? undefined : into.find((x) => x.may));
      // Pressed twice.
      const same = `${of}|${shelf?.id}|${wishOf(made)}`;
      const going = this.placing.get(same);
      if (going) { put((await going).id); return null; }
      const now = this.shelves.create(of, shelf?.id ?? "", made, settled);
      this.placing.set(same, now);
      // One that failed can be tried again at once.
      const { id } = await now.catch((e) => { this.placing.delete(same); throw e; });
      setTimeout(() => this.placing.delete(same), 1000).unref?.();
      settled();
      this.emit({ event: "created", ok: true, made: { ...made, of, calendar: shelf!.id } });
      put(id);
    } finally { if (undone) this.claimed.delete(undone); }
    return null;
  }
  private claimed = new Set<string>();
  private placing = new Map<string, Promise<Happening>>();
  /** Events that did not get into a calendar: kept until the person has tried again or let them go. */
  private get undone() { return this.store.get<Undone[]>("undone", []); }
  private forgetMade(is: (m: Undone["made"], id: string) => boolean) { const l = this.undone, left = l.filter((x) => !is(x.made, x.id)); if (left.length < l.length) { this.store.set("undone", left); this.emit({ event: "calendars" }); } }
  /** What the person agreed to is written down along with their yes. Should mailo stop before it has begun, it is offered again after. */
  owe(w: Owed): () => void { const key = `owed:${randomUUID()}`; this.store.set(key, w); return () => this.store.drop(key); }
  private redeem() {
    for (const [key, w] of this.store.under<Owed>("owed:")) {
      this.store.drop(key);
      const { of, calendar, ...made } = w.made;
      const begun = this.undone.some((x) => x.made.of === of && (x.made.calendar || "") === (calendar || "") && wishOf(x.made) === wishOf(made)) || (calendar && this.shelves.source(of) && this.shelves.placed(of, calendar, made));
      if (!begun) this.store.set("undone", [...this.undone, { id: randomUUID(), made: w.made, reason: "" }]);
    }
  }
  forgetEvent({ id }: { id: string }) { this.forgetMade((_, x) => x === id); return null; }
  notMade(made: Undone["made"], reason: string) {
    this.store.set("undone", [...this.undone, { id: randomUUID(), made, reason }]);
    this.emit({ event: "created", ok: false, made, ...(reason ? { reason } : {}) });
    this.emit({ event: "calendars" });
  }
  async respond({ of, event, calendar, answer, sight }: Parameters<Api["respond"]>[0]) {
    const o = this.everyone().find((x) => x.as === of), h = o && this.agenda.event(o, event, calendar, this.hidden(o));
    if (!o || !h || !["accepted", "declined", "tentative"].includes(answer) || h.off || h.mine || h.series || h.answer === "own") throw new Error("This invitation cannot be answered here");
    // It is so already: said twice, the organizer would hear of it twice.
    if (h.answer === answer) { this.emit({ event: "agenda" }); return null; }
    // Moved, or another one by now: it is answered as it was seen, or not at all.
    if (sight !== undefined && sight !== sightOf(h)) throw new MailError(CHANGED, "refused");
    await this.shelves.respond(of, h, answer);
    this.emit({ event: "responded", ok: true, answer, title: h.title });
    return null;
  }

  /** Mail the user is to hear of as soon as the AI has read it: its title and summary say more than the sender's. */
  private unannounced = new Map<number, ReturnType<typeof setTimeout>>();
  private async announce(ids: number[]) {
    const ai = await this.service().catch(() => null);
    // A pile is told of by its number, and a service that is down is not waited for.
    if (!ai || ids.length > 3 || Date.now() < this.pause) return this.told(ids);
    for (const id of ids) {
      this.unannounced.set(id, setTimeout(() => this.told([id]), this.options.patience ?? 12_000));
      if (this.store.digest(id)) this.told([id]);
    }
  }
  private told(ids: number[]) {
    const mails: Arrival[] = [];
    for (const id of ids) {
      clearTimeout(this.unannounced.get(id));
      this.unannounced.delete(id);
      const [m] = this.store.list({ view: "all", id, limit: 1 }).mails;
      // Read or put away meanwhile, perhaps on the phone.
      if (!m?.unread || m.folder !== "inbox") continue;
      mails.push({ id, account: m.account, from: m.from.name || m.from.email, subject: m.digest?.subject || m.subject, snippet: m.digest?.gist || m.snippet, avatar: m.avatar });
    }
    if (mails.length) this.emit({ event: "arrived", mails });
  }

  // ---- finding what is only on the servers

  /** Fetches mail that fits from the servers, beyond the newest that this computer keeps, and names the mailboxes it did not get through in `ms`. It has connections of its own, which are cut when the time is up: nothing else asked of the server has to wait for it, and nothing goes on unseen. */
  async bring(accounts: string[], q: Find, want: number, folders: Folder[] = ["inbox", "sent", "archive"], ms = 15_000, signal?: AbortSignal): Promise<string[]> {
    const all = this.store.accounts().filter((a) => a.kind === "imap" && accounts.includes(a.email)), began = Date.now(), took: string[] = [];
    const said = await Promise.all(all.map(async (a, n) => {
      // A mailbox that lets nobody in at present is not knocked at for every question.
      if (this.barredUntil(a.email) > Date.now()) { took.push(`mailbox ${n + 1} lets nobody in`); return a.email; }
      const held = new Set<Finder>();
      let over = false, cut = () => {};
      const end = new Promise<never>((_, no) => { cut = () => { over = true; for (const f of held) f.imap.close(); no(new Error("The time is up")); }; });
      const timer = setTimeout(cut, ms);
      signal?.addEventListener("abort", cut, { once: true });
      if (signal?.aborted) cut();
      const using = async <T>(work: (f: Finder) => Promise<T>): Promise<T | undefined> => {
        if (over) return;
        const f = await this.borrow(a);
        if (over) f.imap.close(); else held.add(f);
        try { return over ? undefined : await work(f); } finally { held.delete(f); this.giveBack(a.email, f); }
      };
      const part = async (folder: Folder, others: Promise<unknown>[]) => {
        const at = Date.now();
        let uids: number[] = [];
        await using(async (f) => {
          uids = (await this.seekFrom(a, f, folder, q)).sort((x, y) => y - x).slice(0, want);
          if (folder !== "archive") await this.take(a, f.imap, folder, uids, GLANCE);
        });
        // The archive of Gmail holds everything once more: what the other folders bring is waited for, so that it does not come twice.
        if (folder === "archive" && uids.length) { await Promise.all(others); await using(async (f) => { await this.open(a, f.imap, folder, called(f.names, folder)!); await this.take(a, f.imap, folder, uids, GLANCE); }); }
        took.push(`mailbox ${n + 1} ${folder[0] === "/" ? "own folder" : folder} ${Date.now() - at} ms, ${uids.length}`);
      };
      try {
        const others = folders.filter((f) => f !== "archive").map((f) => part(f, []));
        await Promise.race([end, Promise.all([...others, ...folders.filter((f) => f === "archive").map((f) => part(f, others))])]);
        return null;
      } catch (e) {
        cut();
        if (e instanceof MailError && (e.kind === "login" || e.kind === "locked")) this.barredAt.set(a.email, Date.now() + 10 * 60_000);
        took.push(`mailbox ${n + 1} gave up after ${Date.now() - began} ms`);
        return a.email;
      }
      finally { clearTimeout(timer); signal?.removeEventListener("abort", cut); }
    }));
    this.options.note?.(`servers searched in ${Date.now() - began} ms: ${took.join("; ")}`);
    return said.filter((e) => e !== null);
  }
  private barredAt = new Map<string, number>();
  private barredUntil(email: string) { return this.barredAt.get(email) ?? 0; }
  /** The connections for searching, a few for each mailbox. Questions come in rows, and the next one saves the login. */
  private finders = new Map<string, { n: number; most: number; names: Names | null; free: Finder[]; queue: (() => void)[]; rest?: ReturnType<typeof setTimeout> }>();
  private async borrow(a: AccountRow): Promise<Finder> {
    let d = this.finders.get(a.email);
    if (!d) this.finders.set(a.email, (d = { n: 0, most: 1, names: null, free: [], queue: [] }));
    clearTimeout(d.rest);
    for (;;) {
      const f = d.free.pop();
      if (f?.imap.open) return f;
      if (f) { d.n--; continue; }
      if (d.n < d.most) {
        d.n++;
        try {
          const imap = await this.enter(a);
          d.names ??= await this.know(a.email, imap);
          // Gmail lets fifteen in at once, others fewer.
          d.most = imap.gmail ? 3 : 2;
          for (const w of d.queue.splice(0)) w();
          this.barredAt.delete(a.email);
          return { imap, names: d.names };
        } catch (e) { d.n--; d.queue.shift()?.(); throw e; }
      }
      await new Promise<void>((r) => d!.queue.push(r));
    }
  }
  private giveBack(email: string, f: Finder) {
    const d = this.finders.get(email);
    if (!d || this.closed || !this.store.accounts().some((x) => x.email === email)) { f.imap.close(); return; }
    if (f.imap.open) d.free.push(f); else d.n--;
    d.queue.shift()?.();
    clearTimeout(d.rest);
    if (d.free.length === d.n) { d.rest = setTimeout(() => this.dropFinder(email), 4 * 60_000); d.rest.unref?.(); }
  }
  private dropFinder(email: string) {
    const d = this.finders.get(email);
    this.barredAt.delete(email);
    if (!d) return;
    clearTimeout(d.rest);
    for (const f of d.free) f.imap.close();
    this.finders.delete(email);
    for (const w of d.queue.splice(0)) w();
  }
  private async seekFrom(a: AccountRow, { imap, names }: Finder, folder: Folder, q: Query): Promise<number[]> {
    const name = called(names, folder);
    if (!name) return [];
    const { exists } = await this.open(a, imap, folder, name);
    if (!exists) return [];
    let refused = false;
    const uids = await imap.search(q).catch((e) => { if (e instanceof MailError && e.kind === "refused") { refused = true; return []; } throw e; });
    // Some servers cannot search in Chinese, or say they found nothing: then the newest letterheads are looked through here. Gmail knows its own mail.
    return !uids.length && (refused || !imap.gmail) && (q.words?.length || q.from || q.with) ? this.leaf(a.email, imap, exists, q) : uids;
  }
  /** Fetches those of these mails of the selected folder that are not here yet. */
  private async take(a: AccountRow, imap: Imap, folder: Folder, uids: number[], most = WHOLE) {
    const db = this.store.db;
    const have = new Set(db.query<{ uid: number }, [string, string]>("SELECT uid FROM mails WHERE account = ? AND folder = ? AND uid IS NOT NULL").all(a.email, folder).map((m) => m.uid));
    // Mail on its way elsewhere is still in this folder on the server.
    for (const p of this.moving.values()) if (p.uid && p.folder === folder && p.account === a.email) have.add(p.uid);
    let fresh = uids.sort((x, y) => y - x).filter((u) => !have.has(u));
    // Gmail's archive holds a copy of everything; what is here from another folder need not come twice.
    if (fresh.length && folder === "archive") {
      const heads = await imap.fetch(fresh.join(","), "UID BODY.PEEK[HEADER.FIELDS (MESSAGE-ID)]", true);
      const known = new Set(heads.filter((h) => { const id = h.raw?.toString("latin1").match(/<[^>]+>/)?.[0]; return id && db.query("SELECT 1 FROM mails WHERE account = ? AND msgid = ? AND folder <> 'trash' AND folder NOT LIKE '/%' AND NOT (folder = 'archive' AND uid < 0)").get(a.email, id); }).map((h) => h.uid));
      fresh = fresh.filter((u) => !known.has(u));
    }
    for (let i = 0; i < fresh.length; i += 25) this.keep(a, folder, await imap.fetch(fresh.slice(i, i + 25).join(","), `UID FLAGS RFC822.SIZE INTERNALDATE BODY.PEEK[]<0.${most}>`, true), false, most);
  }
  /** The newest letterheads of the folders that were looked through, for as long as nothing came or went there. */
  private heads = new Map<string, { key: string; at: number; heads: { uid: number; from: string; people: string; subject: string; date: number }[] }>();
  private async leaf(email: string, imap: Imap, exists: number, q: Query): Promise<number[]> {
    const place = `${email} ${imap.selected?.name}`, key = `${imap.selected?.validity} ${exists}`, had = this.heads.get(place);
    let heads = had?.key === key && Date.now() - had.at < 10 * 60_000 ? had.heads : null;
    if (!heads) {
      heads = (await imap.fetch(`${Math.max(1, exists - 999)}:*`, "UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM TO CC SUBJECT DATE)]", false)).flatMap((h) => {
        if (!h.raw) return [];
        const m = parse(h.raw), from = `${m.from.name} ${m.from.email}`;
        return [{ uid: h.uid, from, people: [from, ...[...m.to, ...m.cc].map((x) => `${x.name} ${x.email}`)].join(" "), subject: m.subject, date: h.date ?? m.date }];
      });
      for (const [k, l] of this.heads) if (Date.now() - l.at > 10 * 60_000) this.heads.delete(k);
      this.heads.set(place, { key, at: Date.now(), heads });
    }
    const has = (where: string, what: string) => where.toLowerCase().includes(what.trim().toLowerCase());
    return heads.filter((h) => (!q.from || has(h.from, q.from)) && (!q.with || has(h.people, q.with)) && (!q.since || h.date >= q.since) && (!q.until || h.date < q.until) && (!q.words?.length || q.words.some((w) => has(`${h.subject} ${h.from}`, w)))).map((h) => h.uid);
  }
  /** Which of these mails are about what the user means. */
  async fitting(meaning: string, mails: { id: number; from: string; date: string; subject: string; text: string }[], signal?: AbortSignal): Promise<Set<number>> {
    if (!mails.length) return new Set();
    const s = await this.needService();
    const parts = Array.from({ length: Math.ceil(mails.length / 40) }, (_, i) => mails.slice(i * 40, i * 40 + 40));
    return new Set((await Promise.all(parts.map((p) => ai.fitting(s, meaning, p, signal)))).flat());
  }

  // ---- the AI

  /** Whether there is a key is written down: the window must not wait for the keychain, which may first ask the person. */
  private keyed(): boolean {
    const known = this.store.get<boolean | null>("hasKey", null);
    if (known === null && !this.asking) this.asking = this.service().then(() => { this.emit({ event: "state" }); void this.read(); }, () => {});
    return !!known;
  }
  private asking: Promise<void> | null = null;
  private async service(): Promise<ai.Service | null> {
    let key = await this.secrets.get("ai");
    // A key that is not the one these settings were tried with belongs to another service, and must not be sent to this one.
    const mark = this.store.get<string | null>("aiKey", null);
    if (key && mark && mark !== print(key)) key = null;
    if (this.store.get<boolean | null>("hasKey", null) !== !!key) this.store.set("hasKey", !!key);
    return key ? { ...this.store.ai, key } : null;
  }
  private async needService() {
    const s = await this.service();
    if (!s) throw new ai.AiError("No AI service is set up");
    return s;
  }
  private queue() {
    return this.store.undigested().filter((m) => !this.refused.has(m.id));
  }
  /** Reads every new mail once: summary, to-do, labels, and whether it can be archived. */
  private read(): Promise<void> {
    return (this.readingNow ??= (async () => {
      const s = await this.service();
      if (!s || Date.now() < this.pause) return;
      for (let batch = this.queue(); batch.length && Date.now() >= this.pause; batch = this.queue()) {
        this.reading = batch.length;
        this.emit({ event: "state" });
        const next = () => batch.shift();
        await Promise.all([0, 1, 2].map(async () => {
          for (let m = next(); m && Date.now() >= this.pause; m = next()) {
            await this.readOne(s, m);
            if (this.unannounced.has(m.id)) this.told([m.id]);
            this.reading--;
            this.emit({ event: "changed" });
          }
        }));
      }
      await this.retell(s);
      await this.redate(s);
    })().finally(() => {
      this.readingNow = null;
      this.reading = 0;
      this.emit({ event: "state" });
    }));
  }
  /** Once: writes the summaries anew that an earlier version stored in the wrong language. */
  private async retell(s: ai.Service) {
    if (this.store.get("retold", false)) return;
    for (const id of this.store.digested()) {
      const d = this.store.digest(id), m = this.store.mail(id);
      if (!d || !m || ai.speaks(this.store.language, `${d.gist} ${(d.points ?? []).join(" ")}`)) continue;
      if (this.closed || Date.now() < this.pause) return;
      // Only the words: labels, stars and to-dos of old mail stay as they are.
      await this.readOne(s, m, true);
      // The service failed: another time.
      if (Date.now() < this.pause) return;
      this.emit({ event: "changed" });
    }
    this.store.set("retold", true);
  }
  /** Gives old to-dos the deadline their mail names; nothing else about them changes. */
  private async redate(s: ai.Service) {
    for (let part = this.store.undated(20); part.length && Date.now() >= this.pause && !this.closed; part = this.store.undated(20)) {
      try {
        const found = await ai.deadlines(s, part.map((m) => ({ id: m.todo, todo: m.what, from: `${m.sender} <${m.email}>`, subject: m.subject, date: new Date(m.date).toString(), text: m.text.slice(0, 3000) })));
        this.store.date(part.map((m) => m.todo), found);
        this.emit({ event: "changed" });
      } catch (e) { this.rest(); this.emit({ event: "error", message: `AI: ${(e as Error).message}` }); return; }
    }
  }
  private restFor = 5 * 60_000;
  /** Leaves a service that fails alone, longer each time. */
  private rest() {
    this.pause = Date.now() + this.restFor;
    setTimeout(() => { if (!this.closed) void this.read(); }, this.restFor + 1000).unref?.();
    this.restFor = Math.min(this.restFor * 2, 60 * 60_000);
  }
  private async readOne(s: ai.Service, m: Row, words = false) {
    const language = this.store.language;
    try {
      const { labels, star, ...d } = await ai.digest(s, { from: `${m.sender} <${m.email}>`, to: (JSON.parse(m.to_json) as { email: string }[]).map((t) => t.email).slice(0, 10).join(", "), subject: m.subject, date: m.date, text: m.text, verified: m.verified === null ? null : !!m.verified, ...(m.invite && this.everyone().some((o) => !!meOf(o) && m.invite!.toLowerCase().includes(`"${meOf(o)}"`)) ? { invitation: true as const } : {}) }, { rules: this.store.rules, labels: this.store.taught(), language, zone: this.zone, events: !m.invite, known: { notes: this.notes, habits: this.store.habits(m.email) } });
      this.restFor = 5 * 60_000;
      if (words) { this.store.reword(m.id, language, d); return; }
      this.store.saveDigest(m.id, language, d);
      for (const l of labels) this.store.labelByAi(m.id, l, true);
      if (star && !m.starred && m.unread && this.store.mail(m.id)) { this.store.set("starred", [...this.store.get<number[]>("starred", []), m.id].slice(-200)); this.act({ ids: [m.id], action: "star" }, false); }
    } catch (e) {
      // One mail the model will not read is left without a summary; a service that fails is left alone for a while.
      if (balks(e)) this.refused.add(m.id);
      else if (Date.now() >= this.pause) { this.rest(); this.emit({ event: "error", message: `AI: ${(e as Error).message}` }); }
    }
  }
  /** Looks through past mail for a label, as far back as the user asked. */
  private async apply(id: number, past: Past) {
    const rows = this.store.recent(past), known = this.store.labels().find((l) => l.id === id);
    // Its examples too come only from the mail the user opened for this.
    const label = known && { id, name: known.name, rule: known.rule, examples: known.learns ? this.store.examples(id, rows.map((m) => m.id)) : [] };
    const s = await this.service();
    if (!s || !label || !(label.rule || label.examples.some((x) => x.in))) return;
    let marked = 0;
    this.reading += rows.length;
    this.emit({ event: "state" });
    try {
      for (let i = 0; i < rows.length; i += 40) {
        const part = rows.slice(i, i + 40);
        const hits = new Set(await ai.matching(s, label, part.map((m) => ({ id: m.id, from: `${m.sender} <${m.email}>`, subject: m.subject, text: m.text.slice(0, 500) }))));
        if (this.store.labels().find((l) => l.id === id)?.rule !== label.rule) return;
        for (const m of part) this.store.labelByAi(m.id, id, hits.has(m.id));
        marked += hits.size;
        this.emit({ event: "changed" });
      }
      this.emit({ event: "ran", name: label.name, looked: rows.length, hits: marked });
    } catch (e) { this.emit({ event: "error", message: `AI: ${(e as Error).message}` }); }
    finally { this.reading = Math.max(0, this.reading - rows.length); this.emit({ event: "state" }); }
  }

  /** Decides again about past mail, after the rules of a page changed. */
  private async reconsider(desk: "triage" | "todos", past: Past) {
    const s = await this.service();
    if (!s) return;
    const language = this.store.language;
    const rules = this.store.rules[desk];
    // What the AI has not read yet will be read with the new rules anyway.
    const rows = this.store.recent(past, ["inbox"]).filter((m) => this.store.digest(m.id));
    this.reading += rows.length;
    this.emit({ event: "state" });
    let hits = 0;
    try {
      for (let i = 0; i < rows.length; i += 20) {
        const part = rows.slice(i, i + 20);
        const said = await ai.judge(s, desk, part.map((m) => ({ id: m.id, from: `${m.sender} <${m.email}>`, subject: m.subject, date: new Date(m.date).toString(), text: m.text.slice(0, 1200) })), { rules, language });
        // The user has written other rules meanwhile.
        if (JSON.stringify(this.store.rules[desk]) !== JSON.stringify(rules)) return;
        for (const [id, d] of said) { this.store.judge(id, language, d); if (d.archive || d.todo) hits++; }
        this.emit({ event: "changed" });
      }
      this.emit({ event: "ran", desk, looked: rows.length, hits });
    } catch (e) { this.emit({ event: "error", message: `AI: ${(e as Error).message}` }); }
    finally { this.reading = Math.max(0, this.reading - rows.length); this.emit({ event: "state" }); }
  }

  private get notes() { return this.store.memory.on ? this.store.memory.notes : []; }
  /** Sums up what the user did lately. At most once a day, and only when there is something new: otherwise it costs nothing. */
  private async learn(s: ai.Service) {
    const store = this.store, last = store.get<{ at: number; id: number }>("learned", { at: 0, id: 0 });
    if (!store.memory.on || Date.now() - last.at < 20 * 3_600_000) return;
    const lately = store.habitsAfter(last.id);
    if (lately.length < 5) return;
    try {
      const before = JSON.stringify(store.memory.notes);
      const notes = await ai.learn(s, { notes: store.memory.notes, forgotten: store.get<string[]>("forgotten", []), habits: lately, language: store.language });
      // The user has written in the list meanwhile, or switched it off.
      if (!store.memory.on || JSON.stringify(store.memory.notes) !== before) return;
      store.note(notes, false);
      store.set("learned", { at: Date.now(), id: lately[0].id });
      this.emit({ event: "state" });
    } catch { store.set("learned", { ...last, at: Date.now() - 18 * 3_600_000 }); }
  }

  /** Writes the morning letter after 9 and the afternoon one after 14. */
  tick(now = new Date()): Promise<void> { return (this.ticking ??= this.brief(now).finally(() => { this.ticking = null; })); }
  private ticking: Promise<void> | null = null;
  private async brief(now: Date) {
    const s = this.composing || this.demo || Date.now() < this.pause ? null : await this.service();
    if (!s || this.reading) return;
    const due = new Date(now);
    due.setHours(now.getHours() >= 14 ? 14 : 9, 0, 0, 0);
    if (now.getHours() < 9) { due.setDate(due.getDate() - 1); due.setHours(14); }
    const late = this.store.accounts().map((a) => a.email).filter((e) => (this.store.regular(e)?.created ?? 0) < due.getTime() && this.store.db.query("SELECT 1 FROM mails WHERE folder = 'inbox' AND account = ? LIMIT 1").get(e));
    if (!late.length) return;
    await this.learn(s);
    await this.think(s).catch(() => {});
    await this.makeBriefing({ accounts: late }).catch((e) => { this.rest(); this.emit({ event: "error", message: `AI: ${e.message}` }); });
  }

  // ---- what the interface asks for

  private get demo() { return this.store.accounts().some((a) => a.kind === "demo"); }

  async state() {
    const accounts = this.store.accounts().map((a, i): Account => {
      const l = this.link(a.email);
      return { email: a.email, name: a.name, color: a.color ?? COLORS[i % COLORS.length], folders: this.store.own(a.email), signature: a.signature, status: l.status, error: l.error, push: l.push, delay: l.delay, ...(a.kind === "demo" ? { demo: true } : {}) };
    });
    return { accounts, signatures: this.store.signatures, settings: { ideas: this.ideaPast, rules: this.store.rules, views: this.store.views, ai: { ...this.store.ai, hasKey: this.keyed() }, summaryLanguage: this.store.language, readFirst: this.store.readFirst, memory: this.store.memory }, labels: this.store.labels(), processing: Math.max(0, this.reading) };
  }

  async addAccount(p: Parameters<Api["addAccount"]>[0]) {
    const email = p.email.trim().toLowerCase();
    if (p.microsoft) return this.addMicrosoft(email, p.name, p.password, p.microsoft);
    const known = PROVIDERS[email.split("@")[1]];
    const imap = p.imap ?? (known && { host: known[0], port: 993 });
    const smtp = p.smtp ?? (known && { host: known[1], port: 465 });
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new MailError("Not a mail address", "refused");
    if (!imap?.host || !smtp?.host) throw new MailError("The servers of this address are not known", "refused");
    // Google shows its app passwords in groups of four.
    const password = imap.host === "imap.gmail.com" ? p.password.replace(/\s/g, "") : p.password.trim();
    const [i, s] = await Promise.all([Imap.login({ ...imap, ca: this.options.ca }, email, password), Smtp.login({ ...smtp, ca: this.options.ca }, email, password)].map((x) => x.then((c) => ({ c, e: null }), (e: Error) => ({ c: null, e }))));
    i.c?.close();
    s.c?.close();
    if (i.e || s.e) throw i.e ?? s.e;
    await this.secrets.set(email, password);
    return this.settle(email, p.name, { imap, smtp });
  }
  private async addMicrosoft(email: string, name: string, refresh: string, { user, personal }: { user: string; personal: boolean }) {
    const { imap, smtp, smtpWork } = this.tokens.place, before = await this.secrets.get(email), was = this.store.accounts().find((a) => a.email === email);
    const a: AccountRow = { email, name, kind: "imap", imap, smtp: personal ? smtp : smtpWork, microsoft: user };
    this.tokens.forget(email);
    await this.secrets.set(email, lasting(refresh));
    try {
      // The inbox shows whether IMAP is allowed there; that sending is allowed shows in the token.
      const [i] = await Promise.all([this.enter(a), this.tokens.get(email, "graph")]);
      try { await i.select("INBOX"); } catch (e) { throw barred(e); } finally { i.close(); }
    } catch (e) {
      // What worked before goes on working.
      this.tokens.forget(email);
      await (was && before ? this.secrets.set(email, before) : this.secrets.delete(email));
      throw e;
    }
    if (was && !was.microsoft && before) await this.shelves.keepPassword(email, before).catch(() => {});
    this.settle(email, name, a);
    // What this sign-in opens again besides the mail need not wait any longer.
    for (const o of this.shelves.owners(email)) this.agenda.wake(o);
    return null;
  }
  /** Keeps an account that let mailo in, and begins with it. */
  private settle(email: string, name: string, how: Pick<AccountRow, "imap" | "smtp" | "microsoft">) {
    this.unwatch(email);
    this.links.get(email)?.imap?.close();
    this.links.delete(email);
    this.dropFinder(email);
    const was = this.store.accounts().find((a) => a.email === email);
    this.store.saveAccount({ signature: was?.signature, color: was?.color ?? free(this.store.accounts()), email, name: name.trim() || email.split("@")[0], kind: "imap", imap: how.imap, smtp: how.smtp, ...(how.microsoft ? { microsoft: how.microsoft } : {}) });
    this.emit({ event: "state" });
    void this.sync();
    return null;
  }
  async removeAccount({ email }: { email: string }) {
    this.allowed++;
    this.unwatch(email);
    this.links.get(email)?.imap?.close();
    this.links.delete(email);
    this.dropFinder(email);
    const calendars = async () => { for (const o of this.shelves.owners(email)) await this.removeCalendar({ of: o.as }); };
    await calendars();
    this.store.removeAccount(email);
    // One that was being added just then.
    await calendars();
    for (const [k] of this.tries(email)) this.store.drop(`trying:${k}`);
    for (const [id, p] of this.moving) if (p.account === email) this.moving.delete(id);
    this.tokens.forget(email);
    await this.secrets.delete(email);
    this.emit({ event: "state" });
    this.emit({ event: "changed" });
    return null;
  }

  list(p: Parameters<Api["list"]>[0]) {
    const { mails, total } = this.store.list({ ...p, limit: Math.min(p.limit, 3000) });
    // One answer holds 8 MB. The window asks for the rest.
    let size = 0;
    const most = mails.findIndex((m) => (size += 4000 + 250 * (m.to.length + m.cc.length)) > 6_000_000);
    if (most > 0) mails.length = most;
    for (const m of mails) for (const key of [m.avatar.picture, m.avatar.badge]) if (key && !this.shown.has(key)) { this.shown.add(key); void this.picture(key); }
    return { mails, total, unread: this.store.count("folder = 'inbox' AND unread = 1"), pinned: Object.fromEntries(this.store.labels().filter((l) => l.pinned).map((l) => [l.id, this.store.count(`folder = 'inbox' AND unread = 1 AND EXISTS (SELECT 1 FROM mail_labels x WHERE x.mail = m.id AND x.label = ${l.id} AND x.state <> 'no')`)])) };
  }
  private pictures = 0;
  private async picture(key: string) {
    if (this.demo) return;
    const db = this.store.db;
    const old = db.query<{ data: string | null; at: number }, [string]>("SELECT data, at FROM pictures WHERE key = ?").get(key);
    if (old?.data) this.emit({ event: "picture", key, data: old.data });
    if (old && Date.now() - old.at < (old.data ? 30 : 1) * 86_400_000) return;
    while (this.pictures >= 6) await Bun.sleep(100);
    this.pictures++;
    try {
      const p = key.includes("@") ? await image(`https://q.qlogo.cn/headimg_dl?dst_uin=${key.split("@")[0]}&spec=100`, "qq", 40) : await logo(key);
      const data = p ? drawable(p.dataUri) : null;
      db.query("INSERT OR REPLACE INTO pictures VALUES (?, ?, ?)").run(key, data, Date.now());
      if (data) this.emit({ event: "picture", key, data });
    } finally { this.pictures--; }
  }

  private async raw(m: Row): Promise<Parsed> {
    const { raw } = await this.on(this.account(m.account), async (imap, folders) => {
      const now = this.need(m.id), uid = await this.seek(imap, folders, this.whereIs(now), now);
      const [f] = await imap.fetch(String(uid), "UID BODY.PEEK[]", true);
      if (!f?.raw) throw new MailError("The server no longer has this mail", "refused");
      return { raw: f.raw };
    });
    return readable(raw);
  }
  /** Where the server has a mail, as far as is known here. */
  private whereIs(m: Row): Place { return this.moving.get(m.id) ?? { account: m.account, folder: m.folder, uid: m.uid, validity: this.store.validity(m.account, m.folder), via: null, twin: 0, tries: 0, rest: 0, waiting: 0, asked: [], last: {} }; }
  /** Opens the folder a mail lies in and tells its number there. Nothing is done to a mail before the server has shown that this number is that mail: numbers can come to mean another one. */
  private async seek(imap: Imap, names: Names, at: Spot, m: Row): Promise<number> {
    const name = this.sure(names, at.folder);
    if (await this.still(imap, name, at, m)) return at.uid!;
    await imap.select(name);
    const { list, sure } = await this.find(imap, m);
    // Several that say the same are as good as each other only when none can be told apart from outside.
    if (list.length !== 1 || (!sure && !m.msgid)) throw new MailError(list.length ? "The server has several mails that say they are this one" : "The server no longer has this mail", "refused");
    return list[0];
  }
  /** Whether a mail is still there under its very number. What waits to be moved out of the same folder is asked for in one go. */
  private async still(imap: Imap, name: string, at: Spot, m: Row): Promise<boolean> {
    if (imap.selected?.name !== name) await imap.select(name);
    const uid = at.uid ?? 0, { validity } = imap.selected!;
    if (uid <= 0 || at.validity !== validity) return false;
    let p = this.seen.get(imap);
    if (p?.folder !== `${validity} ${name}` || !p.heads.has(uid)) {
      const all = [...this.moving.values()].filter((x) => x.account === m.account && x.folder === at.folder && x.validity === validity && x.uid && x.uid > 0 && !x.via && !x.tries).map((x) => x.uid!);
      const heads = await imap.fetch([...new Set([uid, ...(this.moving.get(m.id)?.tries ? [] : all)])].slice(0, 200).join(","), HEAD, true);
      this.seen.set(imap, (p = { folder: `${validity} ${name}`, heads: new Map(heads.map((f) => [f.uid, f])) }));
    }
    const f = p.heads.get(uid);
    // Each is good for one use.
    p.heads.delete(uid);
    return !!f && isThis(m, f);
  }
  private seen = new WeakMap<Imap, { folder: string; heads: Map<number, Fetched> }>();
  /** Never another folder instead: the same number there is another mail. */
  private sure(names: Names, folder: Folder): string {
    const name = called(names, folder);
    if (!name) throw new MailError(`The server has no folder for "${folder}"`, "refused");
    return name;
  }
  private need(id: number): Row {
    const m = this.store.mail(id);
    if (!m) throw new Error("This mail is gone");
    return m;
  }
  async body({ id, dark, original, known }: { id: number; dark?: boolean; original?: boolean; known?: boolean }): Promise<Body> {
    let m = this.need(id);
    if (m.partial && !known) { this.store.complete(id, await this.raw(m)); m = this.need(id); }
    const w = this.words(m, original), invite = known ? undefined : await this.invite(m);
    return { replyTo: JSON.parse(m.reply_to), ...(invite ? { invite } : {}), ...w, html: w.html && this.shade(fit(w.html), dark), remoteImages: !!m.html && REMOTE.test(m.html) };
  }
  /** What a mail invites to. Mail from before that was noted is asked for on the server, if it brought a calendar file; its text does not wait for that for long. */
  private async invite(m: Row): Promise<Body["invite"]> {
    const a = this.account(m.account);
    if (m.invite === null && a.kind === "imap" && maybe(JSON.parse(m.attachments))) {
      const look = this.raw(m).then((p) => { this.store.invited(m.id, p); this.emit({ event: "changed" }); }).catch(() => {});
      await Promise.race([look, Bun.sleep(4000)]);
      m = this.need(m.id);
    }
    if (!m.invite) return undefined;
    const i = JSON.parse(m.invite) as Invite, me = i.invited.find((x) => x.email.toLowerCase() === a.email.toLowerCase())?.email.toLowerCase();
    const newer = (x: Invite) => x.sequence > i.sequence || (x.sequence === i.sequence && x.stamp > i.stamp);
    // Only who invited can change it: the mail comes from them, or from where the first one came. What is said of the whole series counts for each of its times.
    const later = this.store.invites(m.account, i.uid).filter((x) => newer(x) && (this.demo || this.fromHost(x, x) || (x.verified !== 0 && x.email.toLowerCase() === m.email.toLowerCase())) && x.organizer?.email.toLowerCase() === i.organizer?.email.toLowerCase() && (x.only === i.only || (!x.only && x.off)));
    const last = later.sort((x, y) => x.sequence - y.sequence || x.stamp - y.stamp).at(-1);
    return { ...i, ...(me ? { me } : {}), ...(last && !i.off ? { past: last.off ? "off" as const : "changed" as const } : {}) };
  }
  private words(m: Row, original?: boolean) {
    const t = original ? null : this.store.translation(m.id);
    return { ...(t ? translated(m, t) : { text: m.text, html: m.html }), foreign: foreign(m.text, this.store.language), translated: !!t };
  }
  async translateMail({ id }: { id: number }) {
    await this.body({ id });
    if (this.store.translation(id)) return null;
    const m = this.need(id);
    const lang = this.store.language;
    if (this.demo) { this.store.saveTranslation(id, lang, DEMO_WORDS); return null; }
    const s = await this.needService();
    const words = await translate(m, (pieces) => ai.pieces(s, pieces, lang));
    if (!Object.keys(words).length) throw new ai.AiError("The model gave no translation");
    this.store.saveTranslation(id, lang, words);
    return null;
  }
  /** The mail with its remote pictures, fetched here without cookies or a referrer. The sender's server still sees that it was opened. */
  async images({ id, dark, original }: { id: number; dark?: boolean; original?: boolean }): Promise<Body> {
    const m = this.need(id);
    const w = this.words(m, original);
    // Pictures of one point are not pictures: they only count who opened the mail.
    let html = (w.html ?? "").replace(/<img\b[^>]*>/gi, (tag) => (/\s(?:width|height)\s*=\s*["']?[01](?:px)?["'\s/>]/i.test(tag) ? "" : tag));
    const urls = [...new Set([...html.matchAll(PICTURE)].map((x) => x[3]))].slice(0, 80);
    const found = new Map(await Promise.all(urls.map(async (u) => {
      const url = u.replace(/&amp;/g, "&").replace(/^http:/i, "https:");
      return [u, outside(url) ? (await image(url, "site-icon", 1, undefined, 4_000_000))?.dataUri : undefined] as const;
    })));
    html = html.replace(PICTURE, (all, head, quote, u) => (found.get(u) ? `${head}${quote || (/=\s*$/.test(head) ? '"' : "")}${found.get(u)}${quote || !/=\s*$/.test(head) ? "" : '"'}` : all));
    return { replyTo: JSON.parse(m.reply_to), ...w, html: this.shade(fit(html), dark), remoteImages: false };
  }
  private shade(html: string, dark?: boolean) { return dark ? darken(html) : html; }

  /** `own`: the user did it, not the app. */
  /** `item`: the line of the agent's conversation that is about this. */
  act({ ids, action }: { ids: number[]; action: Action | "sent" }, own = true, item?: number) {
    for (const [i, id] of ids.entries()) {
      const m = this.store.mail(id);
      if (!m) continue;
      // Of many at once a few tell enough.
      if (own && i < 20) this.notice(m, action);
      const db = this.store.db;
      if (action === "keep") { db.query("UPDATE mails SET kept = 1 WHERE id = ?").run(id); continue; }
      const place = this.whereIs(m);
      const a = this.account(m.account);
      // Gmail's folders are labels: a mail in two of them is one mail.
      const [same, ...which] = m.msgid && a.imap?.host === "imap.gmail.com" ? ["(id = ? OR (account = ? AND msgid = ?))", id, m.account, m.msgid] : ["id = ?", id];
      if (action === "read" || action === "unread") db.query(`UPDATE mails SET unread = ? WHERE ${same}`).run(+(action === "unread"), ...which);
      else if (action === "star" || action === "unstar") db.query(`UPDATE mails SET starred = ? WHERE ${same}`).run(+(action === "star"), ...which);
      else {
        if (m.folder === action) continue;
        if (a.kind === "demo") this.store.place(id, action, null); else this.store.move(id, action, place);
        if (action === "inbox") db.query("UPDATE mails SET kept = 1 WHERE id = ?").run(id);
      }
      if (a.kind === "demo") continue;
      const mark = action.match(MARK)?.[1], move = !mark;
      const turn = mark ? (place.last[mark] = (place.last[mark] ?? 0) + 1) : 0;
      this.moving.set(id, place);
      place.waiting++;
      if (move && item) place.asked.push({ action: action as Folder, item });
      const tell = () => this.on(a, async (imap, names) => {
        if (move || this.store.going(id)) await this.bringHome(a, imap, names, id);
        if (move) return;
        const uid = await this.seek(imap, names, place, this.need(id));
        await (mark === "read" ? imap.flag(uid, "\\Seen", action === "read") : imap.flag(uid, "\\Flagged", action === "star"));
      }).catch((e) => {
        if (!this.store.accounts().some((x) => x.email === a.email)) return;
        // Without the server nobody knows how far it came. It stays written down, and is finished when the server is there again.
        if (move) return this.status(this.link(a.email), "error", (e as Error).message);
        // The server did not do it: show the mail as it really is.
        const latest = !!mark && place.last[mark] === turn;
        if (latest && mark === "read") db.query("UPDATE mails SET unread = 1 - ? WHERE id = ?").run(+(action === "unread"), id);
        else if (latest) db.query("UPDATE mails SET starred = 1 - ? WHERE id = ?").run(+(action === "star"), id);
        if (item) this.agent.refused(id, action, item);
        this.emit({ event: "error", message: (e as Error).message });
      }).finally(() => { place.waiting--; this.settled.set(id, Date.now()); this.release(id, place); });
      if (this.held) this.held.push({ tell, drop: () => { place.waiting--; if (move && item) place.asked.pop(); this.release(id, place); } });
      else tell();
    }
    this.emit({ event: "changed" });
    return null;
  }
  private held: Held[] | null = null;
  /** Does `work` wholly or not at all. The mail servers hear of it only when it is written down. */
  atomic<T>(work: () => T): T {
    if (this.held) return work();
    const held: Held[] = [];
    this.held = held;
    let done = false;
    try { const r = this.store.db.transaction(work)(); done = true; return r; }
    finally { this.held = null; for (const h of held) done ? h.tell() : h.drop(); if (!done) this.emit({ event: "changed" }); }
  }
  /** Keeps in mind what says something about the user. Only a line in the database: no AI is asked. */
  private notice(m: Row, action: Action | "sent") {
    const st = this.store;
    if (action === "star") { if (!m.starred) st.habit("star", m.id, "", "unstar"); }
    else if (action === "unstar") { if (st.get<number[]>("starred", []).includes(m.id)) st.habit("unstar", m.id); else st.unhabit("star", m.id); }
    else if (action === "keep") { if (st.digest(m.id)?.archive) st.habit("keep", m.id); }
    else if (action === "archive" || action === "trash") { if (m.folder === "inbox" && m.unread) st.habit(action, m.id); }
    else if (action === "inbox") { st.unhabit("archive", m.id); st.unhabit("trash", m.id); }
  }
  /** Nothing more is to be told to the server about a mail. */
  private release(id: number, place: Place) {
    if (place.waiting <= 0 && this.moving.get(id) === place && !this.store.going(id)) this.moving.delete(id);
    this.emit({ event: "changed" });
  }
  /** Finishes the moves that were still to be done when mailo stopped, or the connection broke. */
  private async resume(a: AccountRow, imap: Imap, names: Names) {
    for (const [id, place] of [...this.moving]) {
      if (place.account !== a.email || place.waiting || place.rest > Date.now() || !this.store.going(id)) continue;
      // One that keeps failing must not hold up the others. Only a broken connection ends this.
      await this.bringHome(a, imap, names, id).catch((e) => { if (!imap.open) throw e; });
    }
  }
  /** Brings a mail on the server to where it is shown here, however often that changed meanwhile. Each step is written down before the server hears of it, so that a broken connection leaves no doubt. When the server refuses, the mail is shown where it really is. */
  private async bringHome(a: AccountRow, imap: Imap, names: Names, id: number) {
    const place = this.moving.get(id), st = this.store;
    if (!place || !st.going(id)) return;
    for (let m = st.mail(id); m; m = st.mail(id)) {
      const to = m.folder;
      try {
        if (place.via || !place.folder) { await this.locate(imap, names, m, place); continue; }
        if (to === place.folder) break;
        await this.step(a, imap, names, m, place, to).catch((e) => { throw e instanceof MailError && e.kind === "refused" ? new Refusal(e.message) : e; });
      } catch (e) {
        // Anything but a plain no leaves it open how far it came: it stays written down and is looked into again, each time a little later.
        if (!(e instanceof Refusal)) { place.rest = place.tries++ ? Date.now() + Math.min(1000 * 2 ** place.tries, 600_000) : 0; throw e; }
        place.via = null;
        this.emit({ event: "error", message: e.message });
        for (const x of place.asked) if (x.action === to) this.agent.refused(id, x.action, x.item);
        // Unless the user has thought of another place for it.
        if (st.mail(id)?.folder === to) break;
      }
    }
    place.asked = [];
    this.settled.set(id, Date.now());
    st.settle(id, place);
    this.release(id, place);
  }
  /** Finds out how far a move came whose answer was lost. */
  private async locate(imap: Imap, names: Names, m: Row, place: Place) {
    const inside = async (f: Folder) => { const name = called(names, f); if (!name) return { validity: 0, uids: [] as number[] }; const { validity } = await imap.select(name); return { validity, uids: (await this.find(imap, m)).list }; };
    const only = (l: number[]) => (l.length === 1 ? l[0] : -m.id);
    if (!place.folder) {
      // From an earlier mailo, which did not note where it came from. Found in one place only, it is that. Otherwise it stays as it is shown, and is left alone on the server.
      const there = await inside(m.folder), others: { folder: Folder; uid: number; validity: number }[] = [];
      if (!there.uids.length) for (const f of [...FIVE, ...this.store.own(m.account).map((o) => o.id)]) if (f !== m.folder) { const x = await inside(f); for (const uid of x.uids) others.push({ folder: f, uid, validity: x.validity }); }
      Object.assign(place, others.length === 1 ? others[0] : { folder: m.folder, uid: there.uids.length ? only(there.uids) : null, validity: there.validity });
      return this.store.passes(m.id, place);
    }
    // Only the very number says whether it is still where it was. Another mail that looks like it must not be erased in its stead.
    const to = place.via!, stays = this.stays(imap, m.id, place, to), from = called(names, place.folder);
    const back = !!from && (await this.still(imap, from, place, m)), sound = !from || place.validity === imap.selected!.validity;
    // A server that moves in one go has not done it.
    if (back && imap.moves && !stays) { place.via = null; return this.store.passes(m.id, place); }
    const there = await inside(to), came = place.twin < 0 || there.uids.length > place.twin;
    if (back && !stays) {
      // It may be copied and not yet erased. It is erased only when what lies there is the same to the last byte: until then this is the only one.
      const copies = came && there.uids.length ? (await imap.fetch(there.uids.join(","), "UID FLAGS BODY.PEEK[]", true)).filter((f) => !f.flags.includes("\\deleted")) : [];
      const again = copies.length ? await imap.select(from!) : null;
      const mine = again?.validity === place.validity ? (await imap.fetch(String(place.uid), "UID BODY.PEEK[]", true)).find((f) => f.uid === place.uid)?.raw : undefined;
      const copy = mine && copies.find((f) => f.raw?.equals(mine));
      if (copy) { await imap.erase(place.uid!); return this.arrived(imap, m.id, place, to, copy.uid, there.validity); }
    } else if ((came && (stays || there.uids.length)) || (!back && sound && there.uids.length)) return this.arrived(imap, m.id, place, to, only(there.uids), there.validity);
    if (!back) {
      const uid = from && !sound ? only((await inside(place.folder)).uids) : 0;
      if (!uid) throw new Refusal("The server no longer has this mail");
      Object.assign(place, { uid, validity: imap.selected!.validity });
    }
    place.via = null;
    this.store.passes(m.id, place);
  }
  /** Gmail's folders are labels: a mail moved to where it already lay is only taken off the other one when that is taken back. */
  private stays(imap: Imap, id: number, place: Place, to: Folder) { return imap.gmail && this.store.twin(id, place.folder) === to; }
  private async step(a: AccountRow, imap: Imap, names: Names, m: Row, place: Place, to: Folder) {
    if (to === "archive") names.archive ??= await imap.createArchive();
    const name = this.sure(names, to), from = place.folder, stays = this.stays(imap, m.id, place, to);
    let twin = 0;
    if (imap.gmail ? to === "inbox" || to[0] === "/" : !imap.moves) { await imap.select(name); twin = (await this.find(imap, m)).list.length; }
    const uid = await this.seek(imap, names, place, m);
    Object.assign(place, { uid, validity: imap.selected!.validity, via: to, twin });
    this.store.passes(m.id, place);
    const spot = await (stays || !imap.moves ? imap.copy(uid, name) : imap.move(uid, name));
    if (!stays && !imap.moves) {
      // From here on it is only to be erased, whatever happens.
      this.store.passes(m.id, Object.assign(place, { twin: -1 }));
      await imap.erase(uid);
    }
    this.arrived(imap, m.id, place, to, spot?.uid ?? -m.id, spot?.validity ?? null);
    if (stays) await this.pull(a, imap, from, called(names, from)).catch(() => {});
  }
  private arrived(imap: Imap, id: number, place: Place, to: Folder, uid: number, validity: number | null) {
    this.store.db.transaction(() => {
      if (imap.gmail && this.stays(imap, id, place, to)) this.store.setTwin(id, place.folder, null);
      else if (imap.gmail && place.twin > 0) this.store.setTwin(id, to, place.folder);
      Object.assign(place, { folder: to, uid, validity, via: null, twin: 0, tries: 0, rest: 0 });
      this.store.passes(id, place);
    })();
  }

  async digest({ id }: { id: number }) {
    const d = this.store.digest(id);
    if (d) return d;
    const s = await this.service();
    if (!s || this.refused.has(id)) return null;
    await this.readOne(s, this.need(id));
    this.emit({ event: "changed" });
    return this.store.digest(id);
  }

  async file({ id, index }: { id: number; index: number }) {
    const m = this.need(id);
    if (this.account(m.account).kind === "demo") throw new Error("The sample mail has no real attachments");
    const all = (await this.raw(m)).attachments, want = (JSON.parse(m.attachments) as { name: string; size: number }[])[index], same = (x: { name: string; size: number }) => x.name === want?.name && x.size === want.size;
    // Two files may have the same name and the same size.
    const nth = (JSON.parse(m.attachments) as { name: string; size: number }[]).slice(0, index).filter(same).length;
    const a = all.filter(same)[nth] ?? all.filter((x) => !(x.cid && x.type.startsWith("image/")))[index];
    if (!a) throw new Error("No such attachment");
    return a;
  }
  async saveAttachment({ id, index }: { id: number; index: number }) {
    const a = await this.file({ id, index });
    return download(this.options.downloads ?? join(homedir(), "Downloads"), a.name, a.content);
  }
  contacts({ query }: { query: string }) { return this.store.contacts(query); }

  private get outbox() { return this.options.outbox ?? "outbox"; }
  async attach({ parts, name, type }: { parts: string[]; name: string; type: string }) {
    const from = parts.map((p) => join(this.outbox, leaf(p)));
    const path = join(this.outbox, `${randomUUID()}.part`);
    const out = Bun.file(path).writer();
    for (const p of from) out.write(await Bun.file(p).arrayBuffer());
    await out.end();
    for (const p of from) rmSync(p, { force: true });
    return { path, name, type: type || "application/octet-stream", size: statSync(path).size };
  }
  /** The files in the outbox that a draft, or a mail that is not settled, still needs. */
  private needed() { return new Set([...this.store.drafts(), ...this.tries().flatMap(([, t]) => t.whole ?? [])].flatMap((d) => d.files.map((f) => leaf(f.path)))); }
  /** Deletes attachments that no draft holds any more. New ones may belong to a draft that is still on its way here from another computer. */
  sweep() {
    const kept = this.needed();
    if (existsSync(this.outbox)) for (const f of readdirSync(this.outbox)) if (!kept.has(f) && Date.now() - statSync(join(this.outbox, f)).mtimeMs > 60 * 86400_000) unlinkSync(join(this.outbox, f));
  }
  async send(d: Parameters<Api["send"]>[0], only = false): Promise<null> {
    only = only === true;
    // A version without a number of its own is the same mail whenever it comes again.
    if (!d.attempt) d = { ...d, attempt: d.updated ? createHash("sha256").update(JSON.stringify(d)).digest("hex") : randomUUID() };
    const attempt = d.attempt!;
    // Pressed in two windows, or once more because the answer got lost: one after the other, so that the second sees what became of the first.
    const mine = (this.sends.get(attempt) ?? Promise.resolve(null)).catch(() => {}).then(() => this.sendOne({ ...d, attempt }, only));
    this.sends.set(attempt, mine);
    this.leaving.set(mine, d.files.map((f) => leaf(f.path)));
    try { return await mine; } finally { this.leaving.delete(mine); if (this.sends.get(attempt) === mine) this.sends.delete(attempt); }
  }
  private sends = new Map<string, Promise<null>>();
  /** The files of mail that is being sent: whoever deletes its draft meanwhile does not delete them. */
  private leaving = new Map<Promise<null>, string[]>();
  /** What was sent, by the attempt it was: pressed again, it does not go out again, however long ago that was. */
  private went(attempt: string) { return this.store.get<string | null>(`went:${attempt}`, null) ?? this.store.get<[string, string][]>("went", []).find(([x]) => x === attempt)?.[1] ?? null; }
  private setWent(attempt: string | undefined, key: string | null) {
    if (!attempt) return;
    if (key) return this.store.set(`went:${attempt}`, key);
    this.store.drop(`went:${attempt}`);
    this.store.set("went", this.store.get<[string, string][]>("went", []).filter(([x]) => x !== attempt));
  }
  /** Mail that is being handed over, or of which nobody knows whether it was taken, by its attempt. */
  private tries(account?: string) { return this.store.under<Trying>("trying:").flatMap(([k, t]): [string, Trying][] => (!account || t.account === account ? [[k.slice(7), t]] : [])); }
  /** After a start: mail that mailo was handing over when it ended, and that did go out, is noted as sent. Nothing is sent here. */
  private async pickUp(email: string) {
    for (const [attempt, t] of this.tries(email)) {
      if (this.closed || this.sends.has(attempt)) continue;
      const out = await this.wentOut(this.account(email), t.messageId);
      // The server cannot be asked: neither can it be about the others.
      if (out === null) return;
      if (out) this.isGone(attempt, t);
      // A day later it is not on its way any more. The draft is still there.
      else if (Date.now() - t.at > DAY && !this.went(attempt)) this.isNot(attempt, t);
    }
  }
  /** It never went. What the person sent, where the drafts do not have it as it was sent, comes back there. */
  private isNot(attempt: string, t: Trying) {
    const d = t.whole ?? null;
    const kept = t.draft ? this.store.drafts().find((x) => x.id === t.draft!.id) : this.store.drafts().find((x) => x.attempt === attempt), of = (x: Draft) => JSON.stringify([[x.to, x.cc, x.bcc].map((l) => l.map((y) => [y.name, y.email])), x.subject, x.text, x.html, x.files.map((f) => f.path)]);
    // Thrown away or written on since, that is how it is.
    const back = d && (kept ? kept.updated === (t.draft?.updated ?? kept.updated) && of(kept) !== of(d) : !t.draft) ? d : null;
    this.store.db.transaction(() => {
      if (back) { const { attempt: _, id: __, updated: ___, ...rest } = back; this.store.saveDraft({ ...rest, ...(kept ? { id: kept.id, updated: kept.updated } : {}) }); }
      this.store.drop(`trying:${attempt}`);
    })();
    if (!back) return;
    this.emit({ event: "error", message: NOT_SENT });
    this.emit({ event: "changed" });
  }
  /** A mail of which nobody knew whether it went has gone, just as it was then. */
  private isGone(attempt: string, t: Trying) {
    if (this.went(attempt)) return;
    this.store.db.transaction(() => {
      this.setWent(attempt, t.key);
      this.store.drop(`trying:${attempt}`);
      // What was written into it since stays.
      if (t.draft) this.store.dropDraft({ ...t.draft, by: undefined });
    })();
    this.emit({ event: "changed" });
    void this.on(this.account(t.account), (imap, folders) => this.pull(this.account(t.account), imap, "sent", folders.sent)).catch(() => {});
  }
  /** `only`: takes note of a mail that went out before, and sends nothing. */
  private async sendOne(d: Parameters<Api["send"]>[0], only = false): Promise<null> {
    const a = this.account(d.account);
    if (!d.to.length && !d.cc.length && !d.bcc.length) throw new MailError("There is no one to send this to", "refused");
    const mine = d.signature === undefined ? this.signature(a, d.sign) : d.signature;
    const key = d.attempt && createHash("sha256").update(JSON.stringify([d.attempt, a.email, a.name, [d.to, d.cc, d.bcc].map((l) => l.map((x) => [x.name, x.email])), d.subject, d.text, d.html, d.source, d.quote, d.unsigned ? null : mine, d.files.map((f) => [f.name, leaf(f.path)])])).digest("hex");
    const known = d.attempt && this.went(d.attempt);
    if (known) {
      if (known !== key) throw new MailError("This draft has been sent already, in another version", "gone");
      // Only as it was sent: what the same window wrote into it since stays.
      if (d.id && this.store.dropDraft({ ...d, by: undefined })) this.emit({ event: "changed" });
      return null;
    }
    const trying = `trying:${d.attempt}`, before = this.store.get<Trying | null>(trying, null);
    // It is the mailbox it was given to that knows.
    const by = before && (before.account === a.email ? a : this.store.accounts().find((x) => x.email === before.account));
    if (before && by?.kind === "imap") {
      const out = await this.wentOut(by, before.messageId);
      if (out) this.isGone(d.attempt!, before);
      if (this.went(d.attempt!)) return this.sendOne(d);
      // It may have gone, and the server cannot be asked: sent once more it might arrive twice.
      if (out === null) throw new MailError(UNKNOWN, "unsure");
    }
    // Sent once more it is the same mail and says so, unless it was changed.
    const same = before?.key === key ? before : null;
    // The sent folder can be a little late, and it would be a second mail.
    if (before && Date.now() - before.at < (this.options.late ?? LATE)) throw new MailError(UNKNOWN, "unsure");
    const plain = (l: Address[]) => l.map((x) => { const email = reachable(x.email); if (!email) throw new MailError(`No mail can go to this address: ${x.email}`, "refused"); return { ...x, email }; });
    const to = plain(d.to), cc = plain(d.cc), bcc = plain(d.bcc), all = [...new Map([...to, ...cc, ...bcc].map((x) => [x.email.toLowerCase(), x.email])).values()];
    let source = d.source ? this.store.mail(d.source.id) : null;
    if (d.source && !source && (d.quote || d.source.kind === "forward")) throw new MailError(NO_ORIGINAL, "refused");
    // What goes along must be all of it, not the beginning that is here.
    if (source?.partial && (d.quote || d.source!.kind === "forward")) { this.store.complete(source.id, await this.raw(source)); source = this.need(source.id); }
    const files = await Promise.all(d.files.map(async (f) => ({ name: f.name, type: f.type, content: Buffer.from(await Bun.file(join(this.outbox, leaf(f.path))).arrayBuffer()) })));
    let { text, html } = d;
    // As it stood under the mail when the user pressed send.
    const sign = !d.unsigned && mine?.lines.length ? signed(mine) : null;
    if (sign) { text = `${text.trimEnd()}\n\n${sign.text}`; html += `<br>${sign.html}`; }
    if (source && d.quote) {
      const line = `${new Date(source.date).toLocaleString("sv-SE").slice(0, 16)}, ${source.sender} <${source.email}>:`;
      text += `\n\n${line}\n${source.text.split("\n").map((l) => `> ${l}`).join("\n")}`;
      html += `<br><div>${escapeHtml(line)}</div><blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${source.html ?? escapeHtml(source.text).replace(/\n/g, "<br>")}</blockquote>`;
    }
    if (source && d.source!.kind === "forward" && a.kind !== "demo") {
      const named = JSON.parse(source.attachments).length > 0, original = await this.raw(source).catch((e) => { if (named) throw e; return null; });
      // A picture that is in the text goes along with it, and only then.
      if (original) files.push(...original.attachments.filter((x) => !(x.cid && html.includes(x.content.toString("base64")))).map(({ name, type, content }) => ({ name, type, content })));
    }
    const answer = source && d.source!.kind === "reply" ? { inReplyTo: source.msgid, references: source.refs } : {};
    const { raw, messageId } = build({ from: { name: a.name, email: a.email }, to, cc, subject: d.subject, text, html, ...answer, files, messageId: same?.messageId });
    if (a.kind === "imap") {
      const line = await this.sender(a, bcc, raw);
      // Meanwhile it may have shown that the try before got through.
      if (this.went(d.attempt!)) { line.close(); return this.sendOne(d); }
      try {
        // Written down before it goes: should mailo end in between, it knows that it tried.
        this.store.set(trying, { messageId, account: a.email, at: Date.now(), key: key!, whole: d, ...(d.id ? { draft: { id: d.id, updated: d.updated } } : {}) } satisfies Trying);
        // Never tried again by itself: a mail must not go out twice.
        await line.send(a.email, all, raw);
      } catch (e) {
        if (!(e instanceof MailError && e.kind === "unsure")) {
          // Of a try before this one nobody knows more than they did.
          if (!same) this.store.drop(trying);
          throw e;
        }
        await Bun.sleep(this.options.ca ? 50 : 3000);
        if (!(await this.wentOut(a, messageId)) && !this.went(d.attempt!)) throw e;
      } finally { line.close(); }
    }
    else await Bun.sleep(300);
    // It is out. Whatever goes wrong here now, the user must not be told to send it again.
    if (this.went(d.attempt!)) return null;
    try {
      this.store.db.transaction(() => {
        this.setWent(d.attempt, key!);
        this.store.drop(trying);
        if (d.id) this.store.dropDraft(d);
        this.store.add(a.email, "sent", null, readable(raw), { unread: false, starred: false, verified: null, partial: false });
      })();
      this.freeFiles(d.files);
    } catch (e) { this.emit({ event: "error", message: `The mail was sent, but could not be noted on this computer: ${(e as Error).message}` }); }
    this.emit({ event: "changed" });
    if (a.kind === "imap") void this.fileSent(a, raw, messageId).catch((e) => this.emit({ event: "error", message: (e as Error).message }));
    return null;
  }
  /** What takes a mail along: SMTP, or for a Microsoft mailbox Graph, which does not take the big ones. */
  private async sender(a: AccountRow, bcc: Address[], raw: Buffer): Promise<{ send(from: string, to: string[], raw: Buffer): Promise<void>; close(): void }> {
    const server = { ...a.smtp, ca: this.options.ca };
    if (!a.microsoft) return Smtp.login(server, a.email, await this.password(a));
    if (raw.length > MOST) return this.withToken(a, "mail", (token) => Smtp.login(server, a.microsoft!, { token })).catch((e) => { throw e instanceof MailError && e.kind === "login" && e.message !== SIGN_IN_AGAIN ? new MailError(TOO_BIG, "refused") : e; });
    return { send: () => this.withToken(a, "graph", (token) => post(this.tokens.place, token, Buffer.concat([hidden(bcc), raw]))), close: () => {} };
  }
  /** Whether the server's sent folder has a mail; null when it cannot be asked. */
  private async wentOut(a: AccountRow, messageId: string): Promise<boolean | null> {
    // On a connection of its own: one that has been open for long may show the folder as it was then.
    let imap: Imap | null = null;
    try {
      imap = await this.enter(a);
      const { sent } = (await imap.folders()).names;
      if (!sent) return false;
      await imap.select(sent);
      return (await imap.heads(messageId)).list.length > 0;
    } catch { return null; } finally { imap?.close(); }
  }
  /** Gmail and most others keep what they send. Where the server did not, this puts a copy in its sent folder. */
  private async fileSent(a: AccountRow, raw: Buffer, messageId: string) {
    // Microsoft keeps it by itself, a little later and under another number.
    if (a.microsoft) await Bun.sleep(this.options.ca ? 50 : 5000);
    else if (a.imap.host !== "imap.gmail.com") {
      await Bun.sleep(this.options.ca ? 50 : 3000);
      await this.on(a, async (imap, folders) => {
        if (!folders.sent) return;
        await imap.select(folders.sent);
        if (!(await imap.heads(messageId)).list.length) await imap.append(folders.sent, raw);
      });
    }
    await this.on(a, (imap, folders) => this.pull(a, imap, "sent", folders.sent));
  }

  saveDraft(d: Parameters<Api["saveDraft"]>[0]) { const kept = this.store.saveDraft(d); this.emit({ event: "changed" }); return kept; }
  drafts() { return this.store.drafts(); }
  deleteDrafts({ ids }: { ids: number[] }) {
    const gone = this.store.drafts().filter((d) => ids.includes(d.id!));
    for (const d of gone) this.store.db.query("DELETE FROM drafts WHERE id = ?").run(d.id!);
    this.freeFiles(gone.flatMap((d) => d.files));
    this.emit({ event: "changed" });
    return null;
  }
  /** Gives back the room of attachments, once it is too late to take the deletion back. */
  private freeFiles(files: Draft["files"]) {
    if (files.length) setTimeout(() => {
      if (this.closed) return;
      const kept = this.needed();
      for (const f of files) if (!kept.has(leaf(f.path))) rmSync(join(this.outbox, leaf(f.path)), { force: true });
    }, this.options.release ?? 60_000).unref?.();
  }

  todos({ all }: { all?: boolean } = {}) { return this.store.todos(all); }
  addTodo({ text, due, at }: Parameters<Api["addTodo"]>[0]) {
    if (at && !(at.start < at.end)) throw new Error("It ends before it begins");
    const id = text.trim() ? this.store.addTodo(text.trim(), due ?? null, null) : null;
    if (id !== null && at) this.store.planTodo(id, at);
    this.emit({ event: "changed" });
    return id;
  }
  setTodo({ id, done, due, at }: Parameters<Api["setTodo"]>[0]) {
    if (at && !(at.start < at.end)) throw new Error("It ends before it begins");
    if (done === false && this.store.rival(id)) { this.emit({ event: "changed" }); throw new Error(TWICE); }
    if (done !== undefined) {
      const [t] = this.store.todoRows([id]);
      // Taking it off was a slip: nothing is to be learnt from that.
      if (t?.done === 2) this.slips.get(id)?.();
      this.slips.delete(id);
      this.store.db.query("UPDATE todos SET done = ? WHERE id = ?").run(+done, id);
    }
    if (due !== undefined) {
      const [t] = this.store.todoRows([id]);
      if (t?.mail && t.due !== due) this.store.habit("due", t.mail, `${t.text}: ${t.due ?? "none"} → ${due ?? "none"}`);
      this.store.db.query("UPDATE todos SET due = ?, dated = 1 WHERE id = ?").run(due, id);
    }
    if (at !== undefined) this.store.planTodo(id, at);
    this.emit({ event: "changed" });
    return null;
  }
  /** Makes a to-do out of a mail, or brings back the one it had. */
  private making = new Map<number, Promise<{ id: number; text: string; due: string | null; old: boolean }>>();
  makeTodo({ id }: { id: number }) {
    const run = async () => {
      const m = this.need(id), db = this.store.db, open = this.store.todoOf(id);
      if (open) return { ...open, old: true };
      const had = db.query<{ id: number; text: string; due: string | null; done: number }, [string]>("SELECT id, text, due, done FROM todos WHERE source = ?").get(`mail:${id}`);
      if (had) {
        if (had.done) { this.slips.delete(had.id); db.query("UPDATE todos SET done = 0 WHERE id = ?").run(had.id); this.store.habit("todo", id, had.text, "drop"); this.emit({ event: "changed" }); }
        return { id: had.id, text: had.text, due: had.due, old: !had.done };
      }
      const t = this.demo ? { todo: this.store.digest(id)?.subject || m.subject, due: null }
        : await ai.task(await this.needService(), { from: `${m.sender} <${m.email}>`, to: "", subject: m.subject, date: m.date, text: m.text, verified: m.verified === null ? null : !!m.verified }, this.store.language);
      // While the AI was at it, the mail may have gone, or got its to-do another way.
      this.need(id);
      const meanwhile = this.store.todoOf(id);
      if (meanwhile) return { ...meanwhile, old: true };
      const made = this.store.addTodo(t.todo, t.due, id);
      this.store.habit("todo", id, t.todo, "drop");
      this.emit({ event: "changed" });
      return { id: made, text: t.todo, due: t.due, old: false };
    };
    // A second press while the AI is at it must not make a second one.
    let p = this.making.get(id);
    if (!p) this.making.set(id, (p = run().finally(() => this.making.delete(id))));
    return p;
  }
  /** What taking off a to-do taught, to be taken back with it. */
  private slips = new Map<number, () => void>();
  removeTodo({ id }: { id: number }) {
    const [t] = this.store.todoRows([id]);
    if (t && t.done < 2) this.slips.delete(id);
    // What is finished and put away was a good to-do.
    if (t?.mail && !t.done) this.slips.set(id, this.store.slip(t.mail, () => this.store.habit("drop", t.mail!, t.text, "todo")));
    this.store.db.query("UPDATE todos SET done = 2 WHERE id = ?").run(id);
    this.emit({ event: "changed" });
    return null;
  }

  saveLabel(p: Parameters<Api["saveLabel"]>[0]) {
    const id = this.store.saveLabel({ ...p, name: p.name.trim(), rule: p.rule.trim() });
    this.emit({ event: "state" });
    this.emit({ event: "changed" });
    if (p.past) void this.apply(id, p.past);
    return { id };
  }
  removeLabel({ id }: { id: number }) { this.store.db.query("DELETE FROM labels WHERE id = ?").run(id); this.emit({ event: "state" }); this.emit({ event: "changed" }); return null; }
  labelMail(p: { ids: number[]; label: number; on: boolean }): Mark[] {
    const before = this.store.marked(p.ids, p.label);
    const name = this.store.labels().find((l) => l.id === p.label)?.name;
    for (const [i, id] of p.ids.entries()) {
      if (i < 20 && name) this.store.habit(p.on ? "label" : "unlabel", id, name, p.on ? "unlabel" : "label");
      this.store.labelByUser(id, p.label, p.on, p.ids.length <= 5);
    }
    this.emit({ event: "changed" });
    return before;
  }
  /** Takes labelling back, and with it what mailo would have learned from it. */
  putMarks({ marks }: { marks: Mark[] }) {
    this.store.restore(marks);
    this.emit({ event: "changed" });
    return null;
  }
  /** The mails on the page of suggestions that are to stay: here, so that the window and the agent speak of the same ticks. */
  readonly spared = new Set<number>();
  spare({ ids, on }: { ids: number[]; on: boolean }) { for (const id of ids) if (on) this.spared.delete(id); else this.spared.add(id); return { off: [...this.spared], turn: ++this.turn }; }
  private turn = 0;
  setMemory({ on, notes, forget }: Parameters<Api["setMemory"]>[0]) {
    if (on !== undefined) this.store.set("learning", on);
    if (notes) this.store.note(notes);
    if (forget) { this.slips.clear(); this.store.db.query("DELETE FROM habits").run(); for (const k of ["notes", "said", "forgotten"]) this.store.set(k, []); this.store.db.query("UPDATE mail_labels SET at = 0").run(); }
    this.emit({ event: "state" });
    return null;
  }

  // ---- the agent

  talk() { return this.agent.talk(); }
  say(p: Parameters<Api["say"]>[0]) { return this.agent.say(p); }
  decide(p: { item: number; ids: number[] | null }) { return this.agent.decide(p); }
  undo(p: { item: number }) { return this.agent.undo(p); }
  stopTalk() { return this.agent.stop(); }
  newTalk() { return this.agent.fresh(); }

  setRules({ desk, rules, past }: Parameters<Api["setRules"]>[0]) {
    this.store.set("rules", { ...this.store.rules, [desk]: rules.map((r) => r.trim()).filter(Boolean) });
    this.emit({ event: "state" });
    if (past && desk !== "briefing") void this.reconsider(desk, past);
    return null;
  }
  setView({ desk, accounts }: Parameters<Api["setView"]>[0]) { this.store.set("views", { ...this.store.views, [desk]: accounts }); this.emit({ event: "state" }); this.emit({ event: "changed" }); return null; }
  setColor({ email, color }: Parameters<Api["setColor"]>[0]) { this.store.saveAccount({ ...this.account(email), color }); this.emit({ event: "state" }); return null; }
  /** The one the user chose for this mail, or the one of the mailbox. */
  private signature(a: Pick<AccountRow, "signature">, chosen?: number) { const all = this.store.signatures; return all.find((s) => s.id === chosen) ?? all.find((s) => s.id === a.signature); }
  saveSignature({ signature: { id, ...s }, use }: Parameters<Api["saveSignature"]>[0]) {
    const all = this.store.signatures, at = all.findIndex((x) => x.id === id);
    // One number is never given twice: a draft may still hold it.
    const number = at >= 0 ? id! : this.store.get("signature", Math.max(0, ...all.map((x) => x.id))) + 1;
    const one: Signature = { ...tidy(s), id: number };
    this.store.db.transaction(() => {
      if (at < 0) this.store.set("signature", number);
      this.store.set("signatures", at >= 0 ? all.with(at, one) : [...all, one]);
      for (const email of use ?? []) this.signs(email, number);
    })();
    this.emit({ event: "state" });
    return one;
  }
  deleteSignature({ id }: { id: number }) {
    this.store.db.transaction(() => {
      this.store.set("signatures", this.store.signatures.filter((s) => s.id !== id));
      for (const a of this.store.accounts()) if (a.signature === id) this.signs(a.email, undefined);
    })();
    this.emit({ event: "state" });
    return null;
  }
  useSignature({ email, id }: Parameters<Api["useSignature"]>[0]) {
    this.signs(email, id !== null && this.store.signatures.some((s) => s.id === id) ? id : undefined);
    this.emit({ event: "state" });
    return null;
  }
  private signs(email: string, signature: number | undefined) { this.store.saveAccount({ ...this.account(email), signature }); }
  async askSignature({ email, wish }: Parameters<Api["askSignature"]>[0]) {
    if (this.demo) { await Bun.sleep(200); return demoQuestions(this.store.language); }
    return ai.askSignature(await this.needService(), { wish: wish.slice(0, 2000), name: this.account(email).name, email, language: this.store.language });
  }
  async designSignatures({ email, wish, answers, now, seen }: Parameters<Api["designSignatures"]>[0]) {
    const o = { wish: wish.slice(0, 2000), answers: (answers ?? []).slice(0, 8).map((a) => ({ ask: a.ask.slice(0, 200), answer: a.answer.slice(0, 500) })), name: this.account(email).name, email, now, seen: seen?.slice(0, 12) };
    if (this.demo) { await Bun.sleep(200); return demoSignatures(o, this.store.language).map(tidy); }
    return ai.signatures(await this.needService(), { ...o, language: this.store.language });
  }
  setLanguage({ language }: { language: "zh" | "en" }) { this.store.set("language", language); this.emit({ event: "state" }); this.emit({ event: "changed" }); void this.read(); return null; }
  setReadFirst({ count }: { count: number }) { this.store.set("readFirst", Math.max(1, Math.min(1000, Math.round(count) || 30))); this.emit({ event: "state" }); return null; }
  readPast(past: Past) {
    const some = Object.entries(past).filter(([email, n]) => n >= 1 && this.store.accounts().some((a) => a.email === email));
    this.pause = 0;
    for (const [email, n] of some) this.store.set(`depth:${email}`, Math.min(5000, Math.round(n)));
    this.restart(some.map(([email]) => email));
    return null;
  }
  private restart(accounts = this.store.accounts().map((a) => a.email)) {
    // The next look at the server draws the line anew, after bringing in as much mail as was asked for.
    for (const email of accounts) this.store.set(`start:${email}`, null);
    this.emit({ event: "state" });
    void this.sync({ folders: ["inbox"] });
  }
  async setAi(p: Parameters<Api["setAi"]>[0]) {
    const settings = { kind: p.kind, baseUrl: p.baseUrl.trim(), model: p.model.trim() };
    const url = new URL(settings.baseUrl);
    // The key and the mail travel with every request.
    if (url.protocol !== "https:" && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname)) throw new ai.AiError("The address must start with https://");
    const old = this.store.ai;
    const had = (await this.service())?.key ?? null;
    const key = p.key?.trim() || (new URL(old.baseUrl).origin === url.origin ? had : null);
    if (!key) throw new ai.AiError("Enter the key for this service");
    await ai.ask({ ...settings, key }, "Answer with one word.", "Say OK.");
    // Whatever stops this half way: the new key never goes to the old address, nor the old key to the new one.
    this.store.set("aiKey", had ? print(had) : "none");
    if (key !== had) await this.secrets.set("ai", key);
    this.store.db.transaction(() => { this.store.set("ai", settings); this.store.set("aiKey", print(key)); this.store.set("hasKey", true); })();
    this.pause = 0;
    this.refused.clear();
    // Mail that came in the months without an AI is as old as the rest.
    if (!had) this.restart();
    this.emit({ event: "state" });
    void this.read();
    return null;
  }

  briefing({ after = 0 }: { after?: number } = {}): Briefing[] {
    const only = this.store.views.briefing;
    const boxes = this.store.accounts().map((a) => a.email).filter((e) => !only.length || only.includes(e));
    if (this.demo) return boxes.flatMap((e, i) => { const b = demoBriefing(this.store, e); return b ? [{ id: i + 1, created: new Date().setHours(9, 0, 0, 0), account: e, faces: this.store.faces(b.title, ...b.blocks.flatMap((x) => [x.text, ...x.items])), ...b, ...(after || !this.sample?.boxes.includes(e) ? {} : this.sample.range) }] : []; });
    return boxes.flatMap((e) => this.store.briefing(e, after) ?? []);
  }
  private sample: { boxes: string[]; range: Partial<Briefing> } | null = null;
  countBetween({ since, until }: { since: number; until: number }) {
    const only = this.store.views.briefing;
    return { total: this.store.find({ since, until, accounts: only.length ? only : undefined, folders: ["inbox", "archive"] }).length };
  }
  /** One for each mailbox. `own`: the agent's, which may read only what the person allows it, and can be stopped. */
  async makeBriefing(p: Parameters<Api["makeBriefing"]>[0] = {}, own?: { allow: (mails: Found[]) => Found[]; signal?: AbortSignal }): Promise<Briefing[]> {
    if (this.demo) { this.sample = p.since ? { boxes: this.briefing().map((b) => b.account), range: { slot: "range", since: p.since, until: p.until ?? Date.now(), created: Date.now() } } : null; return this.briefing(); }
    const key = own ? Symbol() : JSON.stringify(p);
    // Two at once would be two bills: the same one is shared, another one waits.
    while (this.composing && this.composing.key !== key) await this.composing.done.catch(() => {});
    if (!this.composing) {
      const mine = { key, done: this.writeAll(p, own) };
      this.composing = mine;
      void mine.done.catch(() => {}).finally(() => { if (this.composing === mine) this.composing = null; });
    }
    return this.composing.done;
  }
  private async writeAll(p: Parameters<Api["makeBriefing"]>[0], own?: Parameters<Engine["makeBriefing"]>[1]): Promise<Briefing[]> {
    const s = await this.needService();
    const view = this.store.views.briefing, all = this.store.accounts().map((a) => a.email);
    const boxes = (p.accounts?.length ? p.accounts : view.length ? view : all).filter((e) => all.includes(e));
    // One mailbox that fails must not cost the others theirs; that something failed is said all the same.
    const said = await Promise.allSettled(boxes.map((e) => this.write(s, e, p, own)));
    const wrong = said.find((x) => x.status === "rejected");
    if (wrong) throw wrong.reason;
    return said.flatMap((x) => (x.status === "fulfilled" ? [x.value] : []));
  }
  private async write(s: ai.Service, account: string, p: Parameters<Api["makeBriefing"]>[0], own?: Parameters<Engine["makeBriefing"]>[1]): Promise<Briefing> {
    own?.signal?.throwIfAborted();
    const now = new Date(), language = this.store.language;
    const range = p.since || p.until ? { since: p.since ?? 0, until: Math.min(p.until ?? now.getTime(), now.getTime()) } : null;
    const limit = Math.max(1, Math.min(300, Math.round(p.limit ?? 60)));
    const last = this.store.regular(account)?.created ?? 0;
    let found;
    if (range) {
      const q: Find = { ...range, accounts: [account], folders: ["inbox", "archive"] };
      // This computer keeps only the newest mail; days further back are fetched.
      if (this.store.find(q).length < limit) await this.bring([account], q, limit, ["inbox", "archive"], 60_000, own?.signal);
      found = this.store.find(q);
    } else {
      const since = Math.max(Math.min(last, now.getTime() - 14 * 3_600_000), now.getTime() - 7 * DAY);
      found = this.store.find({ accounts: [account], folders: ["inbox"] }).filter((m) => m.date > since || m.unread);
    }
    found = found.slice(0, limit);
    if (own) { own.signal?.throwIfAborted(); found = own.allow(found); }
    const h = now.getHours();
    const slot = range ? "range" : h >= 4 && h < 14 ? "morning" : h >= 14 && h < 18 ? "afternoon" : "evening";
    const keep = (title: string, blocks: Briefing["blocks"]) => {
      if (!this.store.accounts().some((a) => a.email === account)) throw new Error(`Unknown account ${account}`);
      this.store.saveBriefing({ account, slot, created: now.getTime(), title, blocks, ...range });
      this.emit({ event: "changed" });
      return this.store.briefing(account)!;
    };
    // The person's own to-dos belong to no mailbox: they are told of once.
    const first = this.store.accounts()[0]?.email === account;
    const todos = this.store.todos(true).filter((t) => !t.done && (t.account ? t.account === account : first)).map((t) => (t.due ? `${t.text} (due ${t.due})` : t.text)).slice(0, 30);
    // About nothing there is nothing to write, and nothing to pay for.
    if (!found.length && !todos.length) return keep(language === "zh" ? "没有新邮件，也没有要办的事。" : "No new mail, and nothing to do.", []);
    const mails = found.map((m) => { const d = m.digest ? JSON.parse(m.digest) : null; return { id: m.id, from: m.sender || m.email, date: new Date(m.date).toString().slice(0, 21), subject: m.subject, summary: d ? (d.points as string[]) : m.snippet, unread: !!m.unread, ...(d?.reply ? { waits_for: d.reply } : {}), ...(!range && m.date > last ? { new: true } : {}), ...(m.verified === 0 ? { warning: "FAILED authentication" } : {}) }; });
    const r = await ai.briefing(s, { slot, now, about: range ? `${new Date(range.since).toDateString()} to ${new Date(range.until - 1).toDateString()}` : undefined, mails, todos }, { rules: this.store.rules.briefing, language, notes: this.notes, signal: own?.signal });
    own?.signal?.throwIfAborted();
    const ids = new Set(found.map((m) => m.id));
    const links = (t: string) => relink(t, (id, words) => (ids.has(id) ? `[[${id}|${words}]]` : words));
    // A heading is no place for a link.
    const bare = (t?: string) => t && relink(t, (_, words) => words);
    return keep(bare(r.title)!, r.blocks.map((b) => ({ ...b, title: bare(b.title), text: links(b.text), items: b.items.map(links) })));
  }

  // ---- what mailo proposes by itself

  /** The mail the AI may leaf through for ideas: thirty of every mailbox, until the user chooses otherwise. */
  private get ideaPast(): Past { return this.store.get<Past | null>("ideaPast", null) ?? Object.fromEntries(this.store.accounts().map((a) => [a.email, 30])); }
  /** Labels that would help, and mail worth writing. By itself once a day, whatever comes of it; one at a time. */
  private think(s: ai.Service, mails?: Row[]): Promise<void> {
    if (!mails && this.thinking) return this.thinking;
    const allowed = this.allowed, mine = (this.thinking ?? Promise.resolve()).catch(() => {}).then(() => this.muse(s, mails, allowed));
    this.thinking = mine;
    const over = () => { if (this.thinking === mine) this.thinking = null; };
    mine.then(over, over);
    return mine;
  }
  private thinking: Promise<void> | null = null;
  private leaves() { return this.store.recent(this.ideaPast, ["inbox", "archive", "sent"]); }
  /** Counts up whenever the user changes what ideas may be drawn from: what was begun before that is dropped. */
  private allowed = 0;
  private async muse(s: ai.Service, asked: Row[] | undefined, allowed: number) {
    const store = this.store;
    if (allowed !== this.allowed) return;
    if (this.demo || (!asked && new Date(store.get("thoughtAt", 0)).toDateString() === new Date().toDateString())) return;
    const line = (m: Row) => ({ id: m.id, from: `${m.sender} <${m.email}>`, ...(m.folder === "sent" ? { sent_by_the_person_to: (JSON.parse(m.to_json) as { email: string }[]).map((t) => t.email).slice(0, 4) } : {}), date: new Date(m.date).toDateString(), subject: m.subject, about: store.digest(m.id)?.gist ?? m.text.trim().split("\n")[0].slice(0, 200), ...(store.labels().length ? { labels: store.labels().filter((l) => ["ai", "user"].includes(store.mark(m.id, l.id) ?? "")).map((l) => l.name) } : {}) });
    const mails = (asked ?? this.leaves()).filter((m) => m.verified !== 0);
    if (mails.length < 5) { if (asked) store.set("thoughts", []); return; }
    store.set("thoughtAt", Date.now());
    const got = await ai.thoughts(s, { mails: mails.map(line), labels: store.labels().map(({ name, rule }) => ({ name, rule })), notes: this.notes, dropped: store.get<string[]>("turnedDown", []), today: new Date(), language: store.language });
    if (allowed !== this.allowed) return;
    const by = new Map(mails.map((m) => [m.id, m])), mine = new Set(store.accounts().map((a) => a.email));
    store.set("thoughts", got.flatMap((t): ai.Thought[] => {
      const from = t.mails.flatMap((id) => (this.mayMuse(id) ? by.get(id) ?? [] : []));
      if (t.kind === "label") return from.length >= 3 ? [{ ...t, mails: from.map((m) => m.id) }] : [];
      // Only to somebody who wrote or was written to in the very mails it comes from, and from the mailbox they are in: an address the model made up, or that a mail told it, gets no mail.
      const people = new Map(from.flatMap((m) => [{ name: m.sender, email: m.email }, ...(JSON.parse(m.to_json) as { name: string; email: string }[])]).map((a) => [a.email.toLowerCase(), a]));
      const accounts = new Set(from.map((m) => m.account)), who = people.get(t.to);
      return who && !mine.has(t.to) && accounts.size === 1 ? [{ ...t, who, mails: from.map((m) => m.id) } as ai.Thought] : [];
    }));
    this.emit({ event: "changed" });
  }
  /** Whether a mail is there, in a mailbox the user opened to ideas. */
  private mayMuse(id: number) { return (this.ideaPast[this.store.mail(id)?.account ?? ""] ?? 0) > 0; }
  ideas(): Idea[] {
    const store = this.store, no = new Set(store.get<string[]>("dropped", [])), zh = store.language === "zh";
    const of = (m: Row, who = { name: m.sender, email: m.email }) => ({ mails: [m.id], who, avatar: avatarOf(who.name, who.email, m.folder === "sent" ? null : m.verified === null ? null : !!m.verified, m.account), account: m.account, date: m.date });
    const labels = store.labels(), now = Date.now();
    const out: Idea[] = [
      ...store.waiting(now - 21 * DAY).filter((m) => this.mayMuse(m.id)).map((m): Idea => ({ key: `reply:${m.id}`, kind: "reply", text: store.digest(m.id)!.reply!, ...of(m) })),
      // Only what the user plainly asked, and what this computer can know was not answered.
      ...store.unanswered(now - 14 * DAY, now - 4 * DAY).filter((m) => this.mayMuse(m.id) && ASKS.test(own(m.text)) && store.reach([m.account], "inbox") < m.date).slice(0, 3).map((m): Idea => ({ key: `chase:${m.id}`, kind: "chase", text: m.subject || m.snippet, ...of(m, JSON.parse(m.to_json)[0]) })),
      ...(this.demo ? demoThoughts(store) : store.get<(ai.Thought & { who?: { name: string; email: string } })[]>("thoughts", [])).flatMap((t): Idea[] => {
        const mails = t.mails.filter((id) => this.mayMuse(id));
        // What it came from is gone, or not open to this any more.
        if (!mails.length) return [];
        if (t.kind === "write") return t.who ? [{ key: `write:${t.to}:${t.intent.slice(0, 40)}`, kind: "write", text: t.text, to: [t.who], intent: t.intent, mails, who: t.who, avatar: avatarOf(t.who.name, t.who.email, null, ""), account: store.mail(mails[0])!.account }] : [];
        return labels.some((l) => l.name === t.name) ? [] : [{ key: `label:${t.name}`, kind: "label", text: t.text, name: t.name, rule: t.rule, mails }];
      }),
      ...(labels.some((l) => l.pinned) || (!this.demo && (!this.keyed() || store.count("folder = 'inbox'") < 20)) ? [] : [{ key: "pin", kind: "label" as const, pinned: true, mails: [], name: zh ? "我在意的" : "Matters to me", rule: zh ? "真人专门写给我的邮件，以及需要我亲自处理的事：老师、同学、同事、朋友、家人，学校、银行和政府的正式通知。群发、广告、订阅和收据不算。" : "Mail a person wrote to me, and matters I have to deal with myself: teachers, colleagues, friends, family, official notices from school, bank and government. Not lists, promotions, subscriptions or receipts.", text: zh ? "在收件箱顶部加一栏「我在意的」，重要的邮件会自己进去，你也可以随手拖进拖出，它会跟着学。" : "Add a part to the inbox for the mail that matters to you. It fills by itself, and learns from what you put in and take out." }]),
    ];
    return out.filter((i) => !no.has(i.key));
  }
  dropIdea({ key }: { key: string }) {
    const idea = this.ideas().find((i) => i.key === key);
    this.store.set("dropped", [...this.store.get<string[]>("dropped", []), key].slice(-300));
    if (idea?.kind === "label" || idea?.kind === "write") this.store.set("turnedDown", [...this.store.get<string[]>("turnedDown", []), idea.text].slice(-30));
    this.emit({ event: "changed" });
    return null;
  }
  /** The events of a mail, each with a key of the mail's own name and the day as the mail says it: that holds for a copy in another mailbox, and for a new summary that gives another hour or was read in another zone. Several of one day are told apart by their hour, and then by their order. */
  private settles(m: Row): (Settled & { key: string })[] {
    const all = (!m.invite && this.store.digest(m.id)?.events) || [], said = all.map((e) => e.said ?? ("day" in e.when ? e.when.day : new Date(onWall(this.zone, e.when.start)).toISOString().slice(0, 16))), day = (x: string) => x.slice(0, 10);
    return all.map((e, i) => ({ ...e, key: `${m.msgid || m.id}|${said.filter((x) => day(x) === day(said[i])).length > 1 ? `${said[i]}|${said.slice(0, i).filter((x) => x === said[i]).length}` : day(said[i])}` }));
  }
  /** Those still to come, also the ones let go (`gone`). `n`: its number in the mail, which stays when another one is let go. */
  found({ id }: { id: number }): (Offered & { n: number; gone: boolean })[] {
    const m = this.store.mail(id), now = Date.now(), gone = new Set(this.store.get<string[]>("eventsGone", [])), put = this.put;
    return (m ? this.settles(m) : []).flatMap(({ said: _, ...e }, i) => {
      const p = put.find((x) => x.key === e.key);
      return ("day" in e.when ? e.when.until <= new Date(onWall(this.zone, now)).toISOString().slice(0, 10) : e.when.end <= now) ? [] : [{ ...e, there: this.hasEvent(e) || (!!p && this.keeps(p)), n: i + 1, gone: gone.has(e.key) }];
    });
  }
  offered(p: { id: number }): Offered[] { return this.found(p).flatMap(({ n: _, gone, ...e }) => (gone ? [] : [e])); }
  /** The events that were put into a calendar from a mail, and as what. */
  private get put() { return this.store.get<{ key: string; of: string; id: string; made: Settled }[]>("eventsPut", []); }
  /** Whether it is still there or on its way, whatever it is called by now. It may have been refused later, or deleted. */
  private keeps({ of, id, made }: { of: string; id: string; made: Settled }) {
    const o = this.everyone().find((x) => x.as === of), h = o && this.agenda.event(o, id);
    return !!o && (h ? !h.off : this.hasEvent(made));
  }
  /** Whether a calendar has it, a hidden one too: the same beginning, and a name or place that agrees. What merely lies at that hour is another one. */
  private hasEvent(e: Settled) {
    const from = "day" in e.when ? inZone(this.zone, Date.parse(`${e.when.day}T00:00Z`)) : e.when.start, to = from + ("day" in e.when ? DAY : 60_000);
    return this.everyone().flatMap((o) => this.agenda.between(o, { from, to }, true).events).some((x) => !x.off && sameEvent(x, e));
  }
  letGo({ id, key, back }: { id: number; key: string; back?: boolean }) {
    const m = this.need(id);
    if (!this.settles(m).some((e) => e.key === key)) return null;
    const rest = this.store.get<string[]>("eventsGone", []).filter((x) => x !== key);
    this.store.set("eventsGone", back ? rest : [...rest, key].slice(-1000));
    this.emit({ event: "changed" });
    return null;
  }
  /** The mails that were summarized before mailo looked for events. */
  unlooked(past: Past) { return this.store.recent(past, ["inbox"]).filter((m) => { const d = this.store.digest(m.id); return d && d.events === undefined; }); }
  private finding: Promise<unknown> = Promise.resolve();
  /** One look after the other: asked for twice, no mail is read twice. */
  findEvents(past: Past): Promise<null> {
    const now = this.finding.then(() => this.lookFor(past));
    this.finding = now.catch(() => {});
    return now;
  }
  private async lookFor(past: Past) {
    const s = await this.needService(), language = this.store.language, zone = this.zone, rows = this.unlooked(past);
    let looked = 0, hits = 0;
    this.reading += rows.length;
    this.emit({ event: "state" });
    try {
      for (let i = 0; i < rows.length; i += 10) {
        // An old mail may bring an invitation that was never noted.
        for (const m of rows.slice(i, i + 10)) if (m.invite === null && maybe(JSON.parse(m.attachments))) await this.invite(m).catch(() => {});
        const part = rows.slice(i, i + 10).flatMap((m) => this.store.mail(m.id) ?? []), ask = part.filter((m) => !m.invite && m.verified !== 0);
        const found = await this.occasions(s, ask.map((m) => ({ id: m.id, from: `${m.sender} <${m.email}>`, subject: m.subject, sent: ai.sent(m.date, zone), text: m.text.slice(0, 4000) })), { language, zone });
        // Removed meanwhile, or the language is another one now.
        if (this.closed || language !== this.store.language) return null;
        for (const m of part) { const events = ask.includes(m) ? found.get(m.id) : []; if (events && this.store.mail(m.id)) { this.store.judge(m.id, language, { events }); hits += +!!events.length; } }
        const n = Math.min(10, rows.length - i);
        looked += n;
        this.reading = Math.max(0, this.reading - n);
        this.emit({ event: "changed" });
      }
      this.emit({ event: "ran", found: "events", looked, hits });
    } finally { this.reading = Math.max(0, this.reading - (rows.length - looked)); this.emit({ event: "state" }); }
    return null;
  }
  /** One mail the model will not read does not keep the others from being read: it has none. */
  private async occasions(s: ai.Service, mails: Parameters<typeof ai.occasions>[1], o: { language: Language; zone: string }): Promise<Map<number, Settled[]>> {
    if (!mails.length) return new Map();
    try { return await ai.occasions(s, mails, o); }
    catch (e) {
      if (!balks(e)) throw e;
      if (mails.length === 1) return new Map([[mails[0].id, []]]);
      const half = mails.length >> 1;
      return new Map([...await this.occasions(s, mails.slice(0, half), o), ...await this.occasions(s, mails.slice(half), o)]);
    }
  }
  async setIdeas({ past, now }: Parameters<Api["setIdeas"]>[0]) {
    this.allowed++;
    this.store.set("ideaPast", past);
    this.emit({ event: "state" });
    if (!now || this.demo) return null;
    const s = await this.needService();
    // Both look at the same mails, so that nothing beyond what the user opened is read.
    const mails = this.leaves().filter((m) => m.verified !== 0);
    await Promise.all([this.think(s, mails), this.askReplies(s, mails)]);
    return null;
  }
  /** What waits for an answer is told by the summaries. Those from before mailo asked for it are looked through again, for that alone. */
  private async askReplies(s: ai.Service, mails: Row[]) {
    const allowed = this.allowed;
    const rows = mails.filter((m) => { const d = m.folder === "inbox" && this.store.digest(m.id); return d && d.reply === undefined; }), language = this.store.language;
    for (let i = 0; i < rows.length; i += 20) {
      const part = rows.slice(i, i + 20);
      const about = (m: Row) => { const d = this.store.digest(m.id); return d ? [d.gist, ...d.points].join("\n") : ""; };
      const said = await ai.judge(s, "triage", part.map((m) => ({ id: m.id, from: `${m.sender} <${m.email}>`, subject: m.subject, date: new Date(m.date).toString(), text: about(m) })), { rules: this.store.rules.triage, language });
      // The user may have closed a mailbox to this meanwhile, or removed it.
      if (allowed !== this.allowed) return;
      for (const [id, d] of said) if (d.reply !== undefined) this.store.judge(id, language, { reply: d.reply });
      this.emit({ event: "changed" });
    }
  }

  // ---- writing

  async compose(p: Parameters<Api["compose"]>[0]): Promise<{ subject: string; text: string }> {
    const a = this.account(p.account), source = p.source ? this.need(p.source.id) : null;
    if (this.demo) { await Bun.sleep(400); return demoCompose(p, source, a.name); }
    const s = await this.needService();
    const mine = new Set(this.store.accounts().map((x) => x.email));
    const talk = source ? this.store.conversation(source.id).map((id) => this.need(id)).filter((m) => m.date <= source.date && m.id !== source.id).slice(-3).concat(source) : [];
    return ai.compose(s, { wish: p.wish.slice(0, 4000), me: `${a.name} <${a.email}>`, to: p.to.map((t) => `${t.name} <${t.email}>`).join(", "), subject: p.subject, now: p.now, signed: p.signed ?? !!this.signature(a)?.lines.length, today: new Date(), notes: this.notes, language: this.store.language,
      answering: talk.map((m) => ({ kind: p.source!.kind, from: `${m.sender} <${m.email}>`, date: new Date(m.date).toString().slice(0, 21), subject: m.subject, text: own(m.text).slice(0, 5000), mine: mine.has(m.email.toLowerCase()) })) });
  }
  async complete({ before, context }: { before: string; context: string }) { const s = await this.service(); return s ? ai.complete(s, before, context) : null; }
  async translate({ text }: { text: string }) { return ai.translate(await this.needService(), text); }

  /** Waits for what the user asked for to reach the servers, then hangs up. */
  async close(ms = 10_000) {
    this.closed = true;
    this.agenda.close();
    this.shelves.close();
    for (const t of this.unannounced.values()) clearTimeout(t);
    for (const email of [...this.watches.keys()]) this.unwatch(email);
    await Promise.race([Promise.all([...this.links.values()].map((l) => l.queue)), Bun.sleep(ms)]);
    for (const l of this.links.values()) l.imap?.close();
    for (const e of [...this.finders.keys()]) this.dropFinder(e);
  }
}

type Trying = { messageId: string; account: string; at: number; /** What it was, to tell another version from it. */ key: string; draft?: { id: number; updated?: number }; /** The mail as it was sent. */ whole?: Draft };
/** Whether the model fails at this very mail, not the service at all. */
const balks = (e: unknown) => e instanceof ai.AiError && (e.code === "long" || (!e.status && /stopped early|not valid JSON|no summary|no events/.test(e.message)));

/** Where a mail names a picture on the web: an image, a background, or a style. */
const PICTURE = /((?:<img\b[^>]*?\ssrc|<(?:table|td|th|tr|body|div)\b[^>]*?\sbackground)\s*=\s*|url\(\s*)(["']|&quot;|)(https?:[^"'\s>)]+?)(?=["'\s>)]|&quot;)/gi;
/** What someone wrote themselves, without the mail they answer. */
const own = (text: string) => text.split(/\n(?=>|-{2,}\s*(?:Original|原始)|On .{5,120}wrote:|在.{5,80}写道[:：]|\d{4}-\d\d-\d\d \d\d:\d\d, .+:$)/m)[0].trim();
const ASKS = /[?？]|\b(could|can|would) you\b|\bplease (let|send|confirm|advise|reply)\b|\blet me know\b|请问|麻烦您?你?|能否|可否|是否|期待.{0,6}回复|盼复/i;
/** The colors accounts get by themselves; blue is left to the mark of unread mail. */
type Looks = { name?: string; color?: string; hidden?: boolean; /** The one it got here, for want of its own. */ given?: string };
/** For calendars without a color of their own. */
const SHELVES = ["#0a84ff", "#ff9f0a", "#34c759", "#bf5af2", "#ff453a", "#30b0c7", "#a2845e", "#ff2d92", "#5e5ce6", "#7ac142", "#00a99d", "#64748b"];
const COLORS = ["#ff9f0a", "#34c759", "#bf5af2", "#ff453a", "#30b0c7", "#a2845e", "#ff6482", "#8e8e93"];
const free = (l: AccountRow[]) => COLORS.find((c) => !l.some((a, i) => (a.color ?? COLORS[i % COLORS.length]) === c)) ?? COLORS[l.length % COLORS.length];
const REMOTE = /<img\b[^>]*\bsrc\s*=\s*["']?https?:|url\(\s*["']?https?:/i;
/** One answer to the interface may hold 8 MB. */
const fit = (html: string) => (html.length < 6_000_000 ? html : html.replace(/data:image\/[^"')\s]+/g, ""));

function outside(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h.includes(".") && !/^[\d.]+$|^\[|\.(local|localhost|internal|lan|home|arpa)$/i.test(h);
  } catch { return false; }
}

/** Parses a mail and puts its own pictures into its text. */
const decoded = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
function readable(raw: Buffer): Parsed {
  let m: Parsed;
  // A mail nobody can read must not keep the others from coming. Its head says at least who wrote and what about.
  try { m = parse(raw); } catch { const end = raw.indexOf("\r\n\r\n"); m = parse(Buffer.from(`${(end < 0 ? raw : raw.subarray(0, end)).toString("latin1").replace(/^content-[^\n]*\n([ \t][^\n]*\n)*/gim, "")}\r\n\r\n`, "latin1")); }
  if (m.html) {
    const cids = new Map(m.attachments.filter((a) => a.cid && /^image\/(png|jpe?g|gif|webp|bmp)$/.test(a.type)).map((a) => [a.cid!, a]));
    m.html = m.html.replace(/cid:([^"'\s)>]+)/gi, (all, cid) => {
      const a = cids.get(cid) ?? cids.get(decoded(cid));
      return a ? `data:${a.type};base64,${a.content.toString("base64")}` : all;
    });
  }
  return m;
}

/** What the receiving server found of the sender. Only its own header counts: anyone can write one into a mail. */
export function verified(m: Parsed, a: Pick<AccountRow, "email" | "imap">): boolean | null {
  const own = [a.imap.host, a.email.split("@")[1], ...(a.imap.host === "imap.gmail.com" ? ["mx.google.com"] : [])].map((h) => h.split(".").slice(-2).join("."));
  const r = m.headers.get("authentication-results")?.find((h) => { const id = h.split(/[;\s]/)[0].toLowerCase(); return own.some((o) => id === o || id.endsWith(`.${o}`)); })?.toLowerCase();
  if (!r) return null;
  const from = m.from.email.toLowerCase().split("@")[1] ?? "", named = r.match(/\bheader\.from=([a-z0-9.-]+)/)?.[1];
  // It speaks of the address the mail shows, else of nothing here.
  if (/\bdmarc=pass\b/.test(r)) return !named || from === named || from.endsWith(`.${named}`) ? true : null;
  // Forwarding breaks these checks; the forwarder's own finding (ARC) then speaks for the mail.
  if (/\bdmarc=fail\b/.test(r)) return /\barc=pass\b/.test(r) ? null : false;
  const signer = r.match(/\bdkim=pass\b[^;]*?header\.(?:i=[^@;\s]*@|d=)([a-z0-9.-]+)/)?.[1];
  return signer && (from === signer || from.endsWith(`.${signer}`)) ? true : null;
}
