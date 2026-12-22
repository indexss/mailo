// The signature under a mail, in one of mailo's own looks. Both sides use this: the core sends it, the window draws it.
import { escapeHtml } from "./html";
import type { Run, Signature } from "./types";

export const LOOKS = ["plain", "line", "bar", "formal", "mono"] as const;
const SANS = "13px/1.5 -apple-system,'Segoe UI','PingFang SC','Microsoft YaHei',Arial,sans-serif", SERIF = "14px/1.55 Georgia,'Times New Roman','Songti SC',SimSun,serif", MONO = "12.5px/1.45 Menlo,Consolas,'Courier New',monospace";
const MOST = { lines: 40, width: 500 };
const words = /[\p{L}\p{N}]/u;
/** The line with the name: the first that has any words. */
export const nameLine = (lines: string[]) => lines.findIndex((l) => words.test(l));
/** A line drawn with characters. */
export const drawn = (line: string) => !!line.trim() && !words.test(line);
/** The lines in pieces of one weight. Without any given, the name is bold. */
export function runs(s: Pick<Signature, "lines" | "rich" | "look">): Run[][] {
  if (s.rich) return s.rich;
  const name = s.look === "mono" ? -1 : nameLine(s.lines);
  return s.lines.map((text, i) => (text ? [{ text, ...(i === name ? { bold: true } : {}) }] : []));
}
/** Text pasted from a page or a chat can come as one piece with breaks inside: each break begins a line. */
export function broken(line: Run[]): Run[][] {
  const out: Run[][] = [[]];
  for (const r of line) String(r.text ?? "").split(/\r\n|[\n\r\u2028\u2029]/).forEach((text, i) => { if (i) out.push([]); if (text) out.at(-1)!.push({ ...r, text }); });
  return out;
}
/** What may be stored and sent: blanks inside a line stay, for they may be part of the design. */
export function tidy<S extends Omit<Signature, "id">>(s: S): S {
  const rich = (s.rich ?? s.lines.map((text): Run[] => [{ text }])).flatMap(broken).slice(0, 100).map((line) => {
    let room = MOST.width;
    const out = line.map((r) => { const text = String(r.text ?? "").replace(/\t/g, "    ").replace(/[\u00a0\u2007\u202f]/g, " ").replace(/[\p{Cc}\u200b\u2028-\u202e\u2066-\u2069\ufeff]/gu, "").slice(0, Math.max(0, room)); room -= text.length; return { text, ...(r.bold ? { bold: true } : {}), ...(r.italic ? { italic: true } : {}) }; });
    for (let i = out.length - 1; i >= 0; i--) { out[i].text = out[i].text.trimEnd(); if (out[i].text) break; }
    return out.filter((r) => r.text);
  });
  while (rich.length && !rich[0].length) rich.shift();
  rich.length = Math.min(rich.length, MOST.lines);
  while (rich.length && !rich.at(-1)!.length) rich.pop();
  const { rich: had, ...rest } = s;
  return { ...rest, name: s.name.replace(/\s+/g, " ").trim().slice(0, 40), lines: rich.map((l) => l.map((r) => r.text).join("")), ...(had ? { rich } : {}), look: LOOKS.includes(s.look) ? s.look : "plain", color: /^#[0-9a-f]{6}$/i.test(s.color) ? s.color.toLowerCase() : "#5b6470" } as S;
}

const link = (line: string) => escapeHtml(line)
  .replace(/[\w.+-]+@[\w-]+\.[\w.-]*\w/g, (m) => `<a href="mailto:${m}" style="color:inherit;text-decoration:none">${m}</a>`)
  .replace(/(^|[\s(|·])((?:https?:\/\/)?(?:[\w-]+\.)+(?:com|org|net|edu|io|dev|me|cn|ai|app|de|uk)(?:\/[\w./~%-]*)?)(?=$|[\s)|·,])/gi, (_, a, u) => `${a}<a href="${/^http/i.test(u) ? u : `https://${u}`}" style="color:inherit;text-decoration:none">${u}</a>`)
  // Mail programs run blanks together, except these.
  .replace(/^ | (?= )/g, "&nbsp;");

export function signed(raw: Signature): { text: string; html: string } {
  const s = tidy(raw), { color, look } = s, name = nameLine(s.lines), own = look !== "plain";
  const html = runs(s).map((line, i) => {
    if (!line.length) return "<div><br></div>";
    // Without a color of its own the text keeps the one of the mail, so that it reads on dark grounds too.
    const css = drawn(s.lines[i]) ? (own ? `color:${color}` : "opacity:.6") : i === name ? [own && look !== "mono" && `color:${color}`, look === "formal" && "font-size:16px"].filter(Boolean).join(";") : look === "mono" ? "" : "opacity:.78";
    return `<div${css ? ` style="${css}"` : ""}>${line.map((r) => { let t = link(r.text); if (r.italic) t = `<i>${t}</i>`; return r.bold ? `<b style="font-weight:600">${t}</b>` : t; }).join("")}</div>`;
  }).join("");
  const box = { plain: "", mono: "", formal: "", line: `border-top:1px solid ${color};padding-top:8px;display:inline-block;min-width:180px`, bar: `border-left:3px solid ${color};padding-left:10px` }[look];
  // Two dashes and a blank: by this mail programs know where a signature begins.
  return { text: `-- \n${s.lines.join("\n")}`, html: `<div style="font:${look === "mono" ? MONO : look === "formal" ? SERIF : SANS};margin-top:12px;${box}">${html}</div>` };
}
