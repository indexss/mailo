import { Image, Text, View } from "nsh";
import { t } from "nsh/i18n";
import tagIcon from "../icons/tag.svg";
import { accent, accounts, attempt, colorOf, dropIdea, glow, mailOf, openFrom, say, when, type Idea } from "../state";
import { Avatar } from "./Avatar";
import { answer, writeTo } from "./Compose";
import { Button } from "./kit";
import { openLabel } from "./Settings";

const name = (i: Idea) => i.who?.name || i.who?.email || "";
/** An idea in one sentence. */
export const ideaWords = (i: Idea) => (i.kind === "reply" ? t("idea_reply", { who: name(i), t: i.text }) : i.kind === "chase" ? t("idea_chase", { who: name(i), t: i.text }) : i.text);
const button = (i: Idea) => (i.kind === "reply" ? t("draft_reply") : i.kind === "chase" ? t("draft_chase") : i.kind === "write" ? t("draft_it") : t(i.kind === "label" && i.pinned ? "add_part" : "add_that_label"));

/** Does what an idea proposes, as far as mailo may: it writes a draft or fills in a label, and the user goes on from there. */
export async function follow(i: Idea) {
  if (i.kind === "label") return openLabel({ name: i.name, rule: i.rule, pinned: !!i.pinned });
  if (i.kind === "write") return writeTo(i.to, i.intent, i.account, () => dropIdea(i.key));
  const m = await mailOf(i.mails[0]);
  if (!m) return say(t("mail_gone"));
  await answer(m, "reply", i.kind === "chase" ? t("chase_wish") : "");
}

export function IdeaRow(props: { idea: Idea }) {
  const i = () => props.idea;
  const key = () => `idea-${i().key}`;
  const title = () => { const x = i(); return x.kind === "chase" ? t("idea_chase", { who: name(x), t: x.text }) : x.text; };
  const under = () => { const x = i(); return x.kind === "label" ? x.rule : [name(x), x.date ? when(x.date) : ""].filter(Boolean).join("  "); };
  return (
    <View class="-mx-3 flex-row items-center gap-3 rounded-[10px] px-3 py-3" testID={key()} style={{ backgroundColor: glow(key()) }}>
      <If when={i().avatar} else={<View class="h-9 w-9 items-center justify-center rounded-full" style={{ backgroundColor: `${accent().slice(0, 7)}1c` }}><Image src={tagIcon} style={{ width: 18, height: 18, tintColor: accent() }} /></View>}><Avatar of={i().avatar!} size={36} /></If>
      <View class="flex-1" role={i().mails.length ? "button" : undefined} testID={`open-${key()}`} onPress={() => { if (i().mails.length) attempt(openFrom(key(), i().mails[0])); }}>
        <Text class="text-[14px] leading-[20px] font-medium text-foreground">{title()}</Text>
        <View class="flex-row items-center">
          <If when={accounts().length > 1 && i().account}><View class="mr-1.5 h-[7px] w-[7px] rounded-full" accessibilityLabel={i().account} style={{ backgroundColor: colorOf(i().account!) }} /></If>
          <Text class="flex-1 text-[12px] leading-[17px] text-muted-foreground" style={{ numberOfLines: 2 }}>{under()}</Text>
        </View>
      </View>
      <Button id={`drop-${key()}`} label={t(i().kind === "reply" ? "no_reply" : "no_thanks")} onPress={() => dropIdea(i().key)} />
      <Button id={`do-${key()}`} tinted label={button(i())} onPress={() => attempt(follow(i()))} />
      <View class="absolute h-px bg-border" style={{ left: 12, right: 12, bottom: 0 }} />
    </View>
  );
}
