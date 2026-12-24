import { Image, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import calendarIcon from "../icons/calendar.svg";
import closeIcon from "../icons/close.svg";
import { ask } from "../core";
import { accent, attempt, explain, fill, notice, offers, say, shelves } from "../state";
import type { Offered } from "../core/types";
import { span } from "./Invitation";

/** On their way to a calendar, which can take a minute. */
const going = signal<string[]>([]);

/** The events a mail settles without inviting to them. Nothing goes into a calendar but by a press here. */
export function Settles(props: { mail: number }) {
  const width = signal(600);
  const narrow = () => width() < 480;
  const its = () => (offers()?.id === props.mail ? offers()!.list : []);
  /** Where new events go. */
  const into = () => { const may = shelves().list.filter((c) => c.may); return may.find((c) => c.into) ?? may[0]; };
  const drop = (e: Offered) => {
    const id = props.mail;
    offers.update((o) => (o?.id === id ? { id, list: o.list.filter((x) => x.key !== e.key) } : o));
    attempt(ask("letGo", { id, key: e.key }));
    say(t("settles_gone", { t: e.title }), () => { notice.set(null); attempt(ask("letGo", { id, key: e.key, back: true })); });
  };
  const add = async (e: Offered) => {
    const c = into(), id = props.mail;
    if (!c || going().includes(e.key)) return;
    going.update((l) => [...l, e.key]);
    try {
      await ask("createEvent", { of: c.of, calendar: c.id, title: e.title, when: e.when, where: e.where, people: [], from: { id, key: e.key } });
      offers.update((o) => (o?.id === id ? { id, list: o.list.map((x) => (x.key === e.key ? { ...x, there: true } : x)) } : o));
    } catch (x) { say(explain(x)); } finally { going.update((l) => l.filter((k) => k !== e.key)); }
  };
  return (
    <If when={its().length && into()}>
      <View testID="settles" onLayout={(e) => width.set(e.bounds.size.width)} class="gap-2 pt-3.5">
        <Each of={its()} key={(e) => e.key}>
          {(e, i) => (
            <View testID={`settles-${i()}`} class="group flex-row items-center gap-2.5 rounded-[10px] border border-border py-2 pr-2 pl-3" style={{ borderCurve: "continuous" }}>
              <Image src={calendarIcon} accessibilityLabel={t("calendar")} style={{ width: 16, height: 16, tintColor: accent() }} />
              <View class="flex-1" classList={{ "flex-row items-center gap-3": !narrow(), "items-start gap-1": narrow() }}>
                <View classList={{ "flex-1": !narrow(), "self-stretch": narrow() }}>
                  <Text testID={`settles-title-${i()}`} class="text-[13px] leading-[20px] font-medium text-foreground">{e().title}</Text>
                  <Text testID={`settles-when-${i()}`} class="text-[12px] leading-[18px] text-muted-foreground">{[span(e().when), e().where].filter(Boolean).join("  ·  ")}</Text>
                </View>
                <If when={!e().there && !going().includes(e().key)} else={<Text testID={`settles-there-${i()}`} class="shrink-0 text-[12px] leading-[20px] text-muted-foreground">{t(e().there ? "settles_there" : "settles_going")}</Text>}>
                  <View class="shrink-0 flex-row items-center gap-3">
                    <Text role="button" testID={`settles-edit-${i()}`} class="text-[12px] leading-[20px] text-muted-foreground hover:underline" onPress={() => fill(e(), props.mail)}>{t("settles_edit")}</Text>
                    <Text role="button" testID={`settles-add-${i()}`} class="text-[12px] leading-[20px] font-medium hover:underline" style={{ color: accent() }} onPress={() => void add(e())}>{t("calendar_add")}</Text>
                  </View>
                </If>
              </View>
              <If when={!e().there && !going().includes(e().key)}>
                <View role="button" testID={`settles-drop-${i()}`} accessibilityLabel={t("settles_drop")} onPress={() => drop(e())} class="size-5 items-center justify-center rounded-full opacity-0 group-hover:opacity-100 hover:bg-muted">
                  <Image src={closeIcon} class="tint-muted-foreground" style={{ width: 13, height: 13 }} />
                </View>
              </If>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}
