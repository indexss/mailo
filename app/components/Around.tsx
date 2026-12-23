// The hours around an invitation as the calendar has them, what meets it, and the answer.
import { openUrl, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { ask } from "../core";
import { accent, attempt, clock, ownerName, type Answer, type Around } from "../state";
import { span } from "./Invitation";
import { Button } from "./kit";

const HOUR = 3_600_000, TALL = 24, ANSWERS: Answer[] = ["accepted", "tentative", "declined"];

/** To press on one of the three. The one that holds is tinted. */
export function Answers(props: { id: string; of: string; event: string; calendar?: string; sight?: string; now?: string }) {
  return (
    <View class="flex-row flex-wrap items-center gap-1.5">
      <Each of={ANSWERS} key={(a) => a}>
        {(a) => <Button id={`${a()}-${props.id}`} label={t(props.now === a() ? `did_${a()}` : `do_${a()}`)} tinted={props.now === a()} onPress={() => { if (props.now !== a()) attempt(ask("respond", { of: props.of, event: props.event, calendar: props.calendar, sight: props.sight, answer: a() })); }} />}
      </Each>
    </View>
  );
}

/** What meets it, as far as anybody can say. Never that the time is free: other calendars are not looked into. */
export function Meets(props: { of: Around }) {
  const d = () => props.of;
  const words = () => {
    const [first, ...rest] = d().clash;
    if (first) return t(first.minutes ? "clash" : "clash_day", { s: first.title || t("invite_untitled"), n: first.minutes }) + (rest.length ? t("clash_more", { n: rest.length }) : "");
    return d().sure ? t("clash_none", { a: ownerName(d().of) }) : t(d().at || !d().asking ? "clash_unsure" : "clash_wait", { a: ownerName(d().of) });
  };
  // Older than what is taken again on looking: the hour says how much it can be trusted.
  const old = () => d().at && Date.now() - d().at! > 15 * 60_000;
  return <Text testID="meets" class="text-[12px] leading-[18px]" classList={{ "text-warning": !!d().clash.length, "text-muted-foreground": !d().clash.length }}>{words()}{old() ? ` ${t("clash_at", { at: clock(new Date(d().at!)) })}` : ""}</Text>;
}

/** What the calendar says of the invitation itself: the answer, or why it cannot be given here. */
export function Answering(props: { of: Around }) {
  const d = () => props.of;
  return (
    <View class="gap-1.5 pt-1.5">
      <If when={d().event?.moved}><Text class="text-[12px] leading-[18px] text-warning">{t("answer_moved", { when: span({ start: d().start, end: d().end }) })}</Text></If>
      <If when={d().may && d().event}><Answers id="invitation" of={d().of} event={d().event!.id} calendar={d().event!.calendar} sight={d().event!.sight} now={d().event!.answer} /></If>
      <If when={!d().may && d().at && d().why}>
        <View class="flex-row flex-wrap items-baseline gap-x-2">
          <Text testID="answer-why" class="text-[12px] leading-[18px] text-muted-foreground">{t(`answer_${d().why!}`, { a: ownerName(d().of) })}</Text>
          <If when={d().event?.web && d().why === "series"}><Text role="button" testID="answer-there" class="text-[12px] leading-[18px]" style={{ color: accent() }} onPress={() => void openUrl(d().event!.web!)}>{t("answer_there")}</Text></If>
        </View>
      </If>
    </View>
  );
}

type Box = { title: string; start: number; end: number; self?: boolean; open: boolean; free: boolean; lane: number };
/** The hours from top to bottom, two side by side at most. */
export function Hours(props: { of: Around }) {
  const d = () => props.of;
  const hours = () => Array.from({ length: Math.round((d().to - d().from) / HOUR) }, (_, i) => d().from + i * HOUR);
  const tall = () => (hours().length > 8 ? 14 : TALL);
  const place = () => {
    const self: Box = { title: "", start: d().start, end: d().end, self: true, open: true, free: false, lane: 0 }, meets = (a: Box, b: Box) => a.start < b.end && b.start < a.end;
    const put: Box[] = d().whole ? [] : [self], more: Box[] = [];
    for (const b of d().blocks) {
      const box: Box = { title: b.title, start: b.start, end: b.end, open: b.answer === "open" || b.answer === "tentative", free: b.free, lane: 0 };
      const lane = [0, 1].find((l) => !put.some((p) => p.lane === l && meets(p, box)));
      if (lane === undefined) more.push(box); else put.push({ ...box, lane });
    }
    return { put: put.map((b) => ({ ...b, wide: !put.some((p) => p.lane !== b.lane && meets(p, b)) })), more: more.length };
  };
  const y = (at: number) => ((Math.min(Math.max(at, d().from), d().to) - d().from) / HOUR) * tall();
  return (
    <View testID="hours" class="gap-0.5" style={{ width: 208 }}>
      <Each of={d().all.slice(0, 2)}>{(a) => <Text class="pl-9 text-[11px] leading-[16px] text-muted-foreground" style={{ numberOfLines: 1 }}>{`${t("invite_all_day")}  ${a() || t("invite_untitled")}`}</Text>}</Each>
      <View style={{ height: hours().length * tall() + 1 }}>
        <Each of={hours()}>
          {(h, i) => (
            <View class="absolute right-0 left-0 flex-row" style={{ top: i() * tall(), height: tall() }}>
              <Text class="w-9 text-[10px] leading-[12px] text-tertiary tabular-nums">{tall() === TALL || i() % 2 === 0 ? clock(new Date(h())) : ""}</Text>
              <View class="h-px flex-1 bg-border" />
            </View>
          )}
        </Each>
        <View class="absolute top-0 right-0 bottom-0" style={{ left: 38 }}>
          <Each of={place().put}>
            {(b) => (
              <View
                testID={b().self ? "hours-self" : undefined}
                class="absolute overflow-hidden rounded-[4px] px-1.5"
                classList={{ "border border-dashed": b().open, "border-l-2": !b().open, "opacity-50": b().free }}
                style={{ top: y(b().start) + 1, height: Math.max(y(b().end) - y(b().start) - 1, 10), left: b().wide || !b().lane ? "0%" : "50%", width: b().wide ? "100%" : "49%", borderColor: accent(), backgroundColor: b().open ? undefined : `${accent().slice(0, 7)}24` }}
              >
                <Text class="text-[11px] leading-[14px] text-foreground" style={{ numberOfLines: 1 }}>{b().self ? t("hours_self") : b().title || t("invite_untitled")}</Text>
              </View>
            )}
          </Each>
        </View>
      </View>
      <If when={place().more}><Text class="pl-9 text-[11px] leading-[16px] text-muted-foreground">{t("hours_more", { n: place().more })}</Text></If>
    </View>
  );
}
