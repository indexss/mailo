import { expect, test } from "bun:test";
import { heard } from "../saying";

// A Wednesday, two in the afternoon.
const now = new Date(2026, 11, 23, 14, 0);
const say = (s: string) => {
  const h = heard(s, now);
  if (!h) return null;
  const two = (n: number) => String(n).padStart(2, "0"), at = (ms: number) => { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}`; };
  return `${"day" in h.when ? h.when.day : `${at(h.when.start)}-${at(h.when.end).split(" ")[1]}`}|${h.rest}`;
};
test("knows when something is, in both languages", () => {
  const all: [string, string | null][] = [
    ["周五下午三点和 Jonas 讨论论文，一小时", "12/25 15:00-16:00|和 Jonas 讨论论文"],
    ["明天下午3点半到5点组会", "12/24 15:30-17:00|组会"],
    ["下周二上午十点见导师 40分钟", "12/29 10:00-10:40|见导师"],
    ["周二 3点 牙医", "12/29 15:00-16:00|牙医"],
    ["1月6日 11:00-12:30 答辩", "1/6 11:00-12:30|答辩"],
    ["今晚八点吃饭两个小时", "12/23 20:00-22:00|吃饭"],
    ["后天全天 开会", "2026-12-25|开会"],
    ["28号交报告", "2026-12-28|交报告"],
    ["中午十二点半午饭", "12/24 12:30-13:30|午饭"],
    ["明天 中午 午饭", "12/24 12:00-13:00|午饭"],
    ["下午一点到两点半 seminar", "12/24 13:00-14:30|seminar"],
    ["lunch with Ann tomorrow 12:30-1:30pm", "12/24 12:30-13:30|lunch with Ann"],
    ["Meet Bob Friday at 3pm for 30 minutes", "12/25 15:00-15:30|Meet Bob"],
    ["next Monday 9am standup", "12/28 09:00-10:00|standup"],
    ["Jan 6 at 4 thesis talk", "1/6 16:00-17:00|thesis talk"],
    ["Wednesday 1pm review", "12/30 13:00-14:00|review"],
    ["明天 07:30 跑步", "12/24 07:30-08:30|跑步"],
    ["11-1pm workshop tomorrow", "12/24 11:00-13:00|workshop"],
    ["2月30日 出发", "2027-02-30"],
    ["买牛奶", null], ["", null], ["May I ask", null],
  ];
  for (const [said, what] of all) if (what !== "2027-02-30") expect([said, say(said)]).toEqual([said, what]);
  // A day that does not exist is no day.
  expect(say("2月30日 出发")).toBeNull();
});

test("words over marked hours change only what they name", () => {
  const slot = { start: +new Date(2026, 11, 25, 15, 0), end: +new Date(2026, 11, 25, 16, 30) };
  const over = (s: string) => {
    const h = heard(s, now, slot)!, at = (ms: number) => { const d = new Date(ms); return `${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
    return `${"day" in h.when ? h.when.day : `${at(h.when.start)}-${at(h.when.end).split(" ")[1]}`}|${h.rest}`;
  };
  const all: [string, string][] = [
    ["", "25 15:00-16:30|"], ["改论文", "25 15:00-16:30|改论文"], ["准备周五的组会", "25 15:00-16:30|准备周五的组会"],
    ["改论文 40 分钟", "25 15:00-15:40|改论文"], ["四点改论文", "25 16:00-17:30|改论文"], ["明天上午十点改论文", "24 10:00-11:30|改论文"],
    ["write paper 2 hours", "25 15:00-17:00|write paper"], ["全天 写作", "2026-12-25|写作"],
  ];
  for (const [said, what] of all) expect([said, over(said)]).toEqual([said, what]);
});
