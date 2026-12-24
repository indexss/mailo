// The calendars there are: to show or hide, to color and name, to add, and to make anew in an account.
import { cleanup, effect, Image, openUrl, signal, Text, untracked, View } from "nsh";
import { Menu } from "nsh/desktop";
import { t } from "nsh/i18n";
import backIcon from "../icons/back.svg";
import check from "../icons/check.svg";
import plusIcon from "../icons/plus.svg";
import { allowCalendar, ask, cancelSignIn, signingIn } from "../core";
import { CALENDAR_ASKS } from "../core/types";
import { accent, attempt, calendar, chinese, clock, date, explain, plain, say, shelves, weekday, type Dated, type Near, type OneCalendar } from "../state";
import { Reminders } from "./Reminders";
import { Colors, freeColor } from "./Colors";
import { Button, Choice, Field, task, Tick } from "./kit";

type Panel = { at: "list" } | { at: "add" } | { at: "new"; of: string } | { at: "one"; of: string; id: string };
/** What stands beside the hours instead of the next events. */
export const panel = signal<Panel | null>(null);
const LINK = "self-start text-[12px] leading-[18px]";

const set = (c: OneCalendar, to: { name?: string; color?: string; hidden?: boolean; into?: boolean }) => {
  shelves.update((s) => ({ ...s, list: s.list.map((x) => (x.of === c.of && x.id === c.id ? { ...x, ...to, name: to.name || x.name } : to.into ? { ...x, into: false } : x)) }));
  attempt(ask("setCalendar", { of: c.of, id: c.id, ...to }));
};
const pop = (c: OneCalendar, at: { x: number; y: number }) => void Menu.popup([
  { label: t(c.hidden ? "shelf_show" : "shelf_hide"), onSelect: () => set(c, { hidden: !c.hidden }) },
  { label: t("shelf_only"), onSelect: () => { for (const x of shelves().list) if (x.hidden !== (x !== c)) set(x, { hidden: x !== c }); } },
  { type: "separator" },
  c.may && { label: t("shelf_into"), checked: c.into, onSelect: () => set(c, { into: true }) },
  { label: t("shelf_edit"), onSelect: () => panel.set({ at: "one", of: c.of, id: c.id }) },
], at);

/** All calendars, by the account they belong to. */
export function ShelfList() {
  const groups = () => {
    const s = shelves();
    const homes = s.homes.map((h) => ({ of: h.of, title: h.whose, home: h, list: s.list.filter((c) => c.of === h.of) })), web = s.list.filter((c) => c.kind === "web");
    return [...homes, ...(web.length ? [{ of: "web", title: t("shelf_published"), home: null, list: web }] : [])];
  };
  return (
    <View testID="shelves" class="gap-0.5 pt-3">
      <Each of={groups()} key={(g) => g.of}>
        {(g) => (
          <View class="pb-1.5">
            <View class="flex-row items-center pr-3 pl-4">
              <Text class="flex-1 text-[11.5px] leading-[20px] font-medium text-muted-foreground" style={{ numberOfLines: 1 }}>{g().title}</Text>
              <If when={g().home}>
                <View role="button" testID={`shelf-new-${g().of}`} accessibilityLabel={t("shelf_new")} onPress={() => panel.set({ at: "new", of: g().of })} class="size-5 items-center justify-center rounded-md hover:bg-muted"><Image src={plusIcon} class="tint-muted-foreground" style={{ width: 13, height: 13 }} /></View>
              </If>
            </View>
            <Each of={g().list} key={(c) => c.id}>
              {(c) => (
                <View class="mx-2 min-h-[24px] flex-row items-center gap-2 rounded-md px-2 hover:bg-muted" onContextMenu={(e) => pop(c(), e.pagePosition)}>
                  <View role="checkbox" testID={`shelf-${c().id}`} accessibilityLabel={c().name} accessibilityState={{ checked: !c().hidden }} onPress={() => set(c(), { hidden: !c().hidden })} class="size-[14px] items-center justify-center rounded-[4px] border" style={{ borderColor: c().color, backgroundColor: c().hidden ? undefined : c().color }}>
                    <If when={!c().hidden}><Image src={check} style={{ width: 11, height: 11, tintColor: "#ffffff" }} /></If>
                  </View>
                  <View role="button" testID={`shelf-open-${c().id}`} onPress={() => panel.set({ at: "one", of: c().of, id: c().id })} class="flex-1 py-[3px]">
                    <Text class="text-[13px] leading-[18px]" classList={{ "text-foreground": !c().hidden, "text-muted-foreground": c().hidden }} style={{ numberOfLines: 1 }}>{c().name}</Text>
                    <If when={c().error}><Text class="text-[11px] leading-[15px] text-warning">{t("shelf_error")}</Text></If>
                  </View>
                </View>
              )}
            </Each>
          </View>
        )}
      </Each>
      <If when={!groups().length}><Text class="px-4 pb-1 text-[12px] leading-[18px] text-muted-foreground">{t("shelf_none")}</Text></If>
      <Text role="button" testID="shelf-add" class={`${LINK} px-4`} style={{ color: accent() }} onPress={() => panel.set({ at: "add" })}>{t("shelf_add")}</Text>
    </View>
  );
}

const Head = (props: { title: string }) => (
  <>
    <View role="button" testID="shelf-back" accessibilityLabel={t("calendar_back")} onPress={() => panel.set(null)} class="mx-2.5 flex-row items-center gap-1 self-start rounded-md px-1.5 py-0.5 hover:bg-muted">
      <Image src={backIcon} class="tint-muted-foreground" style={{ width: 12, height: 12 }} />
      <Text class="text-[12px] leading-[18px] text-muted-foreground">{t("calendar_back")}</Text>
    </View>
    <Text class="px-4 text-[15px] leading-[21px] font-semibold text-foreground">{props.title}</Text>
  </>
);
const Said = (props: { children: string | null }) => <If when={props.children}><Text testID="shelf-wrong" class="px-4 text-[12px] leading-[18px] text-warning">{props.children!}</Text></If>;
const Hint = (props: { children: string }) => <Text class="px-4 text-[12px] leading-[17px] text-muted-foreground">{props.children}</Text>;

/** The mailbox whose calendars wait for a yes on Microsoft's page. Kept here, for the browser takes longer than a panel stays open. */
const asking = signal<string | null>(null);
async function allow(email: string) {
  asking.set(email);
  try { return await allowCalendar(email, chinese() ? "zh" : "en"); } finally { asking.set(null); }
}
const waiting = (email: string) => asking() === email && signingIn();
const Waiting = () => (
  <View class="flex-row justify-end gap-2 px-4">
    <Button id="shelf-cancel" label={t("cancel")} onPress={cancelSignIn} />
    <Button id="shelf-waiting" label={t("waiting_browser")} disabled onPress={() => {}} />
  </View>
);
/** Whether the panel is still open: what ends after it is said in the window, and closes nothing else. */
const staying = () => { let here = true; cleanup(() => { here = false; }); return () => here; };

/** A mailbox that is here in one press, an address somebody publishes, or another account. */
function Add() {
  const work = task(), way = signal<"box" | "web" | "other">(untracked(() => (shelves().offers.length ? "box" : "web")));
  const url = signal(""), name = signal(""), user = signal(""), password = signal(""), server = signal(""), here = staying();
  const run = (adding: () => Promise<{ names: string[] }>) => void work.run(async () => {
    try { const { names } = await adding(); say(t("shelf_added", { n: names.join(t("list_comma")) })); if (here()) panel.set(null); }
    catch (e) { if (!here()) say(explain(e)); throw e; }
  }, explain);
  const add = (p: Parameters<typeof ask<"addCalendar">>[1]) => run(() => ask("addCalendar", p));
  // Microsoft may have allowed the mail only. The browser opens then, but not on somebody who has gone on to something else.
  const box = (email: string) => run(() => ask("addCalendar", { email }).catch((e) => { if (e.message !== CALENDAR_ASKS || !here()) throw e; return allow(email); }));
  const other = () => add({ user: user().trim(), password: password(), server: server().trim() || undefined });
  return (
    <View testID="shelf-adding" class="gap-2.5">
      <Head title={t("shelf_add_title")} />
      <View class="flex-row px-4"><Choice id="shelf-way" value={way()} options={[...(shelves().offers.length ? [{ value: "box" as const, label: t("shelf_way_box") }] : []), { value: "web" as const, label: t("shelf_way_web") }, { value: "other" as const, label: t("shelf_way_other") }]} onChange={(w) => { way.set(w); work.error.set(null); }} /></View>
      <If when={way() === "box"}>
        <Hint>{t("shelf_box_hint")}</Hint>
        <If when={shelves().offers.some((o) => o.microsoft)}><Hint>{t("shelf_box_microsoft")}</Hint></If>
        <Each of={shelves().offers} key={(o) => o.email}>
          {(o) => (
            <View class="gap-2">
              <View class="flex-row items-center gap-2 px-4">
                <Text class="flex-1 text-[13px] leading-[18px] text-foreground" style={{ numberOfLines: 1 }}>{o().email}</Text>
                <If when={!waiting(o().email)}><Button id={`shelf-box-${o().email}`} label={t("shelf_do_add")} disabled={work.busy() || !!asking()} onPress={() => box(o().email)} /></If>
              </View>
              <If when={waiting(o().email)}><Waiting /></If>
            </View>
          )}
        </Each>
      </If>
      <If when={way() === "web"}>
        <View class="flex-row px-4"><Field id="shelf-url" focus value={url()} onChange={url.set} hint="webcal://" most={2000} onSubmit={() => add({ url: url(), name: name() })} /></View>
        <View class="flex-row px-4"><Field id="shelf-url-name" value={name()} onChange={name.set} hint={t("shelf_name_own")} most={100} /></View>
        <View class="flex-row px-4"><Button id="shelf-subscribe" primary label={t("shelf_subscribe")} disabled={work.busy() || !url().trim()} onPress={() => add({ url: url(), name: name() })} /></View>
        <Hint>{t("shelf_web_hint")}</Hint>
      </If>
      <If when={way() === "other"}>
        <View class="flex-row px-4"><Field id="shelf-user" focus value={user()} onChange={user.set} hint={t("shelf_user")} most={200} /></View>
        <View class="flex-row px-4"><Field id="shelf-password" secret value={password()} onChange={password.set} hint={t("shelf_password")} onSubmit={other} /></View>
        <View class="flex-row px-4"><Field id="shelf-server" value={server()} onChange={server.set} hint={t("shelf_server")} most={500} /></View>
        <View class="flex-row px-4"><Button id="shelf-login" primary label={t("shelf_do_add")} disabled={work.busy() || !user().trim() || !password()} onPress={other} /></View>
        <Hint>{t("shelf_other_hint")}</Hint>
      </If>
      <If when={(work.busy() || asking()) && !(asking() && signingIn())}><Hint>{t("shelf_reading")}</Hint></If>
      <Said>{work.error()}</Said>
    </View>
  );
}

/** A new calendar in an account. */
function New(props: { of: string }) {
  const work = task(), name = signal(""), color = signal(untracked(() => freeColor(shelves().list.map((c) => c.color))));
  const home = () => shelves().homes.find((h) => h.of === props.of);
  const make = () => void work.run(async () => { if (!name().trim()) return; await ask("makeCalendar", { of: props.of, name: name(), color: color() }); panel.set(null); }, explain);
  return (
    <View testID="shelf-making" class="gap-2.5">
      <Head title={t("shelf_new")} />
      <Hint>{t("shelf_new_in", { a: home()?.whose ?? "" })}</Hint>
      <If when={!home()?.page} else={<>
        <Hint>{t("shelf_new_page")}</Hint>
        <View class="flex-row px-4"><Button id="shelf-page" primary label={t("shelf_open_page")} onPress={() => { void openUrl(home()!.page!); panel.set(null); }} /></View>
      </>}>
        <View class="flex-row px-4"><Field id="shelf-new-name" focus value={name()} onChange={name.set} hint={t("shelf_name")} most={100} onSubmit={make} /></View>
        <View class="px-4"><Colors value={color()} onPick={color.set} /></View>
        <View class="flex-row px-4"><Button id="shelf-make" primary label={t("shelf_make")} disabled={work.busy() || !name().trim()} onPress={make} /></View>
      </If>
      <Said>{work.error()}</Said>
    </View>
  );
}

/** When something is on in a calendar: the week that is shown often has nothing of it. A press goes there. */
function Soon(props: { of: OneCalendar; onOpen: (e: Dated) => void }) {
  const { of, id } = untracked(() => props.of), near = signal<Near | null>(null);
  let gone = false;
  cleanup(() => { gone = true; });
  // Asked again whenever the page heard of something new.
  effect(() => { calendar(); void ask("near", { of, id }).then((n) => { if (!gone) near.set(n); }, () => {}); });
  const at = (e: Dated) => {
    if ("day" in e.when) { const d = new Date(`${e.when.day}T00:00`); return `${date(d)} ${weekday(d)}  ${t("invite_all_day")}`; }
    const d = new Date(e.when.start);
    return `${date(d)} ${weekday(d)}  ${clock(d)}`;
  };
  return (
    <If when={near()}>
      <View testID="shelf-near">
        <Text class="px-4 pb-0.5 text-[12px] font-medium leading-[18px] text-foreground">{t(near()!.past ? "shelf_past" : "shelf_next")}</Text>
        <Each of={near()!.events} key={(e) => e.id}>
          {(e) => (
            <View role="button" testID={`near-${e().id}`} onPress={() => { if (props.of.hidden) set(props.of, { hidden: false }); props.onOpen(e()); }} class="mx-2 flex-row gap-2 rounded-lg px-2 py-1 hover:bg-muted">
              <View class="my-[3px] w-[3px] self-stretch rounded-full" style={{ backgroundColor: props.of.color, opacity: near()!.past ? 0.5 : 1 }} />
              <View class="flex-1">
                <Text class="text-[13px] leading-[18px] text-foreground" style={{ numberOfLines: 1 }}>{e().title || t("invite_untitled")}</Text>
                <Text class="text-[11.5px] leading-[16px] text-muted-foreground tabular-nums" style={{ numberOfLines: 1 }}>{at(e())}</Text>
              </View>
            </View>
          )}
        </Each>
        <If when={!near()!.events.length}><Hint>{t(props.of.at === null ? "calendar_wait" : "shelf_nothing")}</Hint></If>
      </View>
    </If>
  );
}

function One(props: { of: OneCalendar; onOpen: (e: Dated) => void }) {
  const c = () => props.of, { of, id, name: was } = untracked(c), name = signal(was), leaving = signal(false), work = task(), here = staying();
  const again = () => void work.run(async () => {
    try { await allow(c().whose); say(t("shelf_allowed")); if (here()) panel.set(null); }
    catch (e) { if (!here()) say(explain(e)); throw e; }
  }, explain);
  // Looked up again: when this closes, the calendar may be gone.
  const keep = () => { const now = shelves().list.find((x) => x.of === of && x.id === id), to = name().trim(); if (now && to !== now.name) set(now, { name: to }); };
  // A name counts when it is left, however that is.
  cleanup(() => untracked(keep));
  return (
    <View testID="shelf-one" class="gap-2.5">
      <Head title={c().name} />
      <Hint>{[c().whose, !c().may && t("shelf_read_only")].filter(Boolean).join("  ")}</Hint>
      <If when={c().error === CALENDAR_ASKS || asking() === c().whose} else={<Said>{c().error ? plain(c().error!) : null}</Said>}>
        <Said>{t("shelf_asks")}</Said>
        <If when={waiting(c().whose)} else={<View class="flex-row px-4"><Button id="shelf-allow" primary label={t("shelf_allow")} disabled={work.busy() || !!asking()} onPress={again} /></View>}><Waiting /></If>
        <If when={work.error()}><Hint>{work.error()!}</Hint></If>
      </If>
      <Soon of={c()} onOpen={props.onOpen} />
      <View class="flex-row px-4"><Field id="shelf-name" value={name()} onChange={name.set} hint={t("shelf_name_own")} most={100} onSubmit={keep} /></View>
      <View class="px-4"><Colors value={c().color} onPick={(color) => set(c(), { color })} /></View>
      <View class="flex-row items-center gap-2 px-4"><Tick id="shelf-shown" on={!c().hidden} label={t("shelf_shown")} onChange={(on) => set(c(), { hidden: !on })} /><Text class="text-[13px] text-foreground">{t("shelf_shown")}</Text></View>
      <If when={c().may}><View class="flex-row items-center gap-2 px-4"><Tick id="shelf-into" on={c().into} label={t("shelf_into")} onChange={(on) => on && set(c(), { into: true })} /><Text class="text-[13px] text-foreground">{t("shelf_into")}</Text></View></If>
      <View class="mx-4 border-t border-border"><Reminders id="shelf" shelf={c()} /></View>
      <If when={leaving()} else={<Text role="button" testID="shelf-remove" class={`${LINK} px-4 text-warning`} onPress={() => leaving.set(true)}>{t(c().kind === "web" ? "shelf_unsubscribe" : "shelf_remove")}</Text>}>
        <Hint>{t(c().kind === "web" ? "shelf_unsubscribe_sure" : "shelf_remove_sure", { a: c().whose, n: shelves().list.filter((x) => x.of === c().of).length })}</Hint>
        <View class="flex-row gap-2 px-4"><Button id="shelf-remove-no" label={t("cancel")} onPress={() => leaving.set(false)} /><Button id="shelf-remove-yes" danger label={t("shelf_remove_yes")} onPress={() => { name.set(c().name); attempt(ask("removeCalendar", { of: c().of })); panel.set(null); }} /></View>
      </If>
    </View>
  );
}

export function ShelfPanel(props: { of: Panel; onOpen: (e: Dated) => void }) {
  const as = <K extends Panel["at"]>(k: K) => (props.of.at === k ? (props.of as Extract<Panel, { at: K }>) : null);
  const one = () => { const p = as("one"); return p && shelves().list.find((c) => c.of === p.of && c.id === p.id); };
  return (
    <>
      <If when={as("list")}><Head title={t("shelves")} /><ShelfList /></If>
      <If when={as("add")}><Add /></If>
      <If when={as("new")}><New of={as("new")!.of} /></If>
      <If when={one()}><One of={one()!} onOpen={props.onOpen} /></If>
    </>
  );
}
