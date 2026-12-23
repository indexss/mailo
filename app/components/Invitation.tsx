import { Image, openUrl, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import calendarIcon from "../icons/calendar.svg";
import { accent, clock, date, weekday, type Around, type Body } from "../state";
import { Answering, Hours, Meets } from "./Around";

type Invite = NonNullable<Body["invite"]>;
const on = (d: Date) => `${date(d)} ${weekday(d)}`;
const noon = (date: string) => new Date(`${date}T12:00:00`);
/** When it is, on the clock of this computer; a whole day is the same day everywhere. */
export function span(w: Invite["when"]): string {
  if ("says" in w) return w.says;
  if ("day" in w) {
    const last = noon(w.until);
    last.setDate(last.getDate() - 1);
    return last > noon(w.day) ? `${on(noon(w.day))} – ${on(last)}` : `${on(noon(w.day))}  ${t("invite_all_day")}`;
  }
  const a = new Date(w.start), b = new Date(w.end);
  return `${on(a)}  ${clock(a)}${b <= a ? "" : ` – ${a.toDateString() === b.toDateString() ? "" : `${on(b)} `}${clock(b)}`}`;
}

/** What a mail invites to, above its summary: as the sender wrote it. What a calendar says of that time stands apart, `around`. */
export function Invitation(props: { of: Invite; around?: Around | null }) {
  const width = signal(600);
  const i = () => props.of;
  const who = () => [
    i().organizer && t("invite_from", { who: i().organizer!.name }),
    i().me && t("invite_me", { a: i().me! }),
    i().invited.length > 2 && t("invite_n", { n: i().invited.length }),
  ].filter(Boolean).join(" · ");
  const how = () => [i().repeats && t(`repeats_${i().repeats!}`), i().only && t("invite_only")].filter(Boolean).join(" · ");
  const gone = () => i().off || i().past === "off";
  return (
    <View testID="invitation" onLayout={(e) => width.set(e.bounds.size.width)} class="mt-3.5 flex-row gap-2.5 rounded-[10px] border border-border px-3 py-2.5" style={{ borderCurve: "continuous" }}>
      <Image src={calendarIcon} accessibilityLabel={t("invitation")} style={{ width: 16, height: 16, marginTop: 2, tintColor: accent() }} />
      <View class="flex-1 gap-0.5" style={{ maxWidth: props.around ? 520 : undefined }}>
        <View class="flex-row items-baseline gap-2">
          <Text class="shrink text-[13px] leading-[20px] font-semibold" classList={{ "text-foreground": !gone(), "text-muted-foreground line-through": gone() }}>{i().title || t("invite_untitled")}</Text>
          <If when={i().off}><Text testID="invitation-off" class="shrink-0 text-[12px] text-warning">{t("invite_off")}</Text></If>
        </View>
        <Text testID="invitation-when" class="text-[13px] leading-[20px]" classList={{ "text-foreground": !gone(), "text-muted-foreground": gone() }}>{[span(i().when), how()].filter(Boolean).join("  ·  ")}</Text>
        <If when={"says" in i().when}><Text class="text-[12px] leading-[18px] text-muted-foreground">{t("invite_clock")}</Text></If>
        <If when={i().where}><Text class="text-[13px] leading-[20px] text-foreground">{i().where}</Text></If>
        <If when={i().link && !gone()}><Text role="button" testID="invitation-join" class="self-start text-[13px] leading-[20px]" style={{ color: accent() }} onPress={() => void openUrl(i().link!)}>{t("invite_join")}</Text></If>
        <If when={who()}><Text testID="invitation-who" class="text-[12px] leading-[18px] text-muted-foreground">{who()}</Text></If>
        <If when={!i().off && i().past}><Text testID="invitation-past" class="text-[12px] leading-[18px] text-warning">{t(`invite_past_${i().past!}`)}</Text></If>
        <If when={props.around && !gone()}>
          <Meets of={props.around!} />
          <Answering of={props.around!} />
          <If when={width() < 460}><View class="pt-2"><Hours of={props.around!} /></View></If>
        </If>
      </View>
      <If when={props.around && !gone() && width() >= 460}><Hours of={props.around!} /></If>
    </View>
  );
}
