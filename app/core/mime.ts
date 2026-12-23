// Reads and writes mail (RFC 5322, 2045-2047, 2231). Raw mail is handled as a latin1 string: one character a byte.
import { randomUUID } from "node:crypto";
import { domainToASCII } from "node:url";
import type { Address, Attachment } from "./types";

export type Parsed = {
  from: Address; replyTo: Address[]; to: Address[]; cc: Address[]; subject: string; date: number; messageId: string; references: string;
  text: string; html: string | null; attachments: (Attachment & { content: Buffer; cid: string | null })[]; headers: Map<string, string[]>;
};

function charset(bytes: Uint8Array, label = ""): string {
  const name = label.toLowerCase().replace(/^(gb2312|gbk|x-gbk)$/, "gb18030");
  if (name && !/^(us-ascii|ascii)$/.test(name)) {
    try { return new TextDecoder(name).decode(bytes); } catch {}
  }
  // Unlabelled bytes: UTF-8 if they are valid UTF-8, else the most common Chinese encoding.
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("gb18030").decode(bytes); }
}

const qp = (s: string) => Buffer.from(s.replace(/[ \t]+$/gm, "").replace(/=\r?\n/g, "").replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1");

export function decodeWords(value: string): string {
  const joined = value.replace(/(\?=)\s+(?==\?)/g, "$1");
  let out = "";
  let pending: { label: string; bytes: Buffer } | null = null;
  const flush = () => { if (pending) out += charset(pending.bytes, pending.label); pending = null; };
  let at = 0;
  for (const m of joined.matchAll(/=\?([^?*]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi)) {
    if (m.index > at) { flush(); out += charset(Buffer.from(joined.slice(at, m.index), "latin1")); }
    const bytes = m[2].toLowerCase() === "b" ? Buffer.from(m[3], "base64") : qp(m[3].replace(/_/g, " ").replace(/ $/, "=20"));
    // One character may be split over two words of the same charset.
    if (pending && (pending as { label: string }).label === m[1]) (pending as { bytes: Buffer }).bytes = Buffer.concat([(pending as { bytes: Buffer }).bytes, bytes]);
    else { flush(); pending = { label: m[1], bytes }; }
    at = m.index + m[0].length;
  }
  flush();
  return out + charset(Buffer.from(joined.slice(at), "latin1"));
}

export function parseAddresses(value: string): Address[] {
  const parts: string[] = [];
  let quoted = false, angle = false, comment = 0, now = "";
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === "\\" && quoted) { now += c + (value[++i] ?? ""); continue; }
    if (c === '"' && !comment) quoted = !quoted;
    else if (!quoted) {
      if (c === "(") comment++;
      else if (c === ")") comment--;
      else if (c === "<") angle = true;
      else if (c === ">") angle = false;
      else if ((c === "," || c === ";") && !angle && !comment) { parts.push(now); now = ""; continue; }
      else if (c === ":" && !angle && !comment && !now.includes("@")) { now = ""; continue; } // a group's name
    }
    now += c;
  }
  parts.push(now);
  return parts.flatMap((p) => {
    const m = p.match(/^(.*)<([^<>]*)>\s*$/s);
    const email = (m ? m[2] : p.replace(/\(.*\)/s, "")).trim();
    if (!email.includes("@")) return [];
    const name = m ? decodeWords(m[1].trim().replace(/^"(.*)"$/s, "$1").replace(/\\(.)/g, "$1")).replace(/^["']|["']$/g, "").trim() : "";
    return [{ name: name || email.slice(0, email.lastIndexOf("@")), email }];
  });
}

function headersOf(block: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const line of block.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i < 1) continue;
    const key = line.slice(0, i).trim().toLowerCase();
    map.set(key, [...(map.get(key) ?? []), line.slice(i + 1).trim()]);
  }
  return map;
}

/** `text/plain; charset="x"` and its parameters, continuations and percent-encoding included. */
function parameters(value: string): { type: string; params: Record<string, string> } {
  const params: Record<string, string> = {};
  const pieces: Record<string, { n: number; v: string; encoded: boolean }[]> = {};
  for (const m of value.matchAll(/;\s*([^\s=;*]+)(?:\*(\d+))?(\*)?\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^;\s]*))/g)) {
    const v = m[4] !== undefined ? m[4].replace(/\\(.)/g, "$1") : m[5];
    (pieces[m[1].toLowerCase()] ??= []).push({ n: Number(m[2] ?? 0), v, encoded: !!m[3] });
  }
  for (const [key, list] of Object.entries(pieces)) {
    list.sort((a, b) => a.n - b.n);
    if (!list.some((p) => p.encoded)) { params[key] = decodeWords(list.map((p) => p.v).join("")); continue; }
    const label = list[0].v.match(/^([^']*)'[^']*'/);
    const raw = list.map((p, i) => (i === 0 && label ? p.v.slice(label[0].length) : p.v)).join("");
    params[key] = charset(Buffer.from(raw.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1"), label?.[1]);
  }
  return { type: value.split(";")[0].trim().toLowerCase(), params };
}

function split(raw: string): [string, string] {
  const m = raw.match(/\r?\n\r?\n/);
  if (/^\r?\n/.test(raw)) return ["", raw.replace(/^\r?\n/, "")];
  return m ? [raw.slice(0, m.index), raw.slice(m.index! + m[0].length)] : [raw, ""];
}

export function parse(source: Buffer | string): Parsed {
  const raw = typeof source === "string" ? source : source.toString("latin1");
  const top = headersOf(split(raw)[0]);
  const one = (k: string) => top.get(k)?.[0] ?? "";
  const texts: string[] = [];
  const htmls: string[] = [];
  const attachments: Parsed["attachments"] = [];

  const walk = (part: string, fallback: string, depth: number) => {
    const [head, body] = split(part);
    const h = headersOf(head);
    const { type, params } = parameters(h.get("content-type")?.[0] ?? fallback);
    if (type.startsWith("multipart/") && params.boundary && depth < 20) {
      const pieces = `\n${body}`.split(new RegExp(`\\r?\\n--${params.boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=--|[ \\t]*\\r?\\n)`));
      for (const p of pieces.slice(1)) {
        if (p.startsWith("--")) break;
        walk(p.replace(/^[ \t]*\r?\n/, ""), type === "multipart/digest" ? "message/rfc822" : "text/plain", depth + 1);
      }
      return;
    }
    const encoding = (h.get("content-transfer-encoding")?.[0] ?? "").toLowerCase();
    const content = encoding === "base64" ? Buffer.from(body.replace(/[^A-Za-z0-9+/=]/g, ""), "base64") : encoding === "quoted-printable" ? qp(body) : Buffer.from(body, "latin1");
    const disposition = parameters(h.get("content-disposition")?.[0] ?? "");
    const name = disposition.params.filename ?? params.name;
    if (disposition.type !== "attachment" && !name && (type === "text/plain" || type === "text/html" || !type)) {
      (type === "text/html" ? htmls : texts).push(charset(content, params.charset));
      return;
    }
    const cid = h.get("content-id")?.[0]?.replace(/^<|>$/g, "") ?? null;
    attachments.push({ name: name ?? (type === "message/rfc822" ? "mail.eml" : `attachment-${attachments.length + 1}`), type: type || "application/octet-stream", size: content.length, content, cid });
  };
  walk(raw, "text/plain", 0);

  const html = htmls.length ? htmls.join("<hr>") : null;
  // A picture the text does not show is a file like any other, whatever number it carries.
  for (const a of attachments) if (a.cid && !(html && [...html.matchAll(/cid:([^"'\s)>]+)/gi)].some(([, c]) => c === a.cid || c === encodeURIComponent(a.cid!)))) a.cid = null;
  const date = Date.parse(one("date").replace(/\(.*\)/, ""));
  return {
    from: parseAddresses(one("from"))[0] ?? { name: "?", email: "" },
    replyTo: parseAddresses(one("reply-to")),
    to: parseAddresses(top.get("to")?.join(",") ?? ""),
    cc: parseAddresses(top.get("cc")?.join(",") ?? ""),
    subject: decodeWords(one("subject")).trim(),
    date: Number.isNaN(date) ? 0 : date,
    messageId: one("message-id").match(/<[^>]+>/)?.[0] ?? "",
    references: one("references"),
    text: fuller(texts.join("\n").trim(), html).replace(/\r\n/g, "\n"),
    html, attachments, headers: top,
  };
}

/** Many mails carry a plain version that only says "read this in your browser". Then the text comes from the HTML. */
export function fuller(text: string, html: string | null): string {
  if (!html || text.length > 600) return text;
  const own = htmlToText(html);
  return !text || own.length > text.length * 1.5 + 80 ? own : text;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", copy: "©", reg: "®", mdash: "\u2014", ndash: "\u2013", hellip: "…", rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201d", ldquo: "\u201c", euro: "€", bull: "•", middot: "·", raquo: "»", laquo: "«", trade: "™", rarr: "→", larr: "←", eacute: "é", egrave: "è", agrave: "à", aacute: "á", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", ccedil: "ç", auml: "ä", ouml: "ö", uuml: "ü", szlig: "ß", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", Eacute: "É", pound: "£", yen: "¥", sect: "§", deg: "°", times: "×", emsp: " ", ensp: " ", thinsp: " ", zwnj: "", zwj: "", shy: "" };
/** Text as written in HTML, with its `&amp;` and the like resolved. */
export const entities = (s: string) => s.replace(/&(#x?[0-9a-f]+|[a-z]+[0-9]*);/gi, (all, e: string) => {
  if (e[0] !== "#") return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? all;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
});
export function htmlToText(html: string): string {
  return entities(html
    .replace(/<!--[\s\S]*?-->|<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/\s+/g, " ")
    .replace(/<(br|\/p|\/div|\/tr|\/h[1-6]|\/li|\/table)\b[^>]*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "• ")
    .replace(/<\/t[dh]>/gi, " ")
    .replace(/<[^>]*>/g, ""))
    .replace(/[\u200b-\u200f\u034f\u00ad\ufeff\u2007]/g, "")
    .replace(/[ \t]*\n[ \t]*/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/ {2,}/g, " ").trim();
}

export { escapeHtml } from "./html";

const word = (s: string) => {
  if (/^[\x20-\x7e]*$/.test(s) && !s.includes("=?") && s.length < 400) return s;
  // At most 75 characters a word, never splitting a character.
  const words: string[] = [];
  let now = "";
  for (const c of s) { if (Buffer.byteLength(now + c) > 42) { words.push(now); now = ""; } now += c; }
  return [...words, now].map((w) => `=?UTF-8?B?${Buffer.from(w).toString("base64")}?=`).join("\r\n ");
};
// A header never contains a line break of the caller's: that would let text add headers.
const clean = (s: string) => s.replace(/[\r\n]+/g, " ").trim();
/** An address as every server understands it: a domain in other letters has a plain form, a name in front of the @ has none. */
export function reachable(email: string): string | null {
  const e = clean(email).replace(/[<>\s,]/g, ""), at = e.lastIndexOf("@"), host = domainToASCII(e.slice(at + 1));
  // Whatever a web address would take as the end of the name, such as "/", is no part of one.
  if (/[\x00-\x2c/:-@[-^`{-\x7f]/.test(e.slice(at + 1))) return null;
  // Brackets, quotes and the like mean something else in front of the @: others would read another address.
  return at > 0 && host && /^(?:[\w!#$%&'*+/=?^`{|}~.-]+|"[\w!#$%&'*+/=?^`{|}~.()\[\]:;@-]+")$/.test(e.slice(0, at)) ? `${e.slice(0, at)}@${/^[\x21-\x7e]+$/.test(e.slice(at + 1)) ? e.slice(at + 1) : host}` : null;
}
const address = (a: Address) => {
  const name = clean(a.name);
  const email = clean(a.email).replace(/[<>\s,]/g, "");
  if (!name || name === email || name === email.split("@")[0]) return email;
  return `${/^[\x20-\x7e]*$/.test(name) && name.length < 400 ? `"${name.replace(/(["\\])/g, "\\$1")}"` : word(name)} <${email}>`;
};
const wrap = (b: Buffer) => b.toString("base64").replace(/.{76}/g, "$&\r\n");

/** The line that names those nobody is to see, where the server takes them from the mail itself and strikes them out. */
export const hidden = (bcc: Address[]) => (bcc.length ? Buffer.from(`Bcc: ${bcc.map(address).join(",\r\n ")}\r\n`, "latin1") : Buffer.alloc(0));
export function build(m: { from: Address; to: Address[]; cc: Address[]; subject: string; text: string; html: string; inReplyTo?: string; references?: string; files: { name: string; type: string; content: Buffer }[]; messageId?: string }): { raw: Buffer; messageId: string } {
  const messageId = m.messageId ?? `<${randomUUID()}@${m.from.email.split("@")[1]}>`;
  const part = (type: string, content: Buffer, extra: string[] = []) => [`Content-Type: ${type}`, "Content-Transfer-Encoding: base64", ...extra, "", wrap(content)].join("\r\n");
  const multi = (kind: string, parts: string[]) => {
    const boundary = `=_${randomUUID()}`;
    return `Content-Type: multipart/${kind}; boundary="${boundary}"\r\n\r\n${parts.map((p) => `--${boundary}\r\n${p}\r\n`).join("")}--${boundary}--\r\n`;
  };
  const body = multi("alternative", [part("text/plain; charset=utf-8", Buffer.from(m.text)), part("text/html; charset=utf-8", Buffer.from(m.html))]);
  const content = !m.files.length ? body : multi("mixed", [body, ...m.files.map((f) => {
    const coded = encodeURIComponent(clean(f.name)).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
    // A line has room for 998 characters, so a long name goes in numbered parts.
    const name = coded.length < 700 ? `filename*=UTF-8''${coded}` : coded.match(/(?:%[0-9A-Fa-f]{2}|.){1,60}/g)!.map((x, i) => `filename*${i}*=${i ? "" : "UTF-8''"}${x}`).join(";\r\n ");
    return part(/^[\w.+-]+\/[\w.+-]+$/.test(f.type) ? f.type : "application/octet-stream", f.content, [`Content-Disposition: attachment; ${name}`]);
  })]);
  const list = (l: Address[]) => l.map(address).join(",\r\n ");
  const head = [
    `From: ${address(m.from)}`,
    m.to.length ? `To: ${list(m.to)}` : "To: undisclosed-recipients:;",
    m.cc.length && `Cc: ${list(m.cc)}`,
    `Subject: ${word(clean(m.subject))}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: ${messageId}`,
    m.inReplyTo && `In-Reply-To: ${clean(m.inReplyTo)}`,
    (m.references || m.inReplyTo) && `References: ${clean(`${m.references ?? ""} ${m.inReplyTo ?? ""}`).split(/\s+/).slice(-20).join("\r\n ")}`,
    "MIME-Version: 1.0",
  ].filter(Boolean);
  return { raw: Buffer.from(`${head.join("\r\n")}\r\n${content}`, "latin1"), messageId };
}
