// What the interface and the core say to each other. The interface imports types only.
export type Address = { name: string; email: string };
/** The five every mailbox has, whatever the server calls them. */
export type Known = "inbox" | "sent" | "archive" | "trash" | "spam";
/** Or one of the person's own on the server: a stroke and the name the server knows it by. */
export type Folder = Known | `/${string}`;
/** `depth`: how many of the person's own folders it lies in. `path`: its name with theirs, `Uni/Thesis`. */
export type Own = { id: `/${string}`; name: string; depth: number; path?: string };
export type Language = "zh" | "en";
export type Attachment = { name: string; type: string; size: number };

/** What the AI says of one mail. It only ever suggests: nothing here acts on the mail. */
export type Digest = {
  subject: string;
  gist: string;
  points: string[];
  /** Something the user has to do, or null. */
  todo: string | null;
  /** Until when, in local time: `2026-12-25`, or `2026-12-25T18:00`. Null when the mail names no time. */
  due?: string | null;
  /** Whether it can leave the inbox, in one line: who wrote and what for. */
  archive: boolean;
  recall: string;
  /** The user's rule it falls under. */
  rule: string | null;
  /** What a person who wrote it waits to hear from the user, or null. Missing on summaries from before mailo asked for it. */
  reply?: string | null;
  /** What it fixes for a day or an hour, at most three. Missing on summaries from before mailo looked for it. */
  events?: Settled[];
};
/** An event an ordinary mail settles, without an invitation. */
export type Settled = { title: string; when: Made["when"]; where: string; /** The day, and the hour if there is one, as the mail says it: YYYY-MM-DDTHH:MM. */ said?: string };
/** The same as it is offered beside the mail. `there`: it is in a calendar already. */
export type Offered = Omit<Settled, "said"> & { key: string; there: boolean };

/** An event somebody invites to by mail, or calls off (`off`), as the mail says it. Times are in milliseconds; a whole day is a date, `until` is the day after the last. `says`: on a clock mailo cannot place. */
export type Invite = { uid: string; sequence: number; stamp: number; off: boolean; title: string; when: { start: number; end: number } | { day: string; until: string } | { says: string }; where: string;
  /** Where to join it online. */
  link?: string; organizer: Address | null; invited: Address[]; repeats?: "daily" | "weekly" | "monthly" | "yearly" | "other"; /** One time of a series: when it was to be at first. */ only?: string };

/** An event in a calendar that mailo reads. `answer`: "open" waits for the person's, "own" needs none. `free`: it takes no time. */
export type Happening = { id: string; calendar: string; uid: string; title: string; when: { start: number; end: number } | { day: string; until: string }; where: string; link?: string; /** Its page in the calendar's own program. */ web?: string; organizer: Address | null; invited: string[]; mine: boolean; answer: "open" | "accepted" | "tentative" | "declined" | "own"; off: boolean; free: boolean; series: boolean; /** Where a calendar server keeps it. */ file?: string; fileTag?: string; };
/** The hours around an invitation in the calendars of one address (`of`), and what of it lies at the same time. */
export type Day = { from: number; to: number; /** The invitation is for whole days. */ whole: boolean; start: number; end: number; of: string;
  blocks: { title: string; start: number; end: number; answer: Happening["answer"]; free: boolean }[]; /** Titles of what lasts the whole day. */ all: string[];
  /** `minutes`: 0 where one of them lasts the whole day. */
  clash: { title: string; minutes: number }[];
  /** Every calendar was read in full, `at` this time; `asking`: it is being read anew. */
  sure: boolean; at: number | null; asking: boolean;
  /** The invitation as the calendar has it. `moved`: to another time than the mail says. */
  event: { id: string; calendar: string; answer: Happening["answer"]; /** What is seen of it: handed back with an answer, so that no other meeting is answered. */ sight: string; web?: string; moved?: boolean } | null;
  may: boolean; why?: "missing" | "series" | "mine" | "off" | "other" };
export type Answer = "accepted" | "tentative" | "declined";
/** An event on the page of the calendar. `people`: how many are invited; `mail`: the one that brought it. */
export type Dated = Omit<Happening, "invited" | "mine" | "file" | "fileTag"> & { account: string; of: string; people: number; mail?: number; sight: string; /** Only for an event the person can change. */ revision?: string; may: boolean; why?: Day["why"] };
export type EventEdit = Pick<Happening, "title" | "where" | "when">;
export type EventChange = { of: string; calendar: string; event: string; revision: string } & ({ edit: EventEdit } | { remove: true });
/** An event the person wants to have, out of their own words. */
export type Made = { title: string; when: Happening["when"]; where: string; people: Address[] };
/** The same before they agreed to it. `of`: whose calendar; `unclear`: people whose address is not certain, with those it may be; `past`: it is over already. */
export type Planned = Made & { of: string; calendar: string; unclear: { name: string; maybe: Address[] }[]; clash: { title: string; minutes: number }[]; past: boolean };
/** `at`: when the oldest part of it was read. */
export type Calendar = { events: Dated[]; sure: boolean; at: number | null; asking: boolean };
/** The next events of one calendar, or with `past` its last ones, the latest first. */
export type Near = { events: Dated[]; past: boolean };
/** One calendar. `of` and `id` name it: whose, and which of theirs. `kind`: on the server of an account, or a file somebody publishes. */
export type OneCalendar = { of: string; id: string; name: string; /** The account it belongs to, or the site it comes from. */ whose: string; color: string; hidden: boolean; /** Whether events can be put into it; `into`: new ones go there. */ may: boolean; into: boolean; kind: "account" | "web"; at: number | null; /** Why it could not be read the last time. */ error?: string };
/** `offers`: mailboxes here whose calendars can be added without another password. */
export type Calendars = { list: OneCalendar[]; offers: { email: string; name: string; /** The person allows it on Microsoft's page. */ microsoft?: true }[]; /** Accounts, and how a new calendar is made there: by mailo, or on a page of theirs (`page`). */ homes: { of: string; whose: string; page?: string; microsoft?: true }[]; /** Events that did not get into a calendar, to be offered again. */ undone: Undone[] };
export type Undone = { id: string; made: Made & { of: string; calendar?: string }; reason: string };
/** An invitation that waits for an answer and came with no mail that is here. */
export type Waiting = Pick<Happening, "id" | "calendar" | "title" | "when" | "where" | "organizer" | "web" | "series"> & { of: string; sight: string };

export type Mail = {
  id: number;
  account: string;
  folder: Folder;
  from: Address;
  to: Address[];
  cc: Address[];
  subject: string;
  snippet: string;
  date: number;
  unread: boolean;
  starred: boolean;
  /** Passed (true) or failed (false) the receiving server's authentication; null when it did not say. */
  verified: boolean | null;
  attachments: Attachment[];
  digest: Digest | null;
  labels: number[];
  avatar: { initials: string; hue: number; picture?: string; badge?: string };
  /** It brings an invitation. */
  invites?: boolean;
};

export type Body = { replyTo: Address[]; text: string; html: string | null; remoteImages: boolean;
  /** `me`: which of the person's addresses is invited. `past`: a later mail says something else of it. */
  invite?: Invite & { me?: string; past?: "changed" | "off" };
  /** Written in another language than the summaries; `translated`: these are the translated words. */
  foreign: boolean; translated: boolean };
/** How far back the AI may go: so many of the newest mails, for each account by its address. The user always chooses. */
export type Past = Record<string, number>;
export type Draft = {
  id?: number;
  account: string;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  subject: string;
  html: string;
  text: string;
  /** The mail it answers or forwards; `quote` adds that mail's text below. */
  source?: { id: number; kind: "reply" | "forward" } | null;
  quote: boolean;
  /** Without a signature. */
  unsigned?: boolean;
  /** Another one of the user's signatures than the mailbox has. */
  sign?: number;
  /** The signature as it is shown, for `send`: null is none. */
  signature?: Signature | null;
  /** The same each time one mail is tried again, kept with the draft: a mail that may have gone out already is then not taken for a new one. */
  attempt?: string;
  files: { path: string; name: string; type: string; size: number }[];
  updated?: number;
  /** The window that wrote it last. */
  by?: string;
};

export type Account = { email: string; name: string; color: string; demo?: boolean; status: "ok" | "syncing" | "error"; error?: string;
  /** Whether the server reports new mail by itself; `null` until it is known. */
  push: boolean | null;
  /** How long the newest mail took from the mail server to this list, in milliseconds. */
  delay?: number;
  /** The person's own folders on the server, in its order. */
  folders: Own[];
  /** The one of `signatures` that stands under its mail. */
  signature?: number };
/** Words of one weight. */
export type Run = { text: string; bold?: boolean; italic?: boolean };
/** One of the user's signatures. `lines` keep their blanks: some are drawn with characters. `rich`: the same words with their weights. */
export type Signature = { id: number; name: string; lines: string[]; rich?: Run[][]; look: "plain" | "line" | "bar" | "formal" | "mono"; color: string };
/** What the AI asks before it designs one; every question may be passed over. */
export type Question = { ask: string; options: string[] };
/** `rule` says in plain words which mail belongs to it. `pinned`: it is also a part of the inbox, on top of the list. `learns`: what the user puts in and takes out by hand teaches it. Without a rule and without learning only the user adds it. */
export type Label = { id: number; name: string; color: string; rule: string; pinned: boolean; learns: boolean };
/** `due` as in `Digest`. */
export type Todo = { id: number; text: string; due: string | null; done: boolean; mail: number | null; from: string | null; account: string | null; /** When the person means to work on it. Nobody else sees that. */ at: { start: number; end: number } | null };
/** `text` may hold links to mails, written `[[id|words]]`. `title`: a small heading above it. */
export type Block = { title?: string; emoji?: string; /** To be done now, good to know, or can wait. */ level?: "now" | "know" | "wait"; text: string; items: string[] };
/** `range`: written about days the user chose, `since` up to but not including `until`. */
export type Briefing = { id: number; account: string; /** The senders of the mails it links to, by mail. */ faces: Record<number, Mail["avatar"]>; slot: "morning" | "afternoon" | "evening" | "range"; created: number; title: string; blocks: Block[]; since?: number; until?: number };
export type AiSettings = { kind: "anthropic" | "openai"; baseUrl: string; model: string; hasKey: boolean };
/** The pages the AI fills. Each has rules in the user's own words, and shows all accounts or the chosen ones. */
export type Desk = "triage" | "briefing" | "todos";
/** What mailo has learned from what the user does: plain sentences they can read and change. `seen`: how many of their actions are noted. */
export type Memory = { on: boolean; notes: string[]; seen: number };
export type Settings = { ideas: Past; rules: Record<Desk, string[]>; views: Record<Desk, string[]>; ai: AiSettings; summaryLanguage: Language; memory: Memory;
  /** How many of the newest inbox mails the AI reads when an account is new; whatever arrives later is always read. */
  readFirst: number };
/** A folder to move it to, or a mark. */
export type Action = Exclude<Folder, "sent"> | "read" | "unread" | "star" | "unstar" | "keep";
/** Something mailo proposes by itself. `key` stays the same as long as it is about the same thing: a no is remembered by it. */
export type Idea = { key: string; text: string; /** The mail it is about, or examples of the kind. */ mails: number[]; who?: Address; avatar?: Mail["avatar"]; account?: string; date?: number } & (
  /** Somebody waits for an answer; the user waits for one. */
  | { kind: "reply" | "chase" }
  /** A mail worth writing. `intent`: what it should say. */
  | { kind: "write"; to: Address[]; intent: string }
  | { kind: "label"; name: string; rule: string; pinned?: boolean });
/** How a mail stands to a label: given by the AI or the user, refused by the user, or nothing. */
export type Mark = { mail: number; label: number; state: string | null; at: number };
export type Server = { host: string; port: number; /** Begins in the open and turns to TLS then, as port 587 does. */ start?: boolean };

export type Api = {
  state(p: {}): { accounts: Account[]; signatures: Signature[]; settings: Settings; labels: Label[]; processing: number };
  /** `microsoft`: who signed in on Microsoft's page; the password is then the lasting token from there. */
  addAccount(p: { email: string; name: string; password: string; imap?: Server; smtp?: Server; microsoft?: { user: string; personal: boolean } }): null;
  removeAccount(p: { email: string }): null;
  /** Compares folders with the server: the five of every account, or `folders`, or those of one `account`. */
  sync(p: { folders?: Folder[]; account?: string }): null;
  /** Asks the server again which folders there are. */
  folders(p: { account: string }): null;
  /** Fetches the next older mail of a folder. `more`: whether there is still older. */
  older(p: { folder: Folder; account?: string }): { more: boolean };
  /** The computer woke up or changed networks (`lost`), or the user came back to the window. */
  wake(p: { lost: boolean }): null;
  list(p: { view: Folder | "starred" | "triage" | "all"; id?: number; account?: string | null; label?: number | null; query?: string; ids?: number[]; /** So many of the newest, after leaving out the first `offset`. */ limit: number; offset?: number }): { mails: Mail[]; total: number; unread: number; /** Unread inbox mail of each pinned label. */ pinned: Record<number, number> };
  /** What mailo proposes: mail to answer, to follow up, labels, mail to write. */
  ideas(p: {}): Idea[];
  /** The user wants none of it, or has done it. */
  dropIdea(p: { key: string }): null;
  /** The events a mail settles that are still to come and were not let go. */
  offered(p: { id: number }): Offered[];
  /** Offers one of them no more. `back`: offers it again. */
  letGo(p: { id: number; key: string; back?: boolean }): null;
  /** Looks for events in mails that were summarized before mailo did so, as far back as the person said. */
  findEvents(p: Past): null;
  /** `past`: the mail the AI may look through for ideas, once a day. `now`: at once. */
  setIdeas(p: { past: Past; now?: boolean }): null;
  /** `dark`: with its colors turned for a dark window. */
  /** `known`: what is here already is enough, a long mail is not fetched in full. */
  body(p: { id: number; dark?: boolean; original?: boolean; known?: boolean }): Body;
  /** What the calendars say of the time a mail invites to; null when there is none to look into. `ahead`: how many minutes this computer's clock is ahead of UTC then. */
  day(p: { mail: number; ahead: number }): Day | null;
  /** Answers an invitation; the organizer is told. */
  respond(p: { of: string; event: string; /** Which calendar it lies in: the same meeting may be in several. */ calendar?: string; answer: Answer; /** What the person saw of it. When it is another one by now, it is not answered. */ sight?: string }): null;
  waiting(p: {}): Waiting[];
  /** What lies between two times in all calendars; `quiet`: without asking for what is old. */
  calendar(p: { from: number; to: number; quiet?: boolean }): Calendar;
  /** Understands an event in the person's own words. `quick`: by rules alone, while they still type. Null: there is no time in it. */
  planEvent(p: { text: string; quick?: boolean; /** The hours the person marked. Their words may still move it, unless `hold`. */ slot?: { start: number; end: number }; hold?: boolean; /** The whole days it is on, whatever their words say. */ whole?: { day: string; until: string } }): Planned | null;
  changeEvent(p: EventChange): null;
  /** Puts it into the calendar; those invited get an invitation. */
  createEvent(p: Made & { of: string; calendar?: string; /** The one that did not get there, and is tried again. */ undone?: string; /** The mail that settles it. */ from?: { id: number; key: string } }): null;
  /** An event that did not get into the calendar is offered no more. */
  forgetEvent(p: { id: string }): null;
  calendars(p: {}): Calendars;
  /** When something is on in one calendar, also a hidden one: what is already known here. */
  near(p: { of: string; id: string }): Near;
  /** Adds the calendars of a mailbox that is here (`email`), of another account (`user`, `password`, and `server` where it is not known), or one published at an address (`url`). Tells their names.
   *  `microsoft`: the sign-in with which the person has just allowed the calendar of that mailbox. For one whose calendars are here it renews the permission. */
  addCalendar(p: { email?: string; user?: string; password?: string; server?: string; url?: string; name?: string; microsoft?: { user: string; refresh: string; /** An account of their own, not one of work or school. */ personal?: boolean } }): { of: string; names: string[] };
  /** Makes a new calendar in an account, on its server. */
  makeCalendar(p: { of: string; name: string; color?: string }): null;
  /** How a calendar looks here; nothing changes on its server. An empty name brings its own back. */
  setCalendar(p: { of: string; id: string; name?: string; color?: string; hidden?: boolean; /** New events go there. */ into?: boolean }): null;
  /** Takes all calendars of one account, or a published one, out of mailo. They stay where they are. */
  removeCalendar(p: { of: string }): null;
  images(p: { id: number; dark?: boolean; original?: boolean }): Body;
  /** Translates a mail into the language of the summaries; `body` and `images` then give the translation. */
  translateMail(p: { id: number }): null;
  /** "sent" only takes a move back. */
  act(p: { ids: number[]; action: Action | "sent" }): null;
  digest(p: { id: number }): Digest | null;
  saveAttachment(p: { id: number; index: number }): { path: string };
  contacts(p: { query: string }): Address[];
  /** Joins the pieces the interface wrote into the outbox folder to one file, kept there until the mail is sent. */
  attach(p: { parts: string[]; name: string; type: string }): Draft["files"][number];
  send(p: Draft): null;
  /** `apart`: somebody else had changed it meanwhile, so this version is a draft of its own. */
  saveDraft(p: Draft): { id: number; updated: number; apart: boolean };
  drafts(p: {}): Draft[];
  deleteDrafts(p: { ids: number[] }): null;
  /** `all`: of every mailbox, whichever the page of to-dos shows. */
  todos(p: { all?: boolean }): Todo[];
  addTodo(p: { text: string; due?: string | null; at?: { start: number; end: number } | null }): number | null;
  /** Makes a to-do out of a mail; `old` when there already is one. */
  makeTodo(p: { id: number }): { id: number; text: string; due: string | null; old: boolean };
  setTodo(p: { id: number; done?: boolean; due?: string | null; at?: { start: number; end: number } | null }): null;
  removeTodo(p: { id: number }): null;
  /** `past`: the mail already here that the AI looks through for it. */
  saveLabel(p: { id?: number; name: string; color: string; rule: string; pinned?: boolean; learns?: boolean; past?: Past }): { id: number };
  removeLabel(p: { id: number }): null;
  /** Tells how each mail stood to the label before, for `putMarks` to take it back. */
  labelMail(p: { ids: number[]; label: number; on: boolean }): Mark[];
  putMarks(p: { marks: Mark[] }): null;
  /** The user ticks mails on the page of suggestions, or takes the ticks off. */
  /** Answers with all that have no tick now; the higher `turn` is the newer. */
  spare(p: { ids: number[]; on: boolean }): { off: number[]; turn: number };
  setRules(p: { desk: Desk; rules: string[]; past?: Past }): null;
  setView(p: { desk: Desk; accounts: string[] }): null;
  setColor(p: { email: string; color: string }): null;
  /** Without `id` it is a new one. `use`: the mailboxes that have it from now on. */
  saveSignature(p: { signature: Omit<Signature, "id"> & { id?: number }; use?: string[] }): Signature;
  deleteSignature(p: { id: number }): null;
  /** Which signature a mailbox has; null is none. */
  useSignature(p: { email: string; id: number | null }): null;
  /** What the AI would like to know before it designs signatures; nothing when `wish` says enough. */
  askSignature(p: { email: string; wish: string }): Question[];
  /** Several to choose from. `now`: the one to change; `seen`: those of the last batch, which were not liked. */
  designSignatures(p: { email: string; wish: string; answers?: { ask: string; answer: string }[]; now?: Signature; seen?: string[][] }): Omit<Signature, "id">[];
  setLanguage(p: { language: Language }): null;
  setReadFirst(p: { count: number }): null;
  /** Has the AI read older inbox mail of accounts already here. */
  readPast(p: Past): null;
  setAi(p: { kind: AiSettings["kind"]; baseUrl: string; model: string; key?: string }): null;
  /** The newest of every mailbox the page shows. One about chosen days counts only if its number is above `after`. */
  briefing(p: { after?: number }): Briefing[];
  /** One for each mailbox, about what came since its last one, or about chosen days. `limit`: how many mails each may read. */
  makeBriefing(p: { since?: number; until?: number; limit?: number; accounts?: string[] }): Briefing[];
  /** How many mails came in those days, as far as this computer knows. */
  countBetween(p: { since: number; until: number }): { total: number };
  setMemory(p: { on?: boolean; notes?: string[]; forget?: boolean }): null;
  // The agent. The conversation is the core's; a window shows it.
  talk(p: {}): Talk;
  /** `past`: how many mails of each mailbox one question may read. `here`: what the user has in front of them. */
  say(p: { text: string; past: Past; look: Look; here?: { page?: string; mail?: number; picked?: number[]; todos?: number[]; /** The mails on the page of suggestions whose tick the user took off. */ unticked?: number[] } }): null;
  /** The answer to a plan: the lines the user left checked, or null for no. */
  decide(p: { item: number; ids: number[] | null }): null;
  undo(p: { item: number }): null;
  stopTalk(p: {}): null;
  newTalk(p: {}): null;
  complete(p: { before: string; context: string }): string | null;
  /** Writes a mail from a few words. `now`: what stands there already, to be changed as `wish` says. */
  compose(p: { account: string; wish: string; /** Whether a signature stands under it; else as the mailbox has it. */ signed?: boolean; to: Address[]; subject: string; source?: Draft["source"]; now?: string }): { subject: string; text: string };
  translate(p: { text: string }): string;
  // Where mailo runs. These are answered beside the window, never by a server.
  server(p: {}): ServerState;
  /** Whether a server answers there, how many mailboxes it has, whether it is untouched (`bare`), and how many are `here`. */
  tryServer(p: { link: string }): { address: string; accounts: number; bare: boolean; here: number };
  /** `bring`: takes the mailboxes of this computer along. The program has to be started anew afterwards, also when it fails. */
  useServer(p: { link: string; bring: boolean }): null;
  leaveServer(p: {}): null;
};
/** `refused`: it answers, but not to this window; `reason` says why. */
export type ServerState = { address: string | null; state: "here" | "connected" | "connecting" | "refused"; reason?: string };
/** Minutes before a timed event, days before an all-day event at 9 am. An empty list means off. */
export type Reminder = { timed?: number[]; days?: number[]; later?: { start: number; at: number } };
export type Reminders = Record<string, Reminder>;
/** How the window looks and behaves. The window keeps this itself and tells the agent; the agent asks for changes with a `look` event. */
export type Look = { interface_language?: Language | "system"; card_size?: "small" | "medium" | "large"; notifications?: boolean; reminders?: Reminders; reminder?: { key: string; rule: Reminder }; load_pictures?: boolean; completion?: boolean; /** Of mailo itself, where it can bring itself up to date. */ update?: { installed: string; newer?: string; notes?: string; /** It may not replace itself where it lies: the person gets the newer one from its page. */ by_hand?: true }; names?: Record<string, string> };
export type PlanItem = { id: number; mail?: number; title: string; note: string; from?: string; account?: string; date?: number; picked: boolean;
  /** What happens to this to-do. */
  todo?: { done?: boolean; remove?: boolean; due?: string | null; text?: string; /** When they mean to do it. */ at?: { start: number; end: number } | null } };
/** Something the agent wants to do and the user has to confirm: lines of text that come or go, and a list to choose from. */
export type Plan = { do: Exclude<Action, "keep"> | "label" | "unlabel" | "todos" | "rules" | "label_rule" | "unlabel_all" | "event" | "invite" | "event_edit" | "event_delete" | "answer" | "calendar_add" | "calendar_new" | "calendar_remove" | "calendar_let_go" | "update" | "find_events"; title: string; page?: Desk; name?: string; color?: string; guests?: boolean; /** Of an event. */ when?: Happening["when"]; lines: { mark: "+" | "-" | ""; text: string }[]; items: PlanItem[] };
/** `left`: how much was not taken back, since the person changed it later. `lost`: how many mails the mail server refused to change. */
type Undoable = { undo?: boolean; undone?: boolean; left?: number; lost?: number };
export type TalkItem =
  | { id: number; kind: "user"; text: string }
  | { id: number; kind: "agent"; text: string }
  /** A tool at work: `about` what, and how many. */
  | { id: number; kind: "did"; tool: string; state: "doing" | "done" | "failed"; about?: string; n?: number; /** Waiting for the mail servers. */ at?: "server" } & Undoable
  | { id: number; kind: "plan"; plan: Plan; state: "waiting" | "done" | "declined" | "passed"; n?: number } & Undoable
  /** What the answer cost. `long`: the conversation has grown so long that a new one is cheaper. */
  | { id: number; kind: "used"; mails: number; tokens: number; cached: number; long: boolean }
  | { id: number; kind: "wrong"; text: string; code?: "busy" | "long" | "empty" | "steps" | "cut" | "filtered" | "silent" }
  | { id: number; kind: "note"; text: string };
export type Talk = { items: TalkItem[]; busy: boolean };

/** What the core reports on its own: `changed` (reload lists), `state`, `picture` (a logo arrived), `ran`, `error`. */
/** A mail that has just come in, with what a notification says of it. */
/** `subject` and `snippet` are the AI's title and summary where it has read the mail in time. */
export type Arrival = { id: number; account: string; from: string; subject: string; snippet: string; avatar?: Mail["avatar"] };
export type Event =
  | { event: "changed" }
  | { event: "state" }
  /** What is known of the calendars changed. */
  | { event: "agenda" }
  /** Which calendars there are, or how one looks. */
  | { event: "calendars" }
  /** A new calendar is there. */
  | { event: "shelved"; ok: boolean; name: string; reason?: string }
  /** What became of an answer to an invitation. */
  | { event: "created"; ok: boolean; made: Made & { of: string; calendar?: string }; reason?: string }
  | { event: "responded"; ok: boolean; answer: Answer; title: string; reason?: string }
  | { event: "arrived"; mails: Arrival[] }
  | { event: "picture"; key: string; data: string }
  /** The AI went through past mail for a label (`name`) or for the rules of a page (`desk`). */
  | { event: "ran"; name?: string; desk?: Desk; found?: "events"; looked: number; hits: number }
  /** These parts of the conversation are new or changed. */
  | { event: "talk"; items: TalkItem[]; busy: boolean }
  | { event: "look"; look: Look }
  /** The window is to look for a newer mailo, or to put the version in place that the person said yes to. */
  | { event: "update"; install?: string }
  /** The agent ticks mails on the page of suggestions, or takes the ticks off. */
  | { event: "ticks"; off: number[]; turn: number }
  /** The agent shows something in the window. */
  | { event: "show"; ids?: number[]; name?: string; /** `quiet`: open it without having the AI read it. */ mail?: number; quiet?: boolean; page?: string; account?: string }
  | ({ event: "server" } & ServerState)
  | { event: "error"; message: string };

/** What the core says when the keychain keeps the passwords to itself. */
export const NOT_SENT = "A mail did not go out, and is in the drafts again";
export const NO_ORIGINAL = "The mail this one goes back to is not here any more";
export const TWICE = "This mail already has an open to-do";
export const SIGN_IN_AGAIN = "Microsoft wants you to sign in again";
export const CALENDAR_ASKS = "Microsoft wants you to allow the calendar";
export const OTHER_ACCOUNT = "This is another Microsoft account";
export const SIGN_IN_STOPPED = "The sign-in was given up";
export const IMAP_OFF = "IMAP is switched off for this mailbox";
export const NOT_REGISTERED = "This mailo is not registered with Microsoft yet";
export const TOO_BIG = "This mail is too big for this mailbox";
export const LOCKED = "The keychain did not let mailo read its passwords";
export const NO_CALENDARS = "No calendars were found there";
export const NOT_A_CALENDAR = "There is no calendar at this address";
export const NOT_MADE_HERE = "This account lets no program make a calendar";
export const CHANGED = "The event has changed. Look at it again first";
export const DEALT_WITH = "This one has been dealt with already";
export const CALENDAR_GONE = "This calendar is not here any more";
export const CALENDAR_HERE = "This calendar is here already";
