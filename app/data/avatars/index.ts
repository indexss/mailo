import type { ImageAsset } from "nsh";
import p1 from "./github-com.png";
import p2 from "./myprotein-com.png";
import p3 from "./paypal-com.png";
import p4 from "./notion-so.png";
import p5 from "./10000-qq-com.png";
import p6 from "./dhl-com.png";

export type Avatar = { initials: string; hue: number; picture?: ImageAsset; badge?: ImageAsset };
export const pictures: Record<string, ImageAsset> = {
  "github.com": p1,
  "myprotein.com": p2,
  "paypal.com": p3,
  "notion.so": p4,
  "10000@qq.com": p5,
  "dhl.com": p6,
};
/** One per mail of `data/mails.ts`, in order. */
export const avatars: Avatar[] = [
  { initials: "MW", hue: 42, picture: undefined, badge: undefined },
  { initials: "HM", hue: 125, picture: undefined, badge: undefined },
  { initials: "G", hue: 41, picture: pictures["github.com"], badge: undefined },
  { initials: "M", hue: 301, picture: pictures["myprotein.com"], badge: undefined },
  { initials: "小明", hue: 219, picture: undefined, badge: undefined },
  { initials: "P", hue: 37, picture: pictures["paypal.com"], badge: undefined },
  { initials: "P", hue: 37, picture: undefined, badge: undefined },
  { initials: "N", hue: 184, picture: pictures["notion.so"], badge: undefined },
  { initials: "田中", hue: 108, picture: undefined, badge: undefined },
  { initials: "Q团", hue: 249, picture: pictures["10000@qq.com"], badge: undefined },
  { initials: "D", hue: 328, picture: pictures["dhl.com"], badge: undefined },
  { initials: "陈静", hue: 35, picture: undefined, badge: undefined },
];
