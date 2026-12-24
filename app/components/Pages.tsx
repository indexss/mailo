import { effect, Image, openUrl, Scroll, signal, Text, untracked, View, type JSX } from "nsh";
import { DatePicker, Input, type CalendarEntry } from "nsh/base";
import { t } from "nsh/i18n";
import { ask } from "../core";
import calendarIcon from "../icons/calendar.svg";
import chevronIcon from "../icons/chevron.svg";
import closeIcon from "../icons/close.svg";
import refreshIcon from "../icons/refresh.svg";
import { accent, accounts, act, agentOpen, attempt, boxName, boxOf, briefings, chooseView, colorOf, day, deadline, doneShown, explain, glow, hasAi, ideas, keepPast, monthName, openFrom, ownerName, pastOf, putAway, refresh, settings, showDone, spared, subject, tick, todos, triage, waiting, weekday, weekdayName, when, yearName, type Briefing, type Desk, type Mail, type Todo, type Waiting } from "../state";
import { Answers } from "./Around";
import { Avatar } from "./Avatar";
import { IdeaRow } from "./Ideas";
import { span } from "./Invitation";
import { beside, Button, Chip, Field, IconButton, task, Tick } from "./kit";
import { Prose } from "./Prose";
import { openRules, openSettings } from "./Settings";

/** How every calendar here is drawn. */
export const CALENDAR = {
  firstDayOfWeek: 1,
  popupClass: "rounded-xl border border-border bg-popover p-3 shadow-lg",
  headerClass: "flex-row items-center justify-between pb-1",
  rowClass: "flex-row justify-between",
  renderItem: (i: CalendarEntry) => <Text class={`text-[12px] group-selected:text-background group-data-range-middle:text-foreground ${i.kind === "weekday" || i.outside ? "text-muted-foreground" : "text-foreground"} ${i.today || i.kind.endsWith("Toggle") ? "font-semibold" : ""}`}>{i.kind === "weekday" ? weekdayName(i.value) : i.kind.startsWith("month") ? monthName(i.value) : i.kind.startsWith("year") ? yearName(i.value) : i.kind === "previous" ? "‹" : i.kind === "next" ? "›" : String(i.value)}</Text>,
} as const;
const Rule = () => <View class="absolute h-px bg-border" style={{ left: 12, right: 12, bottom: 0 }} />;
const Dot = (props: { account: string }) => <If when={accounts().length > 1}><View class="mr-1.5 h-[7px] w-[7px] rounded-full" accessibilityLabel={props.account} style={{ backgroundColor: colorOf(props.account) }} /></If>;

/** Which accounts a page shows: all or one, and on the page that asks about archiving any of them. */
function Boxes(props: { desk: Desk }) {
  const chosen = () => settings().views[props.desk];
  const one = () => props.desk !== "triage";
  const press = (email: string) => attempt(one() ? chooseView(props.desk, [email]) : chooseView(props.desk, chosen().includes(email) ? chosen().filter((e) => e !== email) : [...chosen(), email]));
  return (
    <If when={accounts().length > 1}>
      <View class="shrink flex-row items-center gap-1">
        <Chip id="box-all" many={!one()} label={t("all_boxes")} on={!chosen().length} onPress={() => attempt(chooseView(props.desk, []))} />
        <Each of={accounts()}>{(a) => <Chip id={`box-${a().email}`} many={!one()} label={boxName(a())} color={a().color} on={chosen().includes(a().email)} onPress={() => press(a().email)} />}</Each>
      </View>
    </If>
  );
}

const Sheet = (props: { desk: Desk; tools?: JSX.Element; children: JSX.Element; width?: number }) => (
  <View class="flex-1">
    <View desktop={{ windowDrag: true }} class="h-[52px] flex-row items-center gap-2 px-4" style={beside(!agentOpen())}>
      <View class="flex-1 flex-row overflow-hidden"><Boxes desk={props.desk} /></View>
      {props.tools}
      <Button id={`rules-${props.desk}`} label={t("rules")} onPress={() => openRules(props.desk)} />
    </View>
    <Scroll testID={`page-${props.desk}`} style={{ flex: 1 }}>
      <View class="w-full self-center px-8 pb-12" style={{ maxWidth: props.width ?? 720 }}>{props.children}</View>
    </Scroll>
  </View>
);

// ---- what mailo suggests

const Part = (props: { label: string; tools?: JSX.Element; children: JSX.Element }) => (
  <View class="pb-7">
    <View class="min-h-[30px] flex-row items-center gap-2"><Text class="flex-1 text-[15px] leading-[22px] font-semibold text-foreground">{props.label}</Text>{props.tools}</View>
    {props.children}
  </View>
);

/** A mail that can go, with its box. The first of a sender's mails has their picture; more of them stand under one line. */
function Leaving(props: { mail: Mail; alone: boolean }) {
  const m = () => props.mail, d = () => m().digest!;
  const key = () => `ask-${m().id}`;
  return (
    <View class="group -mx-3 flex-row items-center gap-3 rounded-[10px] px-3 py-2.5" testID={key()} style={{ backgroundColor: glow(key()), paddingLeft: props.alone ? undefined : 42 }}>
      <Tick id={`pick-${m().id}`} on={!spared().has(m().id)} label={subject(m())} onChange={(on) => tick([m().id], on)} />
      <If when={props.alone}><Avatar of={m().avatar} size={32} /></If>
      <View role="button" testID={`open-${m().id}`} class="flex-1" onPress={() => attempt(openFrom(key(), m().id))}>
        <Text class="text-[13.5px] leading-[19px] text-foreground" style={{ numberOfLines: 1 }}>{d().recall || subject(m())}</Text>
        <View class="flex-row items-center"><Dot account={m().account} /><Text class="flex-1 text-[12px] leading-[17px] text-muted-foreground" style={{ numberOfLines: 1 }}>{[when(m().date), props.alone && m().from.name, d().rule ? t("matches_rule", { r: d().rule! }) : d().gist].filter(Boolean).join("  ")}</Text></View>
      </View>
      <View class="opacity-0 group-hover:opacity-100"><Button id={`keep-${m().id}`} label={t("keep")} onPress={() => act([m()], "keep")} /></View>
      <Rule />
    </View>
  );
}
function Sender(props: { mails: Mail[] }) {
  const all = () => props.mails.every((m) => !spared().has(m.id));
  const first = () => props.mails[0];
  return (
    <>
      <If when={props.mails.length > 1}>
        <View class="flex-row items-center gap-3 pt-3 pb-1.5">
          <Tick id={`pick-from-${first().from.email}`} on={all()} label={first().from.name} onChange={(on) => tick(props.mails.map((m) => m.id), on)} />
          <Avatar of={first().avatar} size={32} />
          <Text class="shrink text-[14px] font-medium text-foreground" style={{ numberOfLines: 1 }}>{first().from.name}</Text>
          <Text class="text-[12px] text-muted-foreground tabular-nums">{t("n_mails", { n: props.mails.length })}</Text>
        </View>
      </If>
      <Each of={props.mails} key={(m) => m.id}>{(m) => <Leaving mail={m()} alone={props.mails.length === 1} />}</Each>
    </>
  );
}

export function Suggestions() {
  const picked = () => triage().filter((m) => !spared().has(m.id));
  const all = () => picked().length === triage().length;
  /** Those of one sender stand together, in the place of their newest. */
  const senders = () => { const by = new Map<string, Mail[]>(); for (const m of triage()) by.set(m.from.email, [...(by.get(m.from.email) ?? []), m]); return [...by.values()]; };
  const of = (...kinds: string[]) => ideas().filter((i) => kinds.includes(i.kind));
  const none = () => !triage().length && !ideas().length;
  return (
    <Sheet desk="triage">
      <Text class="pb-4 text-[22px] leading-[28px] font-bold text-foreground">{t(none() ? "no_ideas" : "triage")}</Text>
      <If when={none()}><Text class="text-[13px] leading-[19px] text-muted-foreground">{t(hasAi() ? "ideas_note" : "need_ai")}</Text></If>
      <Each of={([["reply"], ["chase"], ["write", "label"]] as const).filter((k) => of(...k).length)} key={(k) => k[0]}>
        {(k) => <Part label={t(k()[0] === "reply" ? "part_reply" : k()[0] === "chase" ? "part_chase" : "part_ideas")}><Each of={of(...k())} key={(i) => i.key}>{(i) => <IdeaRow idea={i()} />}</Each></Part>}
      </Each>
      <If when={triage().length}>
        <Part label={t("triage_title")} tools={<>
          <Button id="pick-all" label={t(all() ? "pick_none" : "pick_all")} onPress={() => tick(triage().map((m) => m.id), !all())} />
          <Button id="pick-flip" label={t("pick_flip")} onPress={() => { const off = picked().map((m) => m.id), on = triage().filter((m) => spared().has(m.id)).map((m) => m.id); tick(off, false); tick(on, true); }} />
          <Button id="archive-all" primary label={t("archive_picked", { n: picked().length })} disabled={!picked().length} onPress={() => act(picked(), "archive")} />
        </>}>
          <Each of={senders()} key={(l) => l[0].from.email}>{(l) => <Sender mails={l()} />}</Each>
        </Part>
      </If>
    </Sheet>
  );
}

// ---- the letter

/** The first moment of a day written `2026-12-25`, or of the day after it. */
const midnight = (iso: string, after = 0) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d + after).getTime(); };
const iso = (ago: number) => { const d = new Date(); d.setDate(d.getDate() - ago); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** A briefing about days of the user's choice: which ones, and how many mails it may read at most. */
function Days(props: { busy: boolean; onWrite: (p: { since: number; until: number; limit: number }) => void }) {
  const open = signal(false);
  const value = signal<[string, string | null] | null>(null);
  const most = signal(String(untracked(() => pastOf("briefing").max ?? 60)));
  const here = signal<number | null>(null);
  const days = () => { const v = value(); return v?.[1] ? { since: midnight(v[0]), until: midnight(v[1], 1) } : null; };
  effect(() => {
    const d = days();
    settings().views.briefing;
    here.set(null);
    if (open() && d) ask("countBetween", d).then(({ total }) => { if (days()?.since === d.since && days()?.until === d.until) here.set(total); }).catch(() => {});
  });
  const box = () => { const [one] = settings().views.briefing; return one ? boxOf(one) : t("all_boxes"); };
  const write = () => {
    const limit = Math.max(1, Math.min(300, Number(most()) || 60));
    keepPast("briefing", { max: limit });
    most.set(String(limit));
    open.set(false);
    props.onWrite({ ...days()!, limit });
  };
  const span = (from: number, to: number): [string, string] => [iso(from), iso(to)];
  return (
    <DatePicker
      range
      open={open()}
      onOpenChange={(e) => { if (e.reason !== "select") { if (e.open && !value()) value.set(span(0, 0)); open.set(e.open); } }}
      value={value()}
      onChange={(e) => value.set(e.value as [string, string])}
      onChangeStart={(e) => value.set(e.value as [string, null])}
      presets={[{ label: t("range_today"), value: span(0, 0) }, { label: t("yesterday"), value: span(1, 1) }, { label: t("range_3"), value: span(2, 0) }, { label: t("range_7"), value: span(6, 0) }]}
      contentClass="flex-row gap-3"
      presetsClass="w-[84px] gap-0.5 border-r border-border pr-2"
      presetClass="rounded-md px-2 py-1 text-[12px] text-foreground hover:bg-muted"
      disabledMatcher={{ after: iso(0) }}
      align="end"
      offset={6}
      accessibilityLabel={t("range")}
      {...CALENDAR}
      itemClass="group h-7 min-w-8 items-center justify-center rounded-full px-1.5 hover:bg-muted selected:bg-foreground data-range-middle:rounded-none data-range-middle:bg-muted data-range-preview-middle:rounded-none data-range-preview-middle:bg-muted disabled:opacity-40"
      footer={
        <View class="mt-3 gap-2.5 border-t border-border pt-3">
          <View class="flex-row items-center gap-2">
            <Text class="text-[12px] text-foreground">{t("range_most")}</Text>
            <View class="w-[60px]"><Field id="range-most" value={most()} onChange={(v) => most.set(v.replace(/\D/g, "").slice(0, 3))} /></View>
            <Text class="flex-1 text-[12px] text-foreground">{t("mails")}</Text>
            <Button id="range-write" primary label={t("range_write")} disabled={!days() || !Number(most()) || !hasAi()} onPress={write} />
          </View>
          <Text testID="range-here" class="text-[12px] text-muted-foreground">{here() === null ? " " : t("range_has", { box: box(), n: here()! })}</Text>
        </View>
      }
      trigger={
        <View testID="range" accessibilityLabel={t("range")} class="h-7 flex-row items-center gap-1.5 rounded-full bg-control px-3" classList={{ "opacity-40": props.busy }}>
          <Image src={calendarIcon} class="tint-foreground" style={{ width: 15, height: 15 }} />
          <Text class="text-[13px] text-foreground">{t("range")}</Text>
        </View>
      }
    />
  );
}

const FALLBACK = { now: "📌", know: "💡", wait: "🗂️" };
/** The briefing of one mailbox. What has to be done now stands on a ground of its own; what can wait is small and quiet. */
/** What a briefing is about: its part of the day, or the days it covers. */
function timeOf(b: Briefing): string {
  const dated = (d: Date) => `${day(d)} ${weekday(d)}`;
  if (b.slot !== "range" || !b.since || !b.until) return `${t(b.slot as "morning")}  ${dated(new Date(b.created))}`;
  const from = new Date(b.since), to = new Date(b.until - 1);
  return from.toDateString() === to.toDateString() ? dated(from) : `${dated(from)} – ${dated(to)}`;
}
/** `dated`: it says itself when it is from, since the others on the page are from another time. */
function Paper(props: { briefing: Briefing; first: boolean; dated: boolean }) {
  const b = () => props.briefing;
  const box = () => accounts().find((a) => a.email === b().account);
  const at = (rest: string) => `${b().account}/${rest}`;
  return (
    <View testID={`letter-${b().account}`} class="pb-6" classList={{ "border-t border-border pt-6": !props.first }}>
      <If when={accounts().length > 1 && box()}>
        <View class="flex-row items-center gap-2 pb-1"><View class="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: box()!.color }} /><Text class="text-[13px] font-medium" style={{ color: box()!.color }}>{boxName(box()!)}</Text><If when={props.dated}><Text testID={`dated-${b().account}`} class="pl-1 text-[13px] text-muted-foreground">{timeOf(b())}</Text></If></View>
      </If>
      <Text class="pb-4 text-[22px] leading-[31px] font-bold text-foreground">{b().title}</Text>
      <Each of={b().blocks}>
        {(x, n) => {
          const level = () => x().level ?? "know";
          const words = () => (level() === "wait" ? "text-[13.5px] leading-[23px] text-muted-foreground" : "text-[15px] leading-[26px] text-foreground");
          return (
            <View class="mb-3 flex-row gap-3 rounded-[14px] px-3.5 py-3" style={{ borderCurve: "continuous", backgroundColor: level() === "now" ? `${accent().slice(0, 7)}12` : undefined }}>
              <View class="h-8 w-8 items-center justify-center rounded-[10px]" classList={{ "bg-muted": level() !== "now" }} style={{ borderCurve: "continuous", backgroundColor: level() === "now" ? `${accent().slice(0, 7)}22` : undefined }}><Text class="text-[17px] leading-[22px]">{x().emoji || FALLBACK[level()]}</Text></View>
              <View class="flex-1 pt-1">
                <If when={x().title}><Text class="pb-0.5 font-semibold" classList={{ "text-[16px] leading-[24px] text-foreground": level() !== "wait", "text-[13.5px] leading-[22px] text-muted-foreground": level() === "wait" }}>{x().title!}</Text></If>
                <If when={x().text}><Prose class={words()} at={at(`p${n()}`)} text={x().text} faces={b().faces} /></If>
                <Each of={x().items}>
                  {(i, k) => (
                    <View class="flex-row gap-2.5 pt-1">
                      <View class="mt-[11px] h-1 w-1 rounded-full bg-muted-foreground" />
                      <View class="flex-1"><Prose class={words()} at={at(`p${n()}-${k()}`)} text={i()} faces={b().faces} /></View>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

/** The newest briefing of every mailbox the page shows, one under the other. Each is written on its own. */
export function Letter() {
  const work = task();
  const write = (p: Parameters<typeof ask<"makeBriefing">>[1]) => work.run(async () => { putAway.set(0); await ask("makeBriefing", p); await refresh(); }, explain);
  const chosen = () => { const b = briefings().find((b) => b.slot === "range"); return b?.since && b.until ? { since: b.since, until: b.until } : null; };
  const again = () => void write(chosen() ? { ...chosen()!, limit: pastOf("briefing").max } : {});
  const back = async () => { putAway.set(Math.max(putAway(), ...briefings().filter((b) => b.slot === "range").map((b) => b.id))); await refresh(); };
  const together = () => new Set(briefings().map(timeOf)).size === 1;
  return (
    <Sheet desk="briefing" width={700} tools={<><Days busy={work.busy()} onWrite={(p) => void write(p)} /><If when={briefings().length && hasAi()}><IconButton id="rewrite" icon={refreshIcon} label={t("rewrite")} disabled={work.busy()} onPress={again} /></If></>}>
      <If when={work.busy()}><Text class="pb-4 text-[13px] text-muted-foreground">{t("writing")}</Text></If>
      <If when={work.error()}><View selectable class="pb-4"><Text class="text-[13px] text-warning">{work.error()}</Text></View></If>
      <If
        when={briefings().length}
        else={
          <View class="items-start gap-3">
            <Text class="text-[22px] leading-[28px] font-bold text-foreground">{t("no_briefing")}</Text>
            <Text class="text-[13px] text-muted-foreground">{t("briefing_note")}</Text>
            <If when={settings().ai.hasKey} else={<Button id="connect-ai" primary label={t("need_ai")} onPress={() => openSettings("ai")} />}><Button id="write-now" primary label={t("write_now")} disabled={work.busy()} onPress={() => void write({})} /></If>
          </View>
        }
      >
        <View selectable testID="letter">
          <View class="flex-row items-center gap-4 pb-4">
            <If when={together()}><Text testID="letter-about" class="text-[13px] text-muted-foreground">{timeOf(briefings()[0])}</Text></If>
            <If when={chosen()}><Text role="button" testID="regular" class="text-[13px]" style={{ color: accent() }} onPress={() => attempt(back())}>{t("back_regular")}</Text></If>
          </View>
          <Each of={briefings()} key={(b) => b.account}>{(b, i) => <Paper briefing={b()} first={i() === 0} dated={!together()} />}</Each>
        </View>
      </If>
    </Sheet>
  );
}

// ---- to-dos

/** Until when: a date and an hour to read, and to press for another. A day without an hour lasts until its end. */
export function Due(props: { todo: Todo; inline?: boolean }) {
  const END = "23:59";
  const open = signal(false);
  const value = signal<string | null>(null);
  const kept = () => (props.todo.due ? `${props.todo.due.slice(0, 10)}T${props.todo.due.slice(11, 16) || END}` : null);
  const turn = (on: boolean) => {
    if (on) value.set(kept());
    else if (open() && value() !== kept()) keep(value());
    open.set(on);
  };
  const keep = (v: string | null) => {
    const due = v?.endsWith(`T${END}`) ? v.slice(0, 10) : v;
    todos.update((l) => l.map((x) => (x.id === props.todo.id ? { ...x, due } : x)));
    attempt(ask("setTodo", { id: props.todo.id, due }));
  };
  const words = () => (props.todo.due ? deadline(props.todo.due) : null);
  return (
    <DatePicker
      open={open()}
      onOpenChange={(e) => turn(e.open)}
      value={value()}
      onChange={(e) => value.set(e.value as string | null)}
      timePrecision="minute"
      defaultTime={END}
      align="end"
      offset={props.inline ? 12 : 4}
      accessibilityLabel={t("due")}
      {...CALENDAR}
      itemClass="group h-7 min-w-8 items-center justify-center rounded-full px-1.5 hover:bg-muted selected:bg-foreground disabled:opacity-40"
      timeClass="mt-2 flex-row items-center justify-between border-t border-border pt-2"
      timeLabel={<Text class="text-[12px] text-muted-foreground">{t("due_time")}</Text>}
      timeAccessibilityLabel={t("due_time")}
      timeFieldClass="flex-row rounded-md border border-border bg-field px-2 py-0.5"
      segmentClass="text-[13px] text-foreground tabular-nums focus:bg-control"
      separatorClass="text-[13px] text-foreground"
      footer={<View class="flex-row justify-end gap-2 pt-3"><If when={value()}><Button id="due-none" label={t("no_due")} onPress={() => { value.set(null); turn(false); }} /></If><Button id="due-ok" primary label={t("ok")} onPress={() => turn(false)} /></View>}
      trigger={
        <If when={props.inline} else={
          <View testID={`due-${props.todo.id}`} class="min-h-[20px] items-end rounded-md px-1.5 hover:bg-muted">
            <If when={words()} else={<Text class="text-[12px] leading-[20px] text-tertiary opacity-0 group-hover:opacity-100" classList={{ "opacity-100": open() }}>{t("set_due")}</Text>}>
              <Text class="text-[13px] leading-[20px] tabular-nums" classList={{ "text-foreground": !props.todo.done, "text-muted-foreground": props.todo.done }}>{words()!.at}</Text>
              <If when={!props.todo.done}><Text class="text-[12px] leading-[17px]" classList={{ "text-warning": words()!.near, "text-muted-foreground": !words()!.near }}>{words()!.left}</Text></If>
            </If>
          </View>
        }>
          <View testID={`due-${props.todo.id}`} class="flex-row flex-wrap items-center gap-x-2.5 rounded-md hover:bg-muted">
            <View class="flex-row items-center gap-1">
              <Image src={calendarIcon} class="tint-muted-foreground" style={{ width: 14, height: 14 }} />
              <Text class="shrink text-[12px] leading-[20px] text-muted-foreground tabular-nums">{words()?.at ?? t("set_due")}</Text>
            </View>
            <If when={words() && !props.todo.done}>
              <Text class="text-[12px] leading-[20px]" classList={{ "text-warning": words()!.near, "text-muted-foreground": !words()!.near }}>{words()!.left}</Text>
            </If>
          </View>
        </If>
      }
    />
  );
}

function Item(props: { todo: Todo }) {
  return (
    <View class="group -mx-3 flex-row items-start rounded-[10px] px-3 py-2.5" style={{ backgroundColor: glow(`todo-${props.todo.id}`) }}>
      <Tick id={`todo-${props.todo.id}`} on={props.todo.done} label={props.todo.text} onChange={(done) => { todos.update((l) => l.map((x) => (x.id === props.todo.id ? { ...x, done } : x))); attempt(ask("setTodo", { id: props.todo.id, done })); }} />
      <View class="flex-1 pl-3">
        <Text class="text-[14px] leading-[20px]" classList={{ "text-foreground": !props.todo.done, "text-muted-foreground line-through": props.todo.done }}>{props.todo.text}</Text>
        <If when={props.todo.from}><View role="button" testID={`todo-mail-${props.todo.id}`} class="flex-row items-center self-start" onPress={() => attempt(openFrom(`todo-${props.todo.id}`, props.todo.mail!))}><Dot account={props.todo.account ?? ""} /><Text class="text-[12px] leading-[17px] text-muted-foreground hover:underline">{props.todo.from}</Text></View></If>
        <If when={props.todo.at && !props.todo.done}><Text testID={`todo-at-${props.todo.id}`} class="text-[12px] leading-[17px] text-muted-foreground tabular-nums">{t("todo_planned", { at: span(props.todo.at!) })}</Text></If>
      </View>
      <If when={props.todo.due || !props.todo.done}><Due todo={props.todo} /></If>
      <View role="button" testID={`todo-remove-${props.todo.id}`} accessibilityLabel={t("delete")} onPress={() => attempt(ask("removeTodo", { id: props.todo.id }))} class="h-5 w-6 items-center justify-center opacity-0 group-hover:opacity-100">
        <Image src={closeIcon} class="tint-muted-foreground" style={{ width: 13, height: 13 }} />
      </View>
      <Rule />
    </View>
  );
}

/** An invitation that is in a calendar while no mail here brought it. */
function Asked(props: { one: Waiting }) {
  const w = () => props.one;
  return (
    <View testID={`waiting-${w().id}`} class="-mx-3 gap-1 px-3 py-2.5">
      <Text class="text-[14px] leading-[20px] text-foreground">{w().title || t("invite_untitled")}</Text>
      <Text class="text-[12px] leading-[17px] text-muted-foreground">{[span(w().when), w().where, w().organizer && t("invite_from", { who: w().organizer!.name })].filter(Boolean).join("  ·  ")}</Text>
      <If when={!w().series} else={
        <View class="flex-row flex-wrap items-baseline gap-x-2"><Text class="text-[12px] leading-[18px] text-muted-foreground">{t("answer_series", { a: ownerName(w().of) })}</Text><If when={w().web}><Text role="button" testID={`waiting-there-${w().id}`} class="text-[12px] leading-[18px]" style={{ color: accent() }} onPress={() => void openUrl(w().web!)}>{t("answer_there")}</Text></If></View>
      }><View class="pt-1"><Answers id={w().id} of={w().of} event={w().id} calendar={w().calendar} sight={w().sight} /></View></If>
      <Rule />
    </View>
  );
}

export function Todos() {
  const text = signal("");
  const add = () => { if (text().trim()) attempt(ask("addTodo", { text: text() })); text.set(""); };
  const open = () => todos().filter((x) => !x.done);
  const done = () => todos().filter((x) => x.done);
  return (
    <Sheet desk="todos">
      <Text class="pb-3 text-[22px] leading-[28px] font-bold text-foreground">{t(open().length || waiting().length ? "todos" : "no_todos")}</Text>
      <If when={waiting().length}>
        <Text testID="waiting" class="text-[13px] font-semibold text-muted-foreground">{t("waiting")}</Text>
        <Each of={waiting()} key={(w) => w.id}>{(w) => <Asked one={w()} />}</Each>
        <View class="h-4" />
      </If>
      <Each of={open()} key={(x) => x.id}>{(x) => <Item todo={x()} />}</Each>
      <View class="flex-row items-center py-2.5">
        <View class="size-[18px] rounded-[5px] border border-dashed border-tertiary" />
        <Input testID="new-todo" value={text()} placeholder={t("new_todo")} submitBehavior="submit" onChange={({ value }) => text.set(value)} onSubmit={add} class="flex-1 pl-3 text-[14px] text-foreground placeholder:text-tertiary" />
      </View>
      <If when={done().length}>
        <View role="button" testID="done-fold" accessibilityState={{ expanded: doneShown() }} onPress={() => showDone(!doneShown())} class="-ml-1 mt-5 h-[28px] flex-row items-center gap-1 self-start rounded-md pr-2 pl-1 hover:bg-muted">
          <Image src={chevronIcon} class="tint-muted-foreground" classList={{ "rotate-90": doneShown() }} style={{ width: 13, height: 13 }} />
          <Text class="text-[13px] font-semibold text-muted-foreground">{t("done_todos")}</Text>
          <Text class="pl-1 text-[12px] text-muted-foreground tabular-nums">{done().length}</Text>
        </View>
        <If when={doneShown()}><Each of={done()} key={(x) => x.id}>{(x) => <Item todo={x()} />}</Each></If>
      </If>
    </Sheet>
  );
}
