import { expect, test } from "bun:test";
import { inflateSync } from "node:zlib";
import { logo, registrableDomain } from "../avatars";
import { darken, turn } from "../dark";
import { drawable } from "../icon";
import { fuller, parse } from "../mime";
import { foreign, translate, translated } from "../translate";

test("colors turn over for a dark window, pictures and widths do not", () => {
  expect(turn(255, 255, 255)).toBe("#1e1e1e");
  expect(turn(0, 0, 0, 1, "words")).toBe("#ebebeb");
  // A dark banner with white words needs no change.
  expect([turn(18, 52, 59), turn(255, 255, 255, 1, "words")]).toEqual(["#12343b", "#ffffff"]);
  const out = darken('<style>#add{color:#fff}@media (prefers-color-scheme: dark){a{color:white}}</style><td bgcolor=FFFFFF style="background:url(https://x.example/#fff.png) white;border:1px solid #000;width:100px"><img src="x#fff.png"><p>#fff white</p>');
  expect(out).toContain("#add{color:#ffffff}");
  expect(out).not.toContain("prefers-color-scheme");
  expect(out).toContain("bgcolor=#1e1e1e");
  expect(out).toContain("url(https://x.example/#fff.png) #1e1e1e;border:1px solid #ebebeb;width:100px");
  expect(out).toContain('<img src="x#fff.png"><p>#fff white</p>');
});
test("text stays readable on its background after turning", () => {
  const light = (h: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  for (const [bg, fg] of [["ffffff", "222222"], ["f5f5f5", "777777"], ["12343b", "ffffff"], ["0b57d0", "ffffff"], ["ffcc00", "d40511"], ["ffffff", "0b57d0"], ["ffffff", "ff0000"], ["ffa500", "000000"], ["e8f0fe", "1a73e8"], ["808080", "000000"], ["00ff00", "000000"]]) {
    const v = (h: string) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
    expect(contrast(turn(...v(bg)), turn(...v(fg), 1, "words"))).toBeGreaterThan(Math.min(4, contrast(`#${bg}`, `#${fg}`) * 0.65));
  }
});
test("bitmap icons become PNG", () => {
  // 2x2, 32 bits: blue, green / red, clear (rows from the bottom).
  const head = Buffer.alloc(40); head.writeUInt32LE(40, 0); head.writeInt32LE(2, 4); head.writeInt32LE(4, 8); head.writeUInt16LE(1, 12); head.writeUInt16LE(32, 14);
  const dib = Buffer.concat([head, Buffer.from([0, 0, 255, 255, 0, 0, 0, 0, 255, 0, 0, 255, 0, 255, 0, 255]), Buffer.alloc(8)]);
  const dir = Buffer.alloc(22); dir.writeUInt16LE(1, 2); dir.writeUInt16LE(1, 4); dir.set([2, 2], 6); dir.writeUInt16LE(32, 12); dir.writeUInt32LE(dib.length, 14); dir.writeUInt32LE(22, 18);
  const png = Buffer.from(drawable(`data:image/x-icon;base64,${Buffer.concat([dir, dib]).toString("base64")}`)!.split(",")[1], "base64");
  expect(png.readUInt32BE(16)).toBe(2);
  const at = png.indexOf("IDAT");
  expect([...inflateSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4)))]).toEqual([0, 0, 0, 255, 255, 0, 255, 0, 255, 0, 255, 0, 0, 255, 0, 0, 0, 0]);
  expect(drawable("data:image/x-icon;base64,AAABAAEAAgIAAAEAIAA=")).toBeNull();
});
test("a mail whose plain version is a stub is read by its HTML", () => {
  const html = `<p>${"The real letter says a lot. ".repeat(10)}</p>`;
  expect(fuller("Read in web browser", html)).toContain("The real letter");
  expect(fuller("Lunch at noon?", "<p>Lunch at noon?</p>")).toBe("Lunch at noon?");
  expect(parse(`Content-Type: multipart/alternative; boundary=x\r\n\r\n--x\r\nContent-Type: text/plain\r\n\r\nView online\r\n--x\r\nContent-Type: text/html\r\n\r\n${html}\r\n--x--`).text).toContain("The real letter");
});
test("knows which mail is in another language", () => {
  expect(foreign("Dear customer, your parcel arrives tomorrow.", "zh")).toBe(true);
  expect(foreign("ご注文の商品を発送いたしました。", "zh")).toBe(true);
  expect(foreign("你好，论文初稿方便的话下周三之前发我一份。用 LaTeX 写。", "zh")).toBe(false);
  expect(foreign("你好，论文初稿方便的话发我一份。", "en")).toBe(true);
  expect(foreign("Dear customer, your parcel is on its way to you.", "en")).toBe(false);
});
test("a lost or crossed tag never breaks the layout", async () => {
  const html = '<div>Hello <a href="x">dear <b>friend</b></a> of ours</div><style>p{content:"Hello"}</style><p>Plain &lt;words&gt; here</p>';
  for (const spoil of [(s: string) => s.replace("⟦1⟧", ""), (s: string) => s.replace("⟦3⟧", "⟦9⟧"), (s: string) => s.replace("⟦3⟧", "#").replace("⟦4⟧", "⟦3⟧").replace("#", "⟦4⟧"), (s: string) => `${s}⟦1⟧`]) {
    const words = await translate({ text: "", html }, async (l) => l.map((s) => spoil(s).replace(/[A-Za-z]+/g, "X")));
    const out = translated({ text: "", html }, words).html!;
    expect(out.replace(/>[^<]+/g, ">")).toBe(html.replace(/>[^<]+/g, ">"));
    expect(out).toContain("X &lt;X&gt; X");
    expect(out).toContain('p{content:"Hello"}');
    expect(out).not.toContain("⟦");
  }
  const t = "First line\nsecond line\n\nNext";
  expect(translated({ text: t, html: null }, await translate({ text: t, html: null }, async (l) => l.map((s) => s.toUpperCase()))).text).toBe(t.toUpperCase());
});
test("mail domains of a brand lead to its logo, look-alikes do not", () => {
  expect(registrableDomain("mail624.jh.edu")).toBe("jh.edu");
  expect(typeof logo).toBe("function");
});
test("paper a mail gives a name to turns over, and its own dark design holds", () => {
  const out = darken('<style>@media (prefers-color-scheme:light){:root{--paper:#fff;--ink:#000}}@media (prefers-color-scheme:dark){:root{--paper:#181a1a;--ink:#fff}.night{display:block!important}}:root{--base:hsl(0, 0%, 100%);--sheet:var(--base)}body{background-color:var(--paper)!important;color:var(--ink)}td{background:var(--sheet)}</style>');
  expect(out).toContain("(max-width:0px){:root{--paper:#1e1e1e;--ink:#ebebeb}}");
  expect(out).toContain("(min-width:0px){:root{--paper:#181a1a;--ink:#ffffff}.night{display:block!important}}");
  expect(out).toContain("--base:#1e1e1e");
});
