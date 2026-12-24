import { accentColor, colorScheme, computed, effect, lifecycle, locale, network, Notifications, platform, signal, Storage, untracked, wakeCount, type NotificationPermission } from "nsh";
import { Window } from "nsh/desktop";
import { setLocale, t } from "nsh/i18n";
import { ask, CoreError, onCore, openSample, sample, start } from "./core";
import type { Account, Action, Address, Answer, Body, Briefing, Calendar, Calendars, Dated, Made, Planned, OneCalendar, Day as Around, Desk, Draft, Folder, Idea, Label, Language, Look, Mail, Near, Offered, Past, ServerState, Settings, Signature, Talk, Todo, Undone, Waiting } from "./core/types";
import { CALENDAR_ASKS, CALENDAR_GONE, CALENDAR_HERE, CHANGED, DEALT_WITH, IMAP_OFF, LOCKED, NO_CALENDARS, NO_ORIGINAL, NOT_A_CALENDAR, NOT_MADE_HERE, NOT_REGISTERED, NOT_SENT, OTHER_ACCOUNT, SIGN_IN_AGAIN, SIGN_IN_STOPPED, TOO_BIG, TWICE } from "./core/types";
import { pictures as samplePictures } from "./data/avatars";
import { group, type Told } from "./notify";
import * as notifier from "./notifier";
import { changed, due, ruleFor, shelfKey, type Receipts } from "./reminders";
import type { Reminder, Reminders } from "./core/types";
import { tidy } from "./svg";
import { due as timeToLook, NONE, Updates, type Update } from "./updates";
import { checkForUpdate, downloadUpdate, installAndRestart, shellInfo } from "nsh/updater";
import { shownOf } from "./todo";

export type { Account, Address, Answer, Around, Body, Calendar, Dated, OneCalendar, Made, Planned, Briefing, Desk, Draft, Folder, Idea, Label, Language, Mail, Near, Past, Settings, Signature, Todo, Undone, Waiting };
export type Page = Folder | "starred" | "all" | "drafts" | "triage" | "briefing" | "todos" | "calendar";
/** `ids`: a list the agent put together, called `name`. */
export type Place = { page: Page; account?: string; label?: number; ids?: number[]; name?: string };

const saved = Object.fromEntries(await Promise.all(["ui", "completion", "cards", "sidebar", "list", "pictures", "past", "names", "notify", "agent", "unfolded", "done", "reminders", "demoReminders", "receipts", "updateLooked", "updateTold"].map(async (k) => [k, await Storage.getItem(k)] as const)));
const remember = (key: string, value: string) => void Storage.setItem(key, value);

// ---- how it looks

export const accent = () => accentColor() ?? "#0a84ff";
export const uiLanguage = signal<Language | "system">((saved.ui as Language) ?? "system");
if (uiLanguage() !== "system") setLocale(uiLanguage());
export function chooseUiLanguage(value: Language | "system") {
  uiLanguage.set(value);
  remember("ui", value);
  setLocale(value === "system" ? null : value);
}
export const chinese = () => locale().startsWith("zh");

export const completion = signal(saved.completion !== "off");
export function chooseCompletion(value: boolean) { completion.set(value); remember("completion", value ? "on" : "off"); }

/** Whether the pictures of a mail load by themselves. */
export const pictured = signal(saved.pictures !== "off");
export function choosePictured(value: boolean) { pictured.set(value); remember("pictures", value ? "on" : "off"); }

/** Whether the system tells of new mail, and what the system says to that. */
export const notifying = signal(saved.notify !== "off");
export const allowed = signal<NotificationPermission>("default");
export function chooseNotifying(value: boolean) { notifying.set(value); remember("notify", value ? "on" : "off"); void permit(); }
async function permit() {
  try {
    let now = await Notifications.permission();
    // The system asks the person once, when there is mail to tell of.
    if (now === "default" && !sample() && ((notifying() && accounts().length) || remindersOn())) now = await Notifications.requestPermission();
    allowed.set(now);
  } catch { allowed.set("unavailable"); }
}

// How far back the AI goes is chosen for each label, each set of rules and each feature on its own.
const pasts = signal<Record<string, Past>>(JSON.parse(saved.past ?? "{}"));
export const pastOf = (key: string): Past => pasts()[key] ?? Object.fromEntries(accounts().map((a) => [a.email, 50]));
export function keepPast(key: string, past: Past) { pasts.update((p) => ({ ...p, [key]: past })); remember("past", JSON.stringify(pasts())); }
export const reach = (past: Past) => Object.values(past).reduce((a, b) => a + b, 0);

/** The size of the cards in the mail list: 0 small, 1 medium, 2 large. */
export const cards = signal(saved.cards ? Number(saved.cards) : 1);
export function chooseCards(value: number) { cards.set(Math.max(0, Math.min(2, value))); remember("cards", String(cards())); }

/** The accounts whose folders stand open in the sidebar, and whether the finished to-dos do. */
export const unfolded = signal<readonly string[]>(JSON.parse(saved.unfolded ?? "[]"));
export function unfold(email: string, on: boolean) { unfolded.update((l) => [...l.filter((e) => e !== email), ...(on ? [email] : [])]); remember("unfolded", JSON.stringify(unfolded())); }
export const doneShown = signal(saved.done === "on");
export function showDone(on: boolean) { doneShown.set(on); remember("done", on ? "on" : "off"); }

export const widths = { sidebar: signal(Number(saved.sidebar) || 204), list: signal(Number(saved.list) || 340), agent: signal(Number(saved.agent) || 360) };
export function setWidth(which: keyof typeof widths, value: number) { widths[which].set(Math.round(value)); remember(which, String(Math.round(value))); }

// ---- what the core knows

export const ready = signal(false);
export const stopped = signal(false);
export const accounts = signal<Account[]>([]);
export const labels = signal<Label[]>([]);
export const signatures = signal<Signature[]>([]);
export const settings = signal<Settings>({ ideas: {}, rules: { triage: [], briefing: [], todos: [] }, views: { triage: [], briefing: [], todos: [] }, ai: { kind: "anthropic", baseUrl: "", model: "", hasKey: false }, summaryLanguage: "zh", readFirst: 30, memory: { on: true, notes: [], seen: 0 } });
/** Whether there is an AI to ask. The sample mailbox plays one. */
export const hasAi = () => settings().ai.hasKey || !!sample();
export const processing = signal(0);
export const pictures = signal<ReadonlyMap<string, string>>(new Map());
export const picture = (key?: string) => (key ? (sample() ? samplePictures[key] : pictures().get(key)) : undefined);

export const place = signal<Place>({ page: "inbox" });
export const query = signal("");
export const mails = signal<Mail[]>([]);
export const total = signal(0);
export const unread = signal(0);
/** How many unread mails each pinned label has in the inbox. */
export const pinnedUnread = signal<Record<number, number>>({});
/** What mailo proposes by itself; those of the mailboxes the page of suggestions shows. */
const everyIdea = signal<Idea[]>([]);
export const ideas = () => { const only = settings().views.triage; return everyIdea().filter((i) => !only.length || !i.account || only.includes(i.account)); };
export function dropIdea(key: string) { everyIdea.update((l) => l.filter((i) => i.key !== key)); attempt(ask("dropIdea", { key })); }
const everyTodo = signal<Todo[]>([]);
/** Those of the mailboxes the page of to-dos shows, and what the user wrote themselves. */
export const todos = Object.assign(() => { const only = settings().views.todos; return everyTodo().filter((x) => !only.length || !x.account || only.includes(x.account)); }, { update: (f: (l: Todo[]) => Todo[]) => everyTodo.update(f) });
/** The to-do last ticked or taken off in a mail: it stays the one shown there. */
export const heldTodo = signal<number | null>(null);
/** The to-do of a mail, whichever mailboxes that page shows. */
export const todoOf = (mail: number) => shownOf(everyTodo(), mail, heldTodo());
/** Invitations in a calendar that no mail here brought. */
export const waiting = signal<Waiting[]>([]);
/** The calendars there are, and how each looks. */
export const shelves = signal<Calendars>({ list: [], offers: [], homes: [], undone: [] });
// What did not get into a calendar is not lost: the page of the calendar offers it again.
const refreshShelves = () => { const mine = ++asks.shelves; return ask("calendars", {}).then((c) => { if (mine !== asks.shelves) return; shelves.set(c); const f = c.undone.find((x) => !letGo.has(x.id)) ?? null; if (again()?.id !== f?.id) again.set(f); }, () => {}); };
/** Counts what was asked: an answer that comes after a later one says how it was before. */
const asks = { shelves: 0 };
/** The calendar an event lies in. */
export const shelfOf = (e: { of: string; calendar: string }) => { const mine = shelves().list.filter((c) => c.of === e.of); return mine.find((c) => c.id === e.calendar) ?? mine[0]; };
/** Whose calendars they are, in words. */
export const ownerName = (of: string) => shelves().list.find((c) => c.of === of)?.whose ?? of;
/** The time the page of the calendar shows, what is in it, and what comes today and tomorrow. */
export const stretch = signal<{ from: number; to: number } | null>(null);
export const calendar = signal<Calendar | null>(null);
export const soonest = signal<Dated[]>([]);
/** An event that did not get into the calendar. */
export const again = signal<Undone | null>(null);
/** Those the person has dealt with, while the core is being told. */
export const letGo = new Set<string>();
/** What the calendars say of the time the shown mail invites to. */
export const around = signal<{ id: number; day: Around | null } | null>(null);
export const drafts = signal<Draft[]>([]);
/** The newest of every mailbox the page shows. */
export const briefings = signal<Briefing[]>([]);
/** The briefings about chosen days that the user has put away again: those that come by themselves show. */
export const putAway = signal(0);
/** The mail that can be archived, and what the user, or the assistant for them, has taken the tick off. */
export const triage = signal<Mail[]>([]);
export const spared = signal<ReadonlySet<number>>(new Set());
const ticked = (ids: number[], on: boolean) => spared.update((s) => { const n = new Set(s); for (const id of ids) if (on) n.delete(id); else n.add(id); return n; });
/** The core has the ticks too, for the assistant. */
export function tick(ids: number[], on: boolean) {
  if (!ids.length) return;
  ticked(ids, on);
  asking++;
  // What the core answers last holds for both, also when the assistant ticked something in the same moment.
  attempt(ask("spare", { ids, on }).then(count).finally(() => { asking--; count(); }));
}
let asking = 0, latest = { off: [] as number[], turn: 0 };
function count(said = latest) {
  if (said.turn > latest.turn) latest = said;
  if (!asking) spared.set(new Set(latest.off));
}

/** The conversation with the agent, as the core tells it. */
export const talk = signal<Talk>({ items: [], busy: false });
export const agentOpen = signal(false);
/** What only a component can open. */
export const opens = { settings: (_at?: "general") => {} };

/** Several mails of the list picked together, with the command or the shift key. Empty when it is just the open one. */
export const picked = signal<ReadonlySet<number>>(new Set());
/** Where a choice with the shift key starts. */
let anchor: number | null = null;
/** A press on a line of a list: with the command key it is picked beside the others, with the shift key all up to it. Says whether it was one of these. `open`: the line that counts as picked by itself. */
export function pick(ids: number[], id: number, keys: { platform?: boolean; control?: boolean; shift?: boolean }, open?: number): boolean {
  const from = [anchor, open].find((x) => x != null && ids.includes(x));
  if (keys.shift && from != null) {
    const [a, b] = [ids.indexOf(from), ids.indexOf(id)].sort((x, y) => x - y);
    picked.set(new Set(ids.slice(a, b + 1)));
    return true;
  }
  anchor = id;
  if (!keys.platform && !keys.control && !keys.shift) { picked.set(new Set()); return false; }
  const s = new Set(picked().size ? [...picked()].filter((x) => ids.includes(x)) : open != null && ids.includes(open) && open !== id ? [open] : []);
  if (!s.delete(id)) s.add(id);
  picked.set(s);
  // The one that is left is the one to read, and the one every command means.
  const [only] = s, left = s.size === 1 && only !== open && place().page !== "drafts" ? mails().find((m) => m.id === only) : undefined;
  if (left) void openMail(left);
  return true;
}
export const pickAll = () => picked.set(new Set((place().page === "drafts" ? drafts() : mails()).map((x) => x.id!)));
export const pickedDrafts = () => (place().page === "drafts" && picked().size ? drafts().filter((d) => picked().has(d.id!)) : []);
export const pickedMails = () => (picked().size ? mails().filter((m) => picked().has(m.id)) : []);

/** The mail being read. It stays on screen when it leaves the list. */
export const current = signal<Mail | null>(null);
export const body = signal<{ id: number; body: Body } | null>(null);
export const digesting = signal<number | null>(null);
export const translating = signal<number | null>(null);
/** Whether the reader shows the original of a mail that has a translation. */
const original = signal(false);

/** The line of a page (tidy up, briefing, to-dos) whose mail is open. The page waits underneath, just as it was. */
export const peek = signal<string | null>(null);
export const inView = () => (isList() || peek() ? current() : null);
/** Where the user came back to: that line lights up twice and fades. */
const lit = signal<{ key: string; alpha: number } | null>(null);
let blink: ReturnType<typeof setInterval> | undefined;
export const glow = (key: string) => (lit()?.key === key ? `${accent().slice(0, 7)}${Math.round(lit()!.alpha * 255).toString(16).padStart(2, "0")}` : undefined);
export function goBack() {
  const key = peek();
  if (!key) return;
  peek.set(null);
  clearInterval(blink);
  const began = Date.now();
  lit.set({ key, alpha: 0.45 });
  blink = setInterval(() => {
    const at = (Date.now() - began) / 1600;
    if (at >= 1) { clearInterval(blink); lit.set(null); } else lit.set({ key, alpha: 0.45 * (1 - at) * (0.7 + 0.3 * Math.cos(at * 4 * Math.PI)) });
  }, 33);
}

export const isList = () => !["triage", "briefing", "todos", "calendar"].includes(place().page);
const PAGE = 300, MOST = 20_000;
let limit = PAGE;
/** Whether the mail server has nothing older for this list, and whether it is being asked, for which list. */
let ended = false;
const reached = signal<Place | null>(null);
export const reaching = () => reached() === place();
let round = 0;
/** The first `limit` mails of a list. The core hands out so many at once that an answer is never too big. */
async function listed(p: { view: Folder | "starred" | "all"; account?: string; label?: number; ids?: number[]; query: string }) {
  const PART = 500;
  const part = async (offset: number, want: number) => {
    const got = await ask("list", { ...p, limit: want, offset });
    // Mail to hundreds of people takes so much room that fewer come at once.
    while (got.mails.length < want && offset + got.mails.length < got.total) {
      const { mails } = await ask("list", { ...p, limit: want - got.mails.length, offset: offset + got.mails.length });
      if (!mails.length) break;
      got.mails.push(...mails);
    }
    return got;
  };
  const parts = await Promise.all(Array.from({ length: Math.ceil(limit / PART) }, (_, i) => part(i * PART, Math.min(PART, limit - i * PART))));
  // Mail that came between two parts moved the others on by one.
  return parts.length === 1 ? parts[0] : { ...parts[0], mails: [...new Map(parts.flatMap((x) => x.mails).map((m) => [m.id, m])).values()] };
}

// Ideas look through a lot of mail: the list never waits for them, and a flood of changes asks once.
let musing: ReturnType<typeof setTimeout> | undefined, mused = 0;
function muse() {
  musing ??= setTimeout(() => { musing = undefined; mused = Date.now(); ask("ideas", {}).then(everyIdea.set, () => {}); }, Math.max(0, mused + 1000 - Date.now()));
}
export async function refresh() {
  const mine = ++round;
  const { page, account, label, ids } = place();
  try {
    const [list, t, d] = await Promise.all([listed({ view: isList() && page !== "drafts" ? (page as Folder) : "inbox", account, label, ids, query: query() }), ask("todos", { all: true }), ask("drafts", {})]);
    muse();
    if (mine !== round) return;
    unread.set(list.unread);
    pinnedUnread.set(list.pinned);
    everyTodo.set(t);
    void lookAround();
    drafts.set(d);
    if (isList() && page !== "drafts") {
      mails.set(list.mails);
      total.set(list.total);
      const fresh = list.mails.find((m) => m.id === current()?.id);
      if (fresh) current.set(fresh);
    } else if (peek() && current()) {
      const fresh = await mailOf(current()!.id);
      if (fresh && fresh.id === current()?.id) current.set(fresh);
    }
    if (page === "briefing") briefings.set(await ask("briefing", { after: putAway() }));
    if (page === "triage") {
      const go = await ask("list", { view: "triage", limit: 500 });
      if (mine === round) triage.set(go.mails);
    }
  } catch (e) { if (!(e instanceof CoreError && (e.kind === "stopped" || e.kind === "offline"))) throw e; }
}
export function more() {
  if (mails().length < total() && limit < MOST) { limit += PAGE; void refresh(); }
  else if (mails().length >= total()) void older();
}
/** At the end of a folder: what the server has below it. */
async function older() {
  const { page, account, label, ids } = place(), mine = place();
  if (ended || reaching() || sample() || limit >= MOST || label || ids || query() || !(FOLDERS.includes(page as Folder) || page[0] === "/")) return;
  reached.set(mine);
  try {
    const { more } = await ask("older", { folder: page as Folder, account });
    if (place() !== mine) return;
    ended = !more;
    limit = Math.max(limit, mails().length + PAGE);
    await refresh();
  // Without a connection there is no knowing: the next scroll asks again.
  } catch { /* The account says so itself. */ } finally { if (reached() === mine) reached.set(null); }
}
const FOLDERS: Folder[] = ["inbox", "sent", "archive", "trash", "spam"];
export async function refreshState() {
  const s = await ask("state", {});
  accounts.set(s.accounts);
  settings.set(s.settings);
  labels.set(s.labels);
  signatures.set(s.signatures);
  processing.set(s.processing);
  ready.set(true);
  void refreshShelves();
  void bringBack();
}

// ---- drafts that could not be saved

/** Keeps a draft on this computer until whoever keeps the others can be reached again. */
export function setAside(draft: Draft) {
  aside = aside.then(async () => Storage.setItem("aside", JSON.stringify([...(await waitingDrafts()), { home: server().address, draft }]))).catch(() => {});
  return aside;
}
let aside: Promise<unknown> = Promise.resolve();
const waitingDrafts = async (): Promise<{ home: string | null; draft: Draft }[]> => JSON.parse((await Storage.getItem("aside")) ?? "[]");
function bringBack() {
  return (aside = aside.then(async () => {
    if (sample()) return;
    for (const one of await waitingDrafts()) {
      if (one.home !== server().address) continue;
      await ask("saveDraft", one.draft);
      await Storage.setItem("aside", JSON.stringify((await waitingDrafts()).filter((x) => JSON.stringify(x) !== JSON.stringify(one))));
    }
  }).catch(() => {}));
}

let soon: ReturnType<typeof setTimeout> | undefined;
onCore((e) => {
  if (e.event === "changed") soon ??= setTimeout(() => { soon = undefined; void refresh(); }, 20);
  else if (e.event === "state") refreshState().catch(() => {});
  else if (e.event === "picture") pictures.update((p) => new Map(p).set(e.key, tidy(e.data)));
  else if (e.event === "arrived") tell(e.mails);
  else if (e.event === "ran") say(t(e.found ? "ran_events" : e.desk ? `ran_${e.desk as "triage" | "todos"}` : "ran_label", { name: e.name ?? "", n: e.looked, hits: e.hits }));
  else if (e.event === "talk") {
    const fresh = new Map(e.items.map((i) => [i.id, i]));
    talk.update((now) => ({ busy: e.busy, items: [...now.items.map((i) => { const n = fresh.get(i.id); fresh.delete(i.id); return n ?? i; }), ...fresh.values()] }));
  } else if (e.event === "ticks") count(e);
  else if (e.event === "look") dress(e.look);
  else if (e.event === "update") { if (!installed()) return; opens.settings("general"); void (e.install ? updates.install(e.install) : lookForUpdate()); }
  else if (e.event === "show") {
    if (e.ids) go({ page: "all", ids: e.ids, name: e.name });
    else if (e.mail) attempt(openId(e.mail, e.quiet));
    else if (e.page === "settings") opens.settings();
    else if (e.page) go({ page: e.page as Page, account: e.account });
  } else if (e.event === "error") say(plain(e.message));
  else if (e.event === "calendars") void refreshShelves();
  else if (e.event === "shelved") {
    const text = t(e.ok ? "shelved" : "shelved_not", { s: e.name, r: because(e.reason) });
    say(text);
    if (!e.ok && lifecycle() !== "active") void announce({ id: `shelf:${e.name}`.slice(0, 100), title: t("calendar"), subtitle: "", body: text });
  }
  else if (e.event === "agenda") { void readReminders(); void refreshShelves(); void lookAround(); void lookAhead(); }
  else if (e.event === "created") {
    const text = t(e.ok ? "created" : "created_not", { s: e.made.title, r: because(e.reason) });
    say(text);
    if (!e.ok && lifecycle() !== "active") void announce({ id: `event:${e.made.title}`.slice(0, 100), title: t("calendar"), subtitle: "", body: text });
  }
  else if (e.event === "responded") {
    const text = t(e.ok ? `responded_${e.answer}` : "responded_not", { s: e.title || t("invite_untitled"), r: because(e.reason) });
    say(text);
    if (!e.ok && lifecycle() !== "active") void announce({ id: `answer:${e.title}`.slice(0, 100), title: t("answer_title"), subtitle: "", body: text });
  }
  else if (e.event === "server") lineIs(e);
  else if (e.event === "stopped") stopped.set(true);
});
/** On the Mac a small program of ours shows it, with the sender's picture; elsewhere, and if that one cannot, the framework does. */
async function announce(n: Told) {
  const { avatar: a, ...words } = n, face = (key?: string) => (key ? pictures().get(key) : undefined);
  if (platform.os === "macos" && !sample() && await notifier.show({ ...words, avatar: a && { initials: a.initials, hue: a.hue, picture: face(a.picture), badge: face(a.badge) } })) return true;
  return Notifications.show({ id: n.id, title: n.title, body: [n.subtitle, n.body].filter(Boolean).join("\n") }).catch(() => false);
}
const tell = group((n) => {
  // Whoever is looking at mailo sees the mail come in.
  if (!notifying() || lifecycle() === "active") return;
  void announce(n);
}, (email) => (accounts().length > 1 ? boxOf(email) : ""), (n) => t("new_mails", { n }), () => t("no_subject_short"));
/** Takes back what the system still shows of mails that need no telling any more. */
const hush = (ids: number[]) => { if (allowed() === "granted") for (const id of ids) Notifications.close(`mail:${id}`).catch(() => {}); };

/** Whether the main window is open. mailo goes on receiving without it where the system keeps programs without windows. */
export const shown = signal(true);
export function showWindow() { if (shown()) Window.get("main")?.focus(); else shown.set(true); }
effect(() => {
  if (lifecycle() === "active" && !sample() && ready()) untracked(() => void permit());
});
let known = 0;
effect(() => { const n = accounts().length; if (n && n !== known) untracked(() => void permit()); known = n; });

// ---- calendar reminders on this computer, even while the connection is down

const preferences = signal<Reminders>(JSON.parse(saved.reminders ?? "{}")), examples = signal<Reminders>(JSON.parse(saved.demoReminders ?? "{}"));
export const reminders = () => sample() ? examples() : preferences();
function saveReminders(r: Reminders) {
  (sample() ? examples : preferences).set(r);
  remember(sample() ? "demoReminders" : "reminders", JSON.stringify(r));
  void permit();
}
export const setReminder = (key: string, rule: Reminder) => saveReminders(changed(reminders(), key, rule));
export const reminderOpened = signal<Receipts[string] | null>(null);
export const upcoming = signal<Dated[]>([]);
const receipts: Receipts = JSON.parse(saved.receipts ?? "{}");
try {
  Notifications.on("press", async ({ id }) => {
    showWindow();
    if (id.startsWith("remind:") && !sample()) {
      const hit = Object.values(receipts).find((r) => r.id === id);
      go({ page: "calendar" });
      if (hit) reminderOpened.set(hit);
      return;
    }
    go({ page: "inbox" });
    if (!id.startsWith("mail:")) return;
    const m = await mailOf(Number(id.slice(5)));
    if (m) await openMail(m); else say(t("mail_gone"));
  });
} catch { /* This system has no notifications. */ }

export const remindersOn = () => shelves().list.some((c) => {
  const r = ruleFor(reminders(), shelfKey(c.of, c.id));
  return !c.hidden && (r.timed.length || r.days.length);
}) || Object.values(reminders()).some((r) => r.timed?.length || r.days?.length || r.later);

let readingReminders = 0;
async function readReminders() {
  const mine = ++readingReminders;
  if (sample() || !shelves().list.length) return;
  const from = new Date().setHours(0, 0, 0, 0), end = new Date(from);
  end.setDate(end.getDate() + 3);
  const c = await ask("calendar", { from, to: end.getTime(), quiet: true }).catch(() => null);
  if (c && mine === readingReminders) upcoming.set(c.events);
}
let calendarsSeen = "";
effect(() => {
  const list = shelves().list, which = JSON.stringify(list.map((c) => [c.of, c.id, c.hidden]));
  if (calendarsSeen === which) return;
  calendarsSeen = which;
  untracked(() => {
    if (!list.length) upcoming.set([]);
    else { void readReminders(); void permit(); }
  });
});
// Roll the window forward independently of which page is open.
setInterval(() => void readReminders(), 30 * 60_000);
let alarm: ReturnType<typeof setTimeout> | undefined;
const pending = new Set<string>();
function ring() {
  clearTimeout(alarm);
  if (sample() || allowed() !== "granted") return;
  const now = Date.now(), visible = new Set(shelves().list.filter((c) => !c.hidden).map((c) => shelfKey(c.of, c.id)));
  const { ring: notes, next } = due(upcoming(), reminders(), receipts, now, visible);
  for (const { e, key, receipt } of notes) {
    if (pending.has(key)) continue;
    pending.add(key);
    const d = new Date(receipt.start), n = Math.ceil((receipt.start - now) / 60_000);
    const subtitle = "day" in e.when ? [date(d), t("invite_all_day")].join(" · ") : [clock(d), n > 0 ? t("remind_in", { n }) : n === 0 ? t("remind_now") : ""].filter(Boolean).join(" · ");
    void announce({ id: receipt.id, title: e.title || t("invite_untitled"), subtitle, body: e.where }).then((shown) => {
      pending.delete(key);
      if (!shown) { setTimeout(ring, 30_000); return; }
      receipts[key] = receipt;
      for (const [k, r] of Object.entries(receipts)) if (r.start < now - 3 * 86_400_000) delete receipts[k];
      remember("receipts", JSON.stringify(receipts));
    });
  }
  if (Number.isFinite(next)) alarm = setTimeout(ring, Math.max(1, next - Date.now()));
}
effect(() => {
  upcoming(); reminders(); shelves(); allowed();
  untracked(ring);
});

/** Where mailo runs, and how the line to there is. */
export const server = signal<ServerState>({ address: null, state: "here" });
/** The line has been down for longer than a brief. */
export const cutOff = signal(false);
let brief: ReturnType<typeof setTimeout> | undefined;
function lineIs(s: ServerState) {
  server.set({ address: s.address, state: s.state, reason: s.reason });
  clearTimeout(brief);
  if (s.state === "connected") void readReminders();
  if (s.state === "here" || s.state === "connected") cutOff.set(false); else brief = setTimeout(() => cutOff.set(true), 2500);
}

export function connect() {
  stopped.set(false);
  ask("server", {}).then(lineIs).catch(() => {});
  void refreshState().catch((e) => { if (!(e instanceof CoreError && e.kind === "offline")) stopped.set(true); });
  ask("talk", {}).then(talk.set).catch(() => {});
  void refresh();
}
start();
connect();
// New mail comes by itself. Only what can cut the connection has to be told: sleep, and another network.
let link = `${wakeCount()} ${network().kind}`;
effect(() => {
  const now = `${wakeCount()} ${network().kind}`;
  if (now === link) return;
  link = now;
  clearTimeout(alarm);
  // On wake, give changes made elsewhere a moment to arrive before using the last known times.
  alarm = setTimeout(ring, 1500);
  void readReminders();
  if (network().online) ask("wake", { lost: true }).catch(() => {});
});

/** Forgets what the last program told; another one follows. */
function clear() {
  ++readingReminders;
  ++asks.shelves;
  upcoming.set([]);
  shelves.set({ list: [], offers: [], homes: [], undone: [] });
  reminderOpened.set(null);
  ready.set(false);
  accounts.set([]);
  current.set(null);
  body.set(null);
  mails.set([]);
  briefings.set([]);
  everyIdea.set([]);
  everyTodo.set([]);
  heldTodo.set(null);
  // What it would take back was done elsewhere; the same numbers mean other things here.
  if (notice()?.undo) notice.set(null);
  triage.set([]);
  spared.set(new Set());
  latest = { off: [], turn: 0 };
  putAway.set(0);
  picked.set(new Set());
  talk.set({ items: [], busy: false });
  place.set({ page: "inbox" });
  query.set("");
}
/** How many mails are being written, in windows of their own. */
export const letters = signal(0);
let still = 0;
/** A mail's window has just closed: letters typed on by then were meant for it, and must not archive or delete anything. */
export const holdKeys = () => { still = Date.now() + 600; };
export const keysHeld = () => { if (Date.now() >= still) return false; holdKeys(); return true; };
/** On the way to a server or back: nothing new is begun. */
export const moving = signal(false);
export async function useSample(on: boolean) {
  if (letters()) return say(t("letters_open"));
  moving.set(true);
  try { clear(); await openSample(on ? "1" : null); } finally { moving.set(false); }
  connect();
}
/** After mailo moved to a server or back. */
export function restart() { clear(); start(); connect(); }

// ---- doing things

export type Notice = { text: string; undo?: () => void; /** Leads to where there is more of it. */ more?: () => void };
export const notice = signal<Notice | null>(null);
let fade: ReturnType<typeof setTimeout> | undefined;
export function say(text: string, undo?: () => void, more?: () => void) {
  clearTimeout(fade);
  notice.set({ text, undo, more });
  fade = setTimeout(() => notice.set(null), undo || more ? 7000 : 5000);
}
/** What went wrong, in the user's language where mailo knows the case. */
/** What the system calls the place where it keeps passwords. */
export const keeps = () => ({ store: t(platform.os === "macos" ? "store_macos" : platform.os === "windows" ? "store_windows" : "store_linux") });
export const plain = (message: string) => (message.includes(LOCKED) ? t(platform.os === "macos" ? "error.locked" : "error.locked_ring") : message === TWICE ? t("error.twice") : message === NO_ORIGINAL ? t("error.no_original") : OURS[message] ? t(OURS[message]) : message);
/** Why something was not done, to be put behind the words that say so. */
export const because = (reason?: string) => (reason ? ` ${plain(reason)}` : "");
const OURS: Record<string, "error.not_sent" | "error.sign_in_again" | "error.imap_off" | "error.not_registered" | "error.too_big" | "error.sign_in_stopped" | "error.no_calendars" | "error.not_a_calendar" | "error.calendar_here" | "error.calendar_gone" | "error.changed" | "error.dealt_with" | "error.not_made_here" | "error.calendar_asks" | "error.other_account"> = { [NOT_SENT]: "error.not_sent", [NO_CALENDARS]: "error.no_calendars", [NOT_A_CALENDAR]: "error.not_a_calendar", [CALENDAR_HERE]: "error.calendar_here", [CALENDAR_GONE]: "error.calendar_gone", [CHANGED]: "error.changed", [DEALT_WITH]: "error.dealt_with", [NOT_MADE_HERE]: "error.not_made_here", [CALENDAR_ASKS]: "error.calendar_asks", [OTHER_ACCOUNT]: "error.other_account", [SIGN_IN_AGAIN]: "error.sign_in_again", [IMAP_OFF]: "error.imap_off", [NOT_REGISTERED]: "error.not_registered", [TOO_BIG]: "error.too_big", [SIGN_IN_STOPPED]: "error.sign_in_stopped" };
export const lineError = (kind?: string | null) => t(`error.${(LINE.has(kind ?? "") ? kind : "offline") as "offline"}`);
const LINE = new Set(["offline", "badlink", "openline", "badkey", "oldserver", "newserver", "taken", "notmoved", "busy", "gone"]);
export function explain(e: unknown): string {
  const { message, kind } = e as CoreError;
  return OURS[message] ? plain(message) : kind === "login" ? t("error.login", { m: message }) : kind === "network" ? t("error.network", { m: message }) : kind === "unsure" ? t("error.unsure") : kind === "stopped" ? t("core_gone") : LINE.has(kind ?? "") ? lineError(kind) : plain(message);
}
export const attempt = (p: Promise<unknown>) => void p.catch((e) => say(explain(e)));

// ---- a newer mailo

/** Which mailo this is, where it can bring itself up to date: only the public one knows from where. */
export const installed = signal<string | null>(shellInfo().version ?? null);
export const update = signal<Update>(NONE);
export const updates = new Updates({ check: () => checkForUpdate(), download: (heard) => downloadUpdate(heard), install: () => installAndRestart() }, { show: update.set, writing: () => letters() > 0, hold: moving.set });
let byHand = false;
export function lookForUpdate() { byHand = true; return updates.look(); }
/** Once a day, without a word when nothing is new. It never installs by itself. One that is known already may have been withdrawn or followed by another. */
function lookDaily() {
  if (sample() || !timeToLook(Number(saved.updateLooked), Date.now())) return;
  byHand = false;
  void updates.look(true).then((ok) => { if (ok) remember("updateLooked", (saved.updateLooked = String(Date.now()))); });
}
if (installed()) { setTimeout(lookDaily, 15_000); setInterval(lookDaily, 3_600_000); }
/** Whether somebody has the main window in front of them. A window in a test never is, so the tests answer for it. */
export const attended = { now: () => lifecycle() === "active" && shown() };
/** Each version is told of once, when somebody is there to see it, and not over another notice: that may hold the only way to take something back. */
effect(() => {
  const v = update().fresh?.version;
  if (!v || v === saved.updateTold || !attended.now() || notice()) return;
  remember("updateTold", (saved.updateTold = v));
  if (!byHand) untracked(() => say(t("update_told", { v }), undefined, () => opens.settings("general")));
});

export function go(to: Place) {
  limit = PAGE;
  ended = false;
  peek.set(null);
  picked.set(new Set());
  place.set(to);
  query.set("");
  mails.set([]);
  total.set(0);
  void refresh();
  if (to.page !== "inbox" && (FOLDERS.includes(to.page as Folder) || to.page[0] === "/")) ask("sync", { folders: [to.page as Folder], account: to.account }).catch(() => {});
}
let typing: ReturnType<typeof setTimeout> | undefined;
export function search(text: string) {
  query.set(text);
  picked.set(new Set());
  limit = PAGE;
  clearTimeout(typing);
  typing = setTimeout(refresh, 120);
}

/** Forged mail and spam never load pictures by themselves: that would tell their senders someone is there. */
export const loadsPictures = (m: Mail) => pictured() && m.folder !== "spam" && m.verified !== false;
/** The events the open mail settles, and one of them that is to be changed before it goes into a calendar. */
export const offers = signal<{ id: number; list: Offered[] } | null>(null);
export const filling = signal<{ event: Offered; mail: number } | null>(null);
export function fill(event: Offered, mail: number) { filling.set({ event, mail }); go({ page: "calendar" }); }
/** Asks what the calendars know: of the shown mail's time, and which invitations came without a mail. */
async function lookAround() {
  const b = body(), mine = ++arounds;
  await Promise.all([
    ask("waiting", {}).then((w) => { if (mine === arounds) waiting.set(w); }, () => {}),
    b && ask("offered", { id: b.id }).then((list) => { if (mine === arounds && body()?.id === b.id) offers.set({ id: b.id, list }); }, () => {}),
    b?.body.invite && ask("day", { mail: b.id, ahead: ahead(b.body.invite.when) }).then((day) => { if (mine === arounds && body()?.id === b.id) around.set({ id: b.id, day }); }, () => {}),
  ]);
}
/** An answer that comes after a later one says how it was before. */
let arounds = 0;
/** Fills the page of the calendar. */
export async function lookAhead() {
  const s = stretch(), mine = ++aheads;
  if (!s || place().page !== "calendar") return;
  const today = new Date().setHours(0, 0, 0, 0), after = new Date(today);
  after.setDate(after.getDate() + 2);
  const [c, near] = await Promise.all([ask("calendar", s), ask("calendar", { from: today, to: after.getTime(), quiet: true })]).catch(() => []);
  if (!c || !near || stretch() !== s || mine !== aheads) return;
  calendar.set(c);
  soonest.set(near.events);
}
let aheads = 0;
/** How far this clock is ahead of UTC then, for summer and winter differ. */
const ahead = (w: NonNullable<Body["invite"]>["when"]) => -new Date("start" in w ? w.start : "day" in w ? `${w.day}T12:00:00` : Date.now()).getTimezoneOffset();
let turn = 0;
async function show(m: Mail, pictures = loadsPictures(m)) {
  const mine = ++turn;
  const how = { id: m.id, dark: colorScheme() === "dark", original: original() };
  const put = (b: Body) => { if (mine === turn && current()?.id === m.id) body.set({ id: m.id, body: b }); };
  const b = await ask("body", how);
  put(b);
  if (mine === turn) void lookAround();
  if (b.remoteImages && pictures && mine === turn) put({ ...(await ask("images", how)), ...(b.invite ? { invite: b.invite } : {}) });
}
export async function openMail(m: Mail, quiet = false) {
  current.set(m);
  anchor = m.id;
  hush([m.id]);
  if (m.unread) attempt(ask("act", { ids: [m.id], action: "read" }));
  if (body()?.id !== m.id) { body.set(null); original.set(false); }
  attempt(show(m));
  if (quiet || m.digest || !settings().ai.hasKey) return;
  digesting.set(m.id);
  await ask("digest", { id: m.id }).catch(() => null);
  if (digesting() === m.id) digesting.set(null);
}
export const mailOf = async (id: number): Promise<Mail | undefined> => (await ask("list", { view: "all", id, limit: 1 })).mails[0];
/** Opens a mail over the page that speaks of it. `key` is the line to come back to. */
export async function openFrom(key: string, id: number) {
  const m = await mailOf(id);
  if (!m) return say(t("mail_gone"));
  peek.set(key);
  await openMail(m);
}
/** Opens a mail from wherever it is spoken of: beside the list, or over the page that is open. */
export async function openId(id: number, quiet = false) {
  const m = await mailOf(id);
  if (!m) return say(t("mail_gone"));
  picked.set(new Set());
  if (!isList() && !peek()) peek.set("agent");
  await openMail(m, quiet);
}
export const loadImages = (m: Mail) => show(m, true);
// Mail is drawn for a light or a dark window: again when that changes.
let scheme = untracked(() => colorScheme());
effect(() => {
  const now = colorScheme();
  if (now === scheme) return;
  scheme = now;
  untracked(() => { const m = current(); if (m && body()) attempt(show(m)); });
});

/** Shows a mail in the language of the summaries, or its original again. */
export async function translate(m: Mail) {
  if (body()?.body.translated) { original.set(true); return attempt(show(m)); }
  if (translating()) return;
  original.set(false);
  translating.set(m.id);
  try {
    await ask("translateMail", { id: m.id });
    if (current()?.id === m.id) await show(m);
  } catch (e) { say(explain(e)); } finally { translating.set(null); }
}

/** The accounts a page shows; none means all. */
export async function chooseView(desk: Desk, list: string[]) {
  await ask("setView", { desk, accounts: list.length === accounts().length ? [] : list });
  await refreshState();
  await refresh();
}

export function act(ms: Mail[], action: Action) {
  if (!ms.length) return;
  const ids = ms.map((m) => m.id);
  const moves = action === "archive" || action === "trash" || action === "inbox" || action === "spam" || action[0] === "/";
  const open = current();
  if (moves && open && ids.includes(open.id) && isList()) {
    // The next mail takes its place, as in every mail program.
    const at = mails().findIndex((m) => m.id === open.id);
    const stays = (m: Mail) => !ids.includes(m.id);
    const next = mails().slice(at + 1).find(stays) ?? mails().slice(0, Math.max(at, 0)).findLast(stays);
    if (next && at >= 0) void openMail(next); else { current.set(null); body.set(null); }
  } else if (moves && open && ids.includes(open.id) && peek()) goBack();
  else if (open && ids.includes(open.id) && !moves) current.set({ ...open, unread: action === "unread" ? true : action === "read" ? false : open.unread, starred: action === "star" ? true : action === "unstar" ? false : open.starred });
  attempt(ask("act", { ids, action }));
  if (moves) picked.set(new Set());
  if (moves || action === "read") hush(ids);
  if (moves && action !== "inbox" && action !== "spam") {
    const back = new Map<Folder, number[]>();
    for (const m of ms) back.set(m.folder, [...(back.get(m.folder) ?? []), m.id]);
    say(action[0] === "/" ? t("moved_to", { n: ms.length, f: folderName(action, ms[0].account) }) : t(action === "archive" ? "archived" : "trashed", { n: ms.length }), () => {
      notice.set(null);
      for (const [folder, list] of back) attempt(ask("act", { ids: list, action: folder }));
    });
  }
}

/** Makes a to-do out of a mail and says what it came to. */
export const makingTodo = signal<number | null>(null);
export async function makeTodo(m: Mail) {
  if (makingTodo()) return;
  makingTodo.set(m.id);
  try {
    const { id, text, due, old } = await ask("makeTodo", { id: m.id });
    say(`${t(old ? "todo_there" : "todo_made", { t: text })}${due ? `  ${deadline(due).at}` : ""}`, old ? undefined : () => { notice.set(null); attempt(ask("removeTodo", { id })); });
  } catch (e) { say(explain(e)); } finally { makingTodo.set(null); }
}

/** Puts mail under a label or takes it out: this is what a label learns from. */
export function label(ms: Mail[], l: Label, on: boolean) {
  const ids = ms.filter((m) => m.labels.includes(l.id) !== on).map((m) => m.id);
  if (!ids.length) return;
  const before = ask("labelMail", { ids, label: l.id, on });
  attempt(before);
  say(t(on ? "labelled" : "unlabelled", { n: ids.length, l: l.name }), () => { notice.set(null); attempt(before.then((marks) => ask("putMarks", { marks }))); });
}
export const folderName = (id: string, account?: string) => (id[0] === "/" ? accounts().find((a) => a.email === account)?.folders.find((f) => f.id === id)?.name ?? id.slice(1) : t(id as "inbox"));

// ---- the agent

const CARDS = ["small", "medium", "large"] as const;
const lookNow = (): Look => ({ interface_language: uiLanguage(), card_size: CARDS[cards()], notifications: notifying(), reminders: reminders(), load_pictures: pictured(), completion: completion(), ...(installed() ? { update: { installed: installed()!, newer: update().fresh?.version, notes: update().fresh?.notes?.slice(0, 3000), ...(update().fresh?.canInstall === false ? { by_hand: true as const } : {}) } } : {}), names: Object.fromEntries(accounts().map((a) => [a.email, boxName(a)])) });
/** Changes the settings the window keeps itself, as the agent asks. */
function dress(l: Look) {
  if (l.interface_language) chooseUiLanguage(l.interface_language);
  if (l.card_size) chooseCards(CARDS.indexOf(l.card_size));
  if (l.notifications !== undefined) chooseNotifying(l.notifications);
  if (l.reminder) setReminder(l.reminder.key, l.reminder.rule);
  if (l.load_pictures !== undefined) choosePictured(l.load_pictures);
  if (l.completion !== undefined) chooseCompletion(l.completion);
  for (const [email, name] of Object.entries(l.names ?? {})) { const a = accounts().find((x) => x.email === email); nameBox(email, a && name === plainName(a) ? "" : name); }
}
export async function sayTo(text: string) {
  agentOpen.set(true);
  const { page, label, account, name } = place();
  const unticked = page === "triage" ? triage().filter((m) => spared().has(m.id)).map((m) => m.id) : [];
  const where = name ?? (page[0] === "/" ? `the folder "${folderName(page, account)}" of ${account}` : page === "triage" ? "the page of suggestions" : label ? `label "${labels().find((l) => l.id === label)?.name}"` : account ? `${page} of ${account}` : page);
  await ask("say", { text, past: pastOf("agent"), look: lookNow(), here: { page: query() ? `${where}, searching for "${query()}"` : where, mail: inView()?.id, picked: isList() && page !== "drafts" ? [...picked()] : [], unticked } });
}

// ---- words

export const subject = (m: Mail) => m.digest?.subject || m.subject || t("no_subject_short");
export const gist = (m: Mail) => m.digest?.gist || m.snippet;
export const labelsOf = (m: Mail) => computed(() => labels().filter((l) => m.labels.includes(l.id)))();
export const colorOf = (email: string) => accounts().find((a) => a.email === email)?.color ?? "#8e8e93";
const PROVIDERS: Record<string, string> = { "gmail.com": "Gmail", "qq.com": "QQ", "163.com": "163", "126.com": "126", "outlook.com": "Outlook", "hotmail.com": "Hotmail", "live.com": "Live", "msn.com": "MSN", "icloud.com": "iCloud" };
/** The names the user gave the mailboxes. Not to be confused with the name people see on what the user sends. */
const names = signal<Record<string, string>>(JSON.parse(saved.names ?? "{}"));
export const givenName = (email: string) => names()[email] ?? "";
export function nameBox(email: string, name: string) { names.update((n) => ({ ...n, [email]: name })); remember("names", JSON.stringify(names())); }
/** What a mailbox is called without a name of its own: its provider, or what stands before the @ if there are several there. */
export function plainName(a: Account) {
  if (a.demo) return a.name;
  const [own, at] = a.email.split("@");
  const others = accounts().filter((x) => x.email !== a.email);
  if (!others.some((x) => x.email.endsWith(`@${at}`))) return PROVIDERS[at] ?? at;
  return others.some((x) => x.email.split("@")[0] === own) ? a.email : own;
}
export const boxName = (a: Account) => givenName(a.email).trim() || plainName(a);
export const boxOf = (email: string) => { const a = accounts().find((x) => x.email === email); return a ? boxName(a) : ""; };
export const isMine = (email: string) => accounts().some((a) => a.email === email.toLowerCase());

const WEEK = { zh: ["周日", "周一", "周二", "周三", "周四", "周五", "周六"], en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] };
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The short names on a calendar. */
export const weekdayName = (n: number) => (chinese() ? WEEK.zh[n].slice(1) : WEEK.en[n].slice(0, 2));
export const monthName = (n: number) => (chinese() ? `${n}月` : MONTH[n - 1]);
export const yearName = (n: number) => (chinese() ? `${n}年` : String(n));
export const day = (d: Date) => (chinese() ? `${d.getMonth() + 1}月${d.getDate()}日` : `${d.getDate()} ${MONTH[d.getMonth()]}`);
/** With its year, where that is another one. */
export const date = (d: Date) => (d.getFullYear() === new Date().getFullYear() ? day(d) : chinese() ? `${yearName(d.getFullYear())}${day(d)}` : `${day(d)} ${d.getFullYear()}`);
export const clock = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
export const weekday = (d: Date) => WEEK[chinese() ? "zh" : "en"][d.getDay()];
export function when(ms: number): string {
  const d = new Date(ms);
  const midnight = new Date().setHours(0, 0, 0, 0);
  if (ms >= midnight) return clock(d);
  if (ms >= midnight - 86_400_000) return t("yesterday");
  if (ms >= midnight - 6 * 86_400_000) return weekday(d);
  return d.getFullYear() === new Date().getFullYear() ? day(d) : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}
export const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** A deadline in words: the day and hour, and how far off it is. */
export function deadline(due: string): { at: string; left: string; near: boolean } {
  const d = new Date(`${due.slice(0, 10)}T00:00:00`);
  const hour = due.slice(11, 16);
  const end = new Date(`${due.slice(0, 10)}T${hour || "23:59"}:00`);
  const days = Math.round((d.getTime() - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  const year = d.getFullYear() === new Date().getFullYear() ? "" : chinese() ? `${d.getFullYear()}年` : ` ${d.getFullYear()}`;
  const date = chinese() ? `${year}${day(d)} ${weekday(d)}` : `${weekday(d)} ${day(d)}${year}`;
  const past = end.getTime() < Date.now();
  return { at: hour ? `${date} ${hour}` : date, near: past || days === 0, left: past ? t("overdue") : days === 0 ? t("due_today") : days === 1 ? t("due_tomorrow") : t("due_in", { n: days }) };
}
