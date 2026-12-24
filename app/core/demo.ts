// Sample mail to look around with before an account is added. It never touches the network.
import { mails } from "../data/mails";
import type { Thought } from "./ai";
import type { Row, Store } from "./store";
import type { Turn } from "./ai";
import type { Api, Block, Digest, Happening, Language, Question, Signature } from "./types";

type Words = { points: string[]; recall: string; todo?: string };
/** `due`: the next such weekday (0 Sunday) after `weeks` whole weeks, and the hour. */
type Extra = { minutes: number; at?: { title: Record<Language, string>; where: Record<Language, string> }; due?: { day: number; at?: string; weeks?: number }; reply?: { zh: string; en: string }; archive: boolean; rule?: number; labels: number[]; unread?: boolean; starred?: boolean; zh: Words; en: Words };
const HOUR = 60, DAY = 1440;

const RULES = { zh: ["促销和打折一律不算待办，建议归档", "老师和房东的邮件不要建议归档"], en: ["Promotions are never to-dos, suggest archiving them", "Never suggest archiving mail from my teachers or my landlord"] };
const LABELS = {
  zh: [["学业", "#0a84ff", "学校、导师、组会、论文和课程相关的邮件"], ["账单", "#34c759", "付款收据、发票、账单和订阅扣费"], ["生活", "#ff9f0a", "租房、包裹、聚餐和日常安排"]],
  en: [["Study", "#0a84ff", "Mail about university, my supervisor, group meetings, papers and courses"], ["Bills", "#34c759", "Receipts, invoices, bills and subscriptions"], ["Life", "#ff9f0a", "Housing, parcels, dinners and everyday plans"]],
};

const extras: Extra[] = [
  { minutes: 14, due: { day: 5 }, reply: { zh: "明年还续不续租", en: "Whether you renew the lease" }, archive: false, rule: 1, labels: [3], starred: true,
    zh: { points: ["租约三月底到期，房东希望你周五前答复是否续租。", "续租的话，明年起租金上涨 3%。", "不续租需要提前两个月书面通知，也就是最晚一月底。"], recall: "房东 Weber 问你明年还租不租", todo: "回复房东是否续租" },
    en: { points: ["The lease ends in late March. The landlord wants your answer by Friday.", "If you renew, rent rises 3% from next year.", "Moving out needs two months' written notice, so by the end of January."], recall: "Your landlord asks whether you are renewing", todo: "Tell the landlord whether you renew" } },
  { minutes: 47, due: { day: 4, at: "15:00" }, archive: false, rule: 1, labels: [1], unread: true,
    zh: { points: ["本周组会改到周四下午 3 点。", "地点不变，还在原来的房间。", "Helen 要你会前先发一份简短的进度更新。"], recall: "导师 Helen 改了组会时间", todo: "把进度更新发给 Helen" },
    en: { points: ["This week's group meeting moves to Thursday at 3 pm.", "The room stays the same.", "Helen wants a short progress update beforehand."], recall: "Helen moved the group meeting", todo: "Send Helen a progress update" } },
  { minutes: 68, archive: false, labels: [], unread: true,
    zh: { points: ["你的一个仓库用到的依赖库有已知漏洞。", "升级到已修复的版本后，这条提醒会自动关闭。", "邮件没有写是哪个仓库，要到 GitHub 上看。"], recall: "GitHub 提醒你有个依赖要升级", todo: "升级有漏洞的依赖库" },
    en: { points: ["A dependency of one of your repositories has a known vulnerability.", "Upgrading to the patched version closes the alert.", "The mail does not name the repository. GitHub shows it."], recall: "GitHub: a dependency needs an upgrade", todo: "Upgrade the vulnerable dependency" } },
  { minutes: 128, archive: true, rule: 0, labels: [],
    zh: { points: ["乳清蛋白粉全场 7 折，所有口味都参加。", "活动到周日午夜结束。", "纯促销邮件，不需要你做任何事。"], recall: "MyProtein 发来的蛋白粉打折广告" },
    en: { points: ["All whey is 30% off, every flavour included.", "The offer ends Sunday at midnight.", "Pure promotion. Nothing for you to do."], recall: "MyProtein advertising a whey sale" } },
  { minutes: 146, due: { day: 6, at: "18:00" }, at: { title: { zh: "和小明聚餐", en: "Dinner with Xiaoming" }, where: { zh: "老地方", en: "The usual place" } }, reply: { zh: "周六晚上能不能来吃饭", en: "Whether you can come on Saturday" }, archive: false, labels: [3], unread: true,
    zh: { points: ["小明约你周六晚上六点聚餐，在老地方。", "位子已经订好了。", "他在等你回一句能不能来。"], recall: "小明约你周六吃饭", todo: "回复小明周六能不能去" },
    en: { points: ["Xiaoming invites you to dinner on Saturday at six, at the usual place.", "The table is booked.", "He is waiting to hear if you can come."], recall: "Xiaoming invites you to dinner on Saturday", todo: "Tell Xiaoming if you can come on Saturday" } },
  { minutes: DAY, archive: true, labels: [2],
    zh: { points: ["你通过 PayPal 付了 12.00 美元。", "付款已经完成。", "这是收据，留底即可。"], recall: "PayPal 的 12 美元付款收据" },
    en: { points: ["You paid $12.00 with PayPal.", "The payment is complete.", "This is the receipt, for your records."], recall: "PayPal receipt for $12.00" } },
  { minutes: DAY + 2 * HOUR, archive: false, labels: [],
    zh: { points: ["邮件自称来自 PayPal，说你的账号受限。", "发件人没有通过身份验证，很可能是钓鱼。", "不要点里面的链接。想确认就自己打开 PayPal 官网登录查看。"], recall: "有人冒充 PayPal 催你登录" },
    en: { points: ["Claims to be PayPal and says your account is limited.", "The sender failed authentication, so this is probably phishing.", "Do not use its links. To check, open PayPal's site yourself."], recall: "Someone posing as PayPal wants you to sign in" } },
  { minutes: DAY + 4 * HOUR, archive: true, labels: [],
    zh: { points: ["这周你的 Notion 工作区有三个页面更新。", "没有人提到你，也没有等你处理的内容。", "例行周报，看过就可以收起来。"], recall: "Notion 的例行周报" },
    en: { points: ["Three pages in your Notion workspace changed this week.", "Nobody mentioned you and nothing waits for you.", "A routine digest."], recall: "Notion's routine weekly digest" } },
  { minutes: DAY + 5 * HOUR, archive: true, labels: [3],
    zh: { points: ["你订的书已经寄出。", "预计周三送到。", "不需要签收，不在家也没关系。"], recall: "田中书店说你的书寄出了" },
    en: { points: ["The book you ordered has shipped.", "It should arrive on Wednesday.", "No signature is needed."], recall: "Tanaka Books shipped your book" } },
  { minutes: DAY + 7 * HOUR, archive: true, labels: [], unread: true,
    zh: { points: ["你的 QQ 账号在一台新设备上登录了。", "如果是你本人，可以忽略。", "如果不是，应该尽快改密码。"], recall: "QQ 的新设备登录提醒" },
    en: { points: ["Your QQ account signed in on a new device.", "If that was you, ignore this.", "If not, change your password soon."], recall: "QQ reports a sign-in on a new device" } },
  { minutes: 3 * DAY, archive: true, labels: [3],
    zh: { points: ["DHL 说包裹第二天送到。", "时间是下午两点到五点之间。", "预计送达日已经过了。"], recall: "DHL 的送货通知，日期已过" },
    en: { points: ["DHL said the parcel would come the next day.", "The window was 2 to 5 pm.", "That day has passed."], recall: "DHL delivery notice, now past" } },
  { minutes: 3 * DAY + 3 * HOUR, due: { day: 3, weeks: 1 }, archive: false, rule: 1, labels: [1],
    zh: { points: ["陈静想要你的论文初稿。", "希望下周三之前收到。", "语气是「方便的话」，没有催得很急。"], recall: "陈静等你的论文初稿", todo: "把论文初稿发给陈静" },
    en: { points: ["Chen Jing would like your paper draft.", "Hopes to have it before next Wednesday.", "It is phrased as a favour, not a deadline."], recall: "Chen Jing is waiting for your draft", todo: "Send Chen Jing the draft" } },
];

/** How people sign who write to somebody who reads English. */
const IN_ENGLISH: Record<string, string> = { "王小明": "Xiaoming Wang", "田中 美咲": "Misaki Tanaka", "陈静": "Chen Jing", "QQ 团队": "QQ Team" };

export function seedDemo(store: Store, copies = 1) {
  const mine = store.language, zh = mine === "zh";
  const now = Date.now();
  const emails = { Gmail: "me@gmail.example", QQ: "me@qq.example", School: "me@gmail.example" } as Record<string, string>;
  for (const [name, email] of [["Gmail", emails.Gmail], [zh ? "QQ 邮箱" : "QQ Mail", emails.QQ]]) store.saveAccount({ email, name, kind: "demo", imap: { host: "", port: 0 }, smtp: { host: "", port: 0 } });
  store.set("rules", { triage: RULES[mine], briefing: [], todos: [zh ? "促销、收据和验证码不算待办" : "Promotions, receipts and sign-in codes are never to-dos"] });
  for (const [name, color, rule] of LABELS[mine]) store.saveLabel({ name, color, rule });
  store.db.transaction(() => {
    for (let c = 0; c < copies; c++) mails.forEach((m, i) => {
      const x = extras[i];
      const account = emails[m.account];
      const attachments = i === 0 ? [{ name: "Mietvertrag.pdf", type: "application/pdf", size: 184_320, content: Buffer.alloc(0), cid: null }] : i === 1 ? [meeting(account, c)] : [];
      const { id } = store.add(account, "inbox", null, { from: { name: (!zh && IN_ENGLISH[m.name]) || m.name, email: m.email }, replyTo: [], to: [{ name: "me", email: account }], cc: i === 1 ? [{ name: "Jonas Fischer", email: "jonas@mit.example" }] : [], subject: m.original, date: 0, messageId: `<${c}.${i}@sample>`, references: "", text: m.body.join("\n\n"), html: m.html ?? null, attachments, headers: new Map() },
        { unread: !!x.unread, starred: !!x.starred, verified: m.authenticated !== false, partial: false, date: now - (x.minutes + c * 4 * DAY) * 60_000 });
      for (const lang of ["en", "zh"] as Language[]) {
        const d: Digest = { subject: m[lang][0], gist: m[lang][1], points: x[lang].points, todo: c ? null : (x[lang].todo ?? null), due: x.due ? coming(x.due) : null, archive: x.archive, recall: x[lang].recall, rule: x.rule === undefined ? null : RULES[lang][x.rule] };
        // Only the summary language's to-dos are kept.
        store.saveDigest(id, lang, lang === store.language ? d : { ...d, todo: null });
      }
      if (x.at && !c) for (const lang of ["en", "zh"] as Language[]) store.judge(id, lang, { events: [{ title: x.at.title[lang], where: x.at.where[lang], when: ((start) => ({ start, end: start + 2 * 3_600_000 }))(new Date(coming(x.due!)).getTime()) }] });
      if (x.reply && !c) for (const lang of ["en", "zh"] as Language[]) store.judge(id, lang, { reply: x.reply[lang] });
      for (const l of x.labels) store.labelByAi(id, l, true);
    });
  })();
  // Folders of their own, as every mailbox has them on the server.
  store.setOwn(emails.Gmail, [{ id: "/Uni", name: "Uni", depth: 0 }, { id: "/Uni/Thesis", name: "Thesis", depth: 1 }, { id: "/Travel", name: "Travel", depth: 0 }]);
  store.setOwn(emails.QQ, [{ id: "/Family", name: zh ? "家人" : "Family", depth: 0 }]);
  const kept = (account: string, folder: `/${string}`, name: string, email: string, subject: string, text: string, days: number) => store.add(account, folder, null, { from: { name, email }, replyTo: [], to: [{ name: "me", email: account }], cc: [], subject, date: 0, messageId: `<${folder}@sample>`, references: "", text, html: null, attachments: [], headers: new Map() }, { unread: false, starred: false, verified: true, partial: false, date: now - days * DAY * 60_000 });
  kept(emails.Gmail, "/Uni/Thesis", "Helen Park", "helen@mit.example", "Comments on chapter 2", "I left comments in the margins. The argument in section 2.3 needs one more example.", 24);
  kept(emails.Gmail, "/Travel", "Deutsche Bahn", "noreply@bahn.example", "Your ticket Berlin – Hamburg", "Your ticket is attached. Have a good trip.", 40);
  store.db.query("UPDATE mails SET snippet = trim(snippet)").run();
}

/** What an account's own calendars hold, or one somebody publishes. `me`: the mailbox they belong to, which is invited to some of it. */
export function sampleShelf(web: boolean, me?: string): Happening[] {
  const one = (calendar: string, id: string, title: string, when: Happening["when"], where = ""): Happening => ({ id, calendar, uid: id, title, when, where, organizer: null, invited: [], mine: !web, answer: "own", off: false, free: "day" in when, series: false });
  const hours = (day: number, at: string, long: number) => { const start = new Date(coming({ day, at })).getTime(); return { start, end: start + long * 3_600_000 }; };
  if (web) return [one("", "holiday", "Public holiday", { day: coming({ day: 4 }), until: coming({ day: 5 }) })];
  // The same every week, so that there is something on whenever somebody looks; `day` counts from Monday.
  const monday = new Date();
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const weekly = (calendar: string, id: string, title: string, day: number, from: number, long: number, where = "") => [-1, 0, 1, 2, 3].map((w): Happening => {
    const d = new Date(monday); d.setDate(d.getDate() + 7 * w + day);
    const start = d.setHours(Math.floor(from), (from % 1) * 60);
    return { ...one(calendar, `${id}#${w}`, title, { start, end: start + long * 3_600_000 }, where), uid: id, series: true };
  });
  return [one("personal", "dentist", "Dentist", hours(2, "09:30", 1)), one("personal", "dinner", "Dinner with Mia", hours(3, "19:00", 2)), one("family", "parents", "Parents visit", hours(6, "11:00", 3)),
    ...weekly("personal", "plan", "Plan the week", 0, 9, 1), ...weekly("personal", "statistics", "Statistics", 0, 14, 1.5, "Hall 3"), ...weekly("personal", "statistics-2", "Statistics", 2, 9.5, 1.5, "Hall 3"), ...weekly("personal", "climbing", "Climbing", 3, 18, 2), ...weekly("personal", "thesis", "Thesis", 4, 9.5, 2.5, "Library"),
    ...weekly("family", "market", "Market", 5, 9, 1), ...weekly("family", "swimming", "Swimming lesson", 1, 16, 1), ...weekly("family", "call", "Call home", 6, 18, 0.5),
    ...(me ? [{ ...one("personal", "group-meeting-0@university.example", "Group meeting", hours(4, "15:00", 1), "Room 4-231"), organizer: { name: "Prof. Helen Moore", email: "h.moore@university.example" }, invited: [me], mine: false, answer: "open" as const }, one("personal", "seminar", "Seminar", hours(4, "14:00", 1.25))] : [])];
}

/** The invitation in the mail about the group meeting. */
function meeting(account: string, copy: number) {
  const start = new Date(coming({ day: 4, at: "15:00" })), utc = (d: Date) => d.toISOString().replace(/[-:]|\.\d+/g, "");
  start.setDate(start.getDate() - copy * 7);
  const content = Buffer.from(["BEGIN:VCALENDAR", "METHOD:REQUEST", "BEGIN:VEVENT", `UID:group-meeting-${copy}@university.example`, "SEQUENCE:1", `DTSTAMP:${utc(new Date())}`, `DTSTART:${utc(start)}`, "DURATION:PT1H", "SUMMARY:Group meeting", "LOCATION:Room 4-231",
    "ORGANIZER;CN=Prof. Helen Moore:mailto:h.moore@university.example", `ATTENDEE;CN=me:mailto:${account}`, "ATTENDEE;CN=Jonas Fischer:mailto:jonas@mit.example", "ATTENDEE;CN=Prof. Helen Moore:mailto:h.moore@university.example", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n"));
  return { name: "invite.ics", type: "text/calendar", size: content.length, content, cid: null };
}

function coming({ day, at, weeks = 0 }: NonNullable<Extra["due"]>): string {
  const d = new Date();
  d.setDate(d.getDate() + ((day - d.getDay() + 6) % 7) + 1 + weeks * 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}${at ? `T${at}` : ""}`;
}

type Letter = { slot: "morning"; title: string; blocks: Block[] };
/** A letter for each of the two mailboxes. */
const LETTER: Record<Language, Record<"gmail" | "qq", Letter>> = {
  zh: {
    gmail: { slot: "morning", title: "今天真正要紧的只有房东那封信", blocks: [
      { emoji: "🏠", title: "房租周五前要答复", level: "now", text: "[[1|Weber 来信问你续不续租]]，租金明年涨 3%，他想在周五前听到答复。打算搬走的话要提前两个月通知，时间其实已经不宽裕了。", items: [] },
      { emoji: "🎓", title: "学校两件事一起做", level: "now", text: "[[2|Helen 把组会挪到了周四下午三点]]，会前想先看到你的进度；[[12|陈静在等你的论文初稿]]，下周三之前给就行。进度那几段稍加整理，正好是初稿的开头。", items: [] },
      { emoji: "🔧", title: "一个依赖要升级", level: "know", text: "[[3|GitHub 提醒你有个依赖有漏洞]]，升级后提醒会自动关闭。", items: [] },
      { emoji: "🎣", title: "当心一封假的 PayPal", level: "wait", text: "[[7|自称 PayPal、催你登录的邮件]]没有通过验证，不要点里面的链接。剩下的是收据、周报和一封蛋白粉广告，扫一眼就能归档。", items: [] },
    ] },
    qq: { slot: "morning", title: "小明在等你一句话", blocks: [
      { emoji: "🍜", title: "周六聚餐回一句", level: "now", text: "[[5|小明约你周六六点吃饭]]，位子已经订好了，就等你说能不能到。", items: [] },
      { emoji: "📚", title: "书在路上了", level: "know", text: "[[9|田中书店把你订的书寄出了]]，预计周三到，不用签收。", items: [] },
    ] },
  },
  en: {
    gmail: { slot: "morning", title: "Only the landlord's letter really matters today", blocks: [
      { emoji: "🏠", title: "The flat: answer by Friday", level: "now", text: "[[1|Mr Weber asks whether you are renewing]]: rent goes up 3% next year and he hopes to hear from you by Friday. Moving out needs two months' notice, and that date is closer than it looks.", items: [] },
      { emoji: "🎓", title: "University: two jobs in one", level: "now", text: "[[2|Helen moved the group meeting to Thursday at three]] and wants to see your progress first, and [[12|Chen Jing is waiting for your draft]], due before next Wednesday. Tidied up a little, the one is the opening of the other.", items: [] },
      { emoji: "🔧", title: "One dependency to upgrade", level: "know", text: "[[3|GitHub found a vulnerable dependency]]. The alert closes by itself once you upgrade.", items: [] },
      { emoji: "🎣", title: "One fake PayPal mail", level: "wait", text: "[[7|The mail that claims to be PayPal]] failed authentication, so leave its links alone. The rest is receipts, digests and a whey advert, ready to archive.", items: [] },
    ] },
    qq: { slot: "morning", title: "Xiaoming is waiting for a word", blocks: [
      { emoji: "🍜", title: "Dinner on Saturday", level: "now", text: "[[5|Xiaoming invites you for six on Saturday]]. The table is booked, he only needs to know if you can come.", items: [] },
      { emoji: "📚", title: "A book on its way", level: "know", text: "[[9|Tanaka Books shipped your order]]. It should arrive on Wednesday, no signature needed.", items: [] },
    ] },
  },
};
/** What the AI would have answered for two of the sample mails. */
export const DEMO_WORDS: Record<string, string> = {
  "THIS WEEKEND ONLY": "仅限本周末", "30% off": "7 折", "all whey, every flavour": "全部乳清蛋白，所有口味", "Impact Whey, 1 kg": "Impact Whey，1 公斤", "Clear Whey, 500 g": "Clear Whey，500 克", "Offer ends Sunday at midnight.": "优惠到周日午夜结束。",
  "Ihre Sendung kommt morgen": "您的包裹明天送达", "Ihre Sendung wird morgen zwischen ⟦1⟧14 und 17 Uhr⟦2⟧ zugestellt.": "您的包裹将于明天 ⟦1⟧14 点到 17 点⟦2⟧之间送达。",
  "Hi all,": "大家好，", "This week's group meeting is moved to Thursday at 3 pm, same room.": "本周组会改到周四下午 3 点，地点不变。", "Please send me a short progress update beforehand.": "请提前发给我一份简短的进度更新。",
};
export const demoBriefing = (store: Store, email: string): Letter | null => LETTER[store.language][email.includes("qq") ? "qq" : "gmail"];
/** What the AI would have thought of after leafing through the sample mail. */
export const demoThoughts = (store: Store): (Thought & { who?: { name: string; email: string } })[] => {
  const zh = store.language === "zh", chen = store.mail(12);
  return [
    ...(chen ? [{ kind: "write" as const, to: chen.email, who: { name: chen.sender, email: chen.email }, mails: [12], text: zh ? "陈静在等论文初稿，先说一声哪天能给，对方好安排" : "Chen Jing is waiting for the draft: say which day it will come", intent: zh ? "告诉陈静论文初稿下周二前发过去" : "Tell Chen Jing the draft will come by Tuesday" }] : []),
    { kind: "label" as const, name: zh ? "快递收据" : "Parcels", rule: zh ? "快递通知、发货通知和付款收据" : "Delivery notices, shipping notices and receipts", mails: [6, 9, 11], text: zh ? "快递和收据来了好几封，要不要单独放一处？" : "Several parcels and receipts came in. Keep them in one place?" },
  ];
};
/** What the AI would write for a few words, as far as a set piece goes. */
export function demoCompose(p: Parameters<Api["compose"]>[0], source: Row | null, name: string): { subject: string; text: string } {
  const zh = /[\u4e00-\u9fff]/.test(source ? source.text : p.wish);
  const to = source?.sender || p.to[0]?.name || "";
  const subject = p.subject || (zh ? "周五前想和您确认一件事" : "One question before Friday");
  if (p.now?.trim()) return { subject, text: p.now.split(/(?<=[.。?？])\s*/).filter(Boolean).slice(0, 3).join(zh ? "" : " ") };
  return { subject, text: zh ? `${to ? `${to}：\n\n` : ""}${p.wish || "可以，我周六六点到。"}\n\n需要我提前准备什么，回一句就行。` : `Dear ${to || "Professor [fill in: last name]"},\n\n${p.wish || "Yes, I would like to renew the lease from April, at the new rent."} Could you confirm by Friday?\n\nBest,\n${name}` };
}

export const demoQuestions = (l: Language): Question[] => l === "zh"
  ? [{ ask: "你在哪个学校或机构？", options: [] }, { ask: "你的身份是？", options: ["本科生", "研究生", "老师", "工程师"] }, { ask: "主要写给谁？", options: ["老师和同学", "客户", "都有"] }]
  : [{ ask: "Which school or institution are you at?", options: [] }, { ask: "What are you there?", options: ["Student", "PhD student", "Teacher", "Engineer"] }, { ask: "Whom do you mostly write to?", options: ["Teachers and friends", "Clients", "Both"] }];
export function demoSignatures(o: { wish: string; answers: { answer: string }[]; name: string; email: string; now?: Signature; seen?: string[][] }, l: Language): Omit<Signature, "id">[] {
  const zh = l === "zh", facts = o.now ? o.now.lines.slice(1) : [...o.answers.slice(0, 2).map((a) => a.answer), ...(o.answers.length ? [] : [o.wish])].map((x) => x.trim()).filter(Boolean), name = o.now?.lines[0] ?? o.name;
  const mail = facts.includes(o.email) ? [] : [o.email], one = facts.join(" · "), all: Omit<Signature, "id">[] = [
    { name: zh ? "正式" : "Formal", lines: [name, ...facts, ...mail], look: "formal", color: "#1f3a5f" },
    { name: zh ? "两行" : "Two lines", lines: [name, one || o.email], look: "bar", color: "#3b6ea5" },
    { name: zh ? "字符" : "Characters", lines: ["━".repeat(28), `  ${name}`, ...(one ? [`  ${one}`] : []), ...mail.map((m) => `  ${m}`), "━".repeat(28)], look: "mono", color: "#5b6470" },
    { name: zh ? "细线" : "Thin line", lines: [name, ...facts, ...mail], look: "line", color: "#a2845e" }];
  return o.seen?.length ? all.reverse() : all;
}

/** Plays the agent for the sample mail, by set pieces: there is no AI behind it, and it says so. The tools it calls are the real ones. */
export function demoAgent(store: Store) {
  return (messages: any[]): Turn => {
    const at = messages.findLastIndex((m) => m.role === "user" && m.content.some((c: any) => c.type === "text"));
    const q: string = messages[at].content.find((c: any) => c.type === "text").text.split("</context>").at(-1);
    const step = messages.length - 1 - at >> 1;
    const zh = /[\u4e00-\u9fff]/.test(q);
    const results: string[] = messages.slice(at + 1).filter((m) => m.role === "user").flatMap((m) => m.content.map((c: any) => String(c.content)));
    const turn = (text: string, ...calls: [string, object][]): Turn => {
      const list = calls.map(([name, input], i) => ({ id: `s${messages.length}_${i}`, name, input }));
      return { message: { role: "assistant", content: [...(text ? [{ type: "text", text }] : []), ...list.map((c) => ({ type: "tool_use", ...c }))] }, text, calls: list, tokens: 0, cached: 0 };
    };
    const id = (from: string) => store.find({ from })[0]?.id ?? 0;
    if (/促销|广告|promo|advert/i.test(q)) {
      if (!step) return turn("", ["find_mail", { words: zh ? ["% off", "折", "sale"] : ["% off", "sale"], newest: 30 }]);
      if (step === 1) return turn("", ["change_mail", { do: "trash", title: zh ? "促销和周报" : "Promotions and digests", notes: [{ mail: id("myprotein"), note: zh ? "蛋白粉打 7 折，周日结束" : "Whey at 30% off until Sunday" }, { mail: id("notion"), note: zh ? "例行周报，没有人提到你" : "A routine digest, nobody mentions you" }, { mail: id("dhl"), note: zh ? "包裹通知，日期已经过了" : "A delivery notice, now past", pick: false }] }]);
      return turn(results.at(-1)!.includes("declined") ? (zh ? "好，什么都没动。" : "All right, nothing was changed.") : (zh ? "处理好了，想反悔可以点撤销。" : "Done. You can undo it."));
    }
    if (/不该|不应该|不要生成|别再|should not/i.test(q)) {
      const rule = zh ? "软件和系统自动发的提醒不算待办，比如 GitHub 的依赖升级" : "Automatic notices from software are never to-dos, such as GitHub's dependency alerts";
      if (!step) return turn("", ["about_app", {}], ["list_todos", {}]);
      if (step === 1) return turn("", ["set_rules", { page: "todos", title: zh ? "系统提醒不再变成待办" : "Notices no longer become to-dos", rules: [...store.rules.todos, rule] }]);
      const old = store.todos(true).find((t) => !t.done && /github/i.test(t.from ?? ""));
      if (step === 2 && old) return turn("", ["change_todos", { title: zh ? "清掉已经生成的这类待办" : "Clear away what is there of it", change: [{ todo: old.id, remove: true }] }]);
      return turn(zh ? "以后软件自动发的提醒不会再变成待办。" : "Automatic notices will no longer become to-dos.");
    }
    if (/账单|付|bill|pay/i.test(q)) {
      if (!step) return turn("", ["find_mail", { words: zh ? ["paid", "收据", "receipt", "付"] : ["paid", "receipt"], newest: 30 }]);
      if (step === 1) return turn("", ["add_up", { items: [{ what: "PayPal", amount: "12.00", currency: "USD" }] }]);
      const l = `[[${id("paypal.com") || id("paypal")}|PayPal]]`;
      return turn(zh ? `## 合计 12.00 美元\n\n| 账单 | 金额 | 状态 |\n|---|---|---|\n| ${l} | 12.00 USD | 已经付了 |\n\n没有别的账单在等你付。` : `## 12.00 USD in total\n\n| Bill | Amount | State |\n|---|---|---|\n| ${l} | 12.00 USD | Paid |\n\nNo other bill is waiting.`);
    }
    return turn(zh ? "这里是示例邮箱，没有连接 AI，我只会照着排练好的几段演示：\n\n- 找出促销邮件，让我挑哪些删掉\n- GitHub 这种提醒不该变成待办\n- 最近有哪些账单要付？" : "This is the sample mailbox with no AI behind it. I can only play a few set pieces:\n\n- Find the promotions and let me pick what to delete\n- GitHub notices should not become to-dos\n- Which bills do I have to pay?");
  };
}
