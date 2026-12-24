import { effect, mount, platform, Text, untracked, View } from "nsh";
import { ResizablePanel, ResizablePanelGroup } from "nsh/base";
import { Application, Menu, Tray, Window, type MenuItem } from "nsh/desktop";
import { t } from "nsh/i18n";
import { Agent } from "./components/Agent";
import { AddAccount, openSettings } from "./components/Settings";
import { CalendarPage } from "./components/Calendar";
import { answerCurrent, newMail } from "./components/Compose";
import { checkMail, MailList } from "./components/MailList";
import { Letter, Suggestions, Todos } from "./components/Pages";
import { Reader } from "./components/Reader";
import { lineState } from "./components/Server";
import { Sidebar } from "./components/Sidebar";
import { Button } from "./components/kit";
import { sample } from "./core";
import trayIcon from "./icons/tray.svg";
import { accent, accounts, act, agentOpen, cards, chooseCards, cutOff, go, installed, inView, isList, lookForUpdate, notice, opens, peek, place, ready, server, setWidth, showWindow, shown, stopped, update, useSample, widths } from "./state";

function menus() {
  effect(() => {
    const mac = platform.os === "macos";
    const line = { type: "separator" as const };
    const setup: MenuItem = { label: t("settings_menu"), shortcut: "mod+,", onSelect: () => openSettings() };
    const none = !inView(), newer = update().fresh?.version;
    const fresh: MenuItem[] = installed() ? [{ label: newer ? t("update_to", { v: newer }) : t("update_menu"), onSelect: () => { openSettings("general"); void lookForUpdate(); } }] : [];
    Menu.setApplicationMenu([
      mac
        ? { label: "mailo", submenu: [{ role: "about" }, ...fresh, line, setup, line, { role: "hide" }, { role: "hideOthers" }, { role: "showAll" }, line, { role: "quit" }] }
        : { label: "mailo", submenu: [setup, ...fresh, line, { role: "quit" }] },
      { label: t("edit"), submenu: [{ role: "undo" }, { role: "redo" }, line, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
      { label: t("view_menu"), submenu: [
        ...(["inbox", "triage", "briefing", "todos", "calendar"] as const).map((page, i) => ({ label: t(page), shortcut: `mod+${i + 1}`, onSelect: () => go({ page }) })), line,
        { label: t("agent"), shortcut: "mod+k", checked: agentOpen(), onSelect: () => agentOpen.set(!agentOpen()) }, line,
        { label: t("bigger"), shortcut: "mod+plus", disabled: cards() === 2, onSelect: () => chooseCards(cards() + 1) }, { label: t("smaller"), shortcut: "mod+minus", disabled: cards() === 0, onSelect: () => chooseCards(cards() - 1) }] },
      { label: t("mail_menu"), submenu: [
        { label: t("compose"), shortcut: "mod+n", onSelect: newMail }, { label: t("check_mail"), shortcut: "mod+shift+n", onSelect: checkMail }, line,
        { label: t("reply"), shortcut: "mod+r", disabled: none, onSelect: () => answerCurrent("reply") }, { label: t("reply_all"), shortcut: "mod+shift+r", disabled: none, onSelect: () => answerCurrent("all") }, { label: t("forward"), shortcut: "mod+shift+f", disabled: none, onSelect: () => answerCurrent("forward") }, line,
        { label: t("do_archive"), shortcut: "mod+shift+a", disabled: none, onSelect: () => act([inView()!], "archive") }] },
      { label: t("window_menu"), submenu: [{ role: "minimize" }, { role: "close" }] },
    ]);
  });
}

function Welcome() {
  return (
    <View class="flex-1 bg-background">
      <View desktop={{ windowDrag: true }} class="h-[52px]" />
      <View class="w-[540px] flex-1 justify-center self-center pb-[52px]">
        <Text class="pb-5 text-[26px] leading-[32px] font-bold text-foreground">{t("welcome")}</Text>
        <AddAccount />
        <Text role="button" testID="see-samples" class="self-start px-3.5 pt-6 text-[13px]" style={{ color: accent() }} onPress={() => void useSample(true)}>{t("see_samples")}</Text>
      </View>
    </View>
  );
}

/** Makes room for the assistant: the window grows as far as the screen goes, and shrinks again afterwards. */
let before: { x: number; width: number; grown: number } | null = null;
function makeRoom(open: boolean) {
  const w = Window.get("main"), s = w?.state();
  if (!w || !s || s.mode !== "normal") return;
  const { origin, size } = s.bounds;
  if (!open) {
    // Only if the user has not sized it since.
    if (before && Math.abs(before.grown - size.width) < 2) w.setBounds({ origin: { x: before.x }, size: { width: before.width }, animated: true });
    before = null;
    return;
  }
  const need = widths.sidebar() + (isList() ? widths.list() : 0) + 400 + widths.agent();
  const screen = s.display?.visibleBounds;
  if (size.width >= need || !screen) return;
  const width = Math.min(need, screen.size.width);
  if (width <= size.width) return;
  before = { x: origin.x, width: size.width, grown: width };
  w.setBounds({ origin: { x: Math.max(screen.origin.x, Math.min(origin.x, screen.origin.x + screen.size.width - width)) }, size: { width }, animated: true });
}

function Mailbox() {
  let was = false;
  effect(() => { const open = agentOpen(); if (open !== was) untracked(() => makeRoom(open)); was = open; });
  return (
    <ResizablePanelGroup axis="horizontal" class="flex-1" handleClass="bg-border group-active:bg-tertiary" handleAccessibilityLabel={t("resize_sidebar")}>
      <ResizablePanel fixed size={widths.sidebar()} minSize={150} maxSize={340} onResize={({ size }) => setWidth("sidebar", size)}><Sidebar /></ResizablePanel>
      <ResizablePanel fixed visible={isList()} size={widths.list()} minSize={250} maxSize={680} onResize={({ size }) => setWidth("list", size)}><MailList /></ResizablePanel>
      <ResizablePanel minSize={agentOpen() ? 300 : 380} class="bg-background">
        <If when={isList()}><Reader /></If>
        <If when={peek()}><Reader /></If>
        <View class="flex-1" style={{ display: isList() || peek() ? "none" : "flex" }}>
          <If when={place().page === "triage"}><Suggestions /></If>
          <If when={place().page === "briefing"}><Letter /></If>
          <If when={place().page === "todos"}><Todos /></If>
          <If when={place().page === "calendar"}><CalendarPage /></If>
        </View>
      </ResizablePanel>
      <ResizablePanel fixed visible={agentOpen()} size={widths.agent()} minSize={280} maxSize={640} onResize={({ size }) => setWidth("agent", size)}><If when={agentOpen()}><Agent /></If></ResizablePanel>
    </ResizablePanelGroup>
  );
}

function App() {
  menus();
  return (
    <View class="flex-1">
      <If when={ready() && (accounts().length || sample())} else={<If when={ready()} else={
        <View class="flex-1 items-center justify-center gap-3 bg-background" desktop={{ windowDrag: true }}>
          <If when={cutOff()}><Text testID="cut-off" class="text-[13px] text-muted-foreground">{lineState()}</Text><Button id="to-server" label={t("settings")} onPress={() => openSettings("server")} /></If>
        </View>
      }><Welcome /></If>}><Mailbox /></If>
      <If when={notice() || stopped() || (cutOff() && ready())}>
        <View testID="notice" class="absolute flex-row items-center gap-3 self-center rounded-full border border-border bg-popover px-4 shadow-lg" style={{ bottom: 22, height: 36, maxWidth: 640 }}>
          <Text class="shrink text-[13px] text-foreground" style={{ numberOfLines: 1 }}>{stopped() ? t("core_gone") : notice()?.text ?? lineState()}</Text>
          <If when={notice()?.undo}><Text role="button" testID="undo" class="text-[13px] font-medium" style={{ color: accent() }} onPress={() => notice()?.undo?.()}>{t("undo")}</Text></If>
          <If when={notice()?.more}><Text role="button" testID="notice-more" class="text-[13px] font-medium" style={{ color: accent() }} onPress={() => notice()?.more?.()}>{t("notice_more")}</Text></If>
        </View>
      </If>
    </View>
  );
}

// The Dock brings the window back; mail kept coming in without it.
Application.on("reopen", showWindow);
// Elsewhere there is no Dock: mailo stays as a small icon in the panel, and starting it again brings the window back too.
if (platform.os === "linux") {
  Application.setQuitMode("explicit");
  Application.on("secondInstance", showWindow);
  effect(() => Tray.set({
    icon: trayIcon, tooltip: "mailo", onClick: showWindow,
    menu: [{ label: t("open_mailo"), onSelect: showWindow }, { label: t("compose"), onSelect: newMail }, { type: "separator" }, { label: t("quit"), onSelect: () => Application.quit() }],
  }));
}
opens.settings = openSettings;

mount(() => (
  <Window id="main" open={shown()} onOpenChange={({ open }) => shown.set(open)} title="mailo" titleBar={{ style: "hidden", height: 52, controlsOffset: { x: 19, y: 19 } }} backdrop="sidebar" defaultSize={platform.os === "macos" ? { width: 1180, height: 760 } : { width: 1240, height: 800 }} minSize={{ width: 860, height: 520 }}>
    <App />
  </Window>
));
