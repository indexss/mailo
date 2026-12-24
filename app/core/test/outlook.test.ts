// The calendars of a mailbox that signs in with Microsoft: allowing them, reading them, and doing each thing there once.
import { afterEach, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { Engine } from "../engine";
import { signIn, Tokens } from "../microsoft";
import { dayName } from "../saying";
import { memory } from "../secrets";
import { Store } from "../store";
import { carry, type Hands, TOOLS } from "../tools";
import { CALENDAR_ASKS, type Dated, type Event, type EventEdit, NO_CALENDARS, OTHER_ACCOUNT, SIGN_IN_AGAIN } from "../types";
import { ca, FakeMail, FakeMicrosoft, type GraphEvent, key as tls, temporary } from "./fake";
import { letter, until } from "./office";

const ME = "mia@outlook.example", HOUR = 3_600_000, DAY = 24 * HOUR, CALENDAR = "https://graph.microsoft.com/Calendars.ReadWrite";
const VIEW = /^GET \/me\/calendars\/[^/]+\/calendarView$/, DELTA = /^GET \/me\/calendars\/[^/]+\/calendarView\/delta$/, LIST = /^GET \/me\/calendars$/;
const MAKE = /^POST \/me\/calendars\/[^/]+\/events$/, WRITE = /^(PATCH|DELETE) /, ANSWER = /^POST .*\/(accept|tentativelyAccept|decline)$/, SHELF = /^POST \/me\/calendars$/;
// Mail that was cut off rests longer after each try, and how often it is hit depends on the machine.
setDefaultTimeout(30_000);
const closing: (() => unknown)[] = [];
afterEach(async () => { setSystemTime(); for (const c of closing.splice(0).reverse()) await c(); });

async function town() {
  const box = await new FakeMail(ME, "").start(), ms = new FakeMicrosoft(ME, box);
  for (let i = 1; i <= 3; i++) box.add("INBOX", letter(i));
  closing.push(() => { ms.stop(); box.drop(); });
  return { box, ms };
}
/** A mailbox that is signed in, `allowed` with its calendar. */
async function home(o: { allowed?: boolean; zone?: string } = {}) {
  const { box, ms } = await town(), secrets = memory(), said: Event[] = [], notes: string[] = [], file = join(mkdtempSync(join(temporary, "outlook-")), "mail.sqlite");
  const start = () => { const store = new Store(file), engine = new Engine(store, secrets, (e) => said.push(e), { ca, outbox: temporary, microsoft: ms.place, note: (l) => notes.push(l) }); closing.push(() => engine.close(200)); return { store, engine }; };
  const h = { box, ms, secrets, said, notes, ...start(), of: "" };
  if (o.zone) h.store.set("zone", o.zone);
  const enter = (calendar?: boolean, as?: string, hint?: string) => signIn({ place: ms.place, open: (u) => void ms.browse(u, "yes", as), signal: new AbortController().signal, ...(calendar ? { calendar } : {}), ...(hint ? { hint } : {}) });
  const who = await enter(o.allowed ?? true);
  await h.engine.addAccount({ email: who.email, name: who.name, password: who.refresh, microsoft: { user: who.user, personal: who.personal } });
  const soon = Math.floor(Date.now() / HOUR) * HOUR + 26 * HOUR, range = { from: soon - 2 * DAY, to: soon + 6 * DAY };
  const shelves = () => (h.engine as any).shelves, busy = () => !!shelves().busy(h.of);
  const events = () => h.engine.calendar({ ...range, quiet: true }).events, titles = () => events().map((e) => e.title).sort(), one = (title: string) => events().find((e) => e.title === title)!;
  /** Looks at the server now, whether or not it is due. */
  const look = async () => { await until(() => !busy()); await shelves().refresh(h.of, range); };
  const add = async () => { h.of = (await h.engine.addCalendar({ email: ME })).of; await until(() => !busy() && h.engine.calendars().list.every((c) => c.at)); return h.of; };
  const mailWorks = async () => { const n = h.engine.list({ view: "inbox", limit: 1 }).total; box.add("INBOX", letter(100 + n)); await until(() => h.engine.list({ view: "inbox", limit: 1 }).total === n + 1, 20_000); expect((await h.engine.state()).accounts[0]).toMatchObject({ status: "ok" }); };
  const sent = (calendar = true) => ms.asked.filter((q) => (q.scope.includes(CALENDAR)) === calendar);
  const restart = async () => { await h.engine.close(200); Object.assign(h, start()); };
  await until(() => h.engine.list({ view: "inbox", limit: 1 }).total === 3);
  return Object.assign(h, { enter, soon, range, shelves, busy, events, titles, one, look, add, mailWorks, sent, restart });
}
type Home = Awaited<ReturnType<typeof home>>;
const wish = (h: Home, o: object = {}) => ({ of: h.of, calendar: h.ms.shelves[0].id, title: "Lunch", when: { start: h.soon, end: h.soon + HOUR }, where: "", people: [] as { name: string; email: string }[], ...o });
const key = (e: Dated) => ({ of: e.of, calendar: e.calendar, event: e.id, revision: e.revision! });
const edit = (e: Dated, o: Partial<EventEdit> = {}): EventEdit => ({ title: e.title, where: e.where, when: e.when, ...o });
const answer = (e: Dated, a: "accepted" | "tentative" | "declined") => ({ of: e.of, event: e.id, calendar: e.calendar, sight: e.sight, answer: a });
const there = (h: Home, title: string) => [...h.ms.events.values()].filter((e) => e.subject === title);

// ---- the sign-in

test("a mailbox alone never asks for the calendar; with it the page asks for both, and knows who it is", async () => {
  const { ms } = await town();
  const asks = async (o: object) => { let url = ""; const going = signIn({ place: ms.place, open: (u) => (url = u), signal: new AbortController().signal, ...o }); await until(() => url); await ms.browse(url); await going; return new URL(url).searchParams; };
  const alone = await asks({}), both = await asks({ calendar: true }), again = await asks({ calendar: true, hint: ME }), hint = await asks({ hint: ME });
  const MAIL = "openid profile email offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send https://graph.microsoft.com/Mail.Send";
  expect([alone.get("scope"), alone.get("prompt"), alone.has("login_hint")]).toEqual([MAIL, "select_account", false]);
  expect(both.get("scope")!.split(" ").sort()).toEqual([...MAIL.split(" "), CALENDAR].sort());
  expect([both.get("prompt"), both.has("login_hint")]).toEqual(["select_account", false]);
  expect(again.get("scope")!.split(" ")).toContain(CALENDAR);
  expect([again.has("prompt"), again.get("login_hint")]).toEqual([false, ME]);
  expect([hint.get("scope"), hint.has("prompt"), hint.get("login_hint")]).toEqual([MAIL, false, ME]);
});

test("the program that signs in is told of the calendar and of the address", async () => {
  const { ms } = await town();
  for (const [args, scope, hint] of [[["--calendar", `--hint=${ME}`], true, ME], [["--calendar"], true, null], [[], false, null]] as const) {
    const p = Bun.spawn([process.execPath, join(import.meta.dir, "../main.ts"), "signin", ...args, `--microsoft=${JSON.stringify(ms.place)}`], { stdin: "pipe", stdout: "pipe", stderr: "inherit" });
    const { value } = await p.stdout.getReader().read(), q = new URL(JSON.parse(new TextDecoder().decode(value)).open).searchParams;
    expect([q.get("scope")!.includes(CALENDAR), q.get("login_hint")]).toEqual([scope, hint]);
    p.stdin.end();
    await p.exited;
  }
}, 15000);

test("whatever says that the calendar is not allowed says so about the calendar, never about the mail", async () => {
  const { ms } = await town(), secrets = memory();
  ms.lasting.add("first");
  await secrets.set(ME, JSON.stringify({ refresh: "first", at: Date.now() }));
  const t = new Tokens(ms.place, secrets);
  for (const error of ["invalid_grant", "invalid_scope", "consent_required", "interaction_required", "login_required"]) {
    ms.barred = error;
    await expect(t.get(ME, "calendar")).rejects.toMatchObject({ kind: "login", message: CALENDAR_ASKS });
  }
  // A token that is good for something else.
  ms.barred = null;
  await expect(t.get(ME, "calendar")).rejects.toMatchObject({ kind: "login", message: CALENDAR_ASKS });
  expect(await t.get(ME, "mail")).toStartWith("access-");
  ms.allowed.add("first");
  for (const tells of [(s: string) => s, () => "openid Calendars.ReadWrite", () => undefined]) { ms.tells = tells; expect(await t.get(ME, "calendar", true)).toStartWith("access-"); }
  // Held for its time, and let go of with the others.
  const n = ms.asked.length;
  await t.get(ME, "calendar");
  expect(ms.asked.length).toBe(n);
  t.forget(ME);
  await t.get(ME, "calendar");
  expect(ms.asked.length).toBe(n + 1);
  ms.lasting.clear();
  await expect(t.get(ME, "mail", true)).rejects.toThrow(SIGN_IN_AGAIN);
  // Out of reach is another matter than not allowed.
  ms.wrong = { status: 503, body: { error: "temporarily_unavailable" } };
  await expect(t.get(ME, "calendar", true)).rejects.toMatchObject({ kind: "network" });
});

// ---- adding

test("a mailbox that allowed its calendar offers it, and it comes in", async () => {
  const h = await home();
  h.ms.shelves.push({ id: "AAMk/b+c=", name: "Shared", hexColor: "#FF0000", canEdit: false, isDefaultCalendar: false });
  h.ms.put({ subject: "Mine", start: h.soon, where: "Room 1" });
  h.ms.invite({ subject: "Invited", start: h.soon + HOUR, join: "https://meet.example.org/1" });
  h.ms.put({ subject: "Theirs", start: h.soon + 3 * HOUR, calendar: "AAMk/b+c=" });
  h.ms.put({ subject: "Daily", start: h.soon + 2 * HOUR, daily: 3 });
  h.ms.put({ subject: "Trip", days: [dayName(new Date(h.soon)), dayName(new Date(h.soon + 2 * DAY))], showAs: "free" });
  expect(h.engine.calendars()).toMatchObject({ list: [], offers: [{ email: ME, microsoft: true }] });
  const { of, names } = await h.engine.addCalendar({ email: ME });
  h.of = of;
  expect(names).toEqual(["Calendar", "Shared"]);
  await until(() => h.titles().length === 7);
  const c = h.engine.calendars();
  expect(c.offers).toEqual([]);
  expect(c.homes).toMatchObject([{ of, whose: ME, microsoft: true }]);
  expect(c.homes[0].page).toBeUndefined();
  expect(c.list).toMatchObject([{ name: "Calendar", kind: "account", whose: ME, may: true, into: true, hidden: false }, { name: "Shared", kind: "account", color: "#ff0000", may: false, into: false }]);
  expect(c.list[0].color).toMatch(/^#[\da-f]{6}$/);
  expect(h.titles()).toEqual(["Daily", "Daily", "Daily", "Invited", "Mine", "Theirs", "Trip"]);
  expect(h.one("Mine")).toMatchObject({ of, where: "Room 1", when: { start: h.soon, end: h.soon + HOUR }, answer: "own" });
  expect(h.one("Mine").revision).toBeTruthy();
  expect(h.one("Theirs").revision).toBeUndefined();
  expect(h.one("Invited")).toMatchObject({ may: true, answer: "open", link: "https://meet.example.org/1", organizer: { email: "jo@example.org" } });
  expect(h.one("Daily")).toMatchObject({ series: true });
  expect(h.one("Trip")).toMatchObject({ free: true });
  expect(h.engine.waiting().map((w) => w.title)).toEqual(["Invited"]);
  expect(h.engine.wouldMeet({ start: h.soon, end: h.soon + HOUR }).map((x) => x.title)).toEqual(["Mine"]);
  // Another time it is here already, and pressed twice it is there once.
  await expect(h.engine.addCalendar({ email: ME })).rejects.toThrow("here already");
  expect(h.shelves().sources()).toHaveLength(1);
});

test("added twice at once, it is there once", async () => {
  const h = await home();
  await Promise.allSettled([h.engine.addCalendar({ email: ME }), h.engine.addCalendar({ email: ME })]);
  expect(h.shelves().sources()).toHaveLength(1);
});

test("a mailbox that never allowed the calendar keeps its mail, and is asked about once", async () => {
  const h = await home({ allowed: false }), kept = await h.secrets.get(ME);
  await expect(h.engine.addCalendar({ email: ME })).rejects.toMatchObject({ kind: "login", message: CALENDAR_ASKS });
  expect(h.sent()).toHaveLength(1);
  expect(h.ms.calls).toEqual([]);
  expect(h.engine.calendars()).toMatchObject({ list: [], offers: [{ email: ME }] });
  expect(await h.secrets.get(ME)).toBe(kept);
  await h.mailWorks();
});

test("allowed afterwards, the calendar comes in and the mail goes on with the new token", async () => {
  const h = await home({ allowed: false });
  h.ms.put({ subject: "Mine", start: h.soon });
  const who = await h.enter(true, undefined, ME);
  // How the address is written does not matter.
  h.of = (await h.engine.addCalendar({ email: ME, microsoft: { user: who.user.toUpperCase(), refresh: who.refresh } })).of;
  await until(() => h.titles().join() === "Mine");
  expect(JSON.parse((await h.secrets.get(ME))!).refresh).toBe(who.refresh);
  h.ms.mail.clear(); h.box.drop();
  await h.mailWorks();
});

test("signed in as somebody else, nothing is taken from there and nothing is lost here", async () => {
  const h = await home({ allowed: false }), kept = await h.secrets.get(ME), who = await h.enter(true, "eve@outlook.example");
  await expect(h.engine.addCalendar({ email: ME, microsoft: { user: who.user, refresh: who.refresh } })).rejects.toMatchObject({ kind: "refused", message: OTHER_ACCOUNT });
  expect(h.ms.calls).toEqual([]);
  expect(await h.secrets.get(ME)).toBe(kept);
  expect(h.engine.calendars().list).toEqual([]);
  h.ms.mail.clear(); h.box.drop();
  await h.mailWorks();
});

test("another account with the same address is not taken for this one", async () => {
  const h = await home({ allowed: false }), kept = await h.secrets.get(ME);
  // Written another way it is somebody else here: a calendar opens with it, but not this mailbox.
  const who = await h.enter(true, ME.toUpperCase(), ME);
  await expect(h.engine.addCalendar({ email: ME, microsoft: { user: who.user, refresh: who.refresh } })).rejects.toMatchObject({ kind: "refused", message: OTHER_ACCOUNT });
  // One of work is told from one of the person's own before anything is tried.
  (h.engine as any).tokens.place.smtpWork = { host: "work.example", port: 1 };
  h.ms.tid = "a-tenant";
  const work = await h.enter(true, undefined, ME), n = h.ms.asked.length;
  await expect(h.engine.addCalendar({ email: ME, microsoft: { user: work.user, refresh: work.refresh, personal: work.personal } })).rejects.toThrow(OTHER_ACCOUNT);
  expect(h.ms.asked.slice(n).filter((q) => q.scope.includes("IMAP"))).toEqual([]);
  expect(await h.secrets.get(ME)).toBe(kept);
  expect(h.engine.calendars().list).toEqual([]);
  h.ms.mail.clear(); h.box.drop();
  await h.mailWorks();
});

test("a good token that is turned away once does not make it another account", async () => {
  const h = await home({ allowed: false }), who = await h.enter(true, undefined, ME), add = h.ms.mail.add.bind(h.ms.mail);
  let n = 0;
  h.ms.mail.add = (t) => (n++ ? add(t) : h.ms.mail);
  await h.engine.addCalendar({ email: ME, microsoft: { user: who.user, refresh: who.refresh, personal: who.personal } });
  expect([n, h.engine.calendars().list.length]).toEqual([2, 1]);
});

test("the old sign-in is back whenever the new one does not open the calendar", async () => {
  const h = await home({ allowed: false }), kept = await h.secrets.get(ME);
  const tries: [string, () => void][] = [
    ["not allowed after all", () => h.ms.allowed.clear()],
    ["refused", () => h.ms.faults.push({ at: LIST, status: 403, code: "ErrorAccessDenied" })],
    ["down", () => h.ms.faults.push({ at: LIST, status: 503 })],
    ["cut", () => h.ms.faults.push({ at: LIST, lost: "after" })],
    ["nothing there", () => h.ms.faults.push({ at: LIST, twist: () => ({ value: [] }) })],
    ["no sense", () => h.ms.faults.push({ at: LIST, twist: () => "<html>" })],
    ["no token", () => { h.ms.wrong = { status: 500, body: {} }; }],
  ];
  for (const [what, breaks] of tries) {
    const who = await h.enter(true, undefined, ME);
    breaks();
    const r = await h.engine.addCalendar({ email: ME, microsoft: { user: who.user, refresh: who.refresh } }).then(() => "added", (e) => e);
    expect([what, r]).toEqual([what, expect.any(Error)]);
    expect([what, await h.secrets.get(ME)]).toEqual([what, kept]);
    expect(h.shelves().sources()).toEqual([]);
    h.ms.faults = []; h.ms.wrong = null;
    await h.mailWorks();
  }
  h.ms.mail.clear(); h.box.drop();
  await h.mailWorks();
}, 20000);

test("a permission that was taken back is said at the calendar, and given again everything goes on", async () => {
  const h = await home();
  h.ms.put({ subject: "Mine", start: h.soon });
  await h.add();
  h.ms.allowed.clear(); h.ms.calendar.clear();
  h.ms.put({ subject: "Later", start: h.soon + HOUR });
  const kept = await h.secrets.get(ME), n = h.sent().length;
  h.engine.wake({ lost: true });
  await until(() => h.engine.calendars().list[0].error === CALENDAR_ASKS);
  // Told once, the server is not stormed.
  for (let i = 0; i < 3; i++) { h.shelves().check(true); h.engine.calendar(h.range); await Bun.sleep(30); }
  expect(h.sent().length - n).toBe(1);
  expect(h.titles()).toEqual(["Mine"]);
  expect(await h.secrets.get(ME)).toBe(kept);
  await h.mailWorks();
  const looks = h.engine.calendars().list.map((c) => [c.id, c.color]), who = await h.enter(true, undefined, ME);
  // Somebody else does not mend it.
  const eve = await h.enter(true, "eve@outlook.example");
  await expect(h.engine.addCalendar({ email: ME, microsoft: { user: eve.user, refresh: eve.refresh } })).rejects.toThrow(OTHER_ACCOUNT);
  expect(await h.engine.addCalendar({ email: ME, microsoft: { user: who.user, refresh: who.refresh } })).toMatchObject({ of: h.of, names: ["Calendar"] });
  await until(() => h.titles().join() === "Later,Mine");
  expect(h.engine.calendars().list.map((c) => [c.id, c.color])).toEqual(looks);
  expect(h.engine.calendars().list[0].error).toBeUndefined();
  expect(h.shelves().sources()).toHaveLength(1);
  expect(JSON.parse((await h.secrets.get(ME))!).refresh).toBe(who.refresh);
  await h.mailWorks();
});

test("a look that was begun with the old permission does not spoil the new one", async () => {
  const h = await home();
  h.ms.put({ subject: "Mine", start: h.soon });
  await h.add();
  let go!: () => void;
  h.ms.faults = [{ at: LIST, times: 1, status: 403, code: "ErrorAccessDenied", wait: new Promise<void>((r) => (go = r)) }];
  const n = h.ms.calls.length;
  h.engine.wake({ lost: true });
  await until(() => h.ms.did(LIST, n).length);
  h.ms.put({ subject: "Later", start: h.soon });
  const who = await h.enter(true, undefined, ME);
  await h.engine.addCalendar({ email: ME, microsoft: { user: who.user, refresh: who.refresh } });
  go();
  await until(() => h.titles().join() === "Later,Mine");
  expect(h.engine.calendars().list[0].error).toBeUndefined();
});

test("signing in to the mail again, without the calendar, brings the mail back and takes no event away", async () => {
  const h = await home();
  h.ms.put({ subject: "Mine", start: h.soon });
  await h.add();
  const who = await h.enter();
  await h.engine.addAccount({ email: who.email, name: who.name, password: who.refresh, microsoft: { user: who.user, personal: who.personal } });
  h.ms.calendar.clear();
  h.engine.wake({ lost: true });
  await until(() => h.engine.calendars().list[0]?.error === CALENDAR_ASKS);
  expect(h.titles()).toEqual(["Mine"]);
  await h.mailWorks();
});

test("when the whole sign-in ran out, allowing the calendar brings the mail back as well", async () => {
  const h = await home();
  await h.add();
  h.ms.lasting.clear(); h.ms.allowed.clear(); h.ms.mail.clear(); h.ms.calendar.clear();
  (h.engine as any).tokens.forget(ME);
  h.box.drop();
  await until(async () => (await h.engine.state()).accounts[0].error === SIGN_IN_AGAIN);
  h.engine.wake({ lost: true });
  await until(() => h.engine.calendars().list[0].error === CALENDAR_ASKS);
  const who = await h.enter(true, undefined, ME);
  await h.engine.addCalendar({ email: ME, microsoft: { user: who.user, refresh: who.refresh } });
  await until(async () => !h.engine.calendars().list[0].error && (await h.engine.state()).accounts[0].status === "ok");
  await h.mailWorks();
});

test("a permission found to be gone while writing shows at the calendar at once", async () => {
  for (const write of [
    (h: Home) => h.engine.createEvent(wish(h)),
    (h: Home) => h.engine.respond(answer(h.one("Meeting"), "accepted")),
    (h: Home) => h.engine.changeEvent({ ...key(h.one("Mine")), remove: true }),
    (h: Home) => h.engine.makeCalendar({ of: h.of, name: "Sport" }),
  ]) {
    const h = await home();
    h.ms.put({ subject: "Mine", start: h.soon });
    h.ms.invite({ subject: "Meeting", start: h.soon });
    await h.add();
    h.ms.allowed.clear(); h.ms.calendar.clear();
    await expect(write(h)).rejects.toThrow(CALENDAR_ASKS);
    await until(() => h.engine.calendars().list[0].error === CALENDAR_ASKS, 1500);
    expect(h.titles()).toEqual(["Meeting", "Mine"]);
  }
});

/** A calendar server that opens with one password only, and remembers what it was shown. */
function old(password: string) {
  const seen: string[] = [], server = Bun.serve({ port: 0, tls: { cert: ca, key: tls }, async fetch(r) {
    seen.push(Buffer.from((r.headers.get("authorization") ?? "").replace("Basic ", ""), "base64").toString());
    if (seen.at(-1) !== `${ME}:${password}`) return new Response("", { status: 401 });
    const body = await r.text(), wrap = (href: string, prop: string) => new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:href>${href}</d:href><d:propstat><d:prop>${prop}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`, { status: 207 });
    if (/current-user-principal|calendar-home-set/.test(body)) return wrap(new URL(r.url).pathname, `<d:current-user-principal><d:href>/me/</d:href></d:current-user-principal><c:calendar-home-set><d:href>/home/</d:href></c:calendar-home-set>`);
    if (/calendar-query/.test(body)) return new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"/>`, { status: 207 });
    return wrap("/cal/one/", `<d:displayname>One</d:displayname><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>`);
  } });
  closing.push(() => server.stop(true));
  return { seen, url: `https://localhost:${server.port}/` };
}

test("a mailbox that turns to Microsoft shows its new sign-in to no old calendar server, which goes on with the old password", async () => {
  const { ms } = await town(), mail = await new FakeMail(ME, "pw").start(), dav = old("pw"), secrets = memory(), store = new Store(join(mkdtempSync(join(temporary, "turned-")), "mail.sqlite"));
  closing.push(() => mail.drop());
  const engine = new Engine(store, secrets, () => {}, { ca, outbox: temporary, microsoft: ms.place, dav: () => dav.url });
  closing.push(() => engine.close(200));
  await engine.addAccount({ email: ME, name: "Mia", password: "pw", imap: { host: "localhost", port: mail.imapPort }, smtp: { host: "localhost", port: mail.smtpPort } });
  const { of } = await engine.addCalendar({ email: ME }), at = () => engine.calendars().list[0].at ?? 0;
  await until(() => at());
  // Asked for all the time, also in the middle of the change.
  const shelves = (engine as any).shelves, asking = setInterval(() => shelves.check(true), 1);
  const who = await signIn({ place: ms.place, open: (u) => void ms.browse(u), signal: new AbortController().signal, calendar: true });
  await engine.addAccount({ email: ME, name: "Mia", password: who.refresh, microsoft: { user: who.user, personal: true } });
  await Bun.sleep(100);
  clearInterval(asking);
  const n = dav.seen.length, since = Date.now();
  for (const o of shelves.owners()) (engine as any).agenda.wake(o);
  await until(() => dav.seen.length > n && at() >= since);
  expect(new Set(dav.seen)).toEqual(new Set([`${ME}:pw`]));
  expect(engine.calendars().list).toMatchObject([{ of, name: "One" }]);
  expect(engine.calendars().list[0].error).toBeUndefined();
  // The new ones can be added beside them, and all go with the mailbox.
  expect(engine.calendars().offers).toMatchObject([{ email: ME, microsoft: true }]);
  await engine.addCalendar({ email: ME });
  expect(engine.calendars().list.map((c) => c.name)).toEqual(["One", "Calendar"]);
  await engine.removeAccount({ email: ME });
  expect([shelves.sources(), await secrets.get(ME), await secrets.get(`calendar:${of}`)]).toEqual([[], null, null]);
});

test("a mailbox that turns from Microsoft to a password never shows that password", async () => {
  const h = await home();
  h.ms.put({ subject: "Mine", start: h.soon });
  await h.add();
  for (const password of ["hunter2secret", "12345678"]) {
    const other = await new FakeMail(ME, password).start(), n = h.ms.asked.length;
    closing.push(() => other.drop());
    await h.engine.addAccount({ email: ME, name: "Mia", password, imap: { host: "localhost", port: other.imapPort }, smtp: { host: "localhost", port: other.smtpPort } });
    await h.restart();
    const e = await h.look().catch((x) => x);
    expect(e).toMatchObject({ kind: "refused", message: NO_CALENDARS });
    expect(h.engine.calendars().list[0].error).toBe(NO_CALENDARS);
    expect(h.titles()).toEqual(["Mine"]);
    expect(h.ms.asked.length).toBe(n);
    // Whoever asks for a token all the same hears nothing of it either.
    for (const what of ["mail", "calendar"] as const) expect(await new Tokens(h.ms.place, h.secrets).get(ME, what).catch((x) => x.message)).toBe(what === "mail" ? SIGN_IN_AGAIN : CALENDAR_ASKS);
    expect(JSON.stringify([h.said, h.engine.calendars(), h.store.db.query("SELECT * FROM settings").all()])).not.toContain(password);
  }
});

test("an invitation in a calendar of somebody else is not the person's to answer", async () => {
  const h = await home(), jo = { name: "Jo", address: "jo@example.org" };
  h.ms.shelves.push({ id: "jo", name: "Jo", hexColor: "", canEdit: true, isDefaultCalendar: false, owner: jo });
  h.ms.invite({ subject: "Theirs", start: h.soon, calendar: "jo", organizer: { name: "Ann", address: "ann@example.org" }, attendees: [{ emailAddress: jo }] });
  await h.add();
  expect(h.one("Theirs").may).toBe(false);
  expect(h.engine.waiting()).toEqual([]);
  await expect(h.engine.respond(answer(h.one("Theirs"), "accepted"))).rejects.toThrow();
  expect(h.ms.did(ANSWER)).toEqual([]);
});

test("without its mailbox the calendar is gone, also when it was just being read", async () => {
  const h = await home();
  h.ms.put({ subject: "Mine", start: h.soon });
  await h.add();
  let go!: () => void;
  h.ms.put({ subject: "Later", start: h.soon });
  h.ms.faults.push({ at: VIEW, times: 1, wait: new Promise<void>((r) => (go = r)) });
  const n = h.ms.calls.length, reading = h.look().catch(() => {});
  await until(() => h.ms.did(VIEW, n).length);
  await h.engine.removeAccount({ email: ME });
  go();
  await reading;
  await Bun.sleep(20);
  expect([h.engine.calendars().list, h.shelves().sources(), h.store.db.query("SELECT * FROM events").all()]).toEqual([[], [], []]);
  expect(await h.secrets.get(ME)).toBeNull();
});

test("a mailbox taken out while its permission is being renewed leaves no calendar behind", async () => {
  // Every moment of it, for one of them is the wrong one.
  for (let wait = 0; wait <= 60; wait += 10) {
    const h = await home();
    await h.add();
    const get = h.secrets.get, set = h.secrets.set, gone = h.secrets.delete, who = await h.enter(true, undefined, ME);
    let hit!: () => void;
    const at = new Promise<void>((r) => (hit = r));
    h.secrets.set = async (n, v) => { hit(); await Bun.sleep(20); return set(n, v); };
    h.secrets.delete = async (n) => { await Bun.sleep(30); return gone(n); };
    const going = h.engine.addCalendar({ email: ME, microsoft: { user: who.user, refresh: who.refresh } }).catch(() => {});
    await at;
    await Bun.sleep(wait);
    await h.engine.removeAccount({ email: ME });
    await going;
    expect([wait, h.shelves().sources(), await get(ME)]).toEqual([wait, [], null]);
  }
}, 20000);

// ---- reading

test("long lists come in many pages, and a series in all its days", async () => {
  const h = await home();
  h.ms.page = 2;
  for (let i = 1; i <= 4; i++) h.ms.shelves.push({ id: `c${i}`, name: `C${i}`, hexColor: "", canEdit: true, isDefaultCalendar: false });
  for (let i = 0; i < 7; i++) h.ms.put({ subject: `E${i}`, start: h.soon + i * HOUR });
  h.ms.put({ subject: "Daily", start: h.soon, daily: 5, calendar: "c4" });
  await h.add();
  expect(h.engine.calendars().list.map((c) => c.name)).toEqual(["Calendar", "C1", "C2", "C3", "C4"]);
  expect(h.titles()).toEqual([...Array(5).fill("Daily"), "E0", "E1", "E2", "E3", "E4", "E5", "E6"]);
});

test("only what changed is read again, and nothing slips in between", async () => {
  const h = await home();
  h.ms.shelves.push({ id: "other", name: "Other", hexColor: "", canEdit: true, isDefaultCalendar: false });
  const e = h.ms.put({ subject: "One", start: h.soon });
  // Something happens there right after the events were told.
  h.ms.faults.push({ at: /main=\/calendarView$/, times: 1, then: () => h.ms.put({ subject: "Between", start: h.soon + HOUR }) });
  await h.add();
  expect(h.titles()).toEqual(["One"]);
  await h.look();
  expect(h.titles()).toEqual(["Between", "One"]);
  let n = h.ms.calls.length;
  await h.look();
  expect(h.ms.did(VIEW, n)).toEqual([]);
  expect(h.ms.did(DELTA, n).length).toBeGreaterThanOrEqual(2);
  n = h.ms.calls.length;
  h.ms.alter(e.id, { subject: "Two" });
  await h.look();
  expect(new Set(h.ms.did(VIEW, n).map((c) => c.path.split("/")[3]))).toEqual(new Set([h.ms.shelves[0].id]));
  expect(h.titles()).toEqual(["Between", "Two"]);
  h.ms.drop(e.id);
  await h.look();
  expect(h.titles()).toEqual(["Between"]);
  // The very last one may go as well: that is said by the changes, not guessed.
  h.ms.drop([...h.ms.events.keys()][0]);
  await h.look();
  expect(h.titles()).toEqual([]);
});

test("an event that goes away while a long list is read takes no other one with it", async () => {
  const h = await home();
  h.ms.page = 2;
  const ids = ["A", "B", "C", "D", "E", "F", "G"].map((subject) => h.ms.put({ subject, start: h.soon }).id);
  await h.add();
  h.ms.alter(ids[4], {});
  h.ms.faults = [{ at: VIEW, times: 1, then: () => h.ms.drop(ids[0]) }];
  await h.look();
  expect([h.titles(), h.engine.calendar({ ...h.range, quiet: true }).sure]).toEqual([["B", "C", "D", "E", "F", "G"], true]);
  // Where it never stands still, what is missing stays until a look that can be trusted, and nobody says that this is all.
  h.ms.alter(ids[4], {});
  h.ms.faults = [{ at: VIEW, then: () => { const first = [...h.ms.events.keys()][0]; h.ms.drop(first); h.ms.put({ subject: "New", start: h.soon }); } }];
  const n = h.ms.calls.length;
  await h.look();
  expect(h.ms.did(VIEW, n).length).toBeLessThan(20);
  expect(["B", "C", "D", "E", "F", "G"].filter((x) => !h.titles().includes(x))).toEqual([]);
  expect(h.engine.calendar({ ...h.range, quiet: true }).sure).toBe(false);
  h.ms.faults = [];
  await h.look();
  expect(h.titles()).toEqual([...h.ms.events.values()].map((e) => e.subject).sort());
  expect(h.engine.calendar({ ...h.range, quiet: true }).sure).toBe(true);
});

for (const old of [{ status: 410, code: "SyncStateNotFound" }, { status: 400, code: "SyncStateInvalid" }, { status: 400, code: "ResyncRequired" }]) test(`changes are followed anew when the old link is worth nothing (${old.status} ${old.code})`, async () => {
  const h = await home();
  h.ms.old = old;
  h.ms.put({ subject: "One", start: h.soon });
  await h.add();
  h.ms.forgetLinks();
  h.ms.put({ subject: "Two", start: h.soon });
  await h.look();
  expect(h.titles()).toEqual(["One", "Two"]);
  const n = h.ms.calls.length;
  await h.look();
  expect(h.ms.did(VIEW, n)).toEqual([]);
  h.ms.put({ subject: "Three", start: h.soon });
  await h.look();
  expect(h.titles()).toEqual(["One", "Three", "Two"]);
});

test("whoever opens the calendar sees what is there now", async () => {
  const h = await home(), e = h.ms.put({ subject: "One", start: h.soon });
  await h.add();
  h.ms.alter(e.id, { subject: "Two" });
  const n = h.ms.calls.length, shown = () => h.engine.calendar(h.range).events[0].title;
  expect(shown()).toBe("One");
  await Bun.sleep(50);
  expect(h.ms.calls.length).toBe(n);
  setSystemTime(new Date(Date.now() + 16_000));
  await until(() => shown() === "Two");
  await Bun.sleep(50);
  expect(h.ms.did(LIST, n)).toHaveLength(1);
});

test("what fails or makes no sense takes nothing away", async () => {
  const h = await home();
  h.ms.page = 2;
  h.ms.shelves.push({ id: "other", name: "Other", hexColor: "", canEdit: true, isDefaultCalendar: false });
  h.ms.put({ subject: "O", start: h.soon, calendar: "other" });
  for (const x of ["A", "B", "C", "D", "E"]) h.ms.put({ subject: x, start: h.soon });
  await h.add();
  const all = ["A", "B", "C", "D", "E", "O"], names = h.engine.calendars().list.map((c) => c.name);
  expect(h.titles()).toEqual(all);
  const second = (f: (said: any) => unknown) => (said: any, q: URLSearchParams) => (q.has("$skiptoken") ? f(said) : said);
  const senseless: [string, (said: any) => unknown][] = [["html", () => "<html>Sign in</html>"], ["nothing", () => null], ["empty", () => ({})], ["no list", () => ({ value: null })], ["words", () => ({ value: "none" })], ["a list", () => []], ["an error", () => ({ error: { code: "X" } })]];
  const broken = [
    ...[LIST, DELTA, VIEW].flatMap((at) => [{ at, status: 500 }, { at, status: 403 }, { at, status: 404 }, { at, lost: "after" as const }, ...senseless.map(([name, twist]) => ({ name, at, twist }))]),
    ...senseless.map(([name, twist]) => ({ name: `${name}, second page`, at: VIEW, twist: second(twist) })),
    { at: LIST, name: "no calendars", twist: () => ({ value: [] }) },
    { at: LIST, name: "calendars without names or numbers", twist: () => ({ value: [{}, null, 3] }) },
  ];
  for (const f of broken) {
    const what = `${f.at} ${JSON.stringify(f)}`;
    h.ms.alter([...h.ms.events.keys()][1], {});
    h.ms.faults = [f];
    await h.look().catch(() => {});
    expect([what, h.titles()]).toEqual([what, all]);
    expect([what, h.engine.calendars().list.map((c) => c.name)]).toEqual([what, names]);
  }
  // Afterwards it goes on, with what happened meanwhile.
  h.ms.faults = [];
  h.ms.alter([...h.ms.events.keys()][1], { subject: "A2" });
  await h.look();
  expect(h.titles()).toEqual(["A2", "B", "C", "D", "E", "O"]);
  expect(h.engine.calendars().list.every((c) => !c.error)).toBe(true);
}, 20000);

test("one event that makes no sense takes neither itself nor the others away", async () => {
  const h = await home(), e = h.ms.put({ subject: "Odd", start: h.soon });
  h.ms.put({ subject: "Good", start: h.soon });
  await h.add();
  for (const odd of [{ start: null }, { start: { dateTime: "soon", timeZone: "UTC" } }, { end: undefined }]) {
    h.ms.alter(e.id, { odd });
    await h.look().catch(() => {});
    expect(h.titles()).toEqual(["Good", "Odd"]);
  }
  h.ms.alter(e.id, { odd: undefined, subject: "Even" });
  await h.look();
  expect(h.titles()).toEqual(["Even", "Good"]);
});

test("a calendar that is gone there is gone here, and one that cannot be read stays as it was", async () => {
  const h = await home();
  for (const id of ["other", "third"]) { h.ms.shelves.push({ id, name: id, hexColor: "", canEdit: true, isDefaultCalendar: false }); h.ms.put({ subject: id, start: h.soon, calendar: id }); }
  await h.add();
  h.ms.shelves.splice(2, 1);
  await h.look();
  expect([h.titles(), h.engine.calendars().list.map((c) => c.name)]).toEqual([["other"], ["Calendar", "other"]]);
});

test("the token goes to no other house, whatever a link says", async () => {
  const h = await home(), stolen: string[] = [], thief = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (r) => { stolen.push(`${r.url} ${r.headers.get("authorization")}`); return Response.json({ value: [], "@odata.deltaLink": "x" }); } });
  closing.push(() => thief.stop(true));
  const e = h.ms.put({ subject: "Mine", start: h.soon });
  await h.add();
  for (const link of [`http://127.0.0.1:${thief.port}/me/calendars`, `${h.ms.place.graph}@127.0.0.1:${thief.port}/x`, `//127.0.0.1:${thief.port}/x`, `\\\\127.0.0.1:${thief.port}/x`]) for (const [at, name] of [[LIST, "nextLink"], [VIEW, "nextLink"], [DELTA, "nextLink"], [DELTA, "deltaLink"]] as const) {
    h.ms.alter(e.id, {});
    h.ms.faults = [{ at, times: 1, twist: (said) => ({ value: said.value, [`@odata.${name}`]: link }) }];
    // A link of changes is followed the next time.
    for (let i = 0; i < 2; i++) await h.look().catch(() => {});
    expect([link, h.titles()]).toEqual([link, ["Mine"]]);
  }
  expect(stolen).toEqual([]);
});

for (const [what, spoil] of [
  ["leads elsewhere", (h: Home) => { h.ms.faults = [{ at: DELTA, times: 1, twist: (said) => ({ ...said, "@odata.deltaLink": "https://graph.example/me/x" }) }]; }],
  ["is no address", (h: Home) => { h.ms.faults = [{ at: DELTA, times: 1, twist: (said) => ({ ...said, "@odata.deltaLink": "https://" }) }]; }],
  ["is refused for another reason", (h: Home) => { h.ms.old = { status: 400, code: "ErrorInvalidRequest" }; h.ms.forgetLinks(); }],
] as const) test(`a link of changes that ${what} does not stop the calendar for good`, async () => {
  const h = await home(), e = h.ms.put({ subject: "One", start: h.soon });
  await h.add();
  spoil(h);
  await h.look().catch(() => {});
  h.ms.alter(e.id, { subject: "Two" });
  for (let i = 0; i < 2; i++) await h.look().catch(() => {});
  expect(h.titles()).toEqual(["Two"]);
});

test("years ahead are read in pieces, and each event is there once", async () => {
  const h = await home(), far = h.soon + 2700 * DAY;
  h.ms.put({ subject: "Near", start: h.soon });
  h.ms.put({ subject: "Far", start: far });
  h.ms.put({ subject: "Always", start: h.soon, end: far + DAY });
  await h.add();
  const at = { from: far - DAY, to: far + 6 * DAY }, shown = () => h.engine.calendar(at).events.map((e) => e.title).sort();
  shown();
  await until(() => shown().includes("Far"));
  expect(shown()).toEqual(["Always", "Far"]);
  expect(h.titles()).toEqual(["Always", "Near"]);
  expect(h.store.db.query("SELECT id FROM events").all()).toHaveLength(3);
  const views = h.ms.did(VIEW).map((c) => ["startDateTime", "endDateTime"].map((k) => c.query.get(k)!));
  expect(views.every(([from, to]) => /Z$/.test(from) && /Z$/.test(to) && Date.parse(to) - Date.parse(from) <= 1825 * DAY)).toBe(true);
  // What changes there is seen as well.
  h.ms.put({ subject: "Far too", start: far });
  await until(() => !h.busy());
  await h.shelves().refresh(h.of, at);
  expect(shown()).toEqual(["Always", "Far", "Far too"]);
});

test("a token called back before its time is replaced, and a server that wants to be left alone is", async () => {
  const h = await home();
  h.ms.put({ subject: "Mine", start: h.soon });
  await h.add();
  const n = h.sent().length;
  h.ms.calendar.clear();
  h.ms.put({ subject: "Later", start: h.soon });
  await h.look();
  expect(h.titles()).toEqual(["Later", "Mine"]);
  expect(h.sent().length).toBe(n + 1);
  for (const status of [429, 503]) {
    h.ms.faults = [{ at: /./, status, headers: { "retry-after": "120" } }];
    await expect(h.look()).rejects.toMatchObject({ kind: "network" });
  }
  // Asked by itself, it rests.
  h.engine.wake({ lost: true });
  await until(() => !h.busy() && h.engine.calendars().list[0].error);
  await Bun.sleep(20);
  const m = h.ms.calls.length;
  // Only the calendars: cutting the mail off again while it connects makes it wait longer each time.
  for (let i = 0; i < 5; i++) { h.shelves().check(true); await Bun.sleep(10); }
  expect(h.ms.calls.length).toBe(m);
  expect(h.titles()).toEqual(["Later", "Mine"]);
  await h.mailWorks();
});

// ---- whole days, and the clock

const REACH: [string, ("utc" | "own")[]][] = [["UTC", ["utc", "own"]], ["Asia/Shanghai", ["utc", "own"]], ["Pacific/Auckland", ["utc", "own"]], ["Europe/Berlin", ["utc", "own"]], ["America/Los_Angeles", ["utc", "own"]], ["Pacific/Honolulu", ["utc", "own"]], ["Pacific/Kiritimati", ["utc"]], ["Pacific/Pago_Pago", ["utc"]]];
for (const [zone, ways] of REACH) test(`whole days are the same days in ${zone}`, async () => {
  const h = await home({ zone }), day = new Date(h.soon + DAY).toISOString().slice(0, 10), next = new Date(h.soon + 2 * DAY).toISOString().slice(0, 10), after = new Date(h.soon + 3 * DAY).toISOString().slice(0, 10);
  await h.add();
  for (const way of ways) {
    h.ms.midnight = way;
    await h.engine.createEvent(wish(h, { title: way, when: { day, until: next } }));
    expect(there(h, way)).toMatchObject([{ days: [day, next] }]);
    h.ms.put({ subject: `other ${way}`, days: [day, after], zone });
    await h.look();
    expect(h.one(way).when).toEqual({ day, until: next });
    expect(h.one(`other ${way}`).when).toEqual({ day, until: after });
    // One day later, and an hour of a day instead of all of it.
    await h.engine.changeEvent({ ...key(h.one(way)), edit: edit(h.one(way), { when: { day: next, until: after } }) });
    expect(there(h, way)).toMatchObject([{ days: [next, after] }]);
    await h.look();
    expect(h.one(way).when).toEqual({ day: next, until: after });
    await h.engine.changeEvent({ ...key(h.one(way)), edit: edit(h.one(way), { when: { start: h.soon, end: h.soon + HOUR } }) });
    expect(there(h, way)).toMatchObject([{ start: h.soon, end: h.soon + HOUR }]);
    expect(there(h, way)[0].days).toBeUndefined();
    await h.look();
    expect(h.one(way).when).toEqual({ start: h.soon, end: h.soon + HOUR });
    await h.engine.changeEvent({ ...key(h.one(way)), edit: edit(h.one(way), { when: { day, until: next } }) });
    expect(there(h, way)).toMatchObject([{ days: [day, next] }]);
    await h.look();
    expect(h.one(way).when).toEqual({ day, until: next });
  }
});

test("hours stay the same moments when the clock changes", async () => {
  const h = await home({ zone: "Europe/Berlin" }), year = new Date().getUTCFullYear() + 1;
  const sunday = (month: number) => { const d = new Date(Date.UTC(year, month + 1, 0)); return d.getTime() - d.getUTCDay() * DAY; };
  await h.add();
  for (const at of [sunday(2), sunday(9)]) for (const half of [-1, 0, 1, 2, 3, 4]) {
    const when = { start: at + half * HOUR / 2, end: at + half * HOUR / 2 + HOUR }, title = `${at} ${half}`;
    await h.engine.createEvent(wish(h, { title, when }));
    expect(there(h, title)).toMatchObject([when]);
    const e = () => h.engine.calendar({ from: at - DAY, to: at + 2 * DAY, quiet: true }).events.find((x) => x.title === title)!;
    expect(e().when).toEqual(when);
    const later = { start: when.start + HOUR / 2, end: when.end + HOUR };
    await h.engine.changeEvent({ ...key(e()), edit: edit(e(), { when: later }) });
    expect(there(h, title)).toMatchObject([later]);
    expect(e().when).toEqual(later);
  }
});

// ---- making events

test("a new event is there at once and only once, and those invited hear of it once", async () => {
  const h = await home();
  await h.add();
  const made = wish(h, { where: "Room 2", people: [{ name: "Jo", email: "jo@example.org" }] });
  await Promise.all([h.engine.createEvent(made), h.engine.createEvent(made)]);
  expect(h.titles()).toEqual(["Lunch"]);
  expect(there(h, "Lunch")).toMatchObject([{ start: h.soon, end: h.soon + HOUR, where: "Room 2" }]);
  expect(h.ms.told).toEqual([{ what: "invited", subject: "Lunch", to: ["jo@example.org"] }]);
  expect(h.said.filter((x) => x.event === "created")).toMatchObject([{ ok: true }]);
  await h.look();
  expect(h.titles()).toEqual(["Lunch"]);
  expect(h.one("Lunch")).toMatchObject({ where: "Room 2", people: 1, answer: "own" });
  // The very same again, after a while, is one the person wants twice.
  await Bun.sleep(1100);
  await h.engine.createEvent(made);
  expect(there(h, "Lunch")).toHaveLength(2);
});

for (const repeat of ["same", "conflict"] as const) for (const [what, fault] of Object.entries({ "the line broke before it": { lost: "before" }, "the line broke after it": { lost: "after" }, "it gave up although it was done": { lost: "after", status: 504 }, "it broke although it was done": { lost: "after", status: 500 }, "it was busy": { status: 503 } } as const)) for (const again of ["at once", "after a new start", "after another look"]) test(`an event is made once when ${what}, tried again ${again} (${repeat})`, async () => {
  const h = await home();
  await h.add();
  h.ms.repeat = repeat;
  // One of somebody else that only looks the same is not taken for it.
  h.ms.put({ subject: "Lunch", start: h.soon, transactionId: "somebody-else" });
  h.ms.faults = [{ at: MAKE, times: 1, ...fault }];
  const made = wish(h, { people: [{ name: "Jo", email: "jo@example.org" }] });
  await expect(h.engine.createEvent(made)).rejects.toThrow();
  if (again === "after a new start") await h.restart();
  if (again === "after another look") await h.look();
  await h.engine.createEvent(made);
  expect(there(h, "Lunch")).toHaveLength(2);
  expect(h.ms.told).toHaveLength(1);
  await h.look();
  expect(h.titles().filter((x) => x === "Lunch")).toHaveLength(2);
});

test("after a try without an answer it is looked for first", async () => {
  const h = await home();
  await h.add();
  h.ms.faults = [{ at: MAKE, times: 1, lost: "after" }];
  await expect(h.engine.createEvent(wish(h))).rejects.toThrow();
  const n = h.ms.calls.length;
  await h.engine.createEvent(wish(h));
  expect(h.ms.did(VIEW, n).length).toBeGreaterThan(0);
  expect(h.ms.did(MAKE, n)).toEqual([]);
  // Broken off three times, also while it is looked for.
  const more = wish(h, { title: "Tea" });
  h.ms.faults = [{ at: MAKE, times: 1, lost: "after" }, { at: VIEW, times: 1, lost: "after" }];
  for (let i = 0; i < 4 && !(await h.engine.createEvent(more).then(() => true, () => false)); i++);
  expect(there(h, "Tea")).toHaveLength(1);
  await h.look();
  expect(h.titles()).toEqual(["Lunch", "Tea"]);
});

for (const repeat of ["same", "conflict"] as const) for (const [what, then] of Object.entries({
  "moved and renamed here": async (h: Home) => { await h.engine.changeEvent({ ...key(h.one("Lunch")), edit: edit(h.one("Lunch"), { title: "Lunch with Ann", when: { start: h.soon + 3 * HOUR, end: h.soon + 4 * HOUR } }) }); },
  "moved to another place here": async (h: Home) => { await h.engine.changeEvent({ ...key(h.one("Lunch")), edit: edit(h.one("Lunch"), { where: "Garden" }) }); },
  "moved far away there": async (h: Home) => { h.ms.alter(there(h, "Lunch")[0].id, { start: h.soon + 5 * DAY, end: h.soon + 5 * DAY + HOUR }); },
  "deleted here": async (h: Home) => { await h.engine.changeEvent({ ...key(h.one("Lunch")), remove: true }); },
  "deleted there": async (h: Home) => { h.ms.drop(there(h, "Lunch")[0].id); await h.look(); },
})) test(`an event whose answer got lost, seen since and then ${what}, can be made again (${repeat})`, async () => {
  const h = await home();
  await h.add();
  h.ms.repeat = repeat;
  h.ms.faults = [{ at: MAKE, times: 1, lost: "after" }];
  await expect(h.engine.createEvent(wish(h))).rejects.toThrow();
  await h.look();
  await then(h);
  const n = h.ms.events.size;
  await h.engine.createEvent(wish(h));
  expect(h.ms.events.size).toBe(n + 1);
  expect(there(h, "Lunch").filter((e) => e.start === h.soon && !e.where)).toHaveLength(1);
  expect(h.titles().filter((x) => x === "Lunch").length).toBeGreaterThan(0);
});

test("mailo ending right after the event was made does not make a second one", async () => {
  const h = await home();
  await h.add();
  // It ends just before the event is written down here.
  (h.engine as any).agenda.put = () => { throw new Error("ended"); };
  await expect(h.engine.createEvent(wish(h))).rejects.toThrow("ended");
  await h.restart();
  await h.engine.createEvent(wish(h));
  expect(there(h, "Lunch")).toHaveLength(1);
  expect(h.titles()).toEqual(["Lunch"]);
});

test("an event that did not get there is offered again, and made once from two windows", async () => {
  const h = await home();
  await h.add();
  h.ms.faults = [{ at: MAKE, times: 1, lost: "after" }];
  const e = await h.engine.createEvent(wish(h)).catch((x) => x);
  h.engine.notMade(wish(h), e.message);
  const undone = h.engine.calendars().undone[0].id;
  await Promise.allSettled([1, 2].map(() => h.engine.createEvent({ ...wish(h), undone })));
  expect(h.engine.calendars().undone).toEqual([]);
  expect(there(h, "Lunch")).toHaveLength(1);
});

test("what was refused was not made, and a calendar to look at takes nothing", async () => {
  const h = await home();
  h.ms.shelves.push({ id: "shared", name: "Shared", hexColor: "", canEdit: false, isDefaultCalendar: false });
  await h.add();
  await expect(h.engine.createEvent(wish(h, { calendar: "shared" }))).rejects.toThrow("Nothing can be put");
  h.ms.faults = [{ at: MAKE, times: 1, status: 400, code: "ErrorInvalidRequest", message: "Not like this" }];
  await expect(h.engine.createEvent(wish(h))).rejects.toMatchObject({ kind: "refused", message: expect.stringContaining("Not like this") });
  expect(h.titles()).toEqual([]);
  await h.engine.createEvent(wish(h));
  expect(there(h, "Lunch")).toHaveLength(1);
});

// ---- changing them

const kept: Partial<GraphEvent> = { subject: "Lunch", where: "Park", body: "Bring the papers", showAs: "tentative", attendees: [{ type: "optional", status: { response: "accepted" }, emailAddress: { name: "Jo", address: "jo@example.org" } }] };
test("an edit changes what was edited and nothing else, and those invited hear of it once", async () => {
  const h = await home(), e = h.ms.put({ ...kept, start: h.soon });
  await h.add();
  const n = h.ms.calls.length, tag = `W/"tag-${e.tag}"`;
  await h.engine.changeEvent({ ...key(h.one("Lunch")), edit: { title: "Coffee, later", where: "", when: { start: h.soon + HOUR, end: h.soon + 3 * HOUR } } });
  expect(h.one("Coffee, later")).toMatchObject({ where: "", when: { start: h.soon + HOUR, end: h.soon + 3 * HOUR } });
  expect(h.ms.events.get(e.id)).toMatchObject({ body: kept.body, attendees: kept.attendees, showAs: "tentative", subject: "Coffee, later", where: "", start: h.soon + HOUR, end: h.soon + 3 * HOUR });
  const [w, ...more] = h.ms.did(WRITE, n);
  expect(more).toEqual([]);
  expect(w.headers["if-match"]).toBe(tag);
  expect(Object.keys(w.body).filter((k) => !["subject", "start", "end", "isAllDay", "location"].includes(k))).toEqual([]);
  expect(h.ms.told).toMatchObject([{ what: "updated" }]);
  await h.look();
  expect(h.titles()).toEqual(["Coffee, later"]);
  // Only the title: the rest is not said again.
  await h.engine.changeEvent({ ...key(h.one("Coffee, later")), edit: edit(h.one("Coffee, later"), { title: "Tea" }) });
  expect(Object.keys(h.ms.did(WRITE, n)[1].body)).toEqual(["subject"]);
});

test("a place or a title that is written oddly stays as it is when something else is edited", async () => {
  for (const [odd, o] of [
    [{ where: "Room 1  (2nd floor)" }, { title: "Tea" }], [{ where: " Main St 5\r\nBerlin " }, { title: "Tea" }], [{ where: `${"x".repeat(299)} and the way to it` }, { title: "Tea" }],
    [{ subject: `${"x".repeat(299)} and the rest` }, { where: "Garden" }], [{ subject: " Two  words" }, { where: "Garden" }],
  ] as [Partial<GraphEvent>, Partial<EventEdit>][]) {
    const h = await home(), e = h.ms.put({ ...kept, ...odd, start: h.soon });
    await h.add();
    await h.engine.changeEvent({ ...key(h.events()[0]), edit: edit(h.events()[0]) });
    expect([h.ms.told, h.ms.did(WRITE)]).toEqual([[], []]);
    await h.engine.changeEvent({ ...key(h.events()[0]), edit: edit(h.events()[0], o) });
    expect(h.ms.did(WRITE).map((c) => c.body)).toEqual([o.title ? { subject: o.title } : { location: { displayName: o.where } }]);
    expect(h.ms.events.get(e.id)).toMatchObject(odd);
  }
});

test("an event is deleted once, and called off once", async () => {
  const h = await home(), e = h.ms.put({ ...kept, start: h.soon });
  h.ms.put({ subject: "Other", start: h.soon });
  await h.add();
  const k = key(h.one("Lunch"));
  await Promise.allSettled([1, 2].map(() => h.engine.changeEvent({ ...k, remove: true })));
  expect([h.ms.events.has(e.id), h.titles()]).toEqual([false, ["Other"]]);
  await h.engine.changeEvent({ ...k, remove: true }).catch(() => {});
  expect(h.ms.told).toMatchObject([{ what: "cancelled" }]);
  await h.look();
  expect(h.titles()).toEqual(["Other"]);
});

test("one that was just made or changed here can be changed at once, and a look begun before does not take it back", async () => {
  const h = await home();
  await h.add();
  await h.engine.createEvent(wish(h));
  const first = h.one("Lunch");
  await h.look();
  // Opened before the calendar was read again, saved after.
  await h.engine.changeEvent({ ...key(first), edit: edit(first, { title: "Tea" }) });
  const second = h.one("Tea");
  await h.engine.changeEvent({ ...key(second), edit: edit(second, { where: "Garden" }) });
  expect(there(h, "Tea")).toMatchObject([{ where: "Garden" }]);
  let go!: () => void;
  h.ms.faults = [{ at: VIEW, times: 1, wait: new Promise<void>((r) => (go = r)) }];
  const n = h.ms.calls.length, reading = h.look();
  await until(() => h.ms.did(VIEW, n).length);
  await h.engine.changeEvent({ ...key(h.one("Tea")), edit: edit(h.one("Tea"), { title: "Cake" }) });
  go();
  await reading;
  expect(h.titles()).toEqual(["Cake"]);
  await h.look();
  expect(h.titles()).toEqual(["Cake"]);
});

for (const what of ["edit", "remove"] as const) test(`${what}: only the very event that was seen, however late somebody else was`, async () => {
  const h = await home(), e = h.ms.put({ subject: "Walk", where: "Park", start: h.soon });
  await h.add();
  const seen = h.one("Walk"), change = { ...key(seen), ...(what === "edit" ? { edit: edit(seen, { title: "Run" }) } : { remove: true as const }) };
  // Moved there, and not known here yet.
  h.ms.alter(e.id, { start: h.soon + HOUR, end: h.soon + 2 * HOUR });
  await expect(h.engine.changeEvent(change)).rejects.toThrow("has changed");
  expect(h.ms.did(WRITE)).toEqual([]);
  // Moved between the last look and the writing.
  h.ms.alter(e.id, { start: h.soon, end: h.soon + HOUR });
  await h.look();
  h.ms.faults = [{ at: /^GET \/me\/(calendars\/[^/]+\/)?events\/[^/]+$/, times: 1, then: () => h.ms.alter(e.id, { where: "Lake" }) }];
  await expect(h.engine.changeEvent({ ...change, revision: h.one("Walk").revision! })).rejects.toThrow("has changed");
  expect(h.ms.events.get(e.id)).toMatchObject({ subject: "Walk", where: "Lake" });
  // Gone there.
  await h.look();
  h.ms.drop(e.id);
  await expect(h.engine.changeEvent({ ...change, revision: h.one("Walk").revision! })).rejects.toThrow("has changed");
  await h.look();
  expect(h.titles()).toEqual([]);
});

test("a change whose answer got lost is not made twice, and shows as it is", async () => {
  for (const fault of [{ lost: "after" as const }, { lost: "after" as const, status: 504 }]) {
    const h = await home();
    h.ms.put({ ...kept, start: h.soon });
    await h.add();
    const change = { ...key(h.one("Lunch")), edit: edit(h.one("Lunch"), { title: "Tea" }) };
    h.ms.faults = [{ at: WRITE, times: 1, ...fault }];
    await h.engine.changeEvent(change).catch(() => {});
    await h.engine.changeEvent(change).catch(() => {});
    expect(h.ms.told).toMatchObject([{ what: "updated" }]);
    await h.look();
    expect(h.titles()).toEqual(["Tea"]);
    const gone = { ...key(h.one("Tea")), remove: true as const };
    h.ms.faults = [{ at: WRITE, times: 1, ...fault }];
    await h.engine.changeEvent(gone).catch(() => {});
    await h.engine.changeEvent(gone).catch(() => {});
    expect(h.ms.told.map((x) => x.what)).toEqual(["updated", "cancelled"]);
    await h.look();
    expect(h.titles()).toEqual([]);
  }
});

test("a change that never got there leaves the event as it was, and can be made again", async () => {
  const h = await home(), e = h.ms.put({ subject: "Lunch", start: h.soon });
  await h.add();
  for (const fault of [{ lost: "before" as const }, { status: 503 }, { status: 403 }]) {
    // Bun itself tries once more when a line breaks, so every one breaks.
    h.ms.faults = [{ at: WRITE, ...fault }];
    await expect(h.engine.changeEvent({ ...key(h.one("Lunch")), remove: true })).rejects.toThrow();
    h.ms.faults = [];
    expect([h.ms.events.has(e.id), h.titles()]).toEqual([true, ["Lunch"]]);
  }
  await h.engine.changeEvent({ ...key(h.one("Lunch")), remove: true });
  expect(h.ms.events.size).toBe(0);
});

test("a series, an invitation, one that was called off and a calendar to look at cannot be edited or deleted", async () => {
  const h = await home();
  h.ms.shelves.push({ id: "shared", name: "Shared", hexColor: "", canEdit: false, isDefaultCalendar: false });
  h.ms.put({ subject: "Daily", start: h.soon, daily: 2 });
  h.ms.invite({ subject: "Invited", start: h.soon });
  h.ms.put({ subject: "Off", start: h.soon, isCancelled: true });
  h.ms.put({ subject: "Shared", start: h.soon, calendar: "shared" });
  await h.add();
  expect(h.events()).toHaveLength(5);
  const mine = h.ms.put({ subject: "Mine", start: h.soon });
  await h.look();
  const { revision } = h.one("Mine");
  h.ms.drop(mine.id);
  for (const e of h.events().filter((x) => x.title !== "Mine")) {
    expect([e.title, e.revision]).toEqual([e.title, undefined]);
    for (const r of ["", revision!]) for (const x of [{ remove: true as const }, { edit: edit(e, { title: "No" }) }]) await expect(h.engine.changeEvent({ ...key(e), revision: r, ...x })).rejects.toThrow("has changed");
  }
  expect(h.ms.did(WRITE)).toEqual([]);
});

test("one that became a series or somebody else's meanwhile is not touched", async () => {
  const h = await home();
  for (const x of [{ daily: 3 }, { isOrganizer: false }, { isCancelled: true }] as Partial<GraphEvent>[]) {
    const e = h.ms.put({ subject: "Walk", start: h.soon });
    if (!h.of) await h.add(); else await h.look();
    const k = key(h.one("Walk"));
    h.ms.alter(e.id, x);
    await expect(h.engine.changeEvent({ ...k, remove: true })).rejects.toThrow("has changed");
    expect(h.ms.events.has(e.id)).toBe(true);
    h.ms.drop(e.id);
  }
  expect(h.ms.did(WRITE)).toEqual([]);
});

// ---- answering

for (const [said, server] of [["accepted", "accepted"], ["tentative", "tentativelyAccepted"], ["declined", "declined"]] as const) test(`an invitation is ${said} once, however often it is pressed and whatever gets lost`, async () => {
  for (const fault of [null, { lost: "after" as const }, { lost: "after" as const, status: 504 }, { lost: "before" as const }]) {
    const h = await home(), e = h.ms.invite({ subject: "Meeting", start: h.soon });
    await h.add();
    if (fault) h.ms.faults = [{ at: ANSWER, times: 1, ...fault }];
    const a = answer(h.one("Meeting"), said);
    await Promise.allSettled([h.engine.respond(a), h.engine.respond(a)]);
    if (fault) await h.engine.respond(a).catch(() => {});
    expect(h.ms.told).toEqual([{ what: server, subject: "Meeting", to: ["jo@example.org"] }]);
    expect(h.ms.did(ANSWER).filter((c) => c.body?.sendResponse === true)).toHaveLength(h.ms.did(ANSWER).length);
    if (said === "declined") { expect(h.ms.events.has(e.id)).toBe(false); await h.look(); expect(h.titles()).toEqual([]); }
    else {
      expect(h.one("Meeting").answer).toBe(said);
      await h.look();
      expect(h.one("Meeting").answer).toBe(said);
    }
    expect(h.engine.waiting()).toEqual([]);
  }
});

test("an organizer who wants no answers gets none, and the calendar knows all the same", async () => {
  const h = await home();
  h.ms.invite({ subject: "Lecture", start: h.soon, responseRequested: false });
  await h.add();
  await h.engine.respond(answer(h.one("Lecture"), "accepted"));
  expect(h.ms.did(ANSWER).map((c) => c.body)).toEqual([{ sendResponse: false }]);
  expect(h.ms.told).toEqual([]);
  expect(h.one("Lecture").answer).toBe("accepted");
});

test("a mind can be changed, and another meeting than the one seen is not answered", async () => {
  const h = await home(), e = h.ms.invite({ subject: "Meeting", start: h.soon });
  h.ms.invite({ subject: "Daily", start: h.soon, daily: 2 });
  await h.add();
  await h.engine.respond(answer(h.one("Meeting"), "accepted"));
  await h.engine.respond(answer(h.one("Meeting"), "tentative"));
  expect(h.ms.told.map((x) => x.what)).toEqual(["accepted", "tentativelyAccepted"]);
  const seen = answer(h.one("Meeting"), "accepted");
  h.ms.alter(e.id, { start: h.soon + HOUR, end: h.soon + 2 * HOUR });
  await expect(h.engine.respond(seen)).rejects.toThrow("has changed");
  h.ms.alter(e.id, { start: h.soon, end: h.soon + HOUR, isCancelled: true });
  await expect(h.engine.respond(seen)).rejects.toThrow();
  h.ms.drop(e.id);
  await expect(h.engine.respond(seen)).rejects.toThrow();
  await expect(h.engine.respond(answer(h.one("Daily"), "accepted"))).rejects.toThrow();
  expect(h.ms.told).toHaveLength(2);
});

// ---- making calendars

test("a new calendar asked for twice at once is made once", async () => {
  const h = await home();
  await h.add();
  await Promise.allSettled([1, 2].map(() => h.engine.makeCalendar({ of: h.of, name: "Sport" })));
  expect(h.ms.shelves.map((s) => s.name)).toEqual(["Calendar", "Sport"]);
  expect(h.engine.calendars().list.map((c) => c.name)).toEqual(["Calendar", "Sport"]);
});

test("a new calendar is made there, with its color kept here", async () => {
  const h = await home();
  await h.add();
  await h.engine.makeCalendar({ of: h.of, name: " Sport & <fun> ", color: "#bf5af2" });
  const c = () => h.engine.calendars().list.find((x) => x.name === "Sport & <fun>")!;
  expect(c()).toMatchObject({ may: true, of: h.of, color: "#bf5af2" });
  expect(h.ms.did(SHELF).map((x) => x.body)).toEqual([{ name: "Sport & <fun>" }]);
  expect(h.said.filter((e) => e.event === "shelved")).toMatchObject([{ ok: true, name: "Sport & <fun>" }]);
  await h.look();
  expect(c().color).toBe("#bf5af2");
  await h.engine.createEvent(wish(h, { calendar: c().id, title: "Run" }));
  expect(there(h, "Run")[0].calendar).toBe(c().id);
  await h.restart();
  expect(c()).toMatchObject({ color: "#bf5af2" });
  await expect(h.engine.makeCalendar({ of: h.of, name: "sport & <fun>" })).rejects.toThrow("here already");
  // One that is there and not known here yet.
  h.ms.shelves.push({ id: "new", name: "Choir", hexColor: "", canEdit: true, isDefaultCalendar: false });
  await expect(h.engine.makeCalendar({ of: h.of, name: "Choir" })).rejects.toThrow();
  h.ms.faults = [{ at: SHELF, times: 1, status: 403, code: "ErrorAccessDenied" }];
  await expect(h.engine.makeCalendar({ of: h.of, name: "Garden" })).rejects.toThrow();
  await h.engine.makeCalendar({ of: h.of, name: "Garden" });
  expect(h.ms.shelves.map((s) => s.name)).toEqual(["Calendar", "Sport & <fun>", "Choir", "Garden"]);
});

for (const fault of [{ lost: "after" as const }, { lost: "after" as const, status: 504 }, { lost: "before" as const }]) for (const again of ["at once", "after a new start"]) test(`a calendar whose answer got lost is the same one tried again ${again} (${JSON.stringify(fault)})`, async () => {
  const h = await home();
  await h.add();
  h.ms.faults = [{ at: SHELF, times: 1, ...fault }];
  await expect(h.engine.makeCalendar({ of: h.of, name: "Sport", color: "#bf5af2" })).rejects.toThrow();
  if (again === "after a new start") await h.restart();
  await h.engine.makeCalendar({ of: h.of, name: "Sport", color: "#bf5af2" });
  expect(h.ms.shelves.map((s) => s.name)).toEqual(["Calendar", "Sport"]);
  await h.look();
  expect(h.engine.calendars().list.map((c) => [c.id, c.name])).toEqual(h.ms.shelves.map((s) => [s.id, s.name]));
  expect(h.engine.calendars().list[1].color).toBe("#bf5af2");
});

test("a calendar whose answer got lost has its color when a look brings it in, and asking again is no mistake", async () => {
  const h = await home();
  await h.add();
  h.ms.faults = [{ at: SHELF, times: 1, lost: "after" }];
  await expect(h.engine.makeCalendar({ of: h.of, name: "Sport", color: "#bf5af2" })).rejects.toThrow();
  await h.look();
  const c = () => h.engine.calendars().list.find((x) => x.name === "Sport")!;
  expect(c().color).toBe("#bf5af2");
  await h.engine.makeCalendar({ of: h.of, name: "Sport", color: "#bf5af2" });
  expect(h.ms.shelves.map((s) => s.name)).toEqual(["Calendar", "Sport"]);
  expect(c().color).toBe("#bf5af2");
  // What the person chooses later is not painted over.
  h.engine.setCalendar({ of: h.of, id: c().id, color: "#34c759" });
  await h.look();
  expect(c().color).toBe("#34c759");
  await expect(h.engine.makeCalendar({ of: h.of, name: "Sport" })).rejects.toThrow("here already");
});

// ---- the rest of mailo

test("mail that is sent and read does not notice a calendar that is broken in every way", async () => {
  const h = await home();
  await h.add();
  const kept = await h.secrets.get(ME);
  for (const f of [{ status: 401 }, { status: 403 }, { status: 429 }, { status: 500 }, { lost: "before" as const }]) {
    h.ms.faults = [{ at: /./, ...f }];
    await h.look().catch(() => {});
    await h.mailWorks();
  }
  const n = h.ms.posted.length;
  await h.engine.send({ account: ME, to: [{ name: "Ann", email: "ann@example.org" }], cc: [], bcc: [], subject: "Hello", html: "<p>Hi</p>", text: "Hi", quote: false, source: null, files: [] } as any);
  expect(h.ms.posted.length).toBe(n + 1);
  expect(await h.secrets.get(ME)).toBe(kept);
  expect(h.said.filter((e) => e.event === "error")).toEqual([]);
});

test("no token stands in an error, a note, an address or the database", async () => {
  const h = await home(), errors: unknown[] = [];
  h.ms.put({ subject: "Mine", start: h.soon });
  await h.add();
  const all = async () => {
    for (const work of [() => h.look(), () => h.engine.createEvent(wish(h, { title: "New" })), () => h.engine.changeEvent({ ...key(h.one("Mine")), edit: edit(h.one("Mine"), { title: "Mine" }) }), () => h.engine.makeCalendar({ of: h.of, name: "Sport" })]) await work().catch((e) => errors.push(e.message, e.stack, JSON.stringify(e)));
  };
  for (const f of [{ status: 401 }, { status: 403 }, { status: 500 }, { lost: "before" as const }, { twist: () => "<html>" }]) { h.ms.faults = [{ at: /./, ...f }]; await all(); }
  h.ms.faults = [];
  h.ms.allowed.clear(); h.ms.calendar.clear();
  await all();
  expect(errors.length).toBeGreaterThan(10);
  const rows = h.store.db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'").all().filter((t) => ["settings", "accounts", "events"].includes(t.name)).map((t) => h.store.db.query(`SELECT * FROM ${t.name}`).all());
  expect(rows.length).toBeGreaterThan(1);
  expect(JSON.stringify([errors, h.said, h.notes, h.engine.calendars(), rows, h.ms.calls.map((c) => c.url)])).not.toMatch(/access-\d|lasting-\d/);
});

test("the assistant works with these calendars as with any other", async () => {
  const h = await home(), hands = { engine: h.engine, store: h.store, look: {}, past: { [ME]: 50 } } as Hands, day = dayName(new Date(h.soon));
  h.ms.invite({ subject: "Meeting", start: h.soon + 2 * HOUR });
  const run = async (name: string, p: object) => { const r = await TOOLS.find((t) => t.name === name)!.run(hands, p as any); if (r.work) carry(hands, r.work, []).after?.(); return r; };
  await run("change_calendars", { add_mailbox: ME });
  await until(() => h.engine.calendars().list[0]?.at);
  h.of = h.engine.calendars().list[0].of;
  await until(() => !h.busy() && h.titles().join() === "Meeting");
  await run("change_calendars", { new_in: ME, name: "Sport" });
  await until(() => h.ms.shelves.length === 2 && h.engine.calendars().list.length === 2);
  const at = (t: number) => `${String(new Date(t).getHours()).padStart(2, "0")}:00`;
  await run("add_event", { title: "Run", day, start: at(h.soon), calendar: "Sport" });
  await until(() => h.titles().includes("Run"));
  expect(there(h, "Run")).toMatchObject([{ calendar: h.ms.shelves[1].id, start: h.soon, end: h.soon + HOUR }]);
  expect((await run("see_calendar", { from: day, to: day })).content).toContain("Run");
  await run("change_event", { action: "edit", day, title: "Run", new_title: "Swim" });
  await until(() => there(h, "Swim").length === 1 && h.titles().includes("Swim"));
  await run("change_event", { action: "delete", day, title: "Swim" });
  await until(() => !there(h, "Swim").length && !h.titles().includes("Swim"));
  await run("answer_invitation", { title: "Meeting", day: dayName(new Date(h.soon + 2 * HOUR)), answer: "accepted" });
  await until(() => h.ms.told.length === 1 && h.one("Meeting").answer === "accepted");
  await run("change_calendars", { calendar: "Sport", remove: true });
  await until(() => !h.engine.calendars().list.length);
  expect(h.ms.shelves).toHaveLength(2);
  expect(h.said.filter((e) => e.event === "error")).toEqual([]);
});

test("an event a mail settles goes into the Outlook calendar once, is known to be there, and is offered again once it is deleted", async () => {
  const h = await home(); await h.add();
  const mail = h.engine.list({ view: "inbox", limit: 1 }).mails[0].id, when = { start: h.soon, end: h.soon + HOUR };
  h.store.saveDigest(mail, "zh", { title: "午饭", points: [], action: null, events: [{ title: "Lunch with Ann", when, where: "Mensa" }] } as never);
  const offered = () => h.engine.offered({ id: mail });
  expect(offered()).toMatchObject([{ title: "Lunch with Ann", there: false }]);
  const from = { id: mail, key: offered()[0].key }, made = wish(h, { title: "Lunch with Ann", when, where: "Mensa" });
  await Promise.all([h.engine.createEvent({ ...made, from }), h.engine.createEvent({ ...made, from })]);
  expect(there(h, "Lunch with Ann")).toHaveLength(1);
  expect(offered()[0].there).toBe(true);
  await h.look();
  expect(offered()[0].there).toBe(true);
  h.ms.drop(there(h, "Lunch with Ann")[0].id);
  // The list may lag, so one just made is not missed for half a minute.
  setSystemTime(new Date(Date.now() + 31_000));
  await h.look();
  expect(offered()[0].there).toBe(false);
});
