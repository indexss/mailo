import { expect, test } from "bun:test";
import { build, decodeWords, htmlToText, parse, parseAddresses, reachable } from "../mime";
import { folderName, tokens } from "../wire";

const lines = (s: string) => s.replace(/\n/g, "\r\n");

test("reads Chinese headers in GBK, UTF-8, split words and raw bytes", () => {
  const gbk = Buffer.from([0xd6, 0xdc, 0xc4, 0xa9, 0xbe, 0xdb, 0xb2, 0xcd]); // 周末聚餐
  expect(decodeWords(`=?gb2312?B?${gbk.toString("base64")}?=`)).toBe("周末聚餐");
  expect(decodeWords(`=?gbk?Q?=D6=DC?= =?gbk?Q?=C4=A9?=`)).toBe("周末");
  const u = Buffer.from("论文初稿");
  expect(decodeWords(`=?UTF-8?B?${u.subarray(0, 4).toString("base64")}?=\r\n =?UTF-8?B?${u.subarray(4).toString("base64")}?=`)).toBe("论文初稿");
  expect(decodeWords(gbk.toString("latin1"))).toBe("周末聚餐");
  expect(decodeWords("Re: =?utf-8?q?caf=C3=A9_au?= lait")).toBe("Re: café au lait");
});

test("reads addresses", () => {
  expect(parseAddresses('"Weber, Martin" <m@x.de>, a@b.c, =?utf-8?B?546L5bCP5piO?= <w@163.com>; Team: t@x.y;')).toEqual([
    { name: "Weber, Martin", email: "m@x.de" }, { name: "a", email: "a@b.c" }, { name: "王小明", email: "w@163.com" }, { name: "t", email: "t@x.y" }]);
  expect(parseAddresses("undisclosed-recipients:;")).toEqual([]);
});

test("reads nested parts, a Chinese file name and an inline picture", () => {
  const m = parse(lines(`From: a@b.c
Subject: =?utf-8?B?5rWL6K+V?=
Date: Mon, 7 Dec 2026 10:00:00 +0100 (CET)
Content-Type: multipart/mixed; boundary="o+1"

preamble
--o+1
Content-Type: multipart/related; boundary=i

--i
Content-Type: text/html; charset=gb2312
Content-Transfer-Encoding: quoted-printable

<p>=D6=DC=C4=A9</p><img src=3D"cid:pic">
--i
Content-Type: image/png
Content-ID: <pic>
Content-Transfer-Encoding: base64

iVBORw0KGgo=
--i--
--o+1
Content-Type: application/pdf
Content-Disposition: attachment; filename*0*=UTF-8''%E7%A7%9F; filename*1*=%E7%BA%A6.pdf
Content-Transfer-Encoding: base64

SGVsbG8=
--o+1--
`));
  expect(m.subject).toBe("测试");
  expect(m.date).toBe(Date.parse("2026-12-07T09:00:00Z"));
  expect(m.html).toContain("<p>周末</p>");
  expect(m.text).toBe("周末");
  expect(m.attachments.map((a) => [a.name, a.cid])).toEqual([["attachment-1", "pic"], ["租约.pdf", null]]);
  expect(m.attachments[1].content.toString()).toBe("Hello");
});

test("survives broken mail", () => {
  for (const raw of ["", "\r\n\r\n", "Subject", "Content-Type: multipart/mixed; boundary=x\r\n\r\nno parts", "Content-Type: text/plain; charset=nonsense\r\n\r\nhi", "Content-Transfer-Encoding: base64\r\n\r\n%%%"]) expect(() => parse(raw)).not.toThrow();
});

test("what it writes, it reads back, and headers cannot be injected", () => {
  const { raw, messageId } = build({ from: { name: "林", email: "me@x.org" }, to: [{ name: 'O"Neil, J', email: "j@x.org" }], cc: [{ name: "", email: "c@x.org" }], subject: "关于续租的一个很长很长很长很长很长很长的标题 with English\r\nBcc: evil@x.org", text: "你好\n.\n再见", html: "<p>你好</p>", inReplyTo: "<1@a>", references: "<0@a>", files: [{ name: "论文'1.pdf", type: "application/pdf", content: Buffer.from([0, 255, 10, 13]) }] });
  const m = parse(raw);
  expect(m.from).toEqual({ name: "林", email: "me@x.org" });
  expect(m.to).toEqual([{ name: 'O"Neil, J', email: "j@x.org" }]);
  expect(m.subject).toBe("关于续租的一个很长很长很长很长很长很长的标题 with English Bcc: evil@x.org");
  expect(m.headers.has("bcc")).toBe(false);
  expect(m.text).toBe("你好\n.\n再见");
  expect(m.messageId).toBe(messageId);
  expect(m.references.split(/\s+/)).toEqual(["<0@a>", "<1@a>"]);
  expect(m.attachments[0].name).toBe("论文'1.pdf");
  expect([...m.attachments[0].content]).toEqual([0, 255, 10, 13]);
  expect(raw.toString("latin1").split("\r\n").every((l) => l.length <= 998 && !l.includes("\n"))).toBe(true);
});

test("turns HTML into text", () => {
  expect(htmlToText("<style>x{}</style><p>a&nbsp;&amp;&#20013;</p><ul><li>b</ul><script>no</script>")).toBe("a &中\n• b");
});

test("folder names and IMAP answers", () => {
  expect(folderName.encode("其他文件夹/归档")).toBe("&UXZO1mWHTvZZOQ-/&X1JoYw-");
  expect(folderName.decode("&UXZO1mWHTvZZOQ-/&X1JoYw-")).toBe("其他文件夹/归档");
  expect(tokens(['* 1 FETCH (UID 5 FLAGS (\\Seen) X "a \\"b\\" (c" BODY[] ', Buffer.from("raw)"), ")"])).toEqual(["*", "1", "FETCH", ["UID", "5", "FLAGS", ["\\Seen"], "X", 'a "b" (c', "BODY[]", Buffer.from("raw)")]]);
});

test("an address that others would read as another one is none", () => {
  for (const x of ["pat(work)@example.org", "a[b]@example.org", "a;b@example.org", "a:b@example.org", 'a"b@example.org']) expect(reachable(x)).toBeNull();
  for (const x of ["pat+work@example.org", "o'neil@example.org", "a.b_c-d=e@example.org", '"pat(work)"@example.org']) expect(reachable(x)).toBe(x);
});
