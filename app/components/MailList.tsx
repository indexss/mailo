import { effect, Image, keymap, List, Text, View, type ListRef, type PressEvent } from "nsh";
import { Input } from "nsh/base";
import { currentWindow } from "nsh/desktop";
import { t } from "nsh/i18n";
import { ask } from "../core";
import searchIcon from "../icons/search.svg";
import sparkle from "../icons/sparkle.svg";
import calendarIcon from "../icons/calendar.svg";
import starFill from "../icons/star-fill.svg";
import closeIcon from "../icons/close.svg";
import { accent, accounts, attempt, boxOf, cards, colorOf, current, drafts, folderName, gist, go, label, inView, isList, keysHeld, labels, labelsOf, mails, more, openMail, peek, pick, pickAll, picked, pickedDrafts, pickedMails, pinnedUnread, plain, place, query, reaching, hasAi, sayTo, search, subject, total, when, type Draft, type Mail } from "../state";
import { act } from "../state";
import { Avatar } from "./Avatar";
import { openDraft, removeDrafts } from "./Compose";
import { Chip } from "./kit";
import { popDraft, popMail } from "./menus";
import { dragged } from "./Sidebar";

const SIZES = [
  { avatar: 16, title: 12.5, text: 12, lines: 1, pad: 7, height: 68 },
  { avatar: 20, title: 13.5, text: 12.5, lines: 2, pad: 10, height: 100 },
  { avatar: 26, title: 15, text: 13.5, lines: 3, pad: 13, height: 136 },
];
const look = () => SIZES[cards()];

export const Pill = (props: { name: string; color: string; lit?: boolean }) => (
  <View class="h-[17px] flex-row items-center gap-1 rounded-full px-[7px]" style={{ backgroundColor: props.lit ? "rgba(255,255,255,0.22)" : `${props.color}26` }}>
    <View class="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: props.lit ? "#ffffff" : props.color }} />
    <Text class="text-[10.5px]" classList={{ "text-white": props.lit, "text-foreground": !props.lit }}>{props.name}</Text>
  </View>
);

const chosen = (id?: number) => (picked().size ? picked().has(id ?? 0) : current()?.id === id);
const press = (m: Mail, e: PressEvent) => { if (!pick(mails().map((x) => x.id), m.id, e.modifiers, current()?.id)) void openMail(m); };

function Row(props: { mail: Mail; focused: boolean; next?: number }) {
  const active = () => chosen(props.mail.id);
  // As the system's lists do: the accent color while the window is in use, gray while it is behind another.
  const lit = () => active() && props.focused;
  const strong = () => ({ "text-white": lit(), "text-foreground": !lit() });
  const quiet = () => ({ "text-white/80": lit(), "text-muted-foreground": !lit() });
  const name = () => (props.mail.folder === "sent" ? props.mail.to.map((a) => a.name).join(", ") : props.mail.from.name);
  const tags = () => labelsOf(props.mail);
  /** Only unread mail has a dot, in the color of the account it came to. */
  const dot = () => (lit() ? "#ffffff" : accounts().length > 1 ? colorOf(props.mail.account) : accent());
  return (
    <View class="px-2">
      <View
        role="button"
        testID={`mail-${props.mail.id}`}
        accessibilityState={{ selected: active() }}
        onPress={(e) => press(props.mail, e)}
        onContextMenu={(e) => popMail(picked().has(props.mail.id) ? pickedMails() : [props.mail], e.pagePosition, true)}
        dragValue={{ ids: picked().has(props.mail.id) ? [...picked()] : [props.mail.id] }}
        dragPreview={<View class="max-w-[260px] rounded-lg border border-border bg-popover px-2.5 py-1.5 shadow-md"><Text class="text-[12px] text-foreground" style={{ numberOfLines: 1 }}>{picked().has(props.mail.id) && picked().size > 1 ? t("n_mails", { n: picked().size }) : subject(props.mail)}</Text></View>}
        class="rounded-[10px] pr-3 pl-5"
        classList={{ "bg-black/10 dark:bg-white/12": active() && !lit() }}
        style={{ backgroundColor: lit() ? accent() : undefined, borderCurve: "continuous", paddingTop: look().pad, paddingBottom: look().pad }}
      >
        <If when={props.mail.unread}>
          <View testID={`dot-${props.mail.id}`} class="absolute h-2 w-2 rounded-full" accessibilityLabel={props.mail.account} style={{ left: 6, top: look().pad + look().avatar / 2 - 4, backgroundColor: dot() }} />
        </If>
        <View class="flex-row items-center gap-1.5">
          <Avatar of={props.mail.avatar} size={look().avatar} />
          <Text class="flex-1 pl-0.5 font-semibold" classList={strong()} style={{ numberOfLines: 1, fontSize: look().title }}>{name()}</Text>
          <If when={cards() === 0}><Each of={tags()}>{(l) => <View class="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: l().color }} />}</Each></If>
          <If when={props.mail.invites}><Image testID={`invites-${props.mail.id}`} src={calendarIcon} accessibilityLabel={t("invitation")} classList={{ "tint-white": lit(), "tint-muted-foreground": !lit() }} style={{ width: 12, height: 12 }} /></If>
          <If when={props.mail.starred}><Image src={starFill} style={{ width: 11, height: 11, tintColor: lit() ? "#ffffff" : "#ffb300" }} /></If>
          <If when={accounts().length > 1 && !place().account}><Text testID={`box-of-${props.mail.id}`} class="shrink text-[11.5px]" classList={quiet()} style={{ numberOfLines: 1, maxWidth: 110 }}>{boxOf(props.mail.account)}</Text></If>
          <Text class="shrink-0 pl-1 text-[11.5px]" classList={quiet()}>{when(props.mail.date)}</Text>
        </View>
        <Text class="pt-1" classList={strong()} style={{ fontSize: look().title - 0.5, lineHeight: look().title + 4.5 }}>{subject(props.mail)}</Text>
        <Text class="pt-px" classList={quiet()} style={{ numberOfLines: look().lines, fontSize: look().text, lineHeight: look().text + 4 }}>{gist(props.mail)}</Text>
        <If when={cards() > 0 && tags().length}>
          <View class="flex-row flex-wrap gap-1 pt-1.5"><Each of={tags()}>{(l) => <Pill name={l().name} color={l().color} lit={lit()} />}</Each></View>
        </If>
      </View>
      <View testID={`line-${props.mail.id}`} class="mr-3 ml-5 h-px" classList={{ "bg-border": !active() && props.next !== undefined && !chosen(props.next) }} />
    </View>
  );
}

function DraftRow(props: { draft: Draft; focused: boolean }) {
  const id = () => props.draft.id!;
  const active = () => picked().has(id()), lit = () => active() && props.focused;
  const strong = () => ({ "text-white": lit(), "text-foreground": !lit() });
  const quiet = () => ({ "text-white/80": lit(), "text-muted-foreground": !lit() });
  return (
    <View
      role="button" testID={`draft-${id()}`} accessibilityState={{ selected: active() }}
      onPress={(e) => { if (!pick(drafts().map((d) => d.id!), id(), e.modifiers)) openDraft(props.draft); }}
      onContextMenu={(e) => popDraft(active() ? pickedDrafts() : [props.draft], e.pagePosition)}
      class="mx-2 mb-px rounded-[10px] py-2.5 pr-3 pl-5" classList={{ "hover:bg-muted": !active(), "bg-black/10 dark:bg-white/12": active() && !lit() }}
      style={{ backgroundColor: lit() ? accent() : undefined, borderCurve: "continuous" }}
    >
      <View class="flex-row items-baseline gap-2">
        <Text class="flex-1 text-[13px] font-semibold" classList={strong()} style={{ numberOfLines: 1 }}>{props.draft.to.map((a) => a.name || a.email).join(", ") || t("no_recipient")}</Text>
        <Text class="text-[11px]" classList={quiet()}>{when(props.draft.updated!)}</Text>
      </View>
      <Text class="text-[13px]" classList={strong()} style={{ numberOfLines: 1 }}>{props.draft.subject || t("no_subject_short")}</Text>
      <Text class="text-[12px]" classList={quiet()} style={{ numberOfLines: 2 }}>{props.draft.text}</Text>
    </View>
  );
}

export function MailList() {
  const window = currentWindow();
  const focused = () => window.state()?.focused !== false;
  let list: ListRef | undefined;
  let field: { focus(): void } | undefined;
  const isDrafts = () => place().page === "drafts";
  const move = (by: number) => {
    if (isDrafts()) return;
    const at = mails().findIndex((m) => m.id === current()?.id);
    const next = Math.max(0, Math.min(mails().length - 1, at + by));
    if (!mails()[next] || next === at) return;
    picked.set(new Set());
    void openMail(mails()[next]);
    list?.scrollToIndex({ index: next, animated: false, viewPosition: 0.5 });
  };
  const here = (f: (m: Mail, all: Mail[]) => void) => () => { if (keysHeld()) return; const m = inView(); const all = isDrafts() && !peek() ? [] : picked().size && !peek() ? pickedMails() : m ? [m] : []; if (all.length) f(all[0], all); };
  const drop = () => { if (keysHeld()) return; const ds = isList() ? pickedDrafts() : []; if (ds.length) removeDrafts(ds); else here((_, all) => act(all, "trash"))(); };
  effect(() => keymap.bind({
    down: () => move(1), up: () => move(-1), j: () => move(1), k: () => move(-1),
    e: here((m, all) => act(all, m.folder === "archive" ? "inbox" : "archive")), backspace: drop, delete: drop,
    s: here((m, all) => act(all, m.starred ? "unstar" : "star")), u: here((m, all) => act(all, m.unread ? "read" : "unread")),
  }, { when: "notEditing", repeat: true }));
  effect(() => keymap.bind({ "mod+f": () => field?.focus() }));
  effect(() => (isList() ? keymap.bind({ "mod+a": pickAll }, { when: "notEditing" }) : undefined));
  effect(() => (isList() && picked().size ? keymap.bind({ escape: () => picked.set(new Set()) }, { when: "notEditing" }) : undefined));
  const title = () => {
    const { name, page, label, account } = place();
    return name ?? (label && page !== "inbox" ? labels().find((l) => l.id === label)?.name ?? "" : [account && boxOf(account), (!account || page !== "inbox") && folderName(page, account)].filter(Boolean).join("  "));
  };
  /** The parts of the inbox: the labels the user has put on top of it. */
  const parts = () => (place().page === "inbox" && !place().name ? labels().filter((l) => l.pinned) : []);
  const syncing = () => accounts().some((a) => a.status === "syncing");
  return (
    <View class="flex-1 bg-background">
      <View desktop={{ windowDrag: true }} class="h-[52px] flex-row items-center pr-3 pl-5">
        <View class="flex-1">
          <Text testID="list-title" class="text-[15px] leading-[18px] font-semibold text-foreground" style={{ numberOfLines: 1 }}>{title()}</Text>
          <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>{picked().size ? t("picked", { n: picked().size }) : query() ? t("found", { n: total() }) : syncing() ? t("syncing") : reaching() ? t("reaching") : t("count", { n: (isDrafts() ? drafts().length : total()).toLocaleString() })}</Text>
        </View>
      </View>
      <View class="mx-3 mb-2 h-[28px] flex-row items-center gap-1.5 rounded-full bg-muted px-2.5">
        <Image src={searchIcon} class="tint-muted-foreground" style={{ width: 14, height: 14 }} />
        <Input testID="search" ref={(r) => (field = r)} value={query()} placeholder={t("search")} autoCorrect={false} onChange={({ value }) => search(value)} class="flex-1 text-[13px] text-foreground placeholder:text-muted-foreground" />
        <If when={query()}><View role="button" testID="clear-search" accessibilityLabel={t("cancel")} onPress={() => search("")}><Image src={closeIcon} class="tint-muted-foreground" style={{ width: 13, height: 13 }} /></View></If>
      </View>
      <If when={parts().length}>
        <View class="mx-3 mb-2 flex-row flex-wrap items-center gap-1">
          <Chip id="part-all" label={t("all_boxes")} on={!place().label} onPress={() => go({ page: "inbox", account: place().account })} />
          <Each of={parts()} key={(l) => l.id}>{(l) => <Chip id={`part-${l().id}`} label={l().name} color={l().color} count={pinnedUnread()[l().id]} on={place().label === l().id} onPress={() => go({ page: "inbox", account: place().account, label: l().id })} canDrop={(v) => dragged(v).length > 0} onDrop={(v) => label(dragged(v), l(), true)} />}</Each>
        </View>
      </If>
      <If when={query().trim() && hasAi()}>
        <View role="button" testID="ask-agent" onPress={() => { const q = query().trim(); search(""); attempt(sayTo(q)); }} class="mx-3 mb-2 flex-row items-center gap-1.5 rounded-lg px-2.5 py-1.5 hover:bg-muted">
          <Image src={sparkle} style={{ width: 14, height: 14, tintColor: accent() }} />
          <Text class="flex-1 text-[12px]" style={{ numberOfLines: 1, color: accent() }}>{t("agent_ask", { q: query().trim() })}</Text>
        </View>
      </If>
      <Each of={accounts().filter((a, i, l) => a.status === "error" && l.findIndex((x) => x.error === a.error) === i)}>
        {(a) => (
          <View class="mx-3 mb-2 rounded-lg bg-muted px-3 py-2" selectable>
            <Text class="text-[12px] font-medium text-warning">{accounts().filter((x) => x.error === a().error).map((x) => x.email).join(", ")}</Text>
            <Text class="text-[12px] text-muted-foreground" style={{ numberOfLines: 3 }}>{plain(a().error ?? "")}</Text>
          </View>
        )}
      </Each>
      <If when={!isDrafts()} else={<List each={drafts()} estimatedItemSize={74} keyExtractor={(d) => String(d.id)} testID="draft-list" style={{ flex: 1 }} empty={<Empty />}>{(d) => <DraftRow draft={d()} focused={focused()} />}</List>}>
        <List each={mails()} estimatedItemSize={look().height} keyExtractor={(m) => String(m.id)} testID="mail-list" style={{ flex: 1 }} ref={(r) => (list = r)} onLoadMore={more} empty={<Empty />}>
          {(mail, i) => <Row mail={mail()} focused={focused()} next={mails()[i() + 1]?.id} />}
        </List>
      </If>
    </View>
  );
}
const Empty = () => <Text class="px-6 pt-16 text-center text-[13px] text-muted-foreground">{t("empty")}</Text>;
export const checkMail = () => attempt(ask("sync", {}));
