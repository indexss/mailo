// The page of the calendar: a week or a day by the hour, beside it what comes next, or the event that was chosen.
import { cleanup, effect, Image, keymap, openUrl, Scroll, signal, Text, untracked, View } from "nsh";
import { DatePicker } from "nsh/base";
import { Menu } from "nsh/desktop";
import { t } from "nsh/i18n";
import backIcon from "../icons/back.svg";
import check from "../icons/check.svg";
import chevronIcon from "../icons/chevron.svg";
import closeIcon from "../icons/close.svg";
import shelvesIcon from "../icons/shelves.svg";
import plusIcon from "../icons/plus.svg";
import { ask } from "../core";
import { accent, again, agentOpen, attempt, because, calendar, clock, colorOf, date, explain, filling, glow, letGo, lookAhead, monthName, notice, openFrom, ownerName, peek, reminderOpened, say, shelfOf, shelves, soonest, stretch, todos, upcoming, weekday, yearName, type Dated, type Planned, type Todo, type Undone } from "../state";
import { Reminders } from "./Reminders";
import { Answers } from "./Around";
import { People } from "./Compose";
import { span } from "./Invitation";
import { beside, Button, Chip, Choice, Field, IconButton, task, Tick } from "./kit";
import { CALENDAR, Due } from "./Pages";
import { panel, ShelfList, ShelfPanel } from "./Shelves";

type Slot = { start: number; end: number };
const HOUR = 46, QUARTER = 15 * 60_000, HOURS = Array.from({ length: 24 }, (_, i) => i), GUTTER = 52;
/** What the page shows stays as it was while the user is elsewhere in mailo. */
const mode = signal<"week" | "day">("week");
const at = signal(new Date().setHours(12, 0, 0, 0));
const chosen = signal<string | null>(null);
/** The sentence a new event is made of, while one is being made, and what was understood of it: `plan` with `sure` once it was looked at as a whole. */
const words = signal<string | null>(null);
const plan = signal<Planned | null>(null);
const sure = signal(false);
/** What is being made. Dragging over the hours makes a to-do, the plus an event; either can be turned into the other. */
const kind = signal<"todo" | "event">("event");
/** The hours the person marked themselves, and whether they did it after their words, which then say no more about the time. */
const slot = signal<Slot | null>(null);
const held = signal(false);
/** The whole days of one out of a mail. Its words say nothing about them. */
const whole = signal<{ day: string; until: string } | null>(null);
/** The mail it is made from. */
let source: { id: number; key: string } | undefined;
/** While the pointer is still down. */
const drawing = signal<Slot | null>(null);
/** The one that is offered again, until it is sent or put away. */
const failed = signal<Undone | null>(null);
/** What the words said the last time, and what was changed of it by hand. That outlives words that say nothing for a moment, and a look at another page. */
let spoken: { where: string; people: { email: string }[] } = { where: "", people: [] }, hand: { where: string | null; by: Planned["people"]; out: string[] } = { where: null, by: [], out: [] };
/** The words are ahead of what was understood of them, until this is done. */
let reading: Promise<unknown> | null = null;
/** Whether what is shown was read from other words than those that stand there, and which form it is that is open. */
let behind = false, sitting = 0;
/** Puts it aside. One that did not get there is offered again later. */
const empty = () => { sitting++; behind = false; source = undefined; failed.set(null); reading = null; spoken = { where: "", people: [] }; hand = { where: null, by: [], out: [] }; wish.set(null); plan.set(null); sure.set(false); slot.set(null); held.set(false); whole.set(null); };
/** The words go last: at once after them the next one may be filled in. */
const putAway = () => { empty(); words.set(null); };
/** Gives it up: that one is offered no more. */
const stopMaking = () => { const f = failed(); if (f) { letGo.add(f.id); again.set(null); } putAway(); if (f) attempt(ask("forgetEvent", { id: f.id })); };
const make = () => { chosen.set(null); if (words() === null) { kind.set("event"); words.set(""); } };
/** Takes the hours that were marked, by dragging or by hand. */
const mark = (s: Slot) => {
  chosen.set(null);
  if (words() === null) { kind.set("todo"); words.set(""); }
  held.set(!!words());
  whole.set(null);
  slot.set(s);
  const p = plan();
  plan.set({ of: "", calendar: "", title: "", where: hand.where ?? "", people: hand.by, unclear: [], ...p, when: s, clash: [], past: s.end <= Date.now() });
};
/** It is drawn among the others, as one that is not there yet. */
const sketch = (p: Pick<Planned, "title" | "when" | "where" | "people" | "of">): Dated => ({ id: "new", calendar: "", uid: "", title: p.title || t(kind() === "todo" ? "calendar_todo" : "calendar_new"), when: p.when, where: p.where, organizer: null, answer: "open", off: false, free: false, series: false, people: p.people.length, sight: "", may: false, account: "", of: p.of });
const GRAY = "#8e8e93";
/** A to-do with hours lies among the events. Ticked off, only what of it is over stays. */
/** Goes to the day of an event and opens it there. */
const openAt = (e: Dated) => { at.set("day" in e.when ? new Date(`${e.when.day}T12:00`).getTime() : new Date(e.when.start).setHours(12, 0, 0, 0)); chosen.set(keyOf(e)); };
const planned = (x: Todo): Dated => ({ id: `todo-${x.id}`, calendar: "", uid: "", title: x.text, when: x.at!, where: "", organizer: null, answer: "own", off: x.done, free: false, series: false, people: 0, sight: "", may: false, account: x.account ?? "", of: "" });
const duties = () => todos().filter((x) => x.at && (!x.done || x.at.start < Date.now())).map(planned);
const duty = (e: { id: string }) => e.id.startsWith("todo-");
const tick = (id: number, done: boolean) => { todos.update((l) => l.map((x) => (x.id === id ? { ...x, done } : x))); attempt(ask("setTodo", { id, done })); };
const all = () => [...(calendar()?.events ?? []), ...duties(), ...(drawing() ? [sketch({ title: plan()?.title ?? "", when: drawing()!, where: "", people: [], of: "" })] : plan() ? [sketch(plan()!)] : [])];

const plus = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
const name = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const days = () => {
  const d = new Date(at());
  return mode() === "day" ? [plus(d, 0)] : Array.from({ length: 7 }, (_, i) => plus(d, i - ((d.getDay() + 6) % 7)));
};
const isToday = (d: Date) => d.toDateString() === new Date().toDateString();
const long = (e: Dated) => "day" in e.when || e.when.end - e.when.start >= 86_400_000;
/** Whether an event lies on a day of this computer's clock. A whole day is the same day everywhere. */
const on = (e: Dated, d: Date) => ("day" in e.when ? e.when.day <= name(d) && e.when.until > name(d) : e.when.start < plus(d, 1).getTime() && (e.when.end > d.getTime() || (e.when.end === e.when.start && e.when.start >= d.getTime())));
const over = (e: Dated) => ("day" in e.when ? e.when.until <= name(new Date()) : e.when.end < Date.now());

type Box = { e: Dated; top: number; bottom: number; lane: number; lanes: number };
/** Places the events of a day. Those that overlap stand side by side, `most` of them; of the others only the number is told, where they begin. */
export function lay(events: Dated[], d: Date, most: number): { boxes: Box[]; more: { top: number; n: number }[] } {
  const hour = (ms: number) => { const x = new Date(ms); return x.getHours() + x.getMinutes() / 60; };
  const all = events.filter((e) => !long(e) && on(e, d)).map((e): Box => {
    const w = e.when as { start: number; end: number }, top = w.start < d.getTime() ? 0 : hour(w.start), bottom = w.end >= plus(d, 1).getTime() ? 24 : hour(w.end);
    // The shortest still has room for its name.
    return { e, top: Math.min(top, 23.6), bottom: Math.max(bottom, Math.min(top, 23.6) + 0.4), lane: 0, lanes: 1 };
  }).sort((a, b) => a.top - b.top || b.bottom - a.bottom);
  const own = all.findIndex((b) => b.e.id === "new"), made = own < 0 ? null : all.splice(own, 1)[0];
  const boxes: Box[] = [], more: { top: number; n: number }[] = [];
  for (let i = 0; i < all.length; ) {
    // What hangs together through overlaps shares the width.
    const group = [all[i]];
    let end = all[i++].bottom;
    while (i < all.length && all[i].top < end) { end = Math.max(end, all[i].bottom); group.push(all[i++]); }
    const free: number[] = [], put: Box[] = [], left: Box[] = [];
    for (const b of group) {
      let lane = free.findIndex((until) => until <= b.top);
      if (lane < 0) lane = free.length;
      if (lane >= most) { left.push(b); continue; }
      free[lane] = b.bottom;
      put.push({ ...b, lane });
    }
    boxes.push(...put.map((b) => ({ ...b, lanes: free.length })));
    if (left.length) more.push({ top: left[0].top, n: left.length });
  }
  // The one being made lies over the others: it must be seen, above all where it meets one.
  if (made) boxes.push({ ...made, lanes: 1 });
  return { boxes, more };
}

/** How an event looks: taken is filled, not answered is dashed, perhaps is both, called off is struck through. */
const look = (e: Dated) => ({ color: e.id === "new" ? (kind() === "event" && into()?.color) || accent() : duty(e) ? GRAY : shelfOf(e)?.color ?? colorOf(e.account), dashed: !e.off && (e.answer === "open" || e.answer === "tentative"), filled: (!e.off || duty(e)) && e.answer !== "open" });
const pick = (e: Dated) => e.id !== "new" && chosen.set(chosen() === keyOf(e) ? null : keyOf(e));
/** Two calendars may have different events of the same number. */
const keyOf = (e: Dated) => (e.id === "new" || duty(e) ? e.id : JSON.stringify([e.of, e.calendar, e.id]));

function Block(props: { box: Box; short: boolean }) {
  const b = () => props.box, e = () => b().e, l = () => look(e());
  const tall = () => (b().bottom - b().top) * HOUR - 2;
  return (
    <View
      role="button" testID={`event-${e().id}`} accessibilityLabel={`${e().title} ${span(e().when)}`} accessibilityState={{ selected: chosen() === keyOf(e()) }} onPress={() => pick(e())} onTouchStart={(x) => x.stopPropagation()}
      class="absolute overflow-hidden rounded-[5px] px-1.5"
      classList={{ "bg-background": e().id === "new", "border border-dashed": l().dashed, "border-l-[3px]": !l().dashed && !duty(e()), "flex-row gap-1": duty(e()), "pt-0.5": tall() > 24 }}
      style={{ top: b().top * HOUR + 1, height: tall(), left: `${(b().lane / b().lanes) * 100}%`, width: `${100 / b().lanes - 1.5}%`, borderColor: l().color, backgroundColor: chosen() === keyOf(e()) ? `${l().color.slice(0, 7)}59` : glow(`event-${e().id}`) ?? (l().filled ? `${l().color.slice(0, 7)}29` : undefined), opacity: over(e()) || e().off || e().free ? 0.6 : 1 }}
    >
      <If when={duty(e())}><Round id={+e().id.slice(5)} done={e().off} label={e().title} /></If>
      <View class="min-w-0" classList={{ "flex-1": duty(e()) }}>
      <Text class="text-[11.5px] leading-[15px] font-medium text-foreground" classList={{ "line-through": e().off }} style={{ numberOfLines: tall() > 48 ? 2 : 1 }}>{e().title || t("invite_untitled")}</Text>
      <If when={tall() > 34 && "start" in e().when}><Text class="text-[10.5px] leading-[14px] text-muted-foreground tabular-nums" style={{ numberOfLines: 1 }}>{[clock(new Date((e().when as { start: number }).start)), !props.short && e().where].filter(Boolean).join("  ")}</Text></If>
      </View>
    </View>
  );
}
/** The mark of a to-do among the events: a press ticks it off. */
function Round(props: { id: number; done: boolean; label: string }) {
  return (
    <View role="checkbox" testID={`tick-${props.id}`} accessibilityLabel={props.label} accessibilityState={{ checked: props.done }} onPress={() => tick(props.id, !props.done)} class="mt-[2px] size-[11px] items-center justify-center rounded-full border" style={{ borderColor: GRAY, backgroundColor: props.done ? GRAY : undefined }}>
      <If when={props.done}><Image src={check} style={{ width: 8, height: 8, tintColor: "#ffffff" }} /></If>
    </View>
  );
}

/** What lasts all day, and under it what is due that day: that takes no time, so it is no event. */
function Above(props: { day: Date }) {
  const whole = () => all().filter((e) => long(e) && on(e, props.day)).sort((a, b) => +(b.id === "new") - +(a.id === "new"));
  const due = () => todos().filter((x) => !x.done && x.due?.slice(0, 10) === name(props.day));
  // A week has room for few of them, a day for all.
  const most = (n: number) => (mode() === "day" ? 99 : n), open = () => { at.set(new Date(props.day).setHours(12, 0, 0, 0)); mode.set("day"); };
  return (
    <View class="min-w-0 flex-1 gap-0.5 px-0.5 pb-1">
      <Each of={whole().slice(0, most(3))} key={keyOf}>
        {(e) => (
          <View role="button" testID={`event-${e().id}`} onPress={() => pick(e())} class="h-[18px] justify-center overflow-hidden rounded-[4px] px-1.5" classList={{ "border border-dashed": look(e()).dashed }} style={{ borderColor: look(e()).color, backgroundColor: chosen() === keyOf(e()) ? `${look(e()).color.slice(0, 7)}59` : look(e()).filled ? `${look(e()).color.slice(0, 7)}29` : undefined, opacity: over(e()) ? 0.6 : 1 }}>
            <Text class="text-[11px] text-foreground" classList={{ "line-through": e().off }} style={{ numberOfLines: 1 }}>{e().title || t("invite_untitled")}</Text>
          </View>
        )}
      </Each>
      <If when={whole().length > most(3)}><Text role="button" class="px-1.5 text-[10.5px] text-muted-foreground hover:underline" onPress={open}>{t("hours_more", { n: whole().length - 3 })}</Text></If>
      <Each of={due().slice(0, most(2))} key={(x) => x.id}>
        {(x) => <View role="button" testID={`due-on-${x().id}`} accessibilityLabel={x().text} accessibilityState={{ selected: chosen() === `todo-${x().id}` }} onPress={() => chosen.set(chosen() === `todo-${x().id}` ? null : `todo-${x().id}`)} class="flex-row items-center gap-1 rounded-[4px] px-1 hover:bg-muted" style={{ backgroundColor: chosen() === `todo-${x().id}` ? `${GRAY}40` : glow(`todo-${x().id}`) }}><View class="size-[9px] rounded-[2.5px] border border-muted-foreground" /><Text class="flex-1 text-[10.5px] leading-[15px] text-muted-foreground" style={{ numberOfLines: 1 }}>{x().text}</Text></View>}
      </Each>
      <If when={due().length > most(2)}><Text role="button" testID={`due-more-${name(props.day)}`} class="px-1 text-[10.5px] text-muted-foreground hover:underline" onPress={open}>{t("hours_more", { n: due().length - 2 })}</Text></If>
    </View>
  );
}

/** From what was chosen back to what comes next. */
const Back = () => (
  <View role="button" testID="event-close" accessibilityLabel={t("calendar_back")} onPress={() => chosen.set(null)} class="-ml-1.5 flex-row items-center gap-1 self-start rounded-md px-1.5 py-0.5 hover:bg-muted">
    <Image src={backIcon} class="tint-muted-foreground" style={{ width: 12, height: 12 }} />
    <Text class="text-[12px] leading-[18px] text-muted-foreground">{t("calendar_back")}</Text>
  </View>
);
const stamp = (ms: number) => { const d = new Date(ms); return `${name(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
/** A day and an hour, to set by hand. It counts when the panel closes. */
function Moment(props: { whole?: boolean; id: string; label: string; value: number; onChange: (ms: number) => void }) {
  const open = signal(false), value = signal<string | null>(null);
  const shown = () => props.whole ? name(new Date(props.value)) : stamp(props.value);
  const turn = (on: boolean) => {
    if (on) value.set(shown());
    else if (open() && value() && value() !== shown()) props.onChange(new Date(props.whole ? `${value()}T12:00` : value()!).getTime());
    open.set(on);
  };
  return (
    <View class="flex-row items-center">
      <Text class="w-[60px] text-[12px] text-muted-foreground">{props.label}</Text>
      <DatePicker
        open={open()} onOpenChange={(e) => turn(e.open)} value={value()} onChange={(e) => value.set(e.value as string | null)} timePrecision={props.whole ? undefined : "minute"} align="end" offset={4} accessibilityLabel={props.label} {...CALENDAR}
        itemClass="group h-7 min-w-8 items-center justify-center rounded-full px-1.5 hover:bg-muted selected:bg-foreground disabled:opacity-40"
        timeClass="mt-2 flex-row items-center justify-between border-t border-border pt-2"
        timeLabel={<Text class="text-[12px] text-muted-foreground">{t("calendar_hour")}</Text>}
        timeAccessibilityLabel={t("calendar_hour")}
        timeFieldClass="flex-row rounded-md border border-border bg-field px-2 py-0.5"
        segmentClass="text-[13px] text-foreground tabular-nums focus:bg-control"
        separatorClass="text-[13px] text-foreground"
        footer={<View class="flex-row justify-end pt-3"><Button id={`${props.id}-ok`} primary label={t("ok")} onPress={() => turn(false)} /></View>}
        trigger={<View testID={props.id} class="rounded-md bg-control px-2 py-[3px]"><Text class="text-[12.5px] leading-[18px] text-foreground tabular-nums">{`${date(new Date(props.value))} ${weekday(new Date(props.value))}${props.whole ? "" : `  ${clock(new Date(props.value))}`}`}</Text></View>}
      />
    </View>
  );
}
/** From when until when. A later beginning takes the end along. */
function Span(props: { id: string; value: Slot; onChange: (s: Slot) => void }) {
  const long = () => props.value.end - props.value.start;
  return (
    <View class="gap-1.5 py-1">
      <Moment id={`${props.id}-from`} label={t("calendar_from")} value={props.value.start} onChange={(start) => props.onChange({ start, end: start + long() })} />
      <Moment id={`${props.id}-to`} label={t("calendar_to")} value={props.value.end} onChange={(end) => props.onChange({ start: props.value.start, end: end > props.value.start ? end : props.value.start + QUARTER })} />
    </View>
  );
}

/** A to-do that was chosen above the hours or among them. */
function Duty(props: { of: Todo }) {
  const x = () => props.of, link = "self-start text-[12px] leading-[18px]";
  const plan = (at: Slot | null) => { todos.update((l) => l.map((y) => (y.id === x().id ? { ...y, at } : y))); attempt(ask("setTodo", { id: x().id, at })); };
  const remove = () => { const { id, text } = x(); chosen.set(null); todos.update((l) => l.filter((y) => y.id !== id)); attempt(ask("removeTodo", { id })); say(t("todo_gone", { t: text }), () => { notice.set(null); attempt(ask("setTodo", { id, done: false })); }); };
  return (
    <View testID="todo-detail" class="gap-1.5 px-4">
      <Back />
      <View class="flex-row items-start gap-2.5">
        <View class="pt-px"><Tick id="todo-detail-tick" on={x().done} label={x().text} onChange={(done) => tick(x().id, done)} /></View>
        <Text class="flex-1 text-[15px] leading-[21px] font-semibold" classList={{ "text-foreground": !x().done, "text-muted-foreground line-through": x().done }}>{x().text}</Text>
      </View>
      <If when={x().due}><View class="flex-row items-start pt-0.5"><Text class="w-[60px] text-[12px] leading-[20px] text-muted-foreground">{t("due")}</Text><View class="flex-1 flex-row"><Due todo={x()} /></View></View></If>
      <If when={x().at}><Span id="todo-at" value={x().at!} onChange={plan} /></If>
      <If when={x().from}><Text class="text-[12px] leading-[18px] text-muted-foreground">{t("calendar_todo_from", { who: x().from! })}</Text></If>
      <View class="gap-1 pt-1.5">
        <If when={x().mail}><Text role="button" testID="todo-detail-mail" class={link} style={{ color: accent() }} onPress={() => attempt(openFrom(`todo-${x().id}`, x().mail!))}>{t("calendar_mail")}</Text></If>
        <If when={x().at}><Text role="button" testID="todo-detail-unplan" class={link} style={{ color: accent() }} onPress={() => plan(null)}>{t("todo_unplan")}</Text></If>
        <Text role="button" testID="todo-detail-remove" class={`${link} text-warning`} onPress={remove}>{t("todo_delete")}</Text>
      </View>
    </View>
  );
}

/** Whole days include the last day shown. The file ends at the start of the next one. */
function Whole(props: { id: string; value: { day: string; until: string }; onChange: (w: { day: string; until: string }) => void }) {
  const from = () => new Date(`${props.value.day}T12:00`), until = () => new Date(`${props.value.until}T12:00`);
  const move = (ms: number) => {
    const days = Math.round((until().getTime() - from().getTime()) / 86_400_000);
    props.onChange({ day: name(new Date(ms)), until: name(plus(new Date(ms), days)) });
  };
  return (
    <View class="gap-1.5 py-1">
      <Moment whole id={`${props.id}-from`} label={t("calendar_from")} value={from().getTime()} onChange={move} />
      <Moment whole id={`${props.id}-to`} label={t("calendar_to")} value={plus(until(), -1).getTime()} onChange={(ms) => props.onChange({ day: props.value.day, until: name(plus(new Date(Math.max(ms, from().getTime())), 1)) })} />
    </View>
  );
}

/** Keep the version the person started with, even if a refresh arrives while they type. */
function EventActions(props: { of: Dated }) {
  const work = task(), original = signal<Dated | null>(null), removing = signal(false);
  const title = signal(""), where = signal(""), when = signal<Dated["when"]>(props.of.when);
  const start = (remove: boolean) => {
    const e = props.of;
    work.error.set(null);
    title.set(e.title);
    where.set(e.where);
    when.set(e.when);
    removing.set(remove);
    original.set(e);
  };
  const changed = () => title().trim() !== original()?.title || where().trim() !== original()?.where || JSON.stringify(when()) !== JSON.stringify(original()?.when);
  const save = () => void work.run(async () => {
    const e = original()!, key = { of: e.of, calendar: e.calendar, event: e.id, revision: e.revision! };
    const edit = { title: title().trim(), where: where().trim(), when: when() };
    if (removing()) {
      await ask("changeEvent", { ...key, remove: true });
      if (chosen() === keyOf(e)) chosen.set(null);
      say(t("event_deleted", { t: e.title || t("invite_untitled") }));
    } else {
      await ask("changeEvent", { ...key, edit });
      if (chosen() === keyOf(e)) at.set("day" in edit.when ? new Date(`${edit.when.day}T12:00`).getTime() : edit.when.start);
      say(t("event_saved", { t: edit.title }));
    }
    original.set(null);
  }, explain);
  return (
    <If when={original()} else={
      <View class="flex-row gap-2 pt-1">
        <Button id="event-edit" label={t("edit")} onPress={() => start(false)} />
        <Button id="event-delete" danger label={t("delete")} onPress={() => start(true)} />
      </View>
    }>
      <View class="gap-2 border-t border-border pt-3">
        <If when={removing()} else={
          <View class="gap-1.5">
            <View class="flex-row items-center"><Text class="w-[60px] text-[12px] text-muted-foreground">{t("event_name")}</Text><Field id="edit-title" focus value={title()} onChange={(v) => title.set(v)} most={300} /></View>
            <If when={"start" in when()} else={<Whole id="edit" value={when() as { day: string; until: string }} onChange={(w) => when.set(w)} />}>
              <Span id="edit" value={when() as Slot} onChange={(w) => when.set(w)} />
            </If>
            <View class="flex-row items-center"><Text class="w-[60px] text-[12px] text-muted-foreground">{t("calendar_where")}</Text><Field id="edit-where" value={where()} onChange={(v) => where.set(v)} most={300} /></View>
          </View>
        }>
          <Text class="text-[13px] leading-[19px] text-foreground">{t("event_delete_confirm")}</Text>
        </If>
        <If when={props.of.people}><Text class="text-[12px] leading-[17px] text-muted-foreground">{t("event_notice")}</Text></If>
        <If when={work.error()}><Text class="text-[12px] leading-[17px] text-warning">{work.error()}</Text></If>
        <View class="flex-row gap-2">
          <Button id="edit-cancel" label={t("cancel")} disabled={work.busy()} onPress={() => original.set(null)} />
          <If when={removing()} else={<Button id="edit-save" primary label={t("save")} disabled={work.busy() || !title().trim() || !changed()} onPress={save} />}>
            <Button id="event-delete-confirm" danger label={t("delete")} disabled={work.busy()} onPress={save} />
          </If>
        </View>
      </View>
    </If>
  );
}

function Detail(props: { of: Dated; now: number }) {
  const e = () => props.of;
  return (
    <View testID="event-detail" selectable class="gap-1.5 px-4">
      <Back />
      <Text class="text-[15px] leading-[21px] font-semibold text-foreground" classList={{ "line-through": e().off }}>{e().title || t("invite_untitled")}</Text>
      <If when={e().off}><Text class="text-[12px] text-warning">{t("calendar_off")}</Text></If>
      <Text class="text-[13px] leading-[19px] text-foreground">{span(e().when)}</Text>
      <If when={e().where}><Text class="text-[13px] leading-[19px] text-foreground">{e().where}</Text></If>
      <If when={e().link && !e().off}><Text role="button" testID="event-join" class="self-start text-[13px] leading-[19px]" style={{ color: accent() }} onPress={() => void openUrl(e().link!)}>{t("invite_join")}</Text></If>
      <Text class="text-[12px] leading-[18px] text-muted-foreground">{[e().organizer && e().answer !== "own" && t("invite_from", { who: e().organizer!.name }), e().people > 1 && t("calendar_people", { n: e().people }), e().series && t("calendar_series")].filter(Boolean).join(" · ") || ownerName(e().of)}</Text>
      <If when={shelfOf(e())}><View class="flex-row items-center gap-1.5"><View class="size-[9px] rounded-[3px]" style={{ backgroundColor: shelfOf(e())!.color }} /><Text testID="event-shelf" class="flex-1 text-[12px] leading-[18px] text-muted-foreground" style={{ numberOfLines: 1 }}>{shelfOf(e())!.name}</Text></View></If>
      <If when={!over(e()) && !e().off}>
        <Reminders id="event" event={e()} now={props.now} />
        <If when={e().may} else={<If when={e().why === "series" && e().answer === "open"}><Text class="text-[12px] leading-[18px] text-muted-foreground">{t("answer_series", { a: ownerName(e().of) })}</Text></If>}>
          <View class="pt-1.5"><Answers id="event" of={e().of} event={e().id} calendar={e().calendar} sight={e().sight} now={e().answer} /></View>
        </If>
      </If>
      <Each of={e().revision ? [e()] : []} key={keyOf}>{(item) => <EventActions of={item()} />}</Each>
      <View class="gap-1 pt-1.5">
        <If when={e().mail}><Text role="button" testID="event-mail" class="self-start text-[12px] leading-[18px]" style={{ color: accent() }} onPress={() => attempt(openFrom(`event-${e().id}`, e().mail!))}>{t("calendar_mail")}</Text></If>
        <If when={e().web}><Text role="button" testID="event-web" class="self-start text-[12px] leading-[18px]" style={{ color: accent() }} onPress={() => void openUrl(e().web!)}>{t("answer_there")}</Text></If>
      </View>
    </View>
  );
}

/** The calendar the event being made goes to: the one that was chosen for it, else where new ones go. */
const wish = signal<{ of: string; id: string } | null>(null);
const into = () => { const may = shelves().list.filter((c) => c.may), w = wish(); return w ? may.find((c) => c.of === w.of && c.id === w.id) : may.find((c) => c.into) ?? may[0]; };
const Into = () => (
  <If when={into() || shelves().list.some((c) => c.may)} else={
    <View class="gap-0.5 px-4"><Text class="text-[12px] leading-[18px] text-muted-foreground">{t("shelf_no_place")}</Text><Text role="button" testID="making-shelf-add" class="self-start text-[12px] leading-[18px]" style={{ color: accent() }} onPress={() => { putAway(); panel.set({ at: "add" }); }}>{t("shelf_add")}</Text></View>
  }>
    <View class="flex-row items-center px-4">
      <Text class="w-[60px] text-[12px] text-muted-foreground">{t("calendar")}</Text>
      <View role="button" testID="event-into" accessibilityLabel={`${t("calendar")} ${into()?.name ?? ""}`} class="shrink flex-row items-center gap-1.5 rounded-md bg-control px-2 py-[3px]" onPress={() => {
        const list = shelves().list.filter((c) => c.may), many = new Set(list.map((c) => c.of)).size > 1;
        void Menu.popup(list.map((c) => ({ label: many ? `${c.name}  ${c.whose}` : c.name, checked: c === into(), onSelect: () => wish.set({ of: c.of, id: c.id }) })));
      }}>
        <If when={into()}><View class="size-[9px] rounded-[3px]" style={{ backgroundColor: into()!.color }} /></If>
        <Text class="shrink text-[12.5px] leading-[18px] text-foreground" style={{ numberOfLines: 1 }}>{into()?.name ?? t("shelf_choose")}</Text>
      </View>
    </View>
  </If>
);

/** A new event or to-do, in the person's own words or by hand. While they type rules find the time. A to-do is only theirs, so Return makes it;
 *  of an event Return understands all of it, and only a press puts it into the calendar. */
function Make() {
  const work = task();
  let turn = 0;
  const show = (p: Planned | null) => {
    const was = untracked(plan);
    // What was filled in by hand stays, and what was taken out by hand stays out; what only stood in the words goes with them.
    const has = (l: { email: string }[], x: { email: string }) => l.some((y) => y.email === x.email);
    if (was) hand = { where: was.where !== spoken.where ? was.where : null, by: was.people.filter((x) => !has(spoken.people, x)), out: [...new Set([...hand.out, ...spoken.people.map((x) => x.email)])].filter((x) => !has(was.people, { email: x })) };
    const { where, by, out } = hand;
    spoken = p ? { where: p.where, people: p.people } : { where: "", people: [] };
    plan.set(p && { ...p, where: where ?? p.where, people: [...p.people.filter((x) => !out.includes(x.email) && !has(by, x)), ...by] });
    if (!p) return;
    const d = "day" in p.when ? new Date(`${p.when.day}T12:00`) : new Date(p.when.start);
    if (!untracked(days).some((x) => x.toDateString() === d.toDateString())) at.set(d.setHours(12, 0, 0, 0));
  };
  const marked = () => (slot() ? { slot: slot()!, hold: held() } : whole() ? { whole: whole()! } : {});
  const type = (text: string) => {
    words.set(text);
    sure.set(false);
    const mine = ++turn, form = sitting;
    behind = true;
    const now: Promise<unknown> = ask("planEvent", { text, quick: true, ...marked() }).then((p) => { if (mine === turn && form === sitting && words() !== null) { behind = false; show(p); } }, () => {}).finally(() => { if (reading === now) reading = null; });
    reading = now;
  };
  const read = () => {
    const text = words()?.trim();
    if (!text || work.busy()) return;
    const mine = ++turn, form = sitting;
    void work.run(async () => { const p = await ask("planEvent", { text, ...marked() }); if (mine !== turn || form !== sitting || words() === null) return; behind = false; show(p); sure.set(true); }, explain);
  };
  const send = () => void work.run(async () => {
    const seen = JSON.stringify([plan()?.when, plan()?.people.map((x) => x.email)]);
    const form = sitting;
    while (reading) await reading;
    // The words could not be read: what is shown is of older ones.
    if (behind) return type(words() ?? "");
    const p = plan(), c = into();
    // The last words changed when it is or who is invited: that is to be seen before it goes out.
    if (!p || !c || JSON.stringify([p.when, p.people.map((x) => x.email)]) !== seen) return;
    await ask("createEvent", { of: c.of, calendar: c.id, title: p.title, when: p.when, where: p.where, people: p.people, undone: failed()?.id, from: source });
    // Meanwhile another one may stand there.
    if (form === sitting) stopMaking();
  }, explain);
  const add = () => void work.run(async () => {
    const text = words()?.trim();
    if (!text) return;
    const form = sitting;
    ++turn;
    // The rules first; what they find no time in is asked about, and one without any is a to-do all the same.
    const p = (await ask("planEvent", { text, quick: true, ...marked() })) ?? (await ask("planEvent", { text }).catch(() => null));
    const whole = p && "day" in p.when ? p.when.day : null, hours = p && "start" in p.when ? p.when : null, title = p?.title || text;
    const id = await ask("addTodo", { text: title, due: whole, at: hours });
    if (p) at.set(whole ? new Date(`${whole}T12:00`).getTime() : new Date(hours!.start).setHours(12, 0, 0, 0));
    if (form === sitting) stopMaking();
    if (id !== null) say([t("todo_made", { t: title }), p && span(p.when)].filter(Boolean).join("  "), () => { notice.set(null); attempt(ask("removeTodo", { id })); });
  }, explain);
  const turnTo = (k: "todo" | "event") => { kind.set(k); sure.set(false); work.error.set(null); };
  const ready = () => sure() || slot() !== null || whole() !== null;
  const name = () => plan()?.title.trim() ?? "";
  const known = (name: string, a: { name: string; email: string }) => { const p = plan()!; plan.set({ ...p, unclear: p.unclear.filter((x) => x.name !== name), people: [...p.people.filter((x) => x.email !== a.email), a] }); };
  return (
    <View testID="making" class="gap-2">
      <View class="flex-row items-center gap-2 px-4">
        <View class="flex-1 flex-row"><Choice id="making" value={kind()} options={[{ value: "todo", label: t("calendar_kind_todo") }, { value: "event", label: t("calendar_kind_event") }]} onChange={turnTo} /></View>
        <View role="button" testID="making-close" accessibilityLabel={t("close")} onPress={stopMaking} class="h-5 w-5 items-center justify-center rounded-md hover:bg-muted"><Image src={closeIcon} class="tint-muted-foreground" style={{ width: 13, height: 13 }} /></View>
      </View>
      <View class="flex-row px-4"><Field id="event-words" focus value={words() ?? ""} hint={t(slot() ? (kind() === "todo" ? "calendar_hint_todo" : "calendar_hint_slot") : kind() === "todo" ? "calendar_hint_due" : "calendar_hint")} most={1000} onChange={type} onSubmit={() => (kind() === "todo" ? add() : read())} /></View>
      <If when={plan()} else={<If when={sure() && !work.busy()}><Text class="px-4 text-[12px] leading-[18px] text-warning">{t("calendar_no_time")}</Text></If>}>
        <View class="gap-1 px-4">
          <If when={failed()}><Text testID="event-again" class="text-[12px] leading-[18px] text-warning">{`${t("calendar_again")}${because(failed()!.reason)}`}</Text></If>
          <If when={sure()}><Text testID="event-title" class="text-[14px] leading-[20px] font-medium text-foreground">{plan()!.title}</Text></If>
          <If when={"start" in plan()!.when} else={<If when={whole()} else={<Text testID="event-when" class="text-[13px] leading-[19px] text-foreground">{span(plan()!.when)}</Text>}><View testID="event-when"><Whole id="making" value={whole()!} onChange={(w) => { whole.set(w); plan.set({ ...plan()!, when: w, past: over(sketch({ ...plan()!, when: w })) }); }} /></View></If>}><View testID="event-when"><Span id="making" value={plan()!.when as Slot} onChange={mark} /></View></If>
          <If when={ready() && kind() === "event"}><View class="flex-row items-center"><Text class="w-[60px] text-[12px] text-muted-foreground">{t("calendar_where")}</Text><Field id="event-where" value={plan()!.where} onChange={(where) => plan.set({ ...plan()!, where })} most={300} /></View></If>
          <If when={plan()!.past}><Text class="text-[12px] leading-[18px] text-warning">{t("calendar_past")}</Text></If>
          <Each of={plan()!.clash.slice(0, 2)}>{(c) => <Text class="text-[12px] leading-[18px] text-warning">{t("clash", { s: c().title || t("invite_untitled"), n: c().minutes })}</Text>}</Each>
        </View>
        <If when={kind() === "event" && ready()} else={<If when={kind() === "event"}><Text class="px-4 text-[12px] leading-[18px] text-tertiary">{t("calendar_enter")}</Text></If>}>
          <View class="-mx-1"><People id="event-people" label={t("calendar_invite")} value={plan()!.people} onChange={(people) => plan.set({ ...plan()!, people })} /></View>
          <Each of={plan()!.unclear} key={(u) => u.name}>
            {(u) => (
              <View class="gap-1 px-4">
                <Text class="text-[12px] leading-[18px] text-muted-foreground">{t(u().maybe.length ? "calendar_who" : "calendar_nobody", { n: u().name })}</Text>
                <Each of={u().maybe.slice(0, 4)} key={(a) => a.email}>
                  {(a) => <Text role="button" testID={`who-${a().email}`} class="text-[12px] leading-[19px]" style={{ color: accent(), numberOfLines: 1 }} onPress={() => known(u().name, a())}>{a().name && a().name !== a().email ? `${a().name}  ${a().email}` : a().email}</Text>}
                </Each>
              </View>
            )}
          </Each>
          <Into />
          <View class="flex-row px-4 pt-1"><Button id="event-add" primary disabled={work.busy() || !name() || !into()} label={t(plan()!.people.length ? "calendar_send" : "calendar_add")} onPress={send} /></View>
        </If>
      </If>
      <If when={kind() === "todo"}>
        <View class="flex-row px-4 pt-1"><Button id="making-add" primary disabled={work.busy() || !words()?.trim()} label={t("todo_add")} onPress={add} /></View>
        <Text class="px-4 text-[11.5px] leading-[16px] text-tertiary">{t("calendar_only_you")}</Text>
      </If>
      <If when={work.error()}><Text class="px-4 text-[12px] leading-[18px] text-warning">{work.error()}</Text></If>
    </View>
  );
}

/** What comes: the list says what is next, the hours how much room there is. */
function Next(props: { label: string; day: Date }) {
  const from = (e: Dated) => ("start" in e.when && !long(e) ? e.when.start : 0);
  const its = () => [...soonest(), ...duties()].filter((e) => on(e, props.day)).sort((a, b) => from(a) - from(b));
  return (
    <View class="pb-4">
      <Text class="px-4 pb-1 text-[12px] font-semibold text-muted-foreground">{`${props.label}  ${date(props.day)} ${weekday(props.day)}`}</Text>
      <Each of={its()} key={keyOf}>
        {(e) => (
          <View role="button" testID={`next-${e().id}`} onPress={() => { at.set(new Date(props.day).setHours(12, 0, 0, 0)); chosen.set(keyOf(e())); }} class="mx-2 flex-row gap-2 rounded-lg px-2 py-1.5 hover:bg-muted" style={{ opacity: over(e()) || e().off ? 0.6 : 1 }}>
            <View class="mt-[3px] w-[3px] self-stretch rounded-full" style={{ backgroundColor: look(e()).color, opacity: e().answer === "open" ? 0.4 : 1 }} />
            <View class="flex-1">
              <Text class="text-[13px] leading-[18px] text-foreground" classList={{ "line-through": e().off }} style={{ numberOfLines: 1 }}>{e().title || t("invite_untitled")}</Text>
              <Text class="text-[11.5px] leading-[16px] text-muted-foreground tabular-nums" style={{ numberOfLines: 1 }}>{["start" in e().when && !long(e()) ? `${clock(new Date((e().when as { start: number }).start))} – ${clock(new Date((e().when as { end: number }).end))}` : t("invite_all_day"), e().where].filter(Boolean).join("  ")}</Text>
            </View>
          </View>
        )}
      </Each>
      <If when={!its().length}><Text class="px-4 text-[12px] leading-[18px] text-tertiary">{t(calendar()?.at || !shelves().list.length ? "calendar_nothing" : "calendar_wait")}</Text></If>
    </View>
  );
}

export function CalendarPage() {
  const width = signal(900), now = signal(Date.now());
  let scroll: { scrollTo(o: { y: number; animated?: boolean }): void } | undefined;
  const events = all;
  // One that did not get there is offered again, once nothing else is being made.
  effect(() => { const f = again(), busy = words() !== null || !!panel(); const was = untracked(failed); if (was && !shelves().undone.some((x) => x.id === was.id)) return untracked(putAway); if (!f || busy) return; untracked(() => { const m = f.made; failed.set(f); kind.set("event"); words.set(m.title); wish.set(m.calendar ? { of: m.of, id: m.calendar } : null); plan.set({ calendar: "", ...m, unclear: [], clash: [], past: false }); sure.set(true); }); });
  // Out of a mail: all of it is filled in already, and only a press puts it into the calendar.
  effect(() => { const f = filling(); if (!f) return; untracked(() => {
    filling.set(null); panel.set(null); chosen.set(null); empty();
    const { title, when, where } = f.event;
    source = { id: f.mail, key: f.event.key };
    kind.set("event"); words.set(title);
    if ("start" in when) { slot.set(when); held.set(true); } else whole.set(when);
    plan.set({ of: "", calendar: "", title, when, where, people: [], unclear: [], clash: [], past: false }); sure.set(true);
    at.set("day" in when ? new Date(`${when.day}T12:00`).getTime() : new Date(when.start).setHours(12, 0, 0, 0));
  }); });
  const doing = () => todos().find((x) => `todo-${x.id}` === chosen());
  const event = () => events().find((e) => keyOf(e) === chosen() && !duty(e)) ?? soonest().find((e) => keyOf(e) === chosen()) ?? upcoming().find((e) => keyOf(e) === chosen());
  const step = (by: number) => { const d = new Date(at()); at.set(d.setDate(d.getDate() + by * (mode() === "week" ? 7 : 1))); };
  const title = () => {
    const l = days(), a = l[0], b = l.at(-1)!, one = (d: Date, y: boolean) => { const m = monthName(d.getMonth() + 1), n = yearName(d.getFullYear()); return !y ? m : /\d$/.test(n) ? `${m} ${n}` : `${n}${m}`; };
    return a.getMonth() === b.getMonth() ? one(b, true) : `${one(a, a.getFullYear() !== b.getFullYear() || !/\d$/.test(yearName(2000)))} – ${one(b, a.getFullYear() !== b.getFullYear() || /\d$/.test(yearName(2000)))}`;
  };
  const state = () => { const c = calendar(); return !shelves().list.length ? "" : !c || c.at === null ? t("calendar_wait") : !c.sure ? t(c.asking ? "calendar_now" : "calendar_part") : Date.now() - c.at > 15 * 60_000 ? t("calendar_at", { at: clock(new Date(c.at)) }) : ""; };
  effect(() => {
    const hit = reminderOpened();
    if (!hit) return;
    reminderOpened.set(null);
    panel.set(null);
    at.set(new Date(hit.start).setHours(12, 0, 0, 0));
    chosen.set(hit.event);
  });
  effect(() => { const l = days(); untracked(() => { stretch.set({ from: l[0].getTime(), to: plus(l.at(-1)!, 1).getTime() }); void lookAhead(); }); });
  const timer = setInterval(() => now.set(Date.now()), 60_000), start = setTimeout(() => scroll?.scrollTo({ y: Math.max(0, Math.min(8, new Date().getHours() - 1)) * HOUR - 6, animated: false }), 0);
  cleanup(() => { clearInterval(timer); clearTimeout(start); });
  effect(() => (peek() ? undefined : keymap.bind({ t: () => at.set(Date.now()), left: () => step(-1), right: () => step(1), d: () => mode.set("day"), w: () => mode.set("week"), n: make, escape: () => (chosen() ? chosen.set(null) : panel.set(null)) }, { when: "notEditing" })));
  // Out of the making of something also while the cursor is among the words. Everything else leaves the keys to the field.
  effect(() => (peek() || words() === null ? undefined : keymap.bind({ escape: stopMaking }, { when: "always" })));
  /** Pressing down on free hours and dragging marks them, by the quarter. A press alone lets go of what was chosen. */
  const dragging = (d: () => Date) => {
    let from = 0, down = 0, moved = false;
    const quarter = (y: number, round: (n: number) => number) => Math.max(0, Math.min(96, round((y / HOUR) * 4)));
    const time = (q: number) => new Date(d().getFullYear(), d().getMonth(), d().getDate(), 0, q * 15).getTime();
    return {
      onTouchStart: (e: { locationY: number; pageY: number }) => { from = e.locationY; down = e.pageY; moved = false; },
      onTouchMove: (e: { pageY: number }) => {
        const y = from + e.pageY - down;
        if (!moved && Math.abs(y - from) < 5) return;
        moved = true;
        const a = quarter(Math.min(from, y), Math.floor), b = Math.max(a + 1, quarter(Math.max(from, y), Math.round));
        const now = drawing(), s = { start: time(a), end: time(b) };
        if (now?.start !== s.start || now.end !== s.end) drawing.set(s);
      },
      onTouchEnd: () => { const s = drawing(); drawing.set(null); if (moved && s) mark(s); else if (words() === null) chosen.set(null); },
      onTouchCancel: () => { drawing.set(null); },
    };
  };
  const line = () => { const d = new Date(now()); return (d.getHours() + d.getMinutes() / 60) * HOUR; };
  return (
    <View testID="calendar" class="flex-1" onLayout={(e) => width.set(e.bounds.size.width)}>
      <View desktop={{ windowDrag: true }} class="h-[52px] flex-row items-center gap-1.5 px-4" style={beside(!agentOpen())}>
        <Text testID="calendar-title" class="shrink pr-2 text-[16px] font-bold text-foreground" style={{ numberOfLines: 1 }}>{title()}</Text>
        <View class="flex-1"><Text testID="calendar-state" class="text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>{state()}</Text></View>
        <IconButton id="calendar-shelves" icon={shelvesIcon} label={t("shelves")} on={!!panel()} onPress={() => { putAway(); chosen.set(null); panel.set(panel() ? null : { at: "list" }); }} />
        <IconButton id="calendar-new" icon={plusIcon} label={t("calendar_new")} on={words() !== null} onPress={() => (words() === null ? make() : stopMaking())} />
        <View style={{ transform: [{ rotate: "180deg" }] }}><IconButton id="calendar-before" icon={chevronIcon} label={t("calendar_before")} onPress={() => step(-1)} /></View>
        <Button id="calendar-today" label={t("calendar_today")} onPress={() => at.set(Date.now())} />
        <IconButton id="calendar-after" icon={chevronIcon} label={t("calendar_after")} onPress={() => step(1)} />
        <View class="w-1.5" />
        <Chip id="calendar-day" label={t("calendar_day")} on={mode() === "day"} onPress={() => mode.set("day")} />
        <Chip id="calendar-week" label={t("calendar_week")} on={mode() === "week"} onPress={() => mode.set("week")} />
      </View>
      <View class="flex-1 flex-row">
        <View class="min-w-0 flex-1">
          <View class="flex-row border-b border-border" style={{ paddingLeft: GUTTER, paddingRight: 8 }}>
            <Each of={days()}>
              {(d) => (
                <View class="min-w-0 flex-1">
                  <View role="button" testID={`day-${name(d())}`} onPress={() => { at.set(new Date(d()).setHours(12, 0, 0, 0)); mode.set("day"); }} class="flex-row items-center justify-center gap-1 pb-1">
                    <Text class="text-[11.5px] text-muted-foreground">{weekday(d())}</Text>
                    <View class="h-[22px] min-w-[22px] items-center justify-center rounded-full px-1" style={{ backgroundColor: isToday(d()) ? accent() : undefined }}><Text class="text-[13px] font-medium tabular-nums" classList={{ "text-white": isToday(d()), "text-foreground": !isToday(d()) }}>{d().getDate()}</Text></View>
                  </View>
                  <Above day={d()} />
                </View>
              )}
            </Each>
          </View>
          <Scroll testID="calendar-hours" ref={(r) => (scroll = r ?? undefined)} style={{ flex: 1 }}>
            <View class="flex-row" style={{ height: 24 * HOUR + 8, paddingRight: 8 }}>
              <View style={{ width: GUTTER }}>
                <Each of={HOURS.slice(1)}>{(h) => <Text class="absolute right-2 text-[10.5px] leading-[14px] text-tertiary tabular-nums" style={{ top: h() * HOUR - 7 }}>{`${String(h()).padStart(2, "0")}:00`}</Text>}</Each>
              </View>
              <Each of={days()}>
                {(d) => {
                  const laid = () => lay(events(), d(), mode() === "day" ? 4 : 2);
                  return (
                    <View class="min-w-0 flex-1 border-l border-border">
                      <Each of={HOURS.slice(1)}>{(h) => <View class="absolute right-0 left-0 h-px bg-border" style={{ top: h() * HOUR, opacity: 0.6 }} />}</Each>
                      <View testID={`free-${name(d())}`} class="absolute top-0 bottom-0" style={{ left: 2, right: 2 }} {...dragging(d)}>
                        <Each of={laid().boxes} key={(b) => keyOf(b.e)}>{(b) => <Block box={b()} short={mode() === "week"} />}</Each>
                        <Each of={laid().more}>{(m) => <View role="button" onTouchStart={(e) => e.stopPropagation()} class="absolute right-0 rounded-full bg-popover px-1.5" style={{ top: m().top * HOUR + 2 }} onPress={() => { at.set(new Date(d()).setHours(12, 0, 0, 0)); mode.set("day"); }}><Text class="text-[10.5px] leading-[15px] text-muted-foreground">{t("hours_more", { n: m().n })}</Text></View>}</Each>
                      </View>
                      <If when={isToday(d())}><View testID="calendar-now" class="absolute right-0 left-0 h-[1.5px]" style={{ top: line(), backgroundColor: "#ff3b30" }}><View class="absolute size-[7px] rounded-full" style={{ left: -4, top: -3, backgroundColor: "#ff3b30" }} /></View></If>
                    </View>
                  );
                }}
              </Each>
            </View>
          </Scroll>
        </View>
        <If when={words() !== null || event() || doing() || panel() || width() >= 820}>
          <View class="border-l border-border" style={{ width: words() !== null || event()?.revision || (panel() && !event() && !doing()) ? 300 : 244 }}>
            <Scroll style={{ flex: 1 }}>
              <View class="pt-1 pb-6">
                <If when={words() !== null && event()}><Detail of={event()!} now={now()} /></If>
                <If when={words() !== null}><Make /></If>
                <If when={words() === null && event()} else={words() !== null ? null : doing() ? <Duty of={doing()!} /> : panel() ? <ShelfPanel of={panel()!} onOpen={openAt} /> : <><Next label={t("calendar_today")} day={plus(new Date(now()), 0)} /><Next label={t("calendar_tomorrow")} day={plus(new Date(now()), 1)} /><ShelfList /></>}><Detail of={event()!} now={now()} /></If>
              </View>
            </Scroll>
          </View>
        </If>
      </View>
    </View>
  );
}
