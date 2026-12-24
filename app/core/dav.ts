// Speaks to calendar servers (CalDAV, RFC 4791) with a name and a password, and fetches calendars that are published as files.
import { LARGEST } from "./feed";
import { NO_CALENDARS, NOT_A_CALENDAR, NOT_MADE_HERE } from "./types";
import { MailError } from "./wire";

export type Key = { user: string; password: string };
export type Shelf = { id: string; name: string; color?: string; /** Whether something can be put into it. */ may: boolean; /** Changes whenever anything in it does. */ tag?: string; /** Something in it could not be read. */ part?: boolean; /** It belongs to somebody else, who lets the person see it. */ foreign?: boolean; /** When mailo last changed something in it: until the server has surely caught up it is read again whatever the tag says. */ again?: number };
type Node = { name: string; text: string; nodes: Node[]; /** As it is written. */ with?: string };
const WAIT = 25_000;

const plain = (s: string) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(lt|gt|amp|quot|apos));/gi, (_, d, x, n) => (n ? { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }[n.toLowerCase() as "lt"] : String.fromCodePoint(Math.min(0x10ffff, d ? +d : parseInt(x, 16)))));
/** Just as much XML as these servers speak: names without their spaces, attributes as they are written. */
export function xml(text: string): Node {
  const top: Node = { name: "", text: "", nodes: [] }, open = [top];
  for (const m of text.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|<(\/?)([\w.-]+:)?([\w.-]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|([^<]+)/g)) {
    const now = open.at(-1)!;
    if (m[1] !== undefined) now.text += m[1];
    else if (m[7] !== undefined) now.text += plain(m[7]);
    else if (m[4] === undefined) continue;
    else if (m[2]) { if (open.length > 1) open.pop(); }
    else { const n: Node = { name: m[4], text: "", nodes: [], ...(m[5].trim() ? { with: m[5] } : {}) }; now.nodes.push(n); if (!m[6]) open.push(n); }
  }
  return top;
}
const find = (n: Node, name: string): Node | undefined => { for (const x of n.nodes) { if (x.name === name) return x; const y = find(x, name); if (y) return y; } };
const every = (n: Node, name: string): Node[] => n.nodes.flatMap((x) => (x.name === name ? [x, ...every(x, name)] : every(x, name)));
/** What a server says of one thing, without what it says it has not got, or cannot tell. */
const told = (r: Node): Node => ({ name: "", text: "", nodes: r.nodes.filter((x) => x.name === "propstat" && !/ [345]\d\d /.test(`${find(x, "status")?.text ?? ""} `)).flatMap((x) => find(x, "prop")?.nodes ?? []) });

/** `calendar.example.com` and `www.example.com` belong to one house. */
const house = (host: string) => { const l = host.split("."); return l.slice(l.at(-1)!.length === 2 && (l.at(-2)?.length ?? 9) <= 3 ? -3 : -2).join("."); };
async function read(r: Response): Promise<string> {
  const parts: Uint8Array[] = [];
  let n = 0;
  for await (const p of r.body ?? []) { n += p.length; if (n > LARGEST) throw new MailError(NOT_A_CALENDAR, "refused"); parts.push(p); }
  return Buffer.concat(parts).toString("utf8");
}
type Asked = { method?: string; key?: Key; headers?: Record<string, string>; body?: string; ca?: string };
async function ask(address: string, o: Asked): Promise<{ url: string; status: number; head: Headers; text: string }> {
  let url = new URL(address);
  const first = url.hostname;
  try {
    for (let hops = 0; ; hops++) {
      if (url.protocol !== "https:") throw new MailError(NOT_A_CALENDAR, "refused");
      // The password goes to no other house, whatever the server says.
      if (o.key && house(url.hostname) !== house(first)) throw new MailError(NO_CALENDARS, "refused");
      const r = await fetch(url, { method: o.method ?? "GET", redirect: "manual", body: o.body, signal: AbortSignal.timeout(WAIT), headers: { "User-Agent": "mailo", ...o.headers, ...(o.key ? { Authorization: `Basic ${Buffer.from(`${o.key.user}:${o.key.password}`).toString("base64")}` } : {}) }, ...(o.ca ? { tls: { ca: o.ca } } : {}) } as RequestInit);
      const to = r.status >= 300 && r.status < 400 && r.status !== 304 ? r.headers.get("location") : null;
      if (to && (o.method === "DELETE" || o.headers?.["If-Match"])) throw new MailError(NO_CALENDARS, "refused");
      if (!to || hops > 5) return { url: url.href, status: r.status, head: r.headers, text: r.status === 304 ? "" : await read(r) };
      url = new URL(to, url);
    }
  } catch (e) {
    if (e instanceof MailError) throw e;
    // The address may be a secret, and errors are written down.
    throw new MailError((e as Error).name === "TimeoutError" ? `${first} does not answer` : `${first} cannot be reached`, "network");
  }
}
function good(r: { status: number; url: string }, ...also: number[]) {
  if ((r.status >= 200 && r.status < 300) || also.includes(r.status)) return;
  const host = new URL(r.url).hostname;
  throw new MailError(r.status === 401 || r.status === 403 ? `${host} refuses the name or the password` : `${host} says ${r.status}`, r.status === 401 || r.status === 403 ? "login" : r.status >= 500 || r.status === 429 ? "network" : "refused");
}
const SPACES = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/" xmlns:s="http://calendarserver.org/ns/"';
const props = (p: string) => `<?xml version="1.0" encoding="utf-8"?><d:propfind ${SPACES}><d:prop>${p}</d:prop></d:propfind>`;
const XML = { "Content-Type": "application/xml; charset=utf-8" };

export class Dav {
  constructor(private key: Key, private ca?: string) {}
  private async look(url: string, depth: 0 | 1, what: string) {
    const r = await ask(url, { method: "PROPFIND", key: this.key, ca: this.ca, headers: { ...XML, Depth: String(depth) }, body: props(what) });
    good(r);
    const all = every(xml(r.text), "response");
    // What it cannot tell just now is not the same as nothing.
    if (all.some((x) => every(x, "status").some((s) => / (?:5\d\d|429) /.test(`${s.text} `)))) throw new MailError(`${new URL(r.url).hostname} could not tell everything`, "network");
    return all.map((x) => ({ url: new URL(find(x, "href")?.text.trim() ?? "", r.url).href, told: told(x) })).map((x) => ({ ...x, base: r.url }));
  }
  /** Where the person's calendars lie, found from the address a provider gives. */
  async home(start: string): Promise<string> {
    const what = "<d:current-user-principal/><c:calendar-home-set/>";
    let at = start;
    for (let i = 0; i < 3; i++) {
      const [r] = await this.look(at, 0, what), base = r?.base ?? at;
      const home = r && find(find(r.told, "calendar-home-set") ?? { name: "", text: "", nodes: [] }, "href")?.text.trim();
      if (home) return new URL(home, base).href;
      const who = r && find(find(r.told, "current-user-principal") ?? { name: "", text: "", nodes: [] }, "href")?.text.trim();
      if (!who || new URL(who, base).href === at) return base;
      at = new URL(who, base).href;
    }
    return at;
  }
  async shelves(home: string): Promise<Shelf[]> {
    const all = await this.look(home, 1, "<d:resourcetype/><d:displayname/><d:current-user-privilege-set/><c:supported-calendar-component-set/><a:calendar-color/><s:getctag/><d:sync-token/>");
    return all.filter((x) => find(find(x.told, "resourcetype") ?? x.told, "calendar") && !find(find(x.told, "resourcetype") ?? x.told, "schedule-inbox")).flatMap((x) => {
      // Lists of to-dos are kept there as well.
      const kinds = every(find(x.told, "supported-calendar-component-set") ?? x.told, "comp");
      if (kinds.length && !kinds.some((k) => /VEVENT/i.test(k.with ?? ""))) return [];
      const rights = find(x.told, "current-user-privilege-set"), color = find(x.told, "calendar-color")?.text.trim().match(/^#[\da-f]{6}/i)?.[0].toLowerCase();
      return { id: x.url, name: find(x.told, "displayname")?.text.trim().slice(0, 100) || decodeURIComponent(new URL(x.url).pathname.split("/").filter(Boolean).at(-1) ?? ""), ...(color ? { color } : {}),
        may: !rights || ["write", "write-content", "bind", "all"].some((n) => !!find(rights, n)), tag: find(x.told, "getctag")?.text.trim() || find(x.told, "sync-token")?.text.trim() || undefined };
    });
  }
  /** Every file of a calendar with something in that time, and those the server could not give just now. */
  async files(calendar: string, from: number, to: number): Promise<{ list: { url: string; text: string; tag?: string }[]; missing: string[] }> {
    const utc = (t: number) => new Date(t).toISOString().replace(/[-:]|\.\d+/g, "");
    const r = await ask(calendar, { method: "REPORT", key: this.key, ca: this.ca, headers: { ...XML, Depth: "1" }, body: `<?xml version="1.0" encoding="utf-8"?><c:calendar-query ${SPACES}><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${utc(from)}" end="${utc(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>` });
    good(r);
    const list: { url: string; text: string; tag?: string }[] = [], missing: string[] = [];
    for (const x of every(xml(r.text), "response")) {
      const url = new URL(find(x, "href")?.text.trim() ?? "", r.url).href, text = find(told(x), "calendar-data")?.text;
      if (text) list.push({ url, text, tag: find(told(x), "getetag")?.text.trim() || undefined });
      // Gone in the meantime, or an error in the place of the file.
      else if (every(x, "status").some((s) => !/ (?:2\d\d|404|410) /.test(`${s.text} `))) missing.push(url);
    }
    return { list, missing };
  }
  async file(url: string) { const r = await ask(url, { key: this.key, ca: this.ca }); good(r); return { text: r.text, tag: r.head.get("etag") }; }
  /** Makes a calendar. Not every server lets a program do that. `again`: it may be there already, from the last try. */
  async make(url: string, name: string, color?: string, again = false) {
    const word = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
    const r = await ask(url, { method: "MKCALENDAR", key: this.key, ca: this.ca, headers: XML, body: `<?xml version="1.0" encoding="utf-8"?><c:mkcalendar ${SPACES}><d:set><d:prop><d:displayname>${word(name)}</d:displayname>${color ? `<a:calendar-color>${color}</a:calendar-color>` : ""}<c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set></d:prop></d:set></c:mkcalendar>` });
    if (again && r.status === 405) return;
    if ([403, 405, 501].includes(r.status)) throw new MailError(NOT_MADE_HERE, "refused");
    good(r);
  }
  /** Deletes only the version just read. */
  async remove(url: string, tag: string): Promise<boolean> {
    const r = await ask(url, { method: "DELETE", key: this.key, ca: this.ca, headers: { "If-Match": tag } });
    good(r, 412);
    return r.status !== 412;
  }
  /** Writes a file: a new one, or in the place of the one that had this `tag`. Says no when it has changed since. */
  async put(url: string, text: string, tag: string | null, fresh = false): Promise<boolean> {
    const r = await ask(url, { method: "PUT", key: this.key, ca: this.ca, body: text, headers: { "Content-Type": "text/calendar; charset=utf-8", ...(fresh ? { "If-None-Match": "*" } : tag ? { "If-Match": tag.replace(/^W\//, "") } : {}) } });
    good(r, 412);
    return r.status !== 412;
  }
}

/** The address of a published calendar, however it is written: `webcal://…`, or the page Google shows for one. */
export function address(s: string): string {
  let u: URL;
  try { u = new URL(s.trim().replace(/^webcals?:\/\//i, "https://").replace(/^(?![a-z]+:\/\/)/i, "https://")); } catch { throw new MailError(NOT_A_CALENDAR, "refused"); }
  if (u.protocol === "http:") u.protocol = "https:";
  const page = u.hostname === "calendar.google.com" && (u.searchParams.get("cid") || u.searchParams.get("src"));
  if (page) { const who = page.includes("@") ? page : Buffer.from(page, "base64").toString("utf8"); if (/^[^\s/@]+@[\w.-]+$/.test(who)) return `https://calendar.google.com/calendar/ical/${encodeURIComponent(who)}/public/basic.ics`; }
  if (u.protocol !== "https:" || !u.hostname.includes(".") && u.hostname !== "localhost") throw new MailError(NOT_A_CALENDAR, "refused");
  return u.href;
}
export type Copy = { text: string; etag?: string; modified?: string };
/** A published calendar; null when it is still as it was. */
export async function published(url: string, was: Omit<Copy, "text">, ca?: string): Promise<Copy | null> {
  const r = await ask(url, { ca, headers: { Accept: "text/calendar, */*;q=0.5", ...(was.etag ? { "If-None-Match": was.etag } : {}), ...(was.modified ? { "If-Modified-Since": was.modified } : {}) } });
  if (r.status === 304) return null;
  if (r.status === 401 || r.status === 403 || r.status === 404 || r.status === 410) throw new MailError(NOT_A_CALENDAR, "refused");
  good(r);
  if (!/BEGIN:VCALENDAR/i.test(r.text.slice(0, 2000))) throw new MailError(NOT_A_CALENDAR, "refused");
  return { text: r.text, etag: r.head.get("etag") ?? undefined, modified: r.head.get("last-modified") ?? undefined };
}
