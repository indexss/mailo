// When something is, out of a sentence like "周五下午三点和 Jonas 讨论论文，一小时" or "lunch with Ann tomorrow 12:30-1:30pm".
// Plain rules, so that the hours can be drawn while the person still types. What is not a time is left over as the title.
export type Heard = { when: { start: number; end: number } | { day: string; until: string }; /** Whether an hour was said. */ timed: boolean; rest: string };

const CN: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 };
const N = "(?:\\d{1,2}|十[一二]?|[一二两三四五六七八九])", num = (s: string) => CN[s] ?? Number(s);
const PART = "凌晨|清晨|早上|早晨|今早|明早|上午|中午|下午|傍晚|晚上|今晚|明晚|夜里";
const WEEK = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"], MONTH = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAY = "sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?";
const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const plus = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const dayName = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Midnight of a day that exists, or null. */
export function dayOf(y: number, m: number, d: number): Date | null { const x = new Date(y, m - 1, d); return x.getMonth() === m - 1 && x.getDate() === d ? x : null; }

/** With `slot`, the hours are marked already: the words change only what they name, an hour or a length. A day alone is then what it is about ("Friday's slides"). */
export function heard(said: string, now = new Date(), slot?: { start: number; end: number }): Heard | null {
  let s = ` ${said.replace(/[\s\u3000]+/g, " ")} `;
  const today = plus(now, 0);
  /** Takes the first hit out of the sentence. */
  const cut = (re: RegExp): RegExpMatchArray | null => { const m = s.match(re); if (m) s = `${s.slice(0, m.index)} ${s.slice(m.index! + m[0].length)}`; return m; };
  /** A day without its year or month is the next such one. */
  const coming = (month: number, day: number) => { const x = dayOf(now.getFullYear(), month, day); return x && x < today ? dayOf(now.getFullYear() + 1, month, day) : x; };

  // ---- the day
  let day: Date | null = null, hint = "", bare = false, dated = true;
  let m: RegExpMatchArray | null;
  if ((m = cut(/(\d{4})[-\/年.](\d{1,2})[-\/月.](\d{1,2})[日号]?/))) day = dayOf(+m[1], +m[2], +m[3]);
  else if ((m = cut(/(\d{1,2})月(\d{1,2})[日号]?/))) day = coming(+m[1], +m[2]);
  else if ((m = cut(new RegExp(`\\b(${MONTHS})\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b(?!:)(?:,? (\\d{4})\\b)?`, "i")))) day = m[3] ? dayOf(+m[3], MONTH.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, +m[2]) : coming(MONTH.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, +m[2]);
  else if ((m = cut(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (${MONTHS})\\b\\.?(?:,? (\\d{4})\\b)?`, "i")))) day = m[3] ? dayOf(+m[3], MONTH.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, +m[1]) : coming(MONTH.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, +m[1]);
  else if ((m = cut(/(大后天|后天|明天|明早|明晚|今天|今早|今晚)/))) { day = plus(today, m[1] === "大后天" ? 3 : m[1] === "后天" ? 2 : m[1][0] === "明" ? 1 : 0); if (/[早晚]$/.test(m[1])) hint = m[1]; }
  else if ((m = cut(/(下下|下|这|本)?(?:个)?(?:周|星期|礼拜)([一二三四五六日天])/))) {
    const n = "一二三四五六日".indexOf(m[2] === "天" ? "日" : m[2]), monday = plus(today, -((now.getDay() + 6) % 7));
    day = plus(monday, n + (m[1] === "下下" ? 14 : m[1] === "下" ? 7 : 0));
    bare = !m[1];
    if (bare && day < today) day = plus(day, 7);
  }
  else if ((m = cut(/\b(today|tonight|tomorrow)\b/i))) { day = plus(today, /tomorrow/i.test(m[1]) ? 1 : 0); if (/tonight/i.test(m[1])) hint = "晚上"; }
  else if ((m = cut(new RegExp(`(?:\\bon )?\\b(next |this )?(${WEEKDAY})\\b`, "i")))) {
    const n = (WEEK.indexOf(m[2].slice(0, 3).toLowerCase()) + 6) % 7, monday = plus(today, -((now.getDay() + 6) % 7));
    day = plus(monday, n + (/next/i.test(m[1] ?? "") ? 7 : 0));
    bare = !m[1];
    if (bare && day < today) day = plus(day, 7);
  }
  else if ((m = cut(/(?<![\d月])(\d{1,2})[号日]/))) for (let k = 0, d = +m[1]; k < 4 && (!day || day < today); k++) { const f = new Date(now.getFullYear(), now.getMonth() + k, 1); day = dayOf(f.getFullYear(), f.getMonth() + 1, d); }
  else dated = false;
  // A day there is not must not turn into another one.
  if (dated && !day) return null;

  // ---- how long, before the hours: "两小时" is no two o'clock
  let long = 0, spent = "";
  if ((m = cut(/(\d+(?:\.\d+)?|一个半|[半一二两三四五六七八])\s*个?(半)?(小时|钟头|分钟|刻钟)/))) {
    const n = m[1] === "一个半" ? 1.5 : m[1] === "半" ? 0.5 : num(m[1]) + (m[2] ? 0.5 : 0);
    long = n * (m[3] === "分钟" ? 1 : m[3] === "刻钟" ? 15 : 60);
    spent = m[0];
  } else if ((m = cut(/\b(?:for )?(an?|half an|\d+(?:\.\d+)?)[ -]?(hours?|hrs?|h|minutes?|mins?|m)\b/i))) long = (/half/i.test(m[1]) ? 0.5 : /^an?$/i.test(m[1]) ? 1 : +m[1]) * (/^h/i.test(m[2]) ? 60 : 1), spent = m[0];

  // ---- the hours
  type Clock = { h: number; min: number };
  const clock = (p: string, h: number, min: number): Clock | null => {
    if (h > 24 || min > 59) return null;
    if (/下午|傍晚|晚|夜/.test(p) && h < 12) return { h: h + 12, min };
    if (/晚|夜/.test(p) && h === 12) return { h: 24, min };
    if (/中午/.test(p)) return { h: h < 6 ? h + 12 : h, min };
    if (/凌晨/.test(p)) return { h: h % 12, min };
    // Nobody means three in the morning.
    return p ? { h, min } : { h: h >= 1 && h <= 7 ? h + 12 : h, min };
  };
  const minutes = (x?: string) => (!x ? 0 : x === "半" ? 30 : x === "一刻" ? 15 : x === "三刻" ? 45 : +x.replace(/\D/g, ""));
  let from: Clock | null = null, to: Clock | null = null;
  const zh = `(${PART})?\\s*(${N})\\s*(?:[点點时](半|一刻|三刻|\\d{1,2}分?)?|[:：](\\d{2}))`;
  const ap = (h: number, x?: string): number => (!x ? h : /p/i.test(x) ? (h % 12) + 12 : h % 12);
  if ((m = cut(/(?:\b(?:at|from) )?\b(\d{1,2})(?::(\d{2}))? ?([ap]\.?m\b\.?)? ?(?:-|–|—|to|until) ?(\d{1,2})(?::(\d{2}))? ?([ap]\.?m\b\.?)/i))) {
    const b = ap(+m[4], m[6]);
    let a = ap(+m[1], m[3] ?? m[6]);
    if (!m[3] && a > b) a -= 12;
    from = { h: a, min: +(m[2] ?? 0) }; to = { h: b, min: +(m[5] ?? 0) };
  } else if ((m = cut(/(?:\b(?:at|from) )?\b(\d{1,2})(?::(\d{2}))? ?([ap]\.?m\b\.?)/i))) from = { h: ap(+m[1], m[3]), min: +(m[2] ?? 0) };
  else if ((m = cut(new RegExp(`(?:从|\\b(?:at|from) )?${zh}(?:\\s*(?:到|至|-|–|~|—|to|until)\\s*${zh})?(?!\\d)`, "i")))) {
    const p = m[1] || hint;
    from = m[2][0] === "0" ? { h: +m[2], min: minutes(m[3] ?? m[4]) } : clock(p, num(m[2]), minutes(m[3] ?? m[4]));
    if (m[6]) {
      const over = () => !!from && !!to && to.h * 60 + to.min <= from.h * 60 + from.min, said = num(m[6]);
      to = m[6][0] === "0" && !m[5] ? { h: said, min: minutes(m[7] ?? m[8]) } : clock(m[5] || p, said, minutes(m[7] ?? m[8]));
      if (over() && !m[5] && m[6][0] !== "0" && to!.h < 12) to!.h += 12;
      // "From ten in the evening to two" ends at night, not after lunch.
      if (over() && !m[5] && said < 12) to!.h = said;
    }
  }
  else if ((m = cut(/\bat (\d{1,2})\b(?!:)/i))) from = clock(hint, +m[1], 0);
  else if ((m = cut(/\b(?:at )?noon\b/i)) || (m = cut(/中午/))) from = { h: 12, min: 0 };
    if (from && (from.h > 24 || from.min > 59)) from = null;
    if (to && (to.h > 24 || to.min > 59)) to = null;
  const whole = !!cut(/全天|整天|一整天|\ball[- ]day\b/i);
  if (slot && !from && !whole) {
    const left = said.replace(/[\s\u3000]+/g, " ").replace(spent.trim() || /$^/, " ").replace(/ +/g, " ").replace(/^[\s,，。.;；、:：]+|[\s,，。.;；、:：]+$/g, "");
    return { when: { start: slot.start, end: long ? slot.start + long * 60_000 : slot.end }, timed: true, rest: left };
  }
  if (!day && !from && !slot) return null;
  if (slot) day ??= plus(new Date(slot.start), 0);

  const rest = s.replace(/ (?:的|从) /g, " ").replace(/ +/g, " ").replace(/^[\s,，。.;；、:：]+|[\s,，。.;；、:：]+$/g, "").replace(/\s*[,，]\s*(?=[,，]|$)/g, "").replace(/^(?:on|at|的|有个?)\s+/i, "").trim();
  if (!from || whole) {
    const d = day ?? today;
    return { when: { day: dayName(d), until: dayName(plus(d, 1)) }, timed: false, rest };
  }
  const place = (d: Date, c: Clock) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), c.h, c.min).getTime();
  /** In spring one hour is left out: nothing begins or ends in it. */
  const there = (at: number, c: Clock) => { const x = new Date(at); return x.getHours() === c.h % 24 && x.getMinutes() === c.min; };
  let d = day ?? today;
  // "At three" said at five is tomorrow, "Friday at three" said on Friday evening next week.
  if (!slot && place(d, from) <= now.getTime()) { if (!day) d = plus(d, 1); else if (bare && d.getTime() === today.getTime()) d = plus(d, 7); }
  const start = place(d, from);
  let end = to ? place(d, to) : start + (long ? long * 60_000 : slot ? slot.end - slot.start : 3_600_000);
  if (to && end <= start) end = place(plus(d, 1), to);
  if (!there(start, from) || (to && !there(end, to))) return null;
  return { when: { start, end }, timed: true, rest };
}
