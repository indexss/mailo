// Translates a mail without touching its layout. Only the words leave the HTML: each paragraph goes to the AI as one
// piece, with the tags inside it (links, bold, line breaks) as numbered marks, and comes back into the same tags.
import { entities, escapeHtml } from "./mime";
import type { Language } from "./types";

const INLINE = /^<\/?(?:a|abbr|b|big|br|cite|code|del|em|font|i|ins|kbd|label|mark|q|s|small|span|strike|strong|sub|sup|time|tt|u|wbr|o:p)\b/i;
const VOID = /^<(?:br|wbr)\b|\/>$/i;
type Part = { text: string } | { tags: string[]; words: string[]; source: string };

/** Whether there is something to translate for a reader of `to`. */
export function foreign(text: string, to: Language): boolean {
  const t = text.slice(0, 6000).replace(/https?:\/\/\S+|\S+@\S+/g, "");
  const n = (r: RegExp) => t.match(r)?.length ?? 0;
  const han = n(/\p{Script=Han}/gu), kana = n(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu), words = n(/[\p{Script=Latin}]{2,}/gu), other = n(/[\p{L}]/gu) - n(/[\p{Script=Latin}\p{Script=Han}]/gu);
  if (to === "zh") return kana > han * 0.2 || other > han || words > Math.max(3, han);
  // Which language written in Latin letters it is, common words tell.
  const english = n(/\b(?:the|and|you|your|to|of|for|is|this|with|in|on)\b/gi);
  return han + other > words || (words > 12 && english < words * 0.06);
}

const worth = (s: string) => /\p{L}{2}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(s.replace(/⟦\/?\d+⟧/g, "").replace(/https?:\/\/\S+|\S+@\S+\.\S+/g, ""));

function split(html: string): Part[] {
  const out: Part[] = [];
  let run: string[] = [];
  const flush = () => {
    // Tags and spaces around the words stay outside.
    let from = 0, to = run.length;
    const bare = (s: string) => s[0] === "<" || !entities(s).trim();
    while (from < to && bare(run[from])) from++;
    while (to > from && bare(run[to - 1])) to--;
    // A tag that opens inside needs its end inside, and the other way round.
    const open: string[] = [];
    let closing = 0;
    for (const s of run.slice(from, to)) if (s[0] === "<" && !VOID.test(s)) { if (s[1] !== "/") open.push(s); else if (!open.pop()) closing++; }
    while (closing && from > 0) { from--; if (run[from][0] === "<" && run[from][1] !== "/" && !VOID.test(run[from])) closing--; }
    for (let n = open.length; n && to < run.length; to++) if (/^<\//.test(run[to])) n--;
    const tags: string[] = [], words: string[] = [];
    let source = "";
    for (const s of run.slice(from, to)) {
      if (s[0] === "<") { tags.push(s); source += `⟦${tags.length}⟧`; } else { const w = entities(s).replace(/\s+/g, " "); words.push(w); source += w; }
    }
    if (source && worth(source)) out.push({ text: run.slice(0, from).join("") }, { tags, words, source }, { text: run.slice(to).join("") });
    else out.push({ text: run.join("") });
    run = [];
  };
  for (const [s] of html.matchAll(/<!--[\s\S]*?-->|<(style|script|title|textarea|svg|pre)\b[\s\S]*?<\/\1\s*>|<[a-z\/!?][^>]*>|[^<]+|</gi)) {
    if (s[0] !== "<" || s === "<") run.push(s === "<" ? "&lt;" : s);
    else if (INLINE.test(s)) run.push(s);
    else { flush(); out.push({ text: s }); }
  }
  flush();
  return out;
}
/** Whether every mark came back once and the tags still nest. */
function whole(p: Extract<Part, { tags: string[] }>, answer: string): boolean {
  const marks = [...answer.matchAll(/⟦(\d+)⟧/g)].map((m) => Number(m[1]));
  if (marks.length !== p.tags.length || new Set(marks).size !== marks.length) return false;
  const open: string[] = [];
  for (const n of marks) {
    const tag = p.tags[n - 1];
    if (!tag) return false;
    if (VOID.test(tag)) continue;
    const name = tag.match(/^<\/?([\w:]+)/)![1].toLowerCase();
    if (tag[1] !== "/") open.push(name); else if (open.pop() !== name) return false;
  }
  return !open.length;
}

type Ask = (pieces: string[]) => Promise<string[]>;
const SIZE = 2500, MOST = 80_000;
/** Translates pieces a few thousand characters at a time, each different piece once. */
async function all(pieces: string[], ask: Ask, known: Map<string, string>) {
  const todo: string[][] = [[]];
  let size = 0, total = 0;
  for (const p of new Set(pieces)) {
    if (known.has(p) || (total += p.length) > MOST) continue;
    if (size && size + p.length > SIZE) { todo.push([]); size = 0; }
    todo.at(-1)!.push(p);
    size += p.length;
  }
  const next = () => todo.shift();
  await Promise.all([0, 1, 2, 3].map(async () => {
    for (let part = next(); part; part = next()) {
      if (!part.length) continue;
      const got = await ask(part);
      part.forEach((p, i) => { if (typeof got[i] === "string" && got[i].trim()) known.set(p, got[i].trim()); });
    }
  }));
}

/** The words of a mail and what they became. Kept, so that a mail is paid for once. */
export type Words = Record<string, string>;
const paragraphs = (text: string) => text.split(/(\n[ \t]*\n\s*)/);

export async function translate(m: { text: string; html: string | null }, ask: Ask): Promise<Words> {
  const known = new Map<string, string>();
  if (!m.html) { await all(paragraphs(m.text).filter(worth), ask, known); return Object.fromEntries(known); }
  const parts = split(m.html).filter((p): p is Extract<Part, { tags: string[] }> => "source" in p);
  await all(parts.map((p) => p.source), ask, known);
  // Where the model lost a tag, the words between the tags are translated one by one: clumsier, but the layout stays.
  const broken = parts.filter((p) => known.has(p.source) && !whole(p, known.get(p.source)!));
  for (const p of broken) known.delete(p.source);
  await all(broken.flatMap((p) => p.words.map((w) => w.trim()).filter(worth)), async (l) => (await ask(l)).map((s) => s?.replace(/⟦[^⟧]*⟧/g, "")), known);
  return Object.fromEntries(known);
}
export function translated(m: { text: string; html: string | null }, words: Words): { text: string; html: string | null } {
  const say = (s: string) => (Object.hasOwn(words, s) ? words[s] : undefined);
  const text = paragraphs(m.text).map((p) => say(p) ?? p).join("");
  if (!m.html) return { text, html: null };
  const html = split(m.html).map((p) => {
    if ("text" in p) return p.text;
    const answer = say(p.source);
    if (answer !== undefined && whole(p, answer)) return answer.split(/⟦(\d+)⟧/).map((s, i) => (i % 2 ? p.tags[Number(s) - 1] : escapeHtml(s))).join("");
    let n = 0;
    return p.source.split(/⟦(\d+)⟧/).map((s, i) => {
      if (i % 2) return p.tags[Number(s) - 1];
      if (!s) return "";
      n++;
      const t = say(s.trim());
      return escapeHtml(t === undefined ? s : `${s.match(/^\s*/)![0]}${t}${s.match(/\s*$/)![0]}`);
    }).join("");
  }).join("");
  return { text, html };
}
