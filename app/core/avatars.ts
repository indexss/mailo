// Avatar resolution for a mail sender. Prototype: the order of the rules is what
// matters here, the final version will live in the app's core.
//
//   person   -> own photo (QQ) -> initials, plus the organisation's logo as a badge
//   company  -> BIMI logo -> icon declared by its website -> favicon -> letter
//
// A sender that failed authentication never gets a photo or a logo: a phishing mail must
// not be decorated with the brand it imitates.
import { resolveTxt } from "node:dns/promises";

export type Sender = { name: string; email: string; authenticated?: boolean };
export type Picture = { source: "qq" | "bimi" | "site-icon" | "favicon"; dataUri: string };
export type Avatar = {
  kind: "person" | "company";
  picture?: Picture; // fills the circle
  badge?: Picture; // small logo in the corner, for people writing from an organisation
  initials: string; // always present: shown while loading and when nothing is found
  hue: number;
};

// Mail providers: the domain says nothing about who the sender is.
const PROVIDERS = new Set(
  ("gmail.com googlemail.com qq.com foxmail.com vip.qq.com 163.com 126.com yeah.net sina.com sohu.com " +
    "outlook.com hotmail.com live.com msn.com icloud.com me.com mac.com yahoo.com yahoo.co.jp aol.com " +
    "proton.me protonmail.com gmx.de gmx.net web.de fastmail.com hey.com zoho.com mail.com").split(" "),
);

// The final version should use the full Public Suffix List.
const TWO_PART_SUFFIXES = new Set(
  ("com.cn edu.cn gov.cn org.cn net.cn ac.cn co.uk ac.uk org.uk gov.uk co.jp ac.jp or.jp ne.jp " +
    "com.hk edu.hk com.tw edu.tw com.sg edu.sg com.au edu.au co.kr ac.kr co.nz com.br co.in").split(" "),
);

const ROLE =
  /^(no-?reply|do-?not-?reply|notifications?|notify|news(letter)?|info|support|help|service|team|hello|hi|contact|marketing|promo(tions)?|offers|orders?|shipping|billing|invoice|receipts?|account(s)?|security|alerts?|updates?|admin|system|mailer|bounce|jobs|careers|store|shop|member|messages?|digest|auto)([-_.+\d].*)?$/i;

// Domains a brand sends its mail from, and the site that carries its logo. Kept by hand: guessing from the name would
// give the logo of "brand.com" to anyone who registers "brandmail.com".
const HOMES: Record<string, string> = {
  "mail.microsoft": "microsoft.com", "microsoftonline.com": "microsoft.com", "metamail.com": "meta.com", "facebookmail.com": "facebook.com",
  "instacartemail.com": "instacart.com", "quoramail.com": "quora.com", "redditmail.com": "reddit.com", "netease.com": "163.com",
  "githubmail.com": "github.com", "discordapp.com": "discord.com", "youtube-nocookie.com": "youtube.com", "amazonses.com": "aws.amazon.com", "e-chase.com": "chase.com", "doordashmail.com": "doordash.com", "uber-email.com": "uber.com",
};
export function registrableDomain(host: string): string {
  const parts = host.toLowerCase().replace(/\.$/, "").split(".");
  const n = TWO_PART_SUFFIXES.has(parts.slice(-2).join(".")) ? 3 : 2;
  return parts.slice(-n).join(".");
}

export function split(email: string) {
  const at = email.lastIndexOf("@");
  return { local: email.slice(0, at), host: email.slice(at + 1).toLowerCase() };
}

export function classify({ name, email }: Sender): "person" | "company" {
  const { local, host } = split(email);
  const domain = registrableDomain(host);
  if (PROVIDERS.has(host) || PROVIDERS.has(domain)) return "person";
  // Services that send on behalf of a person ("Ada (via Google Docs)") are still companies.
  if (ROLE.test(local)) return "company";
  const brand = domain.split(".")[0].replace(/[^a-z0-9]/g, "");
  const plain = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (plain && (plain.includes(brand) || brand.includes(plain))) return "company";
  // noreply hidden behind a subdomain, e.g. x@email.brand.com
  if (/^(e?mail|news|notify|notifications?|mailer|marketing|info|em\d*|mg)\./.test(host)) return "company";
  return "person";
}

const TITLES = /^(prof(essor)?|dr|mr|mrs|ms|mx|herr|frau|sir)\.?\s+/i;

export function initials(name: string, email: string): string {
  let clean = name.replace(/["'<>]/g, "").replace(/\(.*?\)|（.*?）/g, "").trim();
  while (TITLES.test(clean)) clean = clean.replace(TITLES, "");
  // "Weber, Martin" -> "Martin Weber"
  const comma = clean.match(/^([^,]+),\s*(.+)$/);
  if (comma) clean = `${comma[2]} ${comma[1]}`;
  if (!clean) clean = split(email).local;
  const cjk = clean.replace(/\s/g, "").match(/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/u);
  // Chinese convention: a two or three character name shows the given name's last two characters.
  if (cjk) return cjk[0].length <= 3 ? cjk[0].slice(-2) : cjk[0].slice(0, 2);
  const words = clean.split(/[\s._-]+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  const first = (w: string) => [...w.replace(/^[^\p{L}\p{N}]+/u, "")][0] ?? "";
  const letters = words.length > 1 ? first(words[0]) + first(words[words.length - 1]) : first(words[0] ?? "?");
  return (letters || "?").toUpperCase();
}

// Same address, same colour, on every device.
export function hue(key: string): number {
  let h = 2166136261;
  for (const c of key.toLowerCase()) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
  return (h >>> 0) % 360;
}

const MAX_BYTES = 600_000;

async function get(url: string, accept: string, budget?: AbortSignal): Promise<{ type: string; body: Uint8Array; url: string } | undefined> {
  try {
    if (new URL(url).protocol !== "https:") return;
    const r = await fetch(url, { headers: { accept, "user-agent": "Mozilla/5.0 (compatible; AvatarFetcher)" }, signal: AbortSignal.any([AbortSignal.timeout(5000), ...(budget ? [budget] : [])]) });
    if (!r.ok || new URL(r.url).protocol !== "https:") return;
    const body = new Uint8Array(await r.arrayBuffer());
    return { type: (r.headers.get("content-type") ?? "").split(";")[0].trim(), body, url: r.url };
  } catch {}
}

// Trust the bytes, not the content type: many sites answer 200 with an HTML page.
function sniff(b: Uint8Array): { mime: string; size: number } | undefined {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length > 24 && v.getUint32(0) === 0x89504e47) return { mime: "image/png", size: Math.min(v.getUint32(16), v.getUint32(20)) };
  if (b.length > 22 && v.getUint32(0) === 0x00000100) {
    let size = 0;
    for (let i = 0; i < v.getUint16(4, true) && 6 + i * 16 < b.length; i++) size = Math.max(size, b[6 + i * 16] || 256);
    return { mime: "image/x-icon", size };
  }
  if (b[0] === 0xff && b[1] === 0xd8) return { mime: "image/jpeg", size: 100 };
  const head = new TextDecoder().decode(b.slice(0, 1000)).trimStart();
  if (head.startsWith("GIF8")) return { mime: "image/gif", size: 100 };
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return { mime: "image/webp", size: 100 };
  if (/^(<\?xml|<!--|<!doctype svg|<svg)/i.test(head) && /<svg[\s>]/i.test(new TextDecoder().decode(b.slice(0, 4000)))) return { mime: "image/svg+xml", size: 1000 };
}

export async function image(url: string, source: Picture["source"], minSize: number, budget?: AbortSignal, max = MAX_BYTES): Promise<Picture | undefined> {
  const r = await get(url, "image/*", budget);
  if (!r || r.body.length > max) return;
  const s = sniff(r.body);
  if (!s || s.size < minSize) return;
  return { source, dataUri: `data:${s.mime};base64,${Buffer.from(r.body).toString("base64")}` };
}

async function bimi(domain: string, budget: AbortSignal): Promise<Picture | undefined> {
  try {
    const record = (await resolveTxt(`default._bimi.${domain}`)).map((r) => r.join("")).find((r) => /^v=BIMI1/i.test(r));
    const logo = record?.match(/(?:^|;)\s*l=([^;\s]+)/i)?.[1];
    if (logo) return await image(logo, "bimi", 1, budget);
  } catch {}
}

async function siteIcon(domain: string, budget: AbortSignal): Promise<Picture | undefined> {
  const page = (await get(`https://${domain}/`, "text/html", budget)) ?? (await get(`https://www.${domain}/`, "text/html", budget));
  const base = page?.url ?? `https://${domain}/`;
  const found: { url: string; score: number }[] = [];
  if (page) {
    const html = new TextDecoder().decode(page.body.slice(0, 400_000));
    for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
      const attr = (n: string) => tag.match(new RegExp(`\\b${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"))?.slice(1).find(Boolean);
      const rel = attr("rel")?.toLowerCase() ?? "";
      const href = attr("href")?.replace(/&amp;/g, "&");
      if (!href || !/\bicon\b|apple-touch-icon/.test(rel) || rel.includes("mask-icon")) continue;
      const size = parseInt(attr("sizes") ?? "0") || 0;
      const score = rel.includes("apple-touch-icon") ? 1000 + size : /\.svg(\?|$)/i.test(href) ? 900 : size;
      try { found.push({ url: new URL(href, base).href, score }); } catch {}
    }
  }
  found.sort((a, b) => b.score - a.score);
  found.splice(4);
  found.push({ url: new URL("/apple-touch-icon.png", base).href, score: 0 });
  for (const f of found) {
    const p = await image(f.url, "site-icon", 48, budget);
    if (p) return p;
  }
  // Below 48 px an icon is blurry in the list but still tells you who wrote.
  for (const f of [...found, { url: new URL("/favicon.ico", base).href, score: 0 }]) {
    const p = await image(f.url, "favicon", 16, budget);
    if (p) return p;
  }
}

/** Google's public icon service, for the many sites that turn programs away. It learns the brand's domain, nothing of the mail. */
const known = (domain: string, budget: AbortSignal) => image(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`, "favicon", 16, budget);
const sharp = (p: Picture | undefined) => !!p && (p.source === "bimi" || (sniff(new Uint8Array(Buffer.from(p.dataUri.slice(p.dataUri.indexOf(",") + 1), "base64")))?.size ?? 0) >= 64);

const logos = new Map<string, Promise<Picture | undefined>>();
// Only the registrable domain is ever contacted. Marketing subdomains can be unique per
// recipient, and asking them for an icon would tell the sender the mail was seen.
export function logo(domain: string): Promise<Picture | undefined> {
  let p = logos.get(domain);
  if (!p) {
    // One budget for the whole search, so a site that never answers cannot add up timeouts.
    const budget = AbortSignal.timeout(10_000);
    const home = HOMES[domain] ?? domain;
    logos.set(domain, (p = (async () => {
      const own = (await bimi(home, budget)) ?? (await siteIcon(home, budget));
      if (sharp(own)) return own;
      const other = await known(home, AbortSignal.timeout(6000));
      return sharp(other) ? other : own ?? other;
    })()));
  }
  return p;
}

export async function resolve(sender: Sender): Promise<Avatar> {
  const { local, host } = split(sender.email);
  const kind = classify(sender);
  const domain = registrableDomain(host);
  const avatar: Avatar = {
    kind,
    initials: kind === "company" ? [...initials(sender.name, sender.email)][0] : initials(sender.name, sender.email),
    hue: hue(kind === "company" ? domain : sender.email),
  };
  if (sender.authenticated === false) return avatar;
  if (kind === "company") avatar.picture = await logo(domain);
  else if (host === "qq.com" && /^\d{5,11}$/.test(local)) avatar.picture = await image(`https://q.qlogo.cn/headimg_dl?dst_uin=${local}&spec=100`, "qq", 40);
  else if (!PROVIDERS.has(host) && !PROVIDERS.has(domain)) avatar.badge = await logo(domain);
  return avatar;
}
