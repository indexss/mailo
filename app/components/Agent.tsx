import { effect, Image, Scroll, signal, Text, View, type ScrollRef } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { ask } from "../core";
import { span } from "./Invitation";
import type { Plan, PlanItem, TalkItem } from "../core/types";
import closeIcon from "../icons/close.svg";
import composeIcon from "../icons/compose.svg";
import stopIcon from "../icons/stop.svg";
import upIcon from "../icons/up.svg";
import { accent, accounts, agentOpen, attempt, boxOf, deadline, go, hasAi, ideas, isList, keepPast, openId, pastOf, picked, place, plain, reach, sayTo, talk, when } from "../state";
import { follow, ideaWords } from "./Ideas";
import { beside, Button, IconButton, later, Tick } from "./kit";
import { Rich } from "./Prose";
import { Mark } from "./Mark";
import { openSettings, PastPicker } from "./Settings";

type Kind<K extends TalkItem["kind"]> = Extract<TalkItem, { kind: K }>;
const Quiet = (props: { children: string; id?: string }) => <Text testID={props.id} class="text-[12px] leading-[17px] text-muted-foreground">{props.children}</Text>;
const Undo = (props: { item: number }) => <Text role="button" testID={`undo-${props.item}`} class="text-[12px] leading-[17px]" style={{ color: accent() }} onPress={() => attempt(ask("undo", { item: props.item }))}>{t("undo")}</Text>;

/** What was not taken back because the user has changed it since, and what the mail server refused. */
const undone = (i: { left?: number }) => (i.left ? t("was_undone_but", { n: i.left }) : t("was_undone"));
const lost = (i: { lost?: number }) => (i.lost ? t("was_lost", { n: i.lost }) : "");

/** A tool at work, in a few quiet words. */
function Did(props: { item: Kind<"did"> }) {
  const i = () => props.item;
  const about = () => (i().tool === "change_settings" ? (i().about ?? "").split(",").filter(Boolean).map((k) => t(`set_${k}` as "set_names")).join("、") : i().about ?? "");
  const many = () => (i().n === undefined || i().tool === "add_up" || i().tool === "remember" ? "" : t(/mail|show|tick/.test(i().tool) ? "n_mails" : "n_items", { n: i().n! }));
  return (
    <View class="flex-row items-start gap-2 py-[2px]" testID={`did-${i().id}`}>
      <Text class="shrink text-[12px] leading-[17px] text-muted-foreground" style={{ numberOfLines: 2 }}>{[t(i().at === "server" ? "did_at_server" : (`did_${i().tool}` as "did_find_mail")), about(), many(), i().state === "failed" ? t("did_failed") : i().state === "doing" ? "…" : i().undone ? undone(i()) : "", lost(i())].filter(Boolean).join("  ")}</Text>
      <If when={i().undo}><Undo item={i().id} /></If>
    </View>
  );
}

/** The boxes the user has unchecked or checked, kept while the panel is closed. */
const choices = signal<Record<number, ReadonlySet<number>>>({});
const FEW = 6;

function PlanCard(props: { item: Kind<"plan"> }) {
  const i = () => props.item;
  const plan = (): Plan => i().plan;
  const waiting = () => i().state === "waiting";
  const on = () => (waiting() && choices()[i().id]) || new Set(plan().items.filter((x) => x.picked).map((x) => x.id));
  const set = (s: ReadonlySet<number>) => choices.update((c) => ({ ...c, [i().id]: s }));
  const flip = (id: number, yes: boolean) => { const s = new Set(on()); if (yes) s.add(id); else s.delete(id); set(s); };
  const all = signal(false);
  const list = () => (all() ? plan().items : plan().items.slice(0, waiting() ? FEW : 0));
  const full = () => on().size === plan().items.length;
  const change = (x: PlanItem) => {
    const c = x.todo;
    if (!c) return "";
    if (x.id < 0) return [t("todo_new"), c.at && t("todo_planned", { at: span(c.at) }), c.due && deadline(c.due).at].filter(Boolean).join("  ");
    return [c.remove && t("todo_remove"), c.done === true && t("todo_done"), c.done === false && t("todo_reopen"), c.text && t("todo_text", { t: c.text }), c.at && t("todo_planned", { at: span(c.at) }), c.at === null && t("todo_unplan"), c.due !== undefined && (c.due ? t("todo_due", { d: deadline(c.due).at }) : t("no_due"))].filter(Boolean).join("  ");
  };
  const under = (x: PlanItem) => [x.from, accounts().length > 1 && x.account ? boxOf(x.account) : "", x.date ? when(x.date) : ""].filter(Boolean).join("  ");
  /** Rules and labels stand on their own; a list needs something checked. */
  const ready = () => on().size > 0 || !plan().items.length || plan().do === "rules";
  const outcome = () => (i().undone ? undone(i()) : i().state === "declined" ? t("was_declined") : i().state === "passed" ? t("was_passed") : plan().do === "archive" || plan().do === "trash" ? t(`was_${plan().do as "archive" | "trash"}`, { n: i().n ?? 0 }) : t(plan().do === "rules" ? "was_rules" : plan().do === "event" || plan().do === "invite" || plan().do === "event_edit" || plan().do === "event_delete" ? "was_event" : plan().do === "answer" ? "was_answer" : plan().do === "update" ? "was_update" : plan().do === "find_events" ? "was_find_events" : "was_done"));
  return (
    <View testID={`plan-${i().id}`} class="my-1.5 rounded-xl border border-border bg-background" style={{ borderCurve: "continuous" }}>
      <View class="flex-row items-center gap-2 px-3 pt-2.5 pb-1.5">
        <If when={plan().color}><View class="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: plan().color }} /></If>
        <Text class="flex-1 text-[13px] leading-[18px] font-semibold text-foreground">{plan().do === "find_events" ? t("plan_find_events", { n: plan().title }) : plan().title}</Text>
        <If when={waiting() && plan().items.length > 1}><Text role="button" testID={`all-${i().id}`} class="text-[12px]" style={{ color: accent() }} onPress={() => set(new Set(full() ? [] : plan().items.map((x) => x.id)))}>{t(full() ? "pick_none" : "pick_all")}</Text></If>
      </View>
      <If when={plan().when}><Text class="px-3 pb-1.5 text-[12.5px] leading-[18px] text-foreground">{span(plan().when!)}</Text></If>
      <If when={(plan().do === "event" || plan().do === "invite") && plan().name}><Text class="px-3 pb-1.5 text-[12px] leading-[17px] text-muted-foreground">{t("calendar_into", { a: plan().name! })}</Text></If>
      <If when={plan().guests}><Text class="px-3 pb-1.5 text-[12px] text-muted-foreground">{t("event_notice")}</Text></If>
      <If when={plan().lines.length}>
        <View class="gap-1 px-3 pb-2" selectable>
          <Each of={plan().lines}>
            {(l) => (
              <View class="flex-row gap-1.5 rounded-md px-1.5 py-1" style={{ backgroundColor: l().mark === "+" ? "rgba(52,199,89,0.14)" : l().mark === "-" ? "rgba(255,69,58,0.12)" : undefined }}>
                <If when={l().mark}><Text class="w-2.5 text-[12px] leading-[17px] text-muted-foreground">{l().mark === "-" ? "−" : "+"}</Text></If>
                <Text class="flex-1 text-[12px] leading-[17px]" classList={{ "text-foreground": l().mark !== "-", "text-muted-foreground line-through": l().mark === "-" }}>{l().text}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
      <Each of={list()} key={(x) => x.id}>
        {(x) => (
          <View class="mx-3 flex-row gap-2.5 border-t border-border py-2">
            <If when={waiting()}><Tick id={`choose-${x().id}`} on={on().has(x().id)} label={x().title} onChange={(yes) => flip(x().id, yes)} /></If>
            <View class="flex-1" role={x().mail ? "button" : undefined} testID={`item-${x().id}`} onPress={() => { if (x().mail) attempt(openId(x().mail!)); }}>
              <Text class="text-[13px] leading-[18px]" classList={{ "text-foreground": x().picked || waiting(), "text-muted-foreground": !x().picked && !waiting() }} style={{ numberOfLines: 2 }}>{x().title}</Text>
              <If when={x().note || change(x())}><Text class="text-[12px] leading-[17px] text-muted-foreground" style={{ numberOfLines: 3 }}>{[change(x()), x().note].filter(Boolean).join("  ")}</Text></If>
              <If when={under(x())}><Text class="text-[11px] leading-[16px] text-muted-foreground" style={{ numberOfLines: 1 }}>{under(x())}</Text></If>
            </View>
          </View>
        )}
      </Each>
      <If when={plan().items.length > (waiting() ? FEW : 0)}>
        <Text role="button" testID={`more-${i().id}`} class="mx-3 border-t border-border py-1.5 text-[12px]" style={{ color: accent() }} onPress={() => all.set(!all())}>{t(all() ? "show_less" : "show_all", { n: plan().items.length })}</Text>
      </If>
      <View class="mx-3 min-h-[40px] flex-row items-center gap-2 border-t border-border py-1.5">
        <If
          when={waiting()}
          else={<><Text class="text-[12px] text-muted-foreground" testID={`outcome-${i().id}`}>{[outcome(), lost(i())].filter(Boolean).join("  ")}</Text><View class="flex-1" /><If when={i().undo}><Undo item={i().id} /></If></>}
        >
          <View class="flex-1" />
          <Button id={`no-${i().id}`} label={t("no_thanks")} onPress={() => attempt(ask("decide", { item: i().id, ids: null }))} />
          <Button id={`yes-${i().id}`} primary label={plan().do === "answer" ? t(`do_${plan().name as "accepted"}`) : t(plan().do[0] === "/" ? "yes_move" : `yes_${plan().do as "archive"}`, { n: on().size, f: plan().name ?? "" })} disabled={!ready()} onPress={() => attempt(ask("decide", { item: i().id, ids: [...on()] }))} />
        </If>
      </View>
    </View>
  );
}

function Item(props: { item: TalkItem }) {
  const as = <K extends TalkItem["kind"]>(kind: K) => (props.item.kind === kind ? (props.item as Kind<K>) : null);
  return (
    <>
      <If when={as("user")}><View selectable class="mt-3 mb-2 max-w-[88%] self-end rounded-2xl bg-control px-3 py-1.5" style={{ borderCurve: "continuous" }}><Text class="text-[13px] leading-[19px] text-foreground">{as("user")!.text}</Text></View></If>
      <If when={as("agent")}><View testID={`said-${props.item.id}`} class="py-1"><Rich text={as("agent")!.text} /></View></If>
      <If when={as("did")}><Did item={as("did")!} /></If>
      <If when={as("plan")}><PlanCard item={as("plan")!} /></If>
      <If when={as("used")}>
        <View class="pt-1 pb-2">
          <Text class="text-[11px] leading-[16px] text-tertiary">{t("agent_used", { m: as("used")!.mails, k: ((as("used")!.tokens + as("used")!.cached) / 1000).toFixed(1) })}</Text>
          <If when={as("used")!.long}><Text class="text-[11px] leading-[16px] text-warning">{t("agent_long")}</Text></If>
        </View>
      </If>
      <If when={as("wrong")}><View selectable class="py-1"><Text testID="agent-wrong" class="text-[12px] leading-[17px] text-warning">{as("wrong")!.code ? t(`wrong_${as("wrong")!.code!}`) : plain(as("wrong")!.text)}</Text><If when={as("wrong")!.code === "busy"}><Text class="text-[11px] leading-[16px] text-tertiary">{as("wrong")!.text}</Text></If></View></If>
    </>
  );
}

/** Which mailboxes it may look into, and how many mails for one question. */
function Scope(props: { open: boolean; onPress: () => void }) {
  const past = () => pastOf("agent");
  const open = () => accounts().filter((a) => past()[a.email]);
  const box = () => (open().length === 1 ? boxOf(open()[0].email) : t("agent_boxes", { n: open().length }));
  return (
    <View class="px-1">
      <Text role="button" testID="agent-scope" accessibilityState={{ expanded: props.open }} class="self-start text-[11px] leading-[16px] text-muted-foreground hover:underline" onPress={props.onPress}>{open().length ? t("agent_scope", { box: box(), n: reach(past()) }) : t("agent_none")}</Text>
      <If when={props.open}><View class="-mt-2 pb-1"><PastPicker title={t("agent_scope_title")} value={past()} onChange={(p) => keepPast("agent", p)} /></View></If>
    </View>
  );
}

export function Agent() {
  let field: { focus(): void } | undefined;
  let scroll: ScrollRef | undefined;
  const text = signal("");
  const height = signal(18);
  const scope = signal(false);
  // Follows the words as they come, unless the user has scrolled up to read.
  let following = true;
  const send = () => {
    const words = text().trim();
    if (!words || talk().busy) return;
    text.set("");
    scope.set(false);
    following = true;
    attempt(sayTo(words));
  };
  later(() => { field?.focus(); scroll?.scrollTo({ y: 1e6, animated: false }); });
  effect(() => { talk(); const id = setTimeout(() => { if (following) scroll?.scrollTo({ y: 1e6, animated: false }); }, 30); return () => clearTimeout(id); });
  const items = () => talk().items.filter((i) => i.kind !== "note" && !(i.kind === "agent" && !i.text));
  const waits = () => { const l = items().at(-1); return talk().busy && !(l?.kind === "did" && l.state === "doing"); };
  return (
    <View class="flex-1 bg-background" testID="agent">
      <View desktop={{ windowDrag: true }} class="h-[52px] flex-row items-center gap-0.5 pr-2.5 pl-4" style={beside()}>
        <Text class="flex-1 text-[15px] font-semibold text-foreground">{t("agent")}</Text>
        <IconButton id="agent-new" icon={composeIcon} label={t("agent_new")} disabled={!items().length} onPress={() => { attempt(ask("newTalk", {}).then(() => { talk.set({ items: [], busy: false }); choices.set({}); field?.focus(); })); }} />
        <IconButton id="agent-close" icon={closeIcon} label={t("close")} onPress={() => agentOpen.set(false)} />
      </View>
      <Scroll ref={(r) => (scroll = r)} testID="agent-talk" style={{ flex: 1 }} onScroll={(e) => { following = e.offset.y + e.size.height > e.contentSize.height - 60; }}>
        <View class="px-4 pb-3">
          <If when={!items().length}>
            <If when={ideas().length}>
              <Text class="pb-1 text-[12px] font-semibold text-muted-foreground">{t("agent_noticed")}</Text>
              <Each of={ideas().slice(0, 3)} key={(i) => i.key}>{(i) => <View role="button" testID={`noticed-${i().key}`} class="-mx-2 rounded-lg px-2 py-1.5 hover:bg-muted" onPress={() => attempt(follow(i()))}><Text class="text-[13px] leading-[19px] text-foreground">{ideaWords(i())}</Text></View>}</Each>
              <If when={ideas().length > 3}><Text role="button" testID="noticed-all" class="pt-1 text-[12px]" style={{ color: accent() }} onPress={() => go({ page: "triage" })}>{t("show_all", { n: ideas().length })}</Text></If>
              <View class="h-5" />
            </If>
            <Quiet>{t("agent_empty")}</Quiet>
            <Text class="pt-5 pb-1 text-[12px] font-semibold text-muted-foreground">{t("agent_try")}</Text>
            <Each of={["agent_try_1", "agent_try_2", "agent_try_3"] as const}>
              {(k) => <View role="button" testID={k()} class="-mx-2 rounded-lg px-2 py-1.5 hover:bg-muted" onPress={() => { text.set(t(k())); field?.focus(); }}><Text class="text-[13px] leading-[19px] text-foreground">{t(k())}</Text></View>}
            </Each>
          </If>
          <Each of={items()} key={(i) => i.id}>{(i) => <Item item={i()} />}</Each>
          <If when={waits()}><View class="flex-row items-center gap-2 py-1"><Mark size={14} busy /><Quiet id="agent-thinking">{t("agent_thinking")}</Quiet></View></If>
        </View>
      </Scroll>
      <View class="gap-1.5 px-3 pt-1 pb-3">
        <If when={hasAi()} else={<View class="flex-row"><Button id="agent-ai" primary label={t("need_ai")} onPress={() => openSettings("ai")} /></View>}>
          <If when={isList() && place().page !== "drafts" && picked().size}><View testID="agent-picked" class="self-start rounded-full px-2 py-px" style={{ backgroundColor: `${accent().slice(0, 7)}22` }}><Text class="text-[11px] leading-[16px] text-foreground">{t("agent_here_picked", { n: picked().size })}</Text></View></If>
          <View class="flex-row items-end gap-1.5 rounded-xl border border-border bg-field py-1.5 pr-1.5 pl-3" style={{ borderCurve: "continuous" }}>
            <Input
              testID="agent-input"
              ref={(r) => (field = r)}
              multiline
              submitBehavior="submit"
              value={text()}
              placeholder={t("agent_hint")}
              onChange={({ value }) => text.set(value)}
              onSubmit={send}
              onContentSizeChange={({ size }) => height.set(Math.min(126, Math.max(18, size.height)))}
              class="my-[3px] flex-1 text-[13px] leading-[18px] text-foreground placeholder:text-tertiary"
              style={{ height: height() }}
            />
            <View
              role="button"
              testID={talk().busy ? "agent-stop" : "agent-send"}
              accessibilityLabel={t(talk().busy ? "agent_stop" : "agent_send")}
              onPress={() => (talk().busy ? attempt(ask("stopTalk", {})) : send())}
              class="h-6 w-6 items-center justify-center rounded-full active:opacity-70"
              style={{ backgroundColor: talk().busy || text().trim() ? accent() : "rgba(128,128,128,0.35)" }}
            >
              <Image src={talk().busy ? stopIcon : upIcon} style={{ width: 14, height: 14, tintColor: "#ffffff" }} />
            </View>
          </View>
          <Scope open={scope()} onPress={() => scope.set(!scope())} />
        </If>
      </View>
    </View>
  );
}
