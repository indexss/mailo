import { expect, test } from "bun:test";
import { tidy } from "../../svg";

const made = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
const read = (uri: string) => Buffer.from(uri.split(",")[1], "base64").toString();
test("logos lose what the window cannot read, and nothing else", () => {
  expect(read(tidy(made('<svg><title>é中</title><stop stop-color="#0082FB" style="stop-color:#0082FB;stop-color:color(display-p3 0.0000 0.5098\n 0.9843);stop-opacity:1;"/></svg>')))).toBe('<svg><title>é中</title><stop stop-color="#0082FB" style="stop-color:#0082FB;stop-opacity:1;"/></svg>');
  expect(read(tidy(made('<path fill="color(display-p3 1 0.5 0 / 0.5)"/>')))).toBe('<path fill="rgb(255,128,0)"/>');
  expect(read(tidy(made("<style>a{fill:red}@media (prefers-color-scheme: dark) { image { filter: invert(1); } b{} }p{fill:blue}</style>")))).toBe("<style>a{fill:red}p{fill:blue}</style>");
  expect(decodeURIComponent(tidy(`data:image/svg+xml,${encodeURIComponent('<a fill="color(srgb 0 0 1)"/>')}`).split(",")[1])).toBe('<a fill="rgb(0,0,255)"/>');
  for (const same of [made("<svg/>"), "data:image/png;base64,AAAA", "data:image/svg+xml;base64,%%%", "data:image/svg+xml,%E0%A4%A"]) expect(tidy(same)).toBe(same);
});
