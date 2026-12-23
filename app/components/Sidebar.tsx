import { Image, platform, Scroll, Text, View, type ImageAsset, type JSX } from "nsh";
import { Menu, titleBar } from "nsh/desktop";
import { t } from "nsh/i18n";
import { ask, sample } from "../core";
import account from "../icons/account.svg";
import archive from "../icons/archive.svg";
import compose from "../icons/compose.svg";
import briefing from "../icons/briefing.svg";
import chevron from "../icons/chevron.svg";
import draftsIcon from "../icons/drafts.svg";
import folder from "../icons/folder.svg";
import bulb from "../icons/ideas.svg";
import inbox from "../icons/inbox.svg";
import plus from "../icons/plus.svg";
import sent from "../icons/sent.svg";
import spam from "../icons/spam.svg";
import star from "../icons/star.svg";
import todosIcon from "../icons/todos.svg";
import calendarIcon from "../icons/calendar.svg";
import trash from "../icons/trash.svg";
import { accent, act, agentOpen, boxName, accounts, attempt, drafts, go, ideas, label, labels, mails, pinnedUnread, place, processing, talk, todos, unfold, unfolded, unread, useSample, waiting, type Account, type Folder, type Mail, type Page } from "../state";
import { newMail } from "./Compose";
import { tip } from "./kit";
import { Mark } from "./Mark";
import { openColor, openLabel, openSettings } from "./Settings";
import { openSignatures } from "./Signature";

type Named = Exclude<Page, "all" | `/${string}`>;
const first: { page: Named; icon: ImageAsset }[] = [{ page: "inbox", icon: inbox }, { page: "triage", icon: bulb }, { page: "briefing", icon: briefing }, { page: "todos", icon: todosIcon }];
const top = () => [...first, { page: "calendar" as const, icon: calendarIcon }];
const folders: { page: Named; icon: ImageAsset }[] = [{ page: "starred", icon: star }, { page: "sent", icon: sent }, { page: "drafts", icon: draftsIcon }, { page: "archive", icon: archive }, { page: "spam", icon: spam }, { page: "trash", icon: trash }];
const count = (p: Page) => (p === "inbox" ? unread() : p === "triage" ? ideas().length : p === "todos" ? todos().filter((x) => !x.done).length + waiting().length : p === "drafts" ? drafts().length : 0);

/** The mails that are being dragged from the list. */
export const dragged = (value: unknown): Mail[] => { const { ids } = (value ?? {}) as { ids?: number[] }; return ids ? mails().filter((m) => ids.includes(m.id)) : []; };

/** `onMail`: what happens to mail let go over it; `takes`: which mail it takes. */
function Line(props: { id: string; label: string; count?: number; depth?: number; active: boolean; onPress: () => void; onMenu?: (at: { x: number; y: number }) => void; onMail?: (ms: Mail[]) => void; takes?: (m: Mail) => boolean; mark: JSX.Element; tail?: JSX.Element }) {
  return (
    <View
      role="button"
      testID={props.id}
      accessibilityState={{ selected: props.active }}
      onPress={() => props.onPress()}
      onContextMenu={(e) => props.onMenu?.(e.pagePosition)}
      canDrop={props.onMail ? (v) => { const ms = dragged(v); return ms.length > 0 && ms.every((m) => props.takes?.(m) ?? true); } : undefined}
      onDrop={props.onMail ? (e) => props.onMail!(dragged(e.value)) : undefined}
      class="h-[28px] flex-row items-center gap-2 rounded-lg px-2 data-drag-over:bg-black/15 dark:data-drag-over:bg-white/20"
      classList={{ "bg-black/10 dark:bg-white/12": props.active }}
      style={{ paddingLeft: 8 + (props.depth ?? 0) * 14 }}
    >
      <View class="w-[18px] items-center">{props.mark}</View>
      <Text class="flex-1 text-[13px] text-foreground" style={{ numberOfLines: 1 }}>{props.label}</Text>
      <If when={props.count}><Text class="text-[12px] text-muted-foreground tabular-nums">{props.count}</Text></If>
      {props.tail}
    </View>
  );
}
const Symbol = (props: { of: ImageAsset }) => <Image src={props.of} style={{ width: 18, height: 18, tintColor: accent() }} />;
const Heading = (props: { label: string }) => <Text class="pt-4 pb-1 pl-2 text-[11px] font-semibold text-muted-foreground">{props.label}</Text>;
function Add(props: { label: string; id: string; onPress: () => void }) {
  return (
    <View role="button" testID={props.id} onPress={() => props.onPress()} class="h-[28px] flex-row items-center gap-2 rounded-lg px-2 hover:bg-muted">
      <View class="w-[18px] items-center"><Image src={plus} class="tint-muted-foreground" style={{ width: 14, height: 14 }} /></View>
      <Text class="flex-1 text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>{props.label}</Text>
    </View>
  );
}

const FOLDERS: { page: Folder; icon: ImageAsset }[] = [{ page: "sent", icon: sent }, { page: "archive", icon: archive }, { page: "spam", icon: spam }, { page: "trash", icon: trash }];
const moving = (page: Page) => (["inbox", "archive", "spam", "trash"].includes(page) || page[0] === "/" ? (ms: Mail[]) => act(ms, page as "archive") : undefined);
/** One account: its inbox, and behind the arrow every folder it has on the server. */
function Box(props: { of: Account }) {
  const a = () => props.of;
  const open = () => unfolded().includes(a().email);
  const at = (page: Page) => place().account === a().email && place().page === page && !place().label;
  const turn = () => { const on = !open(); unfold(a().email, on); if (on) ask("folders", { account: a().email }).catch(() => {}); };
  const mine = (m: Mail) => m.account === a().email;
  return (
    <>
      <Line
        id={`account-${a().email}`}
        mark={<Image src={account} style={{ width: 18, height: 18, tintColor: a().color }} />}
        label={boxName(a())}
        active={place().account === a().email && (place().page === "inbox" || !open())}
        onPress={() => go({ page: "inbox", account: a().email })}
        onMail={(ms) => act(ms, "inbox")}
        takes={mine}
        onMenu={(p) => void Menu.popup([{ label: t("name_and_color"), onSelect: () => openColor(a().email) }, { label: t("signature_menu"), onSelect: () => openSignatures(a().email) }], p)}
        tail={
          <View role="button" testID={`unfold-${a().email}`} accessibilityLabel={t("folders")} accessibilityState={{ expanded: open() }} onPress={turn} class="-mr-1 h-6 w-6 items-center justify-center rounded-md hover:bg-black/8 dark:hover:bg-white/10">
            <Image src={chevron} class="tint-muted-foreground" classList={{ "rotate-90": open() }} style={{ width: 12, height: 12 }} />
          </View>
        }
      />
      <If when={open()}>
        <Each of={FOLDERS}>{(f) => <Line id={`folder-${a().email}-${f().page}`} depth={1} mark={<Image src={f().icon} class="tint-muted-foreground" style={{ width: 16, height: 16 }} />} label={t(f().page as "sent")} active={at(f().page)} onPress={() => go({ page: f().page, account: a().email })} onMail={moving(f().page)} takes={mine} />}</Each>
        <Each of={a().folders} key={(f) => f.id}>{(f) => <Line id={`folder-${a().email}-${f().id}`} depth={1 + Math.min(4, f().depth)} mark={<Image src={folder} class="tint-muted-foreground" style={{ width: 16, height: 16 }} />} label={f().name} active={at(f().id)} onPress={() => go({ page: f().id, account: a().email })} onMail={moving(f().id)} takes={mine} />}</Each>
      </If>
    </>
  );
}

// On the Mac it has no background of its own: the window's sidebar material shows through, and the window's buttons stand above it.
const mac = platform.os === "macos";
export function Sidebar() {
  // A part of the inbox is still the inbox.
  const plain = () => (!place().label || place().page === "inbox") && !place().account;
  return (
    <View class="flex-1" classList={{ "bg-sidebar": !mac }}>
      <If when={mac || titleBar().left}><View desktop={{ windowDrag: true }} style={{ height: titleBar().height || 52 }} /></If>
      <View desktop={{ windowDrag: !mac }} class="flex-row px-2.5" classList={{ "pb-2.5": mac || !!titleBar().left, "h-[52px] items-center": !mac && !titleBar().left }}>
      <View class="flex-1 flex-row gap-1.5">
      <View role="button" testID="compose" onPress={() => newMail()} class="h-[30px] flex-1 flex-row items-center justify-center gap-1.5 rounded-lg border border-black/10 bg-white/70 hover:bg-white active:opacity-70 dark:border-white/10 dark:bg-white/8 dark:hover:bg-white/14" style={{ borderCurve: "continuous" }}>
        <Image src={compose} class="tint-foreground" style={{ width: 16, height: 16 }} />
        <Text class="text-[13px] text-foreground">{t("compose")}</Text>
      </View>
      <View role="button" testID="open-agent" accessibilityLabel={t("agent")} accessibilityState={{ selected: agentOpen() }} tooltip={tip(`${t("agent")}  ${platform.os === "macos" ? "⌘K" : "Ctrl+K"}`)} onPress={() => agentOpen.set(!agentOpen())} class="h-[30px] w-[34px] items-center justify-center rounded-lg border border-black/10 bg-white/70 hover:bg-white active:opacity-70 dark:border-white/10 dark:bg-white/8 dark:hover:bg-white/14" style={{ borderCurve: "continuous" }}>
        <Mark size={17} busy={talk().busy} on={agentOpen()} />
      </View>
      </View>
      </View>
      <Scroll style={{ flex: 1 }}>
        <View class="px-2.5 pb-3">
          <Each of={top()}>{(p) => <Line id={`nav-${p().page}`} onMail={moving(p().page)} mark={<Symbol of={p().icon} />} label={t(p().page)} count={count(p().page)} active={plain() && place().page === p().page} onPress={() => go({ page: p().page })} />}</Each>
          <View class="h-3" />
          <Each of={folders}>{(p) => <Line id={`nav-${p().page}`} onMail={p().page === "starred" ? (ms) => act(ms, "star") : moving(p().page)} mark={<Symbol of={p().icon} />} label={t(p().page)} count={count(p().page)} active={plain() && place().page === p().page} onPress={() => go({ page: p().page })} />}</Each>
          <Heading label={t("labels")} />
          <Each of={labels()}>
            {(l) => (
              <Line
                id={`label-${l().id}`}
                mark={<View class="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: l().color }} />}
                label={l().name}
                count={l().pinned ? pinnedUnread()[l().id] : undefined}
                active={place().label === l().id && place().page !== "inbox"}
                onPress={() => go({ page: "all", label: l().id })}
                onMail={(ms) => label(ms, l(), true)}
                onMenu={(at) => void Menu.popup([
                  { label: t(l().pinned ? "unpin_label" : "pin_label"), onSelect: () => attempt(ask("saveLabel", { ...l(), pinned: !l().pinned })) },
                  { label: t("edit_label"), onSelect: () => openLabel(l()) },
                  { label: t("run_on_past"), onSelect: () => openLabel(l()) },
                  { label: t("delete"), onSelect: () => { if (place().label === l().id) go({ page: "inbox" }); attempt(ask("removeLabel", { id: l().id })); } },
                ], at)}
              />
            )}
          </Each>
          <Add id="add-label" label={t("new_label")} onPress={() => openLabel()} />
          <Heading label={t("accounts")} />
          <Each of={accounts()} key={(a) => a.email}>{(a) => <Box of={a()} />}</Each>
          <Add id="add-account" label={t("add_account")} onPress={() => (sample() ? void useSample(false) : openSettings("accounts"))} />
        </View>
      </Scroll>
      <If when={sample()}>
        <View class="gap-0.5 px-[18px] pb-3">
          <Text class="text-[11px] text-muted-foreground">{t("sample_mode")}</Text>
          <Text role="button" testID="use-mine" class="text-[12px]" style={{ color: accent() }} onPress={() => void useSample(false)}>{t("use_mine")}</Text>
        </View>
      </If>
      <If when={processing()}><Text class="px-[18px] pb-3 text-[11px] text-muted-foreground">{t("reading", { n: processing() })}</Text></If>
    </View>
  );
}
