import { Text, View } from "nsh";
import { t } from "nsh/i18n";
import { canSnooze, days, eventKey, later, minutes, ruleFor, shelfKey, startOf } from "../reminders";
import { accent, clock, reminders, setReminder, type Dated, type OneCalendar } from "../state";

type Kind = "timed" | "days";
const label = (kind: Kind, n: number) => n < 0 ? t("remind_off") : kind === "days" ? t(n ? "remind_before" : "remind_today") : n === 0 ? t("remind_start") : n === 60 ? t("remind_hour") : t("remind_min", { n });

/** Each row inherits independently until the person picks a time or switches it off. */
export function Reminders(props: { id: string; shelf?: OneCalendar; event?: Dated; now?: number }) {
  const shelf = () => props.event ? shelfKey(props.event.of, props.event.calendar) : props.shelf ? shelfKey(props.shelf.of, props.shelf.id) : undefined;
  const key = () => props.event ? eventKey(props.event) : shelf() ?? "all";
  const own = () => reminders()[key()] ?? {};
  const selected = (kind: Kind) => ruleFor(reminders(), shelf(), props.event && key())[kind];
  const pick = (kind: Kind, n?: number) => {
    const rule = { ...own() }, list = selected(kind);
    delete rule.later;
    if (n === undefined) delete rule[kind];
    else rule[kind] = n < 0 ? [] : list.includes(n) ? list.filter((x) => x !== n) : [...list, n].sort((a, b) => a - b);
    setReminder(key(), rule);
  };
  const kinds = (): Kind[] => props.event ? ["day" in props.event.when ? "days" : "timed"] : ["timed", "days"];
  const again = () => {
    const s = own().later;
    return s && props.event && s.start === startOf(props.event) && s.at > (props.now ?? Date.now()) ? s.at : null;
  };
  return (
    <View class="gap-2.5 py-2">
      <Each of={kinds()}>{(kind) => (
        <View class="gap-1.5">
          <View class="flex-row flex-wrap items-center gap-x-2">
            <Text class="flex-1 text-[12px] font-medium leading-[18px] text-foreground">{t(kind() === "days" ? "remind_days" : "remind_timed")}</Text>
            <If when={key() !== "all"}>
              <Text role="button" testID={`${props.id}-${kind()}-reset`} class="text-[12px] leading-[18px]" style={{ color: own()[kind()] ? accent() : undefined }} classList={{ "text-muted-foreground": !own()[kind()] }} onPress={() => { if (own()[kind()]) pick(kind()); }}>{t(own()[kind()] ? "remind_reset" : "remind_follow")}</Text>
            </If>
          </View>
          <View class="flex-row flex-wrap gap-1.5">
            <Each of={[-1, ...(kind() === "days" ? days : minutes)]}>{(n) => {
              const on = () => n() < 0 ? !selected(kind()).length : selected(kind()).includes(n());
              return <View role="checkbox" accessibilityLabel={label(kind(), n())} accessibilityState={{ checked: on() }} testID={`${props.id}-${kind()}-${n()}`} onPress={() => pick(kind(), n())} class="rounded-full px-2.5 py-1" classList={{ "bg-muted": !on() }} style={{ backgroundColor: on() ? accent() : undefined }}>
                <Text class="text-[12px] leading-[16px]" classList={{ "text-white": on(), "text-foreground": !on() }}>{label(kind(), n())}</Text>
              </View>;
            }}</Each>
          </View>
        </View>
      )}</Each>
      <If when={props.event && (again() || canSnooze(props.event, props.now ?? Date.now()))}>
        <Text role="button" testID="remind-later" class="self-start text-[12px] leading-[18px]" style={{ color: accent() }} onPress={() => {
          const rule = { ...own() };
          if (again()) delete rule.later;
          else Object.assign(rule, later(props.event!, Date.now()));
          setReminder(key(), rule);
        }}>{again() ? t("remind_cancel", { at: clock(new Date(again()!)) }) : t("remind_later")}</Text>
      </If>
    </View>
  );
}
