// Everything mailo knows, in one SQLite file. Passwords and keys are not in it: see secrets.ts.
import { Database } from "bun:sqlite";
import { tidy } from "./signature";
import { hue, initials, classify, registrableDomain, split } from "./avatars";
import { fuller, type Parsed } from "./mime";
import { inviteOf } from "./invite";
import { linked } from "./links";
import type { Address, AiSettings, Attachment, Briefing, Desk, Digest, Draft, Folder, Invite, Label, Language, Mail, Mark, Own, Past, Server, Signature, Todo } from "./types";

/** Of the file. */
export const VERSION = 11;
/** What a new mailo starts with. */
export const MODEL = "claude-sonnet-5-6";
export type AccountRow = { email: string; name: string; kind: "imap" | "demo"; color?: string; imap: Server; smtp: Server; /** Opened with tokens from Microsoft: who signed in there. */ microsoft?: string; /** The number of one of `signatures`. */ signature?: number; };
export type Row = {
  id: number; account: string; folder: Folder; uid: number | null; msgid: string; refs: string; sender: string; email: string; to_json: string; cc_json: string;
  subject: string; snippet: string; date: number; unread: number; starred: number; verified: number | null; attachments: string; text: string; html: string | null; partial: number; kept: number; reply_to: string; /** An `Invite`; empty: none, null: nobody has looked. */ invite: string | null;
};

/** Where the server has a mail: the number in the folder, and the folder's own. */
export type Spot = { folder: Folder; uid: number | null; validity: number | null };
/** A move the server was asked for and has not confirmed: where to, and how many copies lay there before. */
export type Way = { via: Folder | null; twin: number };
const plainly = (s: string) => s.replace(/\s+/g, " ").trim();
/** Whether a mail here and one on the server look the same: one Message-ID alone can stand on different mails. */
export const alike = (r: Pick<Row, "msgid" | "subject" | "email">, p: Parsed) => r.msgid === p.messageId && plainly(r.subject) === plainly(p.subject) && r.email.toLowerCase() === p.from.email.toLowerCase();
const start = (s: string) => plainly(s.slice(0, 6000)).slice(0, 1500);
type Content = { text: string; files: Attachment[]; whole: boolean };
const content = (r: Row): Content => ({ text: r.text, files: JSON.parse(r.attachments), whole: !r.partial });
/** Of a long mail there may be only the beginning: then as much is compared as both have. */
const equal = (a: Content, b: Content) => {
  if (a.whole && b.whole) return plainly(a.text) === plainly(b.text) && JSON.stringify(a.files) === JSON.stringify(b.files);
  return start(a.text) === start(b.text) && a.files.every((f, i) => !b.files[i] || b.files[i].name === f.name);
};
/** Whether they say the same as well, and bring the same files. `whole`: the other one is not just a beginning. */
export const same = (r: Row, p: Parsed, whole: boolean) => alike(r, p) && equal(content(r), { text: p.text, files: visible(p), whole });
export type Example = { in: boolean; from: string; subject: string };
export type Habit = { id: number; what: string; sender: string; email: string; subject: string; note: string };
export type Find = { words?: string[]; from?: string; with?: string; accounts?: string[]; folders?: Folder[]; ids?: number[]; since?: number; until?: number; unread?: boolean; starred?: boolean; files?: boolean; label?: number };
export type Found = Pick<Row, "id" | "account" | "folder" | "sender" | "email" | "to_json" | "subject" | "snippet" | "date" | "unread" | "starred" | "verified" | "attachments"> & { digest: string | null; labels: string; score: number };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (email TEXT PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mails (
  id INTEGER PRIMARY KEY, account TEXT NOT NULL, folder TEXT NOT NULL, uid INTEGER, msgid TEXT NOT NULL, refs TEXT NOT NULL, sender TEXT NOT NULL, email TEXT NOT NULL,
  to_json TEXT NOT NULL, cc_json TEXT NOT NULL, subject TEXT NOT NULL, snippet TEXT NOT NULL, date INTEGER NOT NULL, unread INTEGER NOT NULL, starred INTEGER NOT NULL,
  verified INTEGER, attachments TEXT NOT NULL, text TEXT NOT NULL, html TEXT, partial INTEGER NOT NULL, kept INTEGER NOT NULL DEFAULT 0, reply_to TEXT NOT NULL DEFAULT '[]', invite TEXT, UNIQUE (account, folder, uid));
CREATE INDEX IF NOT EXISTS mails_by_date ON mails (folder, date DESC);
CREATE INDEX IF NOT EXISTS mails_by_msgid ON mails (account, msgid);
CREATE TABLE IF NOT EXISTS folders (account TEXT NOT NULL, folder TEXT NOT NULL, validity INTEGER NOT NULL, low INTEGER, top INTEGER, name TEXT, PRIMARY KEY (account, folder));
CREATE TABLE IF NOT EXISTS moves (mail INTEGER PRIMARY KEY REFERENCES mails ON DELETE CASCADE, folder TEXT NOT NULL, uid INTEGER, validity INTEGER, via TEXT, twin INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS twins (mail INTEGER NOT NULL REFERENCES mails ON DELETE CASCADE, at TEXT NOT NULL, back TEXT NOT NULL, PRIMARY KEY (mail, at));
CREATE TABLE IF NOT EXISTS digests (mail INTEGER NOT NULL REFERENCES mails ON DELETE CASCADE, lang TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (mail, lang));
CREATE TABLE IF NOT EXISTS translations (mail INTEGER NOT NULL REFERENCES mails ON DELETE CASCADE, lang TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (mail, lang));
CREATE TABLE IF NOT EXISTS labels (id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, rule TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, learns INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS mail_labels (mail INTEGER NOT NULL REFERENCES mails ON DELETE CASCADE, label INTEGER NOT NULL REFERENCES labels ON DELETE CASCADE, state TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (mail, label));
CREATE TABLE IF NOT EXISTS todos (id INTEGER PRIMARY KEY, text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, mail INTEGER REFERENCES mails ON DELETE SET NULL, source TEXT UNIQUE, created INTEGER NOT NULL, due TEXT, dated INTEGER NOT NULL DEFAULT 0, account TEXT, starts INTEGER, ends INTEGER);
CREATE TABLE IF NOT EXISTS briefings (id INTEGER PRIMARY KEY, created INTEGER NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS drafts (id INTEGER PRIMARY KEY, updated INTEGER NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS habits (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, what TEXT NOT NULL, mail INTEGER NOT NULL, sender TEXT NOT NULL, email TEXT NOT NULL, subject TEXT NOT NULL, note TEXT NOT NULL, UNIQUE (mail, what));
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pictures (key TEXT PRIMARY KEY, data TEXT, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS events (owner TEXT NOT NULL, calendar TEXT NOT NULL, id TEXT NOT NULL, uid TEXT NOT NULL, day INTEGER NOT NULL, start INTEGER NOT NULL, stop INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (owner, calendar, id));
CREATE INDEX IF NOT EXISTS events_by_time ON events (owner, start);
CREATE TABLE IF NOT EXISTS gone (name TEXT PRIMARY KEY, id INTEGER NOT NULL);
${["mails", "todos", "drafts", "labels", "habits"].map((t) => `CREATE TRIGGER IF NOT EXISTS ${t}_gone AFTER DELETE ON ${t} BEGIN INSERT INTO gone VALUES ('${t}', old.id) ON CONFLICT (name) DO UPDATE SET id = max(id, excluded.id); END;`).join("\n")}`;
/** A number no row ever had: a plan or an undo that still speaks of a deleted mail must not hit another one. */
const next = (t: string) => `(SELECT max(coalesce((SELECT max(id) FROM ${t}), 0), coalesce((SELECT id FROM gone WHERE name = '${t}'), 0)) + 1)`;

/** Which copy of a mail speaks for it when it lies in several folders: any of the five, then the archive (Gmail's holds everything), then the person's own folders. */
const rank = (m: string) => `(CASE WHEN ${m}.folder LIKE '/%' THEN 2 WHEN ${m}.folder = 'archive' THEN 1 ELSE 0 END)`;
/** While a mail is on its way to a folder that already has a copy, the copy is not shown beside it. */
const CALM = "NOT EXISTS (SELECT 1 FROM moves v CROSS JOIN mails x ON x.id = v.mail WHERE x.id <> m.id AND m.msgid <> '' AND x.msgid = m.msgid AND x.account = m.account AND x.folder = m.folder)";
const once = (within = "") => `${CALM} AND (m.msgid = '' OR ${rank("m")} = 0 OR NOT EXISTS (SELECT 1 FROM mails o WHERE ${within}o.account = m.account AND o.msgid = m.msgid AND o.id <> m.id AND (${rank("o")} < ${rank("m")} OR (${rank("o")} = 2 AND ${rank("m")} = 2 AND o.id < m.id))))`;
const ONCE = once();
const place = (folder: string) => (folder[0] === "/" ? 2 : folder === "archive" ? 1 : 0);

const NONE: Record<Desk, string[]> = { triage: [], briefing: [], todos: [] };

export class Store {
  readonly db: Database;
  constructor(path: string) {
    this.db = new Database(path, { create: true, strict: true });
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA);
    this.upgrade();
  }
  /** Brings a file written by an earlier mailo up to date. */
  private upgrade() {
    const from = this.db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version;
    if (from < 2) this.db.transaction(() => {
      const has = new Set(this.db.query<{ name: string }, []>("SELECT name FROM pragma_table_info('todos')").all().map((c) => c.name));
      // `dated`: the user set the time themselves.
      if (!has.has("due")) this.db.exec("ALTER TABLE todos ADD COLUMN due TEXT");
      if (!has.has("dated")) this.db.exec("ALTER TABLE todos ADD COLUMN dated INTEGER NOT NULL DEFAULT 0");
      // These pages show all mailboxes or one.
      const v = this.get<Partial<Record<Desk, string[]>>>("views", {});
      for (const desk of ["briefing", "todos"] as const) if ((v[desk]?.length ?? 0) > 1) this.set("views", { ...this.get("views", {}), [desk]: [] });
    })();
    if (from < 1) this.db.transaction(() => {
      // Logos that could not be drawn are looked for again.
      this.db.exec("DELETE FROM pictures WHERE data IS NULL");
      const old = this.get<unknown>("rules", null);
      if (Array.isArray(old)) this.set("rules", { triage: old, briefing: old, todos: old });
      // Mail that was read by its stub ("view in browser") is read again by what it says.
      for (const m of this.db.query<{ id: number; text: string; html: string }, []>("SELECT id, text, html FROM mails WHERE html IS NOT NULL AND length(text) <= 600").all()) {
        const text = fuller(m.text, m.html);
        if (text === m.text) continue;
        this.db.query("UPDATE mails SET text = ?, snippet = ? WHERE id = ?").run(text, snippet(text), m.id);
        this.db.query("DELETE FROM digests WHERE mail = ?").run(m.id);
        this.db.query("DELETE FROM todos WHERE mail = ? AND done = 0").run(m.id);
      }
    })();
    // To-dos from before there were deadlines are looked through for one, once.
    if (from < 3) this.set("undated", this.db.query<{ id: number }, []>("SELECT id FROM todos WHERE done = 0 AND mail IS NOT NULL AND due IS NULL AND NOT dated ORDER BY id DESC").all().map((t) => t.id));
    // What is starred already says something about the user.
    if (from < 4) this.db.exec("INSERT OR IGNORE INTO habits (at, what, mail, sender, email, subject, note) SELECT date, 'star', id, sender, email, substr(subject, 1, 120), '' FROM (SELECT * FROM mails WHERE starred = 1 AND folder NOT IN ('trash', 'spam', 'sent') ORDER BY date DESC LIMIT 60) ORDER BY date");
    if (from < 5) this.db.transaction(() => {
      const has = (t: string, c: string) => this.db.query("SELECT 1 FROM pragma_table_info(?) WHERE name = ?").get(t, c);
      for (const [t, c, kind] of [["folders", "low", "INTEGER"], ["folders", "top", "INTEGER"], ["labels", "pinned", "INTEGER NOT NULL DEFAULT 0"], ["labels", "learns", "INTEGER NOT NULL DEFAULT 1"], ["mail_labels", "at", "INTEGER NOT NULL DEFAULT 0"]]) {
        if (!has(t, c)) this.db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${kind}`);
      }
      // A label the user made without a rule was theirs alone to give.
      this.db.exec("UPDATE labels SET learns = 0 WHERE rule = ''");
    })();
    if (from < 7) this.db.transaction(() => {
      const has = (t: string, c: string) => this.db.query("SELECT 1 FROM pragma_table_info(?) WHERE name = ?").get(t, c);
      for (const [t, c, kind] of [["folders", "name", "TEXT"], ["todos", "account", "TEXT"], ["moves", "via", "TEXT"], ["moves", "twin", "INTEGER NOT NULL DEFAULT 0"]]) if (!has(t, c)) this.db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${kind}`);
      // What an earlier mailo left without a number was on its way when it stopped: it is looked for in every folder.
      this.db.exec("INSERT OR IGNORE INTO moves (mail, folder) SELECT id, '' FROM mails WHERE uid IS NULL AND folder <> 'sent' AND account IN (SELECT email FROM accounts WHERE json_extract(json, '$.kind') = 'imap')");
    })();
    // There was one signature for each mailbox, kept with it.
    if (from < 8) this.db.transaction(() => {
      const all = this.signatures;
      for (const a of this.accounts()) {
        const old = a.signature as unknown;
        if (!old || typeof old !== "object") continue;
        const id = Math.max(0, ...all.map((s) => s.id)) + 1;
        all.push(tidy({ ...(old as Signature), id, name: (old as Signature).lines?.[0] ?? a.email }));
        this.saveAccount({ ...a, signature: id });
      }
      if (all.length) { this.set("signatures", all); this.set("signature", Math.max(...all.map((s) => s.id))); }
      // Its successor, at the same price.
      const service = this.ai;
      if (service.model === "claude-sonnet-5" && service.kind === "anthropic" && /^https:\/\/api\.anthropic\.com(\/|$)/.test(service.baseUrl)) this.set("ai", { ...service, model: MODEL });
    })();
    if (from < 10 && !this.db.query("SELECT 1 FROM pragma_table_info('mails') WHERE name = 'invite'").get()) this.db.exec("ALTER TABLE mails ADD COLUMN invite TEXT");
    // When a to-do is to be worked on.
    if (from < 11) for (const c of ["starts", "ends"]) if (!this.db.query("SELECT 1 FROM pragma_table_info('todos') WHERE name = ?").get(c)) this.db.exec(`ALTER TABLE todos ADD COLUMN ${c} INTEGER`);
    this.db.exec("CREATE INDEX IF NOT EXISTS mails_invited ON mails (account) WHERE invite > ''");
    // A to-do whose mail goes still says which mailbox it is from.
    this.db.exec("CREATE TRIGGER IF NOT EXISTS todos_from BEFORE DELETE ON mails BEGIN UPDATE todos SET account = old.account WHERE mail = old.id; END");
    // One open to-do for each mail. What there is already too many of stays on the list, as one the user wrote.
    this.db.exec("UPDATE todos SET account = (SELECT account FROM mails WHERE id = mail), mail = NULL WHERE done = 0 AND mail IS NOT NULL AND id NOT IN (SELECT min(id) FROM todos WHERE done = 0 AND mail IS NOT NULL GROUP BY mail)");
    this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS todos_open ON todos (mail) WHERE mail IS NOT NULL AND done = 0");
    this.db.exec(`PRAGMA user_version = ${VERSION}`);
  }

  get<T>(key: string, fallback: T): T {
    const r = this.db.query<{ json: string }, [string]>("SELECT json FROM settings WHERE key = ?").get(key);
    return r ? JSON.parse(r.json) : fallback;
  }
  set(key: string, value: unknown) { this.db.query("INSERT OR REPLACE INTO settings VALUES (?, ?)").run(key, JSON.stringify(value)); }
  drop(key: string) { this.db.query("DELETE FROM settings WHERE key = ?").run(key); }
  /** All settings whose name begins like this. */
  under<T>(start: string): [string, T][] { return this.db.query<{ key: string; json: string }, [string]>("SELECT key, json FROM settings WHERE substr(key, 1, length(?1)) = ?1").all(start).map((r) => [r.key, JSON.parse(r.json)]); }
  get signatures() { return this.get<Signature[]>("signatures", []); }
  /** The language of the summaries until the user chooses one. */
  first: Language = "zh";
  get language() { return this.get<Language>("language", this.first); }
  get readFirst() { return this.get<number>("readFirst", 30); }
  /** The oldest inbox mail of an account that the AI reads unasked. */
  /** How many inbox mails of an account the AI reads at first, or as many as the user asked for since. */
  depth(email: string) { return this.get<number>(`depth:${email}`, this.readFirst); }
  start(email: string) { return this.get<{ date: number; uid: number } | null>(`start:${email}`, null); }
  setStart(email: string) {
    const last = this.db.query<{ date: number; uid: number | null }, [string, number]>("SELECT date, uid FROM mails WHERE account = ? AND folder = 'inbox' ORDER BY date DESC, uid DESC LIMIT 1 OFFSET ?").get(email, this.depth(email) - 1);
    this.set(`start:${email}`, { date: last?.date ?? 0, uid: Math.max(0, last?.uid ?? 0) });
  }
  get rules() { return { ...NONE, ...this.get<Partial<Record<Desk, string[]>>>("rules", {}) }; }
  /** The accounts each page shows; none means all. */
  get views(): Record<Desk, string[]> {
    const v = { ...NONE, ...this.get<Partial<Record<Desk, string[]>>>("views", {}) };
    const here = new Set(this.accounts().map((a) => a.email));
    return Object.fromEntries(Object.entries(v).map(([k, l]) => [k, l.filter((e) => here.has(e))])) as Record<Desk, string[]>;
  }
  get ai() { return this.get<Omit<AiSettings, "hasKey">>("ai", { kind: "anthropic", baseUrl: "https://api.anthropic.com", model: MODEL }); }

  /** Whether nobody has done anything here yet, so that nothing is lost when another file takes its place. */
  get bare() { return !["accounts", "mails", "drafts", "labels", "todos"].some((t) => this.db.query(`SELECT 1 FROM ${t} LIMIT 1`).get()) && !["ai", "rules", "signatures", "notes", "learning", "readFirst", "language", "views", "ideaPast"].some((k) => this.db.query("SELECT 1 FROM settings WHERE key = ?").get(k)); }
  accounts(): AccountRow[] { return this.db.query<{ json: string }, []>("SELECT json FROM accounts ORDER BY rowid").all().map((r) => JSON.parse(r.json)); }
  saveAccount(a: AccountRow) { this.db.query("INSERT INTO accounts VALUES (?, ?) ON CONFLICT(email) DO UPDATE SET json = excluded.json").run(a.email, JSON.stringify(a)); }
  removeAccount(email: string) {
    this.db.transaction(() => {
      this.db.query("DELETE FROM todos WHERE mail IN (SELECT id FROM mails WHERE account = ?)").run(email);
      this.db.query("DELETE FROM todos WHERE account = ?").run(email);
      this.db.query("DELETE FROM habits WHERE mail IN (SELECT id FROM mails WHERE account = ?)").run(email);
      for (const t of ["mails", "folders"]) this.db.query(`DELETE FROM ${t} WHERE account = ?`).run(email);
      this.db.query("DELETE FROM settings WHERE key IN (?, ?, ?)").run(`start:${email}`, `depth:${email}`, `folders:${email}`);
      this.db.query("DELETE FROM briefings WHERE json_extract(json, '$.about') = ?").run(JSON.stringify([email]));
      this.db.query("DELETE FROM accounts WHERE email = ?").run(email);
      this.set("thoughts", this.get<{ mails: number[] }[]>("thoughts", []).filter((t) => t.mails.some((id) => this.mail(id))));
    })();
  }

  own(email: string) { return this.get<Own[]>(`folders:${email}`, []); }
  /** Which folders of the person's own the server has now. What lay in one that is gone goes too, but not what is still on its way there. Tells whether anything changed. */
  setOwn(email: string, list: Own[]): boolean {
    if (JSON.stringify(list) === JSON.stringify(this.own(email))) return false;
    this.db.transaction(() => {
      this.set(`folders:${email}`, list);
      const left = JSON.stringify(list.map((f) => f.id));
      for (const m of this.db.query<{ id: number }, [string, string]>("SELECT id FROM mails WHERE account = ? AND folder LIKE '/%' AND folder NOT IN (SELECT value FROM json_each(?)) AND id NOT IN (SELECT mail FROM moves)").all(email, left)) this.remove(m.id);
      this.db.query("DELETE FROM folders WHERE account = ? AND folder LIKE '/%' AND folder NOT IN (SELECT value FROM json_each(?))").run(email, left);
    })();
    return true;
  }

  mail(id: number) { return this.db.query<Row, [number]>("SELECT * FROM mails WHERE id = ?").get(id); }
  /** Adds a mail, or gives the copy moved here earlier its place on the server. */
  add(account: string, folder: Folder, uid: number | null, m: Parsed, extra: { unread: boolean; starred: boolean; verified: boolean | null; partial: boolean; date?: number }): { id: number; fresh: boolean } {
    if (uid !== null) {
      const like = this.db.query<Row, [string, string, string]>("SELECT * FROM mails WHERE account = ? AND folder = ? AND msgid = ? AND (uid IS NULL OR uid < 0)").all(account, folder, m.messageId)
        // Without one, a mail of which only the beginning can be compared must have come at the same time too.
        // What was sent from here is known by its Message-ID alone. Everything else must look the same too: there are different mails with one Message-ID, and mails with none.
        .filter((r) => (m.messageId && r.uid === null && folder === "sent") || (same(r, m, !extra.partial) && (m.messageId || r.date === extra.date || (!r.partial && !extra.partial))));
      const moved = like.find((r) => r.date === extra.date) ?? like[0];
      // A mail without a Message-ID is told by the time it came, which a folder built anew may count from then on.
      // Microsoft gives what it sends a Message-ID of its own and builds the text anew.
      if (!moved && folder === "sent" && this.accounts().find((a) => a.email === account)?.microsoft) {
        const to = (l: { email: string }[]) => l.map((x) => x.email.toLowerCase()).sort().join();
        const mine = this.db.query<Row, [string, number]>("SELECT * FROM mails WHERE account = ? AND folder = 'sent' AND uid IS NULL AND abs(date - ?) < 600000 ORDER BY date").all(account, extra.date || m.date)
          .find((r) => plainly(r.subject) === plainly(m.subject) && to(JSON.parse(r.to_json)) === to(m.to));
        if (mine) { this.db.query("UPDATE mails SET uid = ?, msgid = ? WHERE id = ?").run(uid, m.messageId || mine.msgid, mine.id); return { id: mine.id, fresh: false }; }
      }
      if (moved) { this.db.query("UPDATE mails SET uid = ?1, date = CASE WHEN msgid = '' THEN coalesce(?3, date) ELSE date END WHERE id = ?2").run(uid, moved.id, extra.date || null); return { id: moved.id, fresh: false }; }
    }
    const { id } = this.db.query<{ id: number }, Record<string, string | number | null>>(`INSERT INTO mails (id, account, folder, uid, msgid, refs, sender, email, to_json, cc_json, subject, snippet, date, unread, starred, verified, attachments, text, html, partial, reply_to, invite)
      VALUES (${next("mails")}, $account, $folder, $uid, $msgid, $refs, $sender, $email, $to, $cc, $subject, $snippet, $date, $unread, $starred, $verified, $attachments, $text, $html, $partial, $reply, $invite) RETURNING id`).get({
      account, folder, uid, msgid: m.messageId, refs: m.references, sender: m.from.name, email: m.from.email, to: JSON.stringify(m.to), cc: JSON.stringify(m.cc), subject: m.subject,
      snippet: snippet(m.text), date: extra.date || m.date, unread: +extra.unread, starred: +extra.starred, verified: extra.verified === null ? null : +extra.verified,
      attachments: JSON.stringify(visible(m)), text: m.text, html: m.html, partial: +extra.partial, reply: JSON.stringify(m.replyTo), invite: extra.partial ? null : invitation(m),
    })!;
    // Another copy of a mail that is here has its labels too.
    for (const other of this.copies(id)) if (other !== id) this.db.query("INSERT OR IGNORE INTO mail_labels (mail, label, state, at) SELECT ?1, label, state, at FROM mail_labels WHERE mail = ?2").run(id, other);
    return { id, fresh: true };
  }
  complete(id: number, m: Parsed) {
    this.db.query("UPDATE mails SET text = ?, html = ?, attachments = ?, snippet = ?, invite = ?, partial = 0 WHERE id = ?").run(m.text, m.html, JSON.stringify(visible(m)), snippet(m.text), invitation(m), id);
  }

  /** Notes what a mail of which it was not known yet invites to. */
  invited(id: number, m: Parsed) { this.db.query("UPDATE mails SET invite = ? WHERE id = ?").run(invitation(m), id); }
  /** All that the mails of an account invite to, the newest last, and who sent each. */
  invitedTo(account: string): { invite: Invite; mail: number; email: string; verified: number | null }[] { return this.db.query<{ id: number; invite: string; email: string; verified: number | null }, [string]>("SELECT id, invite, email, verified FROM mails WHERE account = ? AND invite > '' ORDER BY date").all(account).map((r) => ({ invite: JSON.parse(r.invite) as Invite, mail: r.id, email: r.email, verified: r.verified })); }
  /** What other mails of the account say of an event, by its UID. */
  invites(account: string, uid: string): (Invite & { mail: number; email: string; verified: number | null })[] {
    return this.db.query<{ id: number; invite: string; email: string; verified: number | null }, [string]>("SELECT id, invite, email, verified FROM mails WHERE account = ? AND invite > ''").all(account).map((r) => ({ ...(JSON.parse(r.invite) as Invite), mail: r.id, email: r.email, verified: r.verified })).filter((i) => i.uid === uid);
  }

  /** Hands what is known of a mail to its other copy in the account, when one is about to go. */
  inherit(from: number, to: number) {
    // What the user said about a label counts more than what the AI thought.
    this.db.query("UPDATE mail_labels SET state = o.state, at = o.at FROM mail_labels o WHERE mail_labels.mail = ?1 AND o.mail = ?2 AND o.label = mail_labels.label AND mail_labels.state = 'ai' AND o.state <> 'ai'").run(to, from);
    for (const t of ["digests", "mail_labels", "todos"]) this.db.query(`UPDATE OR IGNORE ${t} SET mail = ? WHERE mail = ?`).run(to, from);
  }
  remove(id: number) {
    const m = this.mail(id);
    if (!m) return;
    const twin = this.copies(id).find((x) => x !== id);
    if (twin) this.inherit(id, twin);
    this.db.query("DELETE FROM mails WHERE id = ?").run(id);
  }
  /** The number the server gave a folder: with another one, the numbers of its mail mean other mail. */
  validity(account: string, folder: Folder) { return this.db.query<{ validity: number }, [string, string]>("SELECT validity FROM folders WHERE account = ? AND folder = ?").get(account, folder)?.validity ?? null; }
  /** Notes a folder's number and its name on the server. When either is another than before, its mail keeps no number (below zero) until it is found again. */
  renumber(account: string, folder: Folder, validity: number, name: string) {
    const old = this.db.query<{ validity: number; name: string | null }, [string, string]>("SELECT validity, name FROM folders WHERE account = ? AND folder = ?").get(account, folder);
    // An earlier mailo did not note the name.
    if (old?.validity === validity && (old.name ?? name) === name) { if (!old.name) this.db.query("UPDATE folders SET name = ? WHERE account = ? AND folder = ?").run(name, account, folder); return; }
    this.db.transaction(() => {
      // What mailo took for the trash, say, is a folder like any other now: its mail stays there.
      const former = old?.name && old.name !== name ? `/${old.name}` as const : null;
      if (former && this.own(account).some((f) => f.id === former)) {
        this.db.query("UPDATE OR IGNORE mails SET folder = ?, uid = CASE WHEN uid > 0 THEN -id ELSE uid END WHERE account = ? AND folder = ? AND uid IS NOT NULL").run(former, account, folder);
      }
      this.db.query("UPDATE mails SET uid = -id WHERE account = ? AND folder = ? AND uid IS NOT NULL").run(account, folder);
      this.db.query("INSERT OR REPLACE INTO folders (account, folder, validity, name) VALUES (?, ?, ?, ?)").run(account, folder, validity, name);
    })();
  }
  /** Shows a mail in another folder, and remembers where the server has it until that has moved it too. */
  move(id: number, folder: Folder, from: Spot) {
    this.db.transaction(() => {
      this.db.query("INSERT OR IGNORE INTO moves (mail, folder, uid, validity) VALUES (?, ?, ?, ?)").run(id, from.folder, from.uid, from.validity);
      this.db.query("UPDATE mails SET folder = ?, uid = NULL WHERE id = ?").run(folder, id);
    })();
  }
  moves() { return this.db.query<Spot & Way & { mail: number; account: string }, []>("SELECT v.*, m.account FROM moves v JOIN mails m ON m.id = v.mail").all(); }
  going(id: number) { return !!this.db.query("SELECT 1 FROM moves WHERE mail = ?").get(id); }
  /** Where the server has a mail now that is still to go further, and what it is being told to do with it. */
  passes(id: number, at: Spot & Way) { this.db.query("UPDATE moves SET folder = ?, uid = ?, validity = ?, via = ?, twin = ? WHERE mail = ?").run(at.folder, at.uid, at.validity, at.via, at.twin, id); }
  /** The server is done with a mail: it lies there. */
  settle(id: number, at: Spot) {
    this.db.transaction(() => {
      const m = this.mail(id);
      if (!m || !this.db.query("DELETE FROM moves WHERE mail = ?").run(id).changes) return;
      const own = this.own(m.account);
      // It came back to a folder that is gone meanwhile.
      if (at.folder[0] === "/" && own.length && !own.some((f) => f.id === at.folder)) return this.remove(id);
      this.place(id, at.folder, at.uid === null || (at.uid > 0 && at.validity !== null && at.validity === this.validity(m.account, at.folder)) ? at.uid : -id);
    })();
  }
  /** Puts a mail in another folder, in the place of what is known there under the same number. Without a number the mail is only here; below zero, the server has it under a number still to be found. */
  place(id: number, folder: Folder, uid: number | null) {
    const m = this.mail(id);
    if (!m) return;
    this.db.transaction(() => {
      const others = uid !== null && uid > 0 ? this.db.query<{ id: number }, [string, string, number, number]>("SELECT id FROM mails WHERE account = ? AND folder = ? AND id <> ? AND uid = ?").all(m.account, folder, id, uid) : [];
      for (const o of others) { this.inherit(o.id, id); this.db.query("DELETE FROM mails WHERE id = ?").run(o.id); }
      this.db.query("UPDATE mails SET folder = ?, uid = ? WHERE id = ?").run(folder, uid, id);
    })();
  }
  /** On Gmail: a mail was moved to where a copy of it already lay. Taking that back must leave the copy there. */
  twin(id: number, at: Folder) { return this.db.query<{ back: Folder }, [number, string]>("SELECT back FROM twins WHERE mail = ? AND at = ?").get(id, at)?.back ?? null; }
  setTwin(id: number, at: Folder, back: Folder | null) {
    if (back) this.db.query("INSERT OR REPLACE INTO twins VALUES (?, ?, ?)").run(id, at, back); else this.db.query("DELETE FROM twins WHERE mail = ? AND at = ?").run(id, at);
  }

  list(p: { view: Folder | "starred" | "triage" | "all"; id?: number; account?: string | null; label?: number | null; query?: string; ids?: number[]; limit: number; offset?: number }): { mails: Mail[]; total: number } {
    // Gmail's archive holds every mail; the ones also elsewhere show there only. One of the person's own folders shows all it has.
    const once = p.id ? "m.id = $id" : p.view[0] === "/" ? CALM : ONCE;
    const where = [once];
    const args: Record<string, string | number> = { lang: this.language };
    if (p.id) args.id = p.id;
    if (p.ids) { where.push("m.id IN (SELECT value FROM json_each($ids))"); args.ids = JSON.stringify(p.ids); }
    const only = p.view === "triage" ? this.views.triage : [];
    if (only.length) { where.push(`m.account IN (${only.map((_, i) => `$a${i}`).join(", ")})`); only.forEach((e, i) => (args[`a${i}`] = e)); }
    if (p.id || p.ids) ;
    else if (p.view === "starred") where.push("m.starred = 1 AND m.folder NOT IN ('trash', 'spam')");
    else if (p.view === "triage") where.push("m.folder = 'inbox' AND m.kept = 0 AND json_extract(d.json, '$.archive') = 1");
    else if (p.view === "all") where.push("m.folder NOT IN ('trash', 'spam')");
    else { where.push("m.folder = $folder"); args.folder = p.view; }
    if (p.account) { where.push("m.account = $account"); args.account = p.account; }
    if (p.label) { where.push("EXISTS (SELECT 1 FROM mail_labels l WHERE l.mail = m.id AND l.label = $label AND l.state <> 'no')"); args.label = p.label; }
    (p.query ?? "").split(/\s+/).filter(Boolean).slice(0, 8).forEach((w, i) => {
      where.push(`(m.subject LIKE $q${i} ESCAPE '\\' OR m.sender LIKE $q${i} ESCAPE '\\' OR m.email LIKE $q${i} ESCAPE '\\' OR m.text LIKE $q${i} ESCAPE '\\' OR d.json LIKE $q${i} ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM mail_labels l JOIN labels n ON n.id = l.label WHERE l.mail = m.id AND l.state <> 'no' AND n.name LIKE $q${i} ESCAPE '\\'))`);
      args[`q${i}`] = `%${w.replace(/[\\%_]/g, "\\$&")}%`;
    });
    const from = `FROM mails m LEFT JOIN digests d ON d.mail = m.id AND d.lang = $lang WHERE ${where.join(" AND ")}`;
    const total = this.db.query<{ n: number }, Record<string, string | number>>(`SELECT count(*) n ${from}`).get(args)!.n;
    const rows = this.db.query<Row & { digest: string | null; labels: string }, Record<string, string | number>>(`SELECT m.id, account, folder, sender, email, to_json, cc_json, subject, snippet, date, unread, starred, verified, attachments, invite, d.json digest,
      (SELECT json_group_array(l.label) FROM mail_labels l WHERE l.mail = m.id AND l.state <> 'no') labels ${from} ORDER BY date DESC, m.id DESC LIMIT $limit OFFSET $offset`).all({ ...args, limit: p.limit, offset: p.offset ?? 0 });
    return { mails: rows.map(present), total };
  }
  /** How far back every one of these mailboxes is complete on this computer. A folder that is here as a whole goes back for ever, but nobody knows that without the server. */
  reach(accounts: string[], folder: Folder): number {
    return Math.max(0, ...accounts.map((a) => this.db.query<{ d: number | null }, [string, string, number]>("SELECT min(date) d FROM (SELECT date FROM mails WHERE account = ? AND folder = ? AND uid > 0 ORDER BY uid DESC LIMIT ?)").get(a, folder, folder === "inbox" ? 200 : folder === "trash" || folder === "spam" ? 50 : 100)?.d ?? 0));
  }
  /** Finds mail by any mix of conditions, newest first. `score` says how well the words fit; a hit in the subject or the sender weighs most. */
  find(p: Find): Found[] {
    const args: Record<string, string | number> = { lang: this.language, folders: JSON.stringify(p.folders ?? ["inbox", "archive", "sent"]) };
    const where = [`(m.folder IN (SELECT value FROM json_each($folders))${p.folders ? "" : " OR m.folder LIKE '/%'"})`, ...(p.ids ? [] : [p.folders ? once("o.folder IN (SELECT value FROM json_each($folders)) AND ") : ONCE])];
    const has = (name: string, text: string, columns: string[]) => { args[name] = `%${text.replace(/[\\%_]/g, "\\$&")}%`; return `(${columns.map((c) => `${c} LIKE $${name} ESCAPE '\\'`).join(" OR ")})`; };
    if (p.accounts) { where.push("m.account IN (SELECT value FROM json_each($accounts))"); args.accounts = JSON.stringify(p.accounts); }
    if (p.ids) { where.push("m.id IN (SELECT value FROM json_each($ids))"); args.ids = JSON.stringify(p.ids); }
    if (p.from) where.push(has("from", p.from, ["m.sender", "m.email"]));
    if (p.with) where.push(has("with", p.with, ["m.sender", "m.email", "m.to_json", "m.cc_json"]));
    if (p.since) { where.push("m.date >= $since"); args.since = p.since; }
    if (p.until) { where.push("m.date < $until"); args.until = p.until; }
    if (p.unread !== undefined) where.push(`m.unread = ${+p.unread}`);
    if (p.starred !== undefined) where.push(`m.starred = ${+p.starred}`);
    if (p.files !== undefined) where.push(`(m.attachments <> '[]') = ${+p.files}`);
    if (p.label) { where.push("EXISTS (SELECT 1 FROM mail_labels l WHERE l.mail = m.id AND l.label = $label AND l.state <> 'no')"); args.label = p.label; }
    const words = (p.words ?? []).filter((w) => w.trim()).slice(0, 12);
    const score = words.map((w, i) => `4 * ${has(`w${i}`, w.trim(), ["m.subject", "m.sender", "m.email"])} + 2 * coalesce(${has(`w${i}`, w.trim(), ["d.json"])}, 0) + ${has(`w${i}`, w.trim(), ["m.text"])}`).join(" + ") || "0";
    return this.db.query<Found, Record<string, string | number>>(`SELECT * FROM (SELECT m.id, m.account, m.folder, m.sender, m.email, m.to_json, m.subject, m.snippet, m.date, m.unread, m.starred, m.verified, m.attachments, d.json digest,
      (SELECT json_group_array(l.label) FROM mail_labels l WHERE l.mail = m.id AND l.state <> 'no') labels, ${score} score FROM mails m LEFT JOIN digests d ON d.mail = m.id AND d.lang = $lang WHERE ${where.join(" AND ")}) ${words.length ? "WHERE score > 0 " : ""}ORDER BY date DESC, id DESC`).all(args);
  }
  /** Every mail of the conversation a mail belongs to, oldest first. */
  conversation(id: number): number[] {
    const m = this.mail(id);
    if (!m) return [];
    const known = new Set([m.msgid, ...(m.refs.match(/<[^>]+>/g) ?? [])].filter(Boolean));
    const all = this.db.query<{ id: number; msgid: string; refs: string; folder: string }, [string]>("SELECT id, msgid, refs, folder FROM mails WHERE account = ? AND folder NOT IN ('trash', 'spam') ORDER BY date").all(m.account);
    for (let grown = true; grown;) {
      grown = false;
      for (const x of all) {
        const mine = [x.msgid, ...(x.refs.match(/<[^>]+>/g) ?? [])].filter(Boolean);
        if (mine.some((r) => known.has(r)) && mine.some((r) => !known.has(r))) { for (const r of mine) known.add(r); grown = true; }
      }
    }
    const once = new Map<string, { id: number; folder: string }>();
    for (const x of all) if (known.has(x.msgid) && (!once.has(x.msgid) || place(x.folder) < place(once.get(x.msgid)!.folder))) once.set(x.msgid, x);
    return once.size ? [...once.values()].map((x) => x.id) : [id];
  }
  /** The newest mail of the inbox and the archive of each of these accounts, each mail once. */
  recent(past: Past, folders: Folder[] = ["inbox", "archive"]) {
    return Object.entries(past).flatMap(([a, n]) => this.db.query<Row, [string, string, number]>(`SELECT * FROM mails m WHERE account = ? AND folder IN (SELECT value FROM json_each(?))
      AND ${ONCE} ORDER BY date DESC LIMIT ?`).all(a, JSON.stringify(folders), Math.max(0, Math.min(1000, Math.round(n) || 0))));
  }
  translation(id: number): Record<string, string> | null {
    const r = this.db.query<{ json: string }, [number, string]>("SELECT json FROM translations WHERE mail = ? AND lang = ?").get(id, this.language);
    return r && JSON.parse(r.json);
  }
  saveTranslation(id: number, lang: Language, words: Record<string, string>) { if (this.mail(id)) this.db.query("INSERT OR REPLACE INTO translations VALUES (?, ?, ?)").run(id, lang, JSON.stringify(words)); }
  count(where: string) { return this.db.query<{ n: number }, []>(`SELECT count(*) n FROM mails m WHERE ${where}`).get()!.n; }

  digest(id: number): Digest | null {
    const r = this.db.query<{ json: string }, [number, string]>("SELECT json FROM digests WHERE mail = ? AND lang = ?").get(id, this.language);
    return r ? JSON.parse(r.json) : null;
  }
  digested(): number[] { return this.db.query<{ mail: number }, [string]>("SELECT mail FROM digests WHERE lang = ?").all(this.language).map((r) => r.mail); }
  /** New words for a summary; what was decided about the mail stays. */
  reword(id: number, lang: Language, d: Pick<Digest, "subject" | "gist" | "points">) { this.db.query("UPDATE digests SET json = json_set(json, '$.subject', ?, '$.gist', ?, '$.points', json(?)) WHERE mail = ? AND lang = ?").run(d.subject, d.gist, JSON.stringify(d.points), id, lang); }
  saveDigest(id: number, lang: Language, d: Digest) {
    if (!this.mail(id)) return;
    this.db.query("INSERT OR REPLACE INTO digests VALUES (?, ?, ?)").run(id, lang, JSON.stringify(d));
    // `source` keeps a to-do the user removed or finished from coming back.
    if (d.todo) this.db.query(`INSERT OR IGNORE INTO todos (id, text, mail, source, created, due) VALUES (${next("todos")}, ?, ?, ?, ?, ?)`).run(d.todo, id, `mail:${id}`, Date.now(), d.due ?? null);
  }
  /** The AI's second thoughts, after the user changed a rule. What the user ticked off or removed stays so. */
  judge(id: number, lang: Language, d: Partial<Digest>) {
    const old = this.db.query<{ json: string }, [number, string]>("SELECT json FROM digests WHERE mail = ? AND lang = ?").get(id, lang);
    if (!old) return;
    this.db.query("UPDATE digests SET json = ? WHERE mail = ? AND lang = ?").run(JSON.stringify({ ...JSON.parse(old.json), ...d }), id, lang);
    if (d.todo === undefined) return;
    if (d.todo === null) this.db.query("DELETE FROM todos WHERE source = ? AND done = 0").run(`mail:${id}`);
    else this.db.query(`INSERT INTO todos (id, text, mail, source, created, due) VALUES (${next("todos")}, ?1, ?2, ?3, ?4, ?5) ON CONFLICT (source) DO UPDATE SET text = ?1, due = CASE WHEN dated THEN due ELSE ?5 END WHERE done = 0 ON CONFLICT DO NOTHING`).run(d.todo, id, `mail:${id}`, Date.now(), d.due ?? null);
  }
  /** The mail the AI has still to read, newest first. Older mail than an account's start waits until it is opened. */
  undigested() {
    return this.accounts().flatMap((a) => {
      const from = this.start(a.email);
      // Until the first download is complete, the newest so far.
      return this.db.query<Row & { read: number }, Record<string, string | number>>(`SELECT * FROM (SELECT m.*, d.mail IS NOT NULL AS read FROM mails m LEFT JOIN digests d ON d.mail = m.id AND d.lang = $lang
        WHERE m.account = $email AND m.folder = 'inbox' AND (m.date > $date OR (m.date = $date AND CASE WHEN m.uid > 0 THEN m.uid ELSE 1e12 END >= $uid)) ORDER BY m.date DESC, m.uid DESC LIMIT $limit) WHERE NOT read`)
        .all({ lang: this.language, email: a.email, date: from?.date ?? 0, uid: from?.uid ?? 0, limit: from ? -1 : this.depth(a.email) });
    }).sort((x, y) => y.date - x.date);
  }

  labels(): Label[] { return this.db.query<Omit<Label, "pinned" | "learns"> & { pinned: number; learns: number }, []>("SELECT * FROM labels ORDER BY id").all().map((l) => ({ ...l, pinned: !!l.pinned, learns: !!l.learns })); }
  saveLabel(l: { id?: number; name: string; color: string; rule: string; pinned?: boolean; learns?: boolean }): number {
    const old = l.id ? this.labels().find((x) => x.id === l.id) : undefined;
    const pinned = +(l.pinned ?? old?.pinned ?? false), learns = +(l.learns ?? old?.learns ?? true);
    if (l.id) { this.db.query("UPDATE labels SET name = ?, color = ?, rule = ?, pinned = ?, learns = ? WHERE id = ?").run(l.name, l.color, l.rule, pinned, learns, l.id); return l.id; }
    return this.db.query<{ id: number }, [string, string, string, number, number]>(`INSERT INTO labels (id, name, color, rule, pinned, learns) VALUES (${next("labels")}, ?, ?, ?, ?, ?) RETURNING id`).get(l.name, l.color, l.rule, pinned, learns)!.id;
  }
  /** What the user lately put under a label or took out of it, by hand and few at a time. `among`: only of these mails. */
  examples(label: number, among?: number[]): Example[] {
    if (!this.get("learning", true)) return [];
    const some = (state: string) => this.db.query<{ sender: string; email: string; subject: string }, [number, string, string | null]>("SELECT m.sender, m.email, m.subject FROM mail_labels l JOIN mails m ON m.id = l.mail WHERE l.label = ?1 AND l.state = ?2 AND l.at > 0 AND (?3 IS NULL OR m.id IN (SELECT value FROM json_each(?3))) GROUP BY m.account, CASE m.msgid WHEN '' THEN m.id ELSE m.msgid END ORDER BY max(l.at) DESC LIMIT 8").all(label, state, among ? JSON.stringify(among) : null);
    return (["user", "no"] as const).flatMap((s) => some(s).map((m) => ({ in: s === "user", from: `${m.sender} <${m.email}>`, subject: m.subject.slice(0, 120) })));
  }
  /** The labels the AI gives, with what it knows of each. */
  taught() { return this.labels().map((l) => ({ id: l.id, name: l.name, rule: l.rule, examples: l.learns ? this.examples(l.id) : [] })).filter((l) => l.rule || l.examples.some((x) => x.in)); }
  /** All copies of a mail in its mailbox: on Gmail one mail lies in several folders, and what is said of it holds in each. */
  copies(id: number): number[] {
    const m = this.mail(id);
    if (!m?.msgid) return m ? [id] : [];
    // One Message-ID can stand on different mails.
    return this.db.query<Row, [string, string]>(`SELECT * FROM mails m WHERE account = ? AND msgid = ? ORDER BY ${rank("m")}`).all(m.account, m.msgid)
      .filter((r) => r.id === id || (plainly(r.subject) === plainly(m.subject) && r.email.toLowerCase() === m.email.toLowerCase() && equal(content(r), content(m)))).map((r) => r.id);
  }
  /** What the user decided about a label on a mail is never changed by the AI. */
  labelByAi(one: number, label: number, on: boolean) {
    for (const mail of this.copies(one)) if (on) this.db.query("INSERT OR IGNORE INTO mail_labels (mail, label, state) SELECT ?1, ?2, 'ai' WHERE EXISTS (SELECT 1 FROM mails WHERE id = ?1) AND EXISTS (SELECT 1 FROM labels WHERE id = ?2)").run(mail, label);
    else this.db.query("DELETE FROM mail_labels WHERE mail = ? AND label = ? AND state = 'ai'").run(mail, label);
  }
  /** `teaches`: it was meant for this very mail, not for a hundred at once. */
  labelByUser(one: number, label: number, on: boolean, teaches = true) { for (const mail of this.copies(one)) this.putMark({ mail, label, state: on ? "user" : "no", at: teaches ? Date.now() : 0 }); }

  /** The open to-dos that still have to be looked through for a deadline, with their mail. */
  undated(limit: number) {
    return this.db.query<Row & { todo: number; what: string }, [string, number]>("SELECT m.*, t.id AS todo, t.text AS what FROM json_each(?) j JOIN todos t ON t.id = j.value JOIN mails m ON m.id = t.mail WHERE t.done = 0 AND t.due IS NULL AND NOT t.dated LIMIT ?").all(JSON.stringify(this.get<number[]>("undated", [])), limit);
  }
  /** Notes the deadlines found among `looked`. */
  date(looked: number[], found: Map<number, string>) {
    this.db.transaction(() => {
      for (const [id, due] of found) this.db.query("UPDATE todos SET due = ? WHERE id = ? AND due IS NULL AND NOT dated").run(due, id);
      this.set("undated", this.get<number[]>("undated", []).filter((id) => !looked.includes(id)));
    })();
  }
  /** The most urgent first; a day without an hour lasts until its end. What the user wrote themselves shows whichever accounts are chosen. */
  todos(all = false): Todo[] {
    const only = all ? [] : this.views.todos;
    return this.db.query<{ id: number; text: string; due: string | null; done: number; mail: number | null; sender: string | null; account: string | null; starts: number | null; ends: number | null }, []>("SELECT t.id, t.text, t.due, t.done, t.mail, t.starts, t.ends, m.sender, coalesce(m.account, t.account) account FROM todos t LEFT JOIN mails m ON m.id = t.mail WHERE t.done < 2 ORDER BY t.done, CASE WHEN t.done OR t.due IS NULL THEN '9999' WHEN length(t.due) = 10 THEN t.due || 'T23:59' ELSE t.due END, t.id DESC").all()
      .map((t) => ({ id: t.id, text: t.text, due: t.due, done: !!t.done, mail: t.mail, from: t.sender, account: t.account, at: t.starts !== null && t.ends !== null ? { start: t.starts, end: t.ends } : null }))
      .filter((t) => !only.length || !t.account || only.includes(t.account));
  }
  todoRows(ids: number[]) { return this.db.query<{ id: number; text: string; done: number; due: string | null; dated: number; mail: number | null; starts: number | null; ends: number | null }, [string]>("SELECT id, text, done, due, dated, mail, starts, ends FROM todos WHERE id IN (SELECT value FROM json_each(?))").all(JSON.stringify(ids)); }
  /** False when it would be a second open one for its mail. */
  putTodo(t: { id: number; text: string; done: number; due: string | null; dated: number; starts?: number | null; ends?: number | null }): boolean {
    if (!t.done && this.rival(t.id)) return false;
    this.db.query("UPDATE todos SET text = ?, done = ?, due = ?, dated = ? WHERE id = ?").run(t.text, t.done, t.due, t.dated, t.id);
    if (t.starts !== undefined && t.ends !== undefined) this.db.query("UPDATE todos SET starts = ?, ends = ? WHERE id = ?").run(t.starts, t.ends, t.id);
    return true;
  }
  /** Another open to-do of the same mail. */
  rival(id: number) { return this.db.query<{ id: number }, [number]>("SELECT o.id FROM todos t JOIN todos o ON o.mail = t.mail AND o.id <> t.id AND o.done = 0 WHERE t.id = ?").get(id); }
  addTodo(text: string, due: string | null, mail: number | null): number {
    // The first to-do of a mail is the one the AI must not make a second time.
    const source = mail && !this.db.query("SELECT 1 FROM todos WHERE source = ?").get(`mail:${mail}`) ? `mail:${mail}` : null;
    return this.db.query<{ id: number }, [string, string | null, number, number | null, string | null, number]>(`INSERT INTO todos (id, text, due, dated, mail, source, created) VALUES (${next("todos")}, ?, ?, ?, ?, ?, ?) RETURNING id`).get(text, due, +!!due, mail, source, Date.now())!.id;
  }
  planTodo(id: number, at: { start: number; end: number } | null) { this.db.query("UPDATE todos SET starts = ?, ends = ? WHERE id = ?").run(at?.start ?? null, at?.end ?? null, id); }
  /** The open to-do of a mail. */
  todoOf(mail: number) { return this.db.query<{ id: number; text: string; due: string | null }, [number]>("SELECT id, text, due FROM todos WHERE mail = ? AND done = 0 ORDER BY id LIMIT 1").get(mail); }
  dropTodo(id: number) { this.db.query("DELETE FROM todos WHERE id = ?").run(id); }
  mark(mail: number, label: number) { return this.db.query<{ state: string }, [number, number]>("SELECT state FROM mail_labels WHERE mail = ? AND label = ?").get(mail, label)?.state ?? null; }
  marks(label: number) { return this.db.query<Mark, [number]>("SELECT mail, label, state, at FROM mail_labels WHERE label = ?").all(label); }
  /** How these mails and their copies stand to a label now. */
  marked(ids: number[], label: number): Mark[] { return [...new Set(ids.flatMap((id) => this.copies(id)))].map((mail) => this.db.query<Mark, [number, number]>("SELECT mail, label, state, at FROM mail_labels WHERE mail = ? AND label = ?").get(mail, label) ?? { mail, label, state: null, at: 0 }); }
  /** Puts back how a mail stood to a label, on the copies that came since too. */
  restore(marks: Mark[]) {
    const own = new Set(marks.map((m) => m.mail));
    for (const m of marks) for (const mail of this.copies(m.mail)) if (mail === m.mail || !own.has(mail)) this.putMark({ ...m, mail });
    for (const m of marks) for (const w of ["label", "unlabel"]) this.unhabit(w, m.mail);
  }
  putMark({ mail, label, state, at = 0 }: Omit<Mark, "at"> & { at?: number }) {
    if (state) this.db.query("INSERT OR REPLACE INTO mail_labels (mail, label, state, at) SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM mails WHERE id = ?1) AND EXISTS (SELECT 1 FROM labels WHERE id = ?2)").run(mail, label, state, at);
    else this.db.query("DELETE FROM mail_labels WHERE mail = ? AND label = ?").run(mail, label);
  }
  putLabel(l: Label) { this.db.query("INSERT INTO labels (id, name, color, rule, pinned, learns) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (id) DO UPDATE SET name = ?2, color = ?3, rule = ?4, pinned = ?5, learns = ?6").run(l.id, l.name, l.color, l.rule, +!!l.pinned, +(l.learns ?? true)); }

  // ---- what the user does, and what it shows about them

  /** Notes something the user did with one mail. `instead` is what it takes back. */
  habit(what: string, mail: number, note = "", instead?: string) {
    if (!this.get("learning", true)) return;
    const m = this.db.query<{ sender: string; email: string; subject: string }, [number]>("SELECT sender, email, subject FROM mails WHERE id = ?").get(mail);
    if (!m) return;
    if (instead && this.db.query("DELETE FROM habits WHERE mail = ? AND what = ?").run(mail, instead).changes) return;
    this.db.query(`INSERT OR REPLACE INTO habits (id, at, what, mail, sender, email, subject, note) VALUES (${next("habits")}, ?, ?, ?, ?, ?, ?, ?)`).run(Date.now(), what, mail, m.sender, m.email, (this.digest(mail)?.subject || m.subject).slice(0, 120), note.slice(0, 160));
    this.db.query("DELETE FROM habits WHERE id <= (SELECT max(id) FROM habits) - 400").run();
  }
  unhabit(what: string, mail: number) { this.db.query("DELETE FROM habits WHERE mail = ? AND what = ?").run(mail, what); }
  /** Does something that may note a habit about a mail, and gives what takes back just that. */
  slip(mail: number, work: () => void): () => void {
    type Kept = [id: number, at: number, what: string, mail: number, sender: string, email: string, subject: string, note: string];
    const now = () => this.db.query<{ id: number }, [number]>("SELECT id, at, what, mail, sender, email, subject, note FROM habits WHERE mail = ?").values(mail) as Kept[];
    const before = now();
    work();
    const after = now(), made = after.filter((h) => !before.some((b) => b[0] === h[0])), gone = before.filter((h) => !after.some((a) => a[0] === h[0]));
    return () => {
      // Something later took the place of what was noted: that holds.
      const here = new Set(now().map((h) => h[0]));
      if (made.some((h) => !here.has(h[0]))) return;
      for (const h of made) this.db.query("DELETE FROM habits WHERE id = ?").run(h[0]);
      for (const h of gone) this.db.query("INSERT OR IGNORE INTO habits (id, at, what, mail, sender, email, subject, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(...h);
    };
  }
  /** What the user did lately with mail from the same sender or the same organization. Few, because they travel with every new mail. */
  habits(email: string, limit = 6) {
    if (!this.get("learning", true)) return [];
    const at = registrableDomain(split(email).host);
    return this.db.query<Habit, [string, string, number]>("SELECT id, what, sender, email, subject, note FROM habits WHERE lower(email) = lower(?1) OR (?2 <> '' AND (email LIKE '%@' || ?2 OR email LIKE '%.' || ?2)) ORDER BY lower(email) = lower(?1) DESC, id DESC LIMIT ?3").all(email, FREE.has(at) ? "" : at, limit);
  }
  /** The newest of them, since `after`. */
  habitsAfter(after: number) { return this.db.query<Habit, [number]>("SELECT id, what, sender, email, subject, note FROM habits WHERE id > ? ORDER BY id DESC LIMIT 120").all(after); }
  /** Puts sentences on or off the list. What the user said or wrote themselves (`said`) stays until they take it off, and what they took off is not learned again. */
  note(notes: string[], said = true) {
    const old = this.get<string[]>("notes", []);
    const now = [...new Set(notes.map((n) => n.replace(/\s+/g, " ").trim().slice(0, 300)).filter(Boolean))].slice(0, 40);
    if (said) {
      this.set("said", [...this.get<string[]>("said", []).filter((n) => now.includes(n)), ...now.filter((n) => !old.includes(n))]);
      this.set("forgotten", [...this.get<string[]>("forgotten", []).filter((n) => !now.includes(n)), ...old.filter((n) => !now.includes(n))].slice(-40));
      this.set("notes", now);
    } else {
      const kept = this.get<string[]>("said", []);
      this.set("notes", [...kept, ...now.filter((n) => !kept.includes(n) && !this.get<string[]>("forgotten", []).includes(n)).slice(0, 12)]);
    }
  }
  get memory() { return { on: this.get("learning", true), notes: this.get<string[]>("notes", []), seen: this.db.query<{ n: number }, []>("SELECT count(*) n FROM habits").get()!.n }; }
  contacts(query: string): Address[] {
    const q = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
    // People the user wrote to come first.
    return this.db.query<Address, [string]>(`SELECT name, email FROM (
        SELECT json_extract(j.value, '$.name') name, lower(json_extract(j.value, '$.email')) email, 10 weight, date FROM mails, json_each(to_json) j WHERE folder = 'sent'
        UNION ALL SELECT sender, lower(email), 1, date FROM mails WHERE folder IN ('inbox', 'archive'))
      WHERE (name LIKE ?1 ESCAPE '\\' OR email LIKE ?1 ESCAPE '\\') AND email NOT LIKE '%reply%' GROUP BY email ORDER BY sum(weight) DESC, max(date) DESC LIMIT 6`).all(q);
  }
  drafts(): Draft[] { return this.db.query<{ id: number; updated: number; json: string }, []>("SELECT * FROM drafts ORDER BY updated DESC").all().map((d) => ({ attempt: `draft-${d.id}`, ...JSON.parse(d.json), id: d.id, updated: d.updated })); }
  /** Of a draft that was sent. A version somebody else has saved since stays. */
  dropDraft({ id, updated, by }: Draft) {
    return this.db.query("DELETE FROM drafts WHERE id = ?1 AND ((?2 IS NULL AND ?3 IS NULL) OR updated = ?2 OR json_extract(json, '$.by') = ?3)").run(id!, updated ?? null, by ?? null).changes > 0;
  }
  /** `updated`: the version the window had. One that somebody else has changed since stays, and this one is kept beside it. */
  saveDraft({ id, updated, ...d }: Draft): { id: number; updated: number; apart: boolean } {
    const now = Date.now(), is = id ? this.db.query<{ updated: number; json: string }, [number]>("SELECT updated, json FROM drafts WHERE id = ?").get(id) : null;
    const apart = !!is && updated !== undefined && is.updated !== updated && JSON.parse(is.json).by !== d.by;
    if (is && !apart) {
      const at = Math.max(now, is.updated + 1);
      this.db.query("UPDATE drafts SET updated = ?, json = ? WHERE id = ?").run(at, JSON.stringify(d), id!);
      return { id: id!, updated: at, apart };
    }
    const made = this.db.query<{ id: number }, [number, string]>(`INSERT INTO drafts (id, updated, json) VALUES (${next("drafts")}, ?, ?) RETURNING id`).get(now, JSON.stringify(d))!.id;
    return { id: made, updated: now, apart };
  }
  /** The newest briefing of a mailbox. One about chosen days counts only if its number is above `after`. */
  briefing(account: string, after = 0): Briefing | null {
    const r = this.db.query<{ id: number; created: number; json: string }, [string, number]>("SELECT * FROM briefings WHERE json_extract(json, '$.about') = ? AND (json_extract(json, '$.slot') <> 'range' OR id > ?) ORDER BY created DESC, id DESC LIMIT 1").get(JSON.stringify([account]), after);
    if (!r) return null;
    const { slot, title, blocks, since, until } = JSON.parse(r.json) as Briefing;
    return { id: r.id, account, created: r.created, slot, title, blocks, since, until, faces: this.faces(title, ...blocks.flatMap((b) => [b.text, ...b.items])) };
  }
  /** The newest that came by itself: one about chosen days neither takes its place nor moves the time the next one starts from. */
  regular(account: string) { return this.briefing(account, Number.MAX_SAFE_INTEGER); }
  /** Who wrote the mails these words link to. */
  faces(...words: string[]): Briefing["faces"] {
    const ids = [...new Set(words.flatMap(linked))];
    return Object.fromEntries(ids.flatMap((id) => { const m = this.mail(id); return m ? [[id, avatarOf(m.sender, m.email, m.verified === null ? null : !!m.verified, m.account)]] : []; }));
  }
  saveBriefing(b: Omit<Briefing, "id" | "faces">) { this.db.query("INSERT INTO briefings (created, json) VALUES (?, ?)").run(b.created, JSON.stringify({ slot: b.slot, title: b.title, blocks: b.blocks, since: b.since, until: b.until, about: [b.account] })); }

  // ---- who waits for whom

  /** Mail in which a person asks the user for an answer they have not given, newest first. */
  waiting(since: number): Row[] {
    const ask = this.db.query<Row, [string, number]>(`SELECT m.* FROM mails m JOIN digests d ON d.mail = m.id AND d.lang = ? WHERE m.folder = 'inbox' AND m.date > ? AND coalesce(json_extract(d.json, '$.reply'), '') <> '' AND coalesce(m.verified, 1) = 1 ORDER BY m.date DESC`).all(this.language, since);
    if (!ask.length) return [];
    const said = this.talks(since - 86_400_000);
    // An answer names the mail it answers; written a moment later, its time may be the same.
    return ask.filter((m) => !(m.msgid && said.answered.has(`${m.account} ${m.msgid}`)) && !((said.to.get(`${m.account} ${m.email.toLowerCase()}`) ?? 0) > m.date)).slice(0, 12);
  }
  /** Mail the user sent to one or two people between two times, that nobody has answered. */
  unanswered(since: number, until: number): Row[] {
    const sent = this.db.query<Row, [number, number]>("SELECT * FROM mails m WHERE folder = 'sent' AND date BETWEEN ? AND ? AND json_array_length(to_json) BETWEEN 1 AND 2 ORDER BY date DESC LIMIT 60").all(since, until);
    if (!sent.length) return [];
    const said = this.talks(since);
    return sent.filter((m) => {
      const to = (JSON.parse(m.to_json) as Address[]).map((a) => a.email.toLowerCase());
      if (to.some((e) => /no-?reply|do-?not-?reply/.test(e) || e === m.account)) return false;
      // Anything from them since, or anything more from the user to them, and it is no longer this mail that waits.
      return !to.some((e) => (said.from.get(`${m.account} ${e}`) ?? 0) > m.date || (said.to.get(`${m.account} ${e}`) ?? 0) > m.date) && !(m.msgid && said.named.has(`${m.account} ${m.msgid}`));
    });
  }
  /** In one look through what came and went since then: when each person last wrote and was last written to, and which mails later ones name. */
  private talks(since: number) {
    const from = new Map<string, number>(), to = new Map<string, number>(), answered = new Set<string>(), named = new Set<string>();
    const late = (m: Map<string, number>, k: string, at: number) => { if ((m.get(k) ?? 0) < at) m.set(k, at); };
    for (const m of this.db.query<{ account: string; folder: string; email: string; to_json: string | null; refs: string; date: number }, [number]>("SELECT account, folder, email, CASE folder WHEN 'sent' THEN to_json END to_json, refs, date FROM mails WHERE date > ?").all(since)) {
      const sent = m.folder === "sent";
      if (sent) for (const a of JSON.parse(m.to_json!) as Address[]) late(to, `${m.account} ${a.email.toLowerCase()}`, m.date);
      else late(from, `${m.account} ${m.email.toLowerCase()}`, m.date);
      if (m.refs) for (const r of m.refs.match(/<[^>]+>/g) ?? []) { named.add(`${m.account} ${r}`); if (sent) answered.add(`${m.account} ${r}`); }
    }
    return { from, to, answered, named };
  }
}

const snippet = (text: string) => text.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim().slice(0, 200);
const invitation = (m: Parsed) => { const i = inviteOf(m.attachments); return i ? JSON.stringify(i) : ""; };
const visible = (m: Parsed): Attachment[] => m.attachments.filter((a) => !(a.cid && a.type.startsWith("image/"))).map(({ name, type, size }) => ({ name, type, size }));

/** A sender's initials and color, and the names their pictures are found under (`picture` events). */
export function avatarOf(name: string, email: string, verified: boolean | null, account: string): Mail["avatar"] {
  const company = classify({ name, email }) === "company";
  const { local, host } = split(email);
  const domain = registrableDomain(host);
  const letters = initials(name, email);
  const a: Mail["avatar"] = { initials: company ? [...letters][0] : letters, hue: hue(company ? domain : email) };
  // A brand's logo only on mail that proved to come from it.
  if (verified && company) a.picture = domain;
  else if (verified && !FREE.has(domain)) a.badge = domain;
  if (verified !== false && host === "qq.com" && /^\d{5,11}$/.test(local) && account.endsWith("@qq.com")) a.picture = email;
  return a;
}
const FREE = new Set("gmail.com googlemail.com qq.com foxmail.com 163.com 126.com yeah.net sina.com sohu.com outlook.com hotmail.com live.com msn.com icloud.com me.com mac.com yahoo.com aol.com proton.me protonmail.com gmx.de gmx.net web.de fastmail.com hey.com zoho.com mail.com".split(" "));

function present(r: Row & { digest: string | null; labels: string }): Mail {
  const verified = r.verified === null ? null : !!r.verified;
  return {
    id: r.id, account: r.account, folder: r.folder, from: { name: r.sender, email: r.email }, to: JSON.parse(r.to_json), cc: JSON.parse(r.cc_json), subject: r.subject, snippet: r.snippet, date: r.date,
    unread: !!r.unread, starred: !!r.starred, verified, attachments: JSON.parse(r.attachments), digest: r.digest ? JSON.parse(r.digest) : null, labels: JSON.parse(r.labels), avatar: avatarOf(r.sender, r.email, verified, r.account), ...(r.invite ? { invites: true } : {}),
  };
}
