// Mail is written for white paper. In a dark window light backgrounds become dark ones and dark words light ones, hues
// kept. What is dark with light words on it already, a banner or a button, stays as it was, and so do pictures.
/** White becomes the window's own background (#1e1e1e), black becomes a soft white. */
const LOW = 0.1176, HIGH = 0.92;
type Role = "back" | "words" | "line";
const luminance = (rgb: number[]) => { const [r, g, b] = rgb.map((v) => (v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const NAMES: Record<string, string> = { white: "ffffff", black: "000000", gray: "808080", grey: "808080", silver: "c0c0c0", red: "ff0000", green: "008000", blue: "0000ff", navy: "000080", maroon: "800000", purple: "800080", teal: "008080", orange: "ffa500", yellow: "ffff00", whitesmoke: "f5f5f5", snow: "fffafa", ivory: "fffff0", lightgray: "d3d3d3", lightgrey: "d3d3d3", darkgray: "a9a9a9", darkgrey: "a9a9a9", dimgray: "696969", dimgrey: "696969", gainsboro: "dcdcdc", darkblue: "00008b", windowtext: "000000", window: "ffffff" };

export function turn(r: number, g: number, b: number, a = 1, role: Role = "back"): string {
  [r, g, b] = [r / 255, g / 255, b / 255];
  const write = (rgb: number[]) => { const n = rgb.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255)); return a < 1 ? `rgba(${n},${a})` : `#${n.map((v) => v.toString(16).padStart(2, "0")).join("")}`; };
  const bright = luminance([r, g, b]);
  if ((role === "back" && bright <= 0.18) || (role === "words" && bright >= 0.4)) return write([r, g, b]);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  // Nearly white or black paper carries a tint nobody sees; turned over it must not start to glow.
  const s = d ? Math.min(d / (1 - Math.abs(2 * l - 1)), d * 1.6) : 0;
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const at = (nl: number) => {
    const c = (1 - Math.abs(2 * nl - 1)) * s, x = c * (1 - Math.abs((h % 2) - 1)), m = nl - c / 2;
    return (h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x]).map((v) => v + m);
  };
  let nl = HIGH - l * (HIGH - LOW);
  // Yellow is bright and blue is dark at the same lightness: go on until the eye agrees.
  if (role === "back") while (nl > LOW && luminance(at(nl)) > 0.05) nl -= 0.01;
  if (role === "words") while (nl < HIGH && luminance(at(nl)) < 0.24) nl += 0.01;
  return write(at(nl));
}
function color(text: string, role: Role): string {
  const t = text.toLowerCase();
  let hex = NAMES[t] ?? (t[0] === "#" ? t.slice(1) : "");
  if (hex) {
    if (hex.length < 6) hex = [...hex].map((c) => c + c).join("");
    const [r, g, b, a] = [0, 2, 4, 6].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return [r, g, b].some(Number.isNaN) ? text : turn(r, g, b, Number.isNaN(a) ? 1 : a / 255, role);
  }
  const wheel = t.match(/^hsla?\(\s*(-?[\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:[\s,/]+([\d.]+%?))?\s*\)$/);
  if (wheel) {
    const [h, s, l] = [((Number(wheel[1]) % 360) + 360) % 360, Number(wheel[2]) / 100, Number(wheel[3]) / 100], a = s * Math.min(l, 1 - l);
    const f = (n: number) => { const k = (n + h / 30) % 12; return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
    return turn(f(0), f(8), f(4), wheel[4] ? (wheel[4].endsWith("%") ? parseFloat(wheel[4]) / 100 : Number(wheel[4])) : 1, role);
  }
  const p = t.match(/^rgba?\(([^)]*)\)$/)?.[1].split(/[\s,/]+/).filter(Boolean).map((v) => (v.endsWith("%") ? parseFloat(v) * 2.55 : parseFloat(v)));
  if (!p || p.length < 3 || p.some(Number.isNaN)) return text;
  return turn(p[0], p[1], p[2], p[3] === undefined ? 1 : /%\s*\)$/.test(t) ? p[3] / 255 : p[3], role);
}
const COLORS = new RegExp(`url\\([^)]*\\)|#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\\b|(?:rgb|hsl)a?\\([^)]*\\)|(?<![\\w-])(?:${Object.keys(NAMES).join("|")})(?![\\w-])`, "gi");
const roleOf = (name: string): Role => (/background/i.test(name) ? "back" : /^\W*color/i.test(name) ? "words" : "line");
/** What the colors a mail gives names to (`--body-bg`) are used for. A name used for paper is paper, whatever else it does. */
function named(html: string): Map<string, Role> {
  const roles = new Map<string, Role>(), passed: [string, string][] = [];
  for (const [, name, value] of html.matchAll(/((?:^|[;{\s"'])(?:--[\w-]+|(?:background|border|outline|color|fill|stroke)[\w-]*)\s*:)([^;{}]*var\([^;{}]*)/gi))
    for (const [, used] of value.matchAll(/var\(\s*(--[\w-]+)/g)) {
      const own = name.match(/--[\w-]+/)?.[0];
      if (own) passed.push([own, used]);
      else if (roles.get(used) !== "back") roles.set(used, roleOf(name));
    }
  // One name may stand for another.
  for (let i = 0; i < 3; i++) for (const [own, used] of passed) { const r = roles.get(own); if (r && roles.get(used) !== "back") roles.set(used, r); }
  return roles;
}
const css = (text: string, roles: Map<string, Role>) => text
  // The mail's own dark design holds, with its logos for dark paper. Its colors are dark already and stay; what it forgot is turned over.
  .replace(/\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi, (_, w) => (w.toLowerCase() === "dark" ? "(min-width:0px)" : "(max-width:0px)"))
  .replace(/((?:^|[;{\s"'])(?:--[\w-]+|(?:background|border|outline|color|fill|stroke)[\w-]*)\s*:)([^;}]*)/gi, (all, name, value) => {
    const own = name.match(/--[\w-]+/)?.[0], role = own ? roles.get(own) : roleOf(name);
    return role ? name + value.replace(COLORS, (c: string) => (/^url/i.test(c) ? c : color(c, role))) : all;
  });

export function darken(html: string): string {
  const roles = named(html);
  return html.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>|<[a-z][^>]*>/gi, (tag) => {
    if (/^<style/i.test(tag)) return css(tag, roles);
    if (!/style|color|text|link/i.test(tag)) return tag;
    return tag
      .replace(/(\sstyle\s*=\s*)("[^"]*"|'[^']*')/gi, (_, a, v) => a + css(v, roles))
      .replace(/(\s(?:bgcolor|color|text|link|vlink|alink)\s*=\s*["']?)(#?\w+)/gi, (_, a, v) => a + color(/^[0-9a-f]{6}$/i.test(v) ? `#${v}` : v, /bgcolor/i.test(a) ? "back" : "words"));
  });
}
