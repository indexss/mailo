import { effect, openUrl, Scroll, signal, Text, untracked, View } from "nsh";
import { currentWindow, Window } from "nsh/desktop";
import { t } from "nsh/i18n";
import { ask, cancelSignIn, signInMicrosoft } from "../core";
import { accent, accounts, allowed, attempt, boxName, cards, chinese, chooseNotifying, choosePictured, notifying, remindersOn, givenName, keepPast, nameBox, plainName, labels, pastOf, pictured, reach, chooseCards, chooseCompletion, chooseUiLanguage, completion, explain, keeps, settings, uiLanguage, type Desk, type Label, type Past, server as home } from "../state";
import { Reminders } from "./Reminders";
import { Colors, freeColor } from "./Colors";
import { Button, Card, Choice, Field, glass, Line, task } from "./kit";
import { ServerPage } from "./Server";
import { openSignatures } from "./Signature";
import { UpdateCard } from "./Update";

export type Tab = "general" | "accounts" | "ai" | "rules" | "memory" | "server";
const tab = signal<Tab>("general");
const languages = [{ value: "zh" as const, label: "中文" }, { value: "en" as const, label: "English" }];
const Note = (props: { children: string }) => <Text class="px-3.5 pt-2 text-[12px] leading-[17px] text-muted-foreground">{props.children}</Text>;
const Wrong = (props: { text: string | null }) => <If when={props.text}><View selectable class="px-3.5 pt-2"><Text testID="problem" class="text-[12px] leading-[17px] text-warning">{props.text!}</Text></View></If>;

function General() {
  return (
    <>
    <UpdateCard />
    <Card>
      <Line first label={t("ui_language")}><Choice id="ui" value={uiLanguage()} options={[{ value: "system" as const, label: t("system") }, ...languages]} onChange={chooseUiLanguage} /></Line>
      <Line label={t("summary_language")}><Choice id="summary" value={settings().summaryLanguage} options={languages} onChange={(language) => attempt(ask("setLanguage", { language }))} /></Line>
      <Line label={t("card_size")}><Choice id="cards" value={cards()} options={[{ value: 0, label: t("small") }, { value: 1, label: t("medium") }, { value: 2, label: t("large") }]} onChange={chooseCards} /></Line>
      <Line label={t("notify")}><Choice id="notify" value={notifying()} options={[{ value: true, label: t("on") }, { value: false, label: t("off") }]} onChange={chooseNotifying} /></Line>
      <Line label={t("remote_pictures")}><Choice id="pictures" value={pictured()} options={[{ value: true, label: t("always") }, { value: false, label: t("when_asked") }]} onChange={choosePictured} /></Line>
      <Line label={t("completion")}><Choice id="completion" value={completion()} options={[{ value: true, label: t("on") }, { value: false, label: t("off") }]} onChange={chooseCompletion} /></Line>
    </Card>
    <Text class="px-1 pt-5 pb-2 text-[13px] text-foreground">{t("remind_title")}</Text>
    <Card><View class="px-3.5 py-1"><Reminders id="default" /></View></Card>
    <Note>{t("remind_note")}</Note>
    <If when={(notifying() || remindersOn()) && allowed() === "denied"}><Note>{t(glass ? "notify_denied" : "notify_denied_here")}</Note></If>
    <If when={(notifying() || remindersOn()) && allowed() === "unavailable"}><Note>{t(glass ? "notify_unavailable" : "notify_unavailable_here")}</Note></If>
    </>
  );
}

/** How many of the newest mails the AI goes through, for each account. Every use of it keeps its own numbers. */
export function PastPicker(props: { /** Where another one stands on the same page. */ id?: string; title?: string; value: Past; onChange: (p: Past) => void }) {
  return (
    <>
      <Text class="px-1 pt-5 pb-2 text-[13px] text-foreground">{props.title ?? t("past_title")}</Text>
      <Card>
        <Each of={accounts()}>
          {(a, i) => (
            <Line first={i() === 0} label={boxName(a())} mark={<View class="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: a().color }} />}>
              <Text class="pr-2 text-[13px] text-muted-foreground">{t("newest")}</Text>
              <View class="w-[72px]"><Field id={`${props.id ?? "past"}-${a().email}`} value={props.value[a().email] ? String(props.value[a().email]) : ""} hint="0" most={4} onChange={(v) => props.onChange({ ...props.value, [a().email]: Math.min(1000, Number(v.replace(/\D/g, "")) || 0) })} /></View>
              <Text class="pl-2 text-[13px] text-foreground">{t("mails")}</Text>
            </Line>
          )}
        </Each>
      </Card>
      <Note>{t("past_total", { n: reach(props.value) })}</Note>
    </>
  );
}

function Ai() {
  const now = untracked(() => settings().ai);
  const kind = signal(now.kind), baseUrl = signal(now.baseUrl), model = signal(now.model), key = signal("");
  const work = task();
  const ok = signal(false);
  const past = signal<Past>(untracked(() => pastOf("read"))), found = signal<Past>(untracked(() => pastOf("events")));
  const count = signal(String(untracked(() => settings().readFirst)));
  const apply = () => { if (Number(count())) { count.set(String(Math.min(1000, Number(count())))); attempt(ask("setReadFirst", { count: Number(count()) })); } };
  const pick = (k: typeof now.kind) => {
    kind.set(k);
    ok.set(false);
    const mine = k === now.kind;
    baseUrl.set(mine ? now.baseUrl : k === "anthropic" ? "https://api.anthropic.com" : "");
    model.set(mine ? now.model : k === "anthropic" ? "claude-sonnet-5-6" : "");
  };
  const save = () => void work.run(async () => { ok.set(false); await ask("setAi", { kind: kind(), baseUrl: baseUrl(), model: model(), key: key() || undefined }); key.set(""); ok.set(true); }, explain);
  return (
    <>
      <Card>
        <Line first label={t("service")}><Choice id="ai-kind" value={kind()} options={[{ value: "anthropic" as const, label: "Claude" }, { value: "openai" as const, label: t("openai_like") }]} onChange={pick} /></Line>
        <Line label={t("base_url")}><Field id="ai-url" value={baseUrl()} hint="https://…/v1" onChange={baseUrl.set} /></Line>
        <Line label={t("model")}><Field id="ai-model" value={model()} onChange={model.set} /></Line>
        <Line label={t("api_key")}><Field id="ai-key" secret value={key()} hint={settings().ai.hasKey ? t(home().address ? "key_saved_server" : "key_saved", keeps()) : ""} onChange={key.set} onSubmit={save} /></Line>
      </Card>
      <Note>{t(home().address ? "ai_note_server" : "ai_note", keeps())}</Note>
      <Wrong text={work.error()} />
      <View class="flex-row items-center justify-end gap-3 pt-3 pb-5">
        <If when={ok()}><Text class="text-[12px] text-muted-foreground">{t("ai_ok")}</Text></If>
        <Button id="ai-save" primary label={t(work.busy() ? "testing" : "test_save")} disabled={work.busy() || !baseUrl().trim() || !model().trim()} onPress={save} />
      </View>
      <Card>
        <Line first label={t("read_first")}>
          <View class="w-[86px]"><Field id="read-first" value={count()} onChange={(v) => count.set(v.replace(/\D/g, "").slice(0, 4))} onSubmit={apply} /></View>
          <Text class="pr-3 pl-2 text-[13px] text-foreground">{t("mails")}</Text>
          <Button id="read-first-save" label={t("apply")} disabled={!Number(count()) || Number(count()) === settings().readFirst} onPress={apply} />
        </Line>
      </Card>
      <Note>{t("read_first_note")}</Note>
      <PastPicker value={past()} onChange={past.set} />
      <View class="flex-row justify-end pt-3"><Button id="read-past" label={t("read_past")} disabled={!reach(past()) || !settings().ai.hasKey} onPress={() => { keepPast("read", past()); attempt(ask("readPast", past())); }} /></View>
      <View class="h-3" />
      <PastPicker id="events" title={t("settles_past")} value={found()} onChange={found.set} />
      <Note>{t("settles_past_note")}</Note>
      <View class="flex-row justify-end pt-3"><Button id="find-events" label={t("settles_find")} disabled={!reach(found()) || !settings().ai.hasKey} onPress={() => { keepPast("events", found()); attempt(ask("findEvents", found())); }} /></View>
    </>
  );
}

/** The mail the AI may leaf through, once a day, for what it suggests by itself. */
function Leafing() {
  const past = signal<Past>(untracked(() => settings().ideas));
  const work = task();
  const same = () => accounts().every((a) => (past()[a.email] ?? 0) === (settings().ideas[a.email] ?? 0));
  const save = (now: boolean) => void work.run(async () => { await ask("setIdeas", { past: past(), now }); }, explain);
  return (
    <>
      <View class="h-3" />
      <PastPicker title={t("ideas_past")} value={past()} onChange={past.set} />
      <Note>{t("ideas_past_note")}</Note>
      <Wrong text={work.error()} />
      <View class="flex-row justify-end gap-2 pt-3">
        <Button id="ideas-save" label={t("save")} disabled={same() || work.busy()} onPress={() => save(false)} />
        <Button id="ideas-now" primary label={t(work.busy() ? "agent_thinking" : "ideas_now")} disabled={!reach(past()) || !settings().ai.hasKey || work.busy()} onPress={() => save(true)} />
      </View>
    </>
  );
}

const desk = signal<Desk>("triage");
function DeskRules(props: { desk: Desk }) {
  const mine = untracked(() => props.desk);
  const text = signal(untracked(() => settings().rules[mine].join("\n")));
  const past = signal<Past>(untracked(() => pastOf(`rules:${mine}`)));
  const saved = () => settings().rules[mine].join("\n") === text().split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
  const save = (back: boolean) => {
    if (back) keepPast(`rules:${mine}`, past());
    attempt(ask("setRules", { desk: mine, rules: text().split("\n"), past: back ? past() : undefined }));
  };
  return (
    <>
      <Text class="px-1 pb-2 text-[13px] text-foreground">{t(`rules_title_${mine}`)}</Text>
      <View class="flex-row"><Field id="rules" lines={6} value={text()} hint={t(`rules_hint_${mine}`)} onChange={text.set} /></View>
      <Note>{t(mine === "briefing" ? "rules_note_briefing" : "rules_note")}</Note>
      <If when={mine !== "briefing"}><PastPicker value={past()} onChange={past.set} /></If>
      <View class="flex-row justify-end gap-2 pt-3">
        <Button id="rules-save" primary={mine === "briefing"} label={t(mine === "briefing" ? "save" : "save_only")} disabled={saved()} onPress={() => save(false)} />
        <If when={mine !== "briefing"}><Button id="rules-run" primary label={t("save_and_run")} disabled={!reach(past()) || !settings().ai.hasKey} onPress={() => save(true)} /></If>
      </View>
      <If when={mine === "triage"}><Leafing /></If>
    </>
  );
}
function Rules() {
  return (
    <>
      <View class="flex-row pb-3"><Choice id="desk" value={desk()} options={(["triage", "briefing", "todos"] as const).map((value) => ({ value, label: t(value) }))} onChange={desk.set} /></View>
      <Each of={[desk()]} key={(d) => d}>{(d) => <DeskRules desk={d()} />}</Each>
    </>
  );
}
/** What mailo has learned of the user: they can read it, change it, and have it forget. */
function Remembered() {
  const memory = () => settings().memory;
  const text = signal(untracked(() => memory().notes.join("\n")));
  const sure = signal(false);
  // What the assistant or the daily look-back adds meanwhile shows too, unless the user is writing.
  let shown = untracked(text);
  effect(() => { const now = memory().notes.join("\n"); untracked(() => { if (text() === shown) text.set(now); shown = now; }); });
  const lines = () => text().split("\n").map((l) => l.trim()).filter(Boolean);
  return (
    <>
      <Card><Line first label={t("memory_on")}><Choice id="memory" value={memory().on} options={[{ value: true, label: t("on") }, { value: false, label: t("off") }]} onChange={(on) => attempt(ask("setMemory", { on }))} /></Line></Card>
      <Note>{memory().on ? t("memory_note", { n: memory().seen }) : t("memory_off")}</Note>
      <Text class="px-1 pt-5 pb-2 text-[13px] text-foreground">{t("memory_title")}</Text>
      <View class="flex-row"><Field id="memory-notes" lines={8} value={text()} hint={t("memory_hint")} onChange={text.set} /></View>
      <View class="flex-row justify-end gap-2 pt-3">
        <If when={sure()} else={<Button id="memory-forget" label={t("memory_forget")} disabled={!memory().notes.length && !memory().seen} onPress={() => sure.set(true)} />}>
          <Button id="memory-keep" label={t("cancel")} onPress={() => sure.set(false)} />
          <Button id="memory-sure" danger label={t("memory_sure")} onPress={() => { sure.set(false); text.set(""); attempt(ask("setMemory", { forget: true })); }} />
        </If>
        <Button id="memory-save" primary label={t("save")} disabled={lines().join("\n") === memory().notes.join("\n")} onPress={() => attempt(ask("setMemory", { notes: lines() }))} />
      </View>
    </>
  );
}
export function openRules(at: Desk) { desk.set(at); openSettings("rules"); }

type Provider = "gmail" | "outlook" | "qq" | "netease" | "other";
// Google opens its pages for the account that signed in to the browser first: let the user choose which.
const google = (page: string) => `https://accounts.google.com/AccountChooser?continue=${encodeURIComponent(`https://myaccount.google.com/${page}`)}`;
const PAGES: Record<Provider, { label: "open_page" | "open_outlook" | "open_two_step" | "open_app_password"; url: string }[]> = {
  gmail: [{ label: "open_two_step", url: google("signinoptions/twosv") }, { label: "open_app_password", url: google("apppasswords") }],
  outlook: [{ label: "open_outlook", url: "https://outlook.live.com/mail/0/options/mail/forwarding" }],
  qq: [{ label: "open_page", url: "https://mail.qq.com" }],
  netease: [{ label: "open_page", url: "https://mail.163.com" }],
  other: [],
};

/** Signs in to a mail account. The password goes from this field to the keychain, and nowhere else but the mail server. */
export function AddAccount(props: { done?: () => void }) {
  const provider = signal<Provider>("gmail");
  const email = signal(""), name = signal(""), password = signal("");
  const imap = signal(""), smtp = signal("");
  const work = task();
  const server = (s: string, port: number) => { const [host, p] = s.trim().split(":"); return { host, port: Number(p) || port }; };
  const microsoft = () => provider() === "outlook";
  const add = () => void work.run(async () => {
    // There the person signs in on Microsoft's own page. The calendar is not asked for: not every organization allows it, and that must not keep the mail out. The calendar page asks by itself.
    if (microsoft()) await signInMicrosoft(name(), chinese() ? "zh" : "en");
    else await ask("addAccount", { email: email(), name: name(), password: password(), ...(provider() === "other" ? { imap: server(imap(), 993), smtp: server(smtp(), 465) } : {}) });
    for (const s of [email, name, password]) s.set("");
    props.done?.();
  }, explain);
  const complete = () => microsoft() || (email().includes("@") && password() && (provider() !== "other" || (imap().trim() && smtp().trim())));
  return (
    <View>
      <View class="flex-row pb-3">
        <Choice id="provider" value={provider()} options={[{ value: "gmail" as const, label: "Gmail" }, { value: "outlook" as const, label: "Outlook" }, { value: "qq" as const, label: t("qq_mail") }, { value: "netease" as const, label: t("netease") }, { value: "other" as const, label: t("other_mail") }]} onChange={(p) => { if (work.busy()) return; provider.set(p); work.error.set(null); }} />
      </View>
      <Card>
        <If when={!microsoft()}><Line first label={t("address")}><Field id="account-email" focus value={email()} hint={{ gmail: "name@gmail.com", qq: "12345678@qq.com", netease: "name@163.com", other: "name@example.com", outlook: "" }[provider()]} onChange={email.set} /></Line></If>
        <Line first={microsoft()} label={t("your_name")}><Field id="account-name" value={name()} hint={t("name_hint")} onChange={name.set} /></Line>
        <If when={!microsoft()}><Line label={t(provider() === "gmail" ? "app_password" : provider() === "other" ? "password" : "auth_code")}><Field id="account-password" secret value={password()} onChange={password.set} onSubmit={add} /></Line></If>
        <If when={provider() === "other"}>
          <Line label="IMAP"><Field id="account-imap" value={imap()} hint="imap.example.com:993" onChange={imap.set} /></Line>
          <Line label="SMTP"><Field id="account-smtp" value={smtp()} hint="smtp.example.com:465" onChange={smtp.set} /></Line>
        </If>
      </Card>
      <Note>{microsoft() ? t("outlook_help") : `${t(`${provider()}_help`)} ${t(home().address ? "password_note_server" : "password_note", keeps())}`}</Note>
      <View class="flex-row gap-4 px-3.5 pt-1.5">
        <Each of={PAGES[provider()]}>{(p, i) => <Text role="button" testID={`open-page-${i()}`} class="text-[12px]" style={{ color: accent() }} onPress={() => void openUrl(p().url)}>{t(p().label)}</Text>}</Each>
      </View>
      <If when={provider() === "gmail"}><Note>{t("gmail_unavailable")}</Note></If>
      <Wrong text={work.error()} />
      <View class="flex-row items-center justify-end gap-2 pt-3">
        <If when={microsoft() && work.busy()}><Button id="sign-in-cancel" label={t("cancel")} onPress={cancelSignIn} /></If>
        <Button id="sign-in" primary label={t(work.busy() ? (microsoft() ? "waiting_browser" : "signing_in") : microsoft() ? "sign_in_microsoft" : "sign_in")} disabled={work.busy() || !complete()} onPress={add} />
      </View>
    </View>
  );
}

const coloring = signal<string | null>(null);
export function openColor(email: string) { coloring.set(email); openSettings("accounts"); }

function Accounts() {
  const sure = signal<string | null>(null);
  const mine = () => accounts();
  return (
    <>
      <If when={mine().length}>
        <Card>
          <Each of={mine()}>
            {(a, i) => (<>
              <View class="mx-3.5 min-h-[48px] flex-row items-center gap-2.5 py-1.5" classList={{ "border-t border-border": i() > 0 }}>
                <View role="button" testID={`dot-${a().email}`} accessibilityLabel={t("choose_color")} onPress={() => coloring.set(coloring() === a().email ? null : a().email)} class="h-[18px] w-[18px] rounded-full" style={{ backgroundColor: a().color, boxShadow: coloring() === a().email ? `0 0 0 2.5px ${accent()}80` : undefined }} />
                <View class="w-[140px] flex-row"><Field id={`name-${a().email}`} value={givenName(a().email)} hint={plainName(a())} onChange={(v) => nameBox(a().email, v.slice(0, 30))} /></View>
                <View class="flex-1" />
                {/* While it asks, only the answers: more buttons do not fit into a narrow window. */}
                <If when={sure() === a().email} else={<>
                  <Button id={`signature-${a().email}`} label={t(a().signature ? "signature" : "add_signature")} onPress={() => openSignatures(a().email)} />
                  <Button id={`remove-${a().email}`} label={t("remove_account")} onPress={() => sure.set(a().email)} />
                </>}>
                  <Button id="remove-cancel" label={t("cancel")} onPress={() => sure.set(null)} />
                  <View class="w-2" />
                  <Button id="remove-sure" danger label={t("remove_account")} onPress={() => { sure.set(null); attempt(ask("removeAccount", { email: a().email })); }} />
                </If>
              </View>
              {/* Below, with the whole width to itself, so that it can be read to the end. */}
              <View class="mr-3.5 mb-2 ml-[42px]">
                <Text class="text-[12px] text-foreground">{a().email}</Text>
                <If when={a().status !== "error" && a().push !== null}><Text class="text-[11px] text-muted-foreground">{`${t(a().push ? "pushed" : "polled")}${a().delay === undefined ? "" : `  ${t("delay", { s: (a().delay! / 1000).toFixed(1) })}`}`}</Text></If>
              </View>
            </>)}
          </Each>
        </Card>
        <Each of={accounts().filter((a) => a.email === coloring())} key={(a) => a.email}>{(a) => <View class="px-3.5 pt-1" testID="account-color"><Colors value={a().color} onPick={(color) => attempt(ask("setColor", { email: a().email, color }))} /></View>}</Each>
        <If when={!coloring()}><Note>{t("color_note")}</Note></If>
        <If when={sure()}><Note>{t("remove_sure", { a: sure()! })}</Note></If>
        <View class="h-6" />
      </If>
      <AddAccount />
    </>
  );
}

function Settings() {
  currentWindow().set({ title: t("settings") });
  const tabs: Tab[] = ["general", "accounts", "ai", "rules", "memory"];
  return (
    <View class="flex-1 bg-background">
      <View class="items-center pt-4 pb-4"><Choice id="tab" value={tab()} options={tabs.map((v) => ({ value: v, label: t(v) }))} onChange={tab.set} /></View>
      <Scroll style={{ flex: 1 }}>
        <View class="px-6 pb-6">
          <If when={tab() === "general"}><General /></If>
          <If when={tab() === "accounts"}><Accounts /></If>
          <If when={tab() === "ai"}><Ai /></If>
          <If when={tab() === "rules"}><Rules /></If>
          <If when={tab() === "memory"}><Remembered /></If>
          <If when={tab() === "server"}><ServerPage /></If>
        </View>
      </Scroll>
    </View>
  );
}
/** Opens the settings in a window of their own, or brings it to the front. */
export function openSettings(at?: Tab) {
  if (at) tab.set(at);
  Window.open(Settings, { id: "settings", title: t("settings"), defaultSize: { width: 600, height: 620 }, minSize: { width: 520, height: 320 }, maximizable: false, closeOnEscape: true });
}

// ---- smart labels

function EditLabel(props: { label?: Partial<Label> }) {
  const l = untracked(() => props.label);
  const window = currentWindow();
  const key = `label:${l?.id ?? "new"}`;
  const name = signal(l?.name ?? ""), rule = signal(l?.rule ?? ""), color = signal(l?.color ?? untracked(() => freeColor(labels().map((x) => x.color))));
  const pinned = signal(l?.pinned ?? false), learns = signal(l?.learns ?? true);
  const past = signal<Past>(untracked(() => pastOf(key)));
  const work = task();
  const save = (back: boolean) => void work.run(async () => {
    const { id } = await ask("saveLabel", { id: l?.id, name: name(), color: color(), rule: rule(), pinned: pinned(), learns: learns(), past: back ? past() : undefined });
    if (back) keepPast(`label:${id}`, past());
    window.close();
  }, explain);
  return (
    <View class="flex-1 bg-background">
      <Scroll style={{ flex: 1 }}>
        <View class="p-5">
          <Card>
            <Line first label={t("label_name")}><Field id="label-name" focus value={name()} hint={t("label_name_hint")} onChange={name.set} /></Line>
            <View class="mx-3.5 flex-row gap-3 border-t border-border">
              <Text class="w-[86px] pt-3 text-[13px] text-foreground">{t("label_color")}</Text>
              <View class="flex-1"><Colors value={color()} onPick={color.set} /></View>
            </View>
            <Line label={t("label_pinned")}><Choice id="label-pinned" value={pinned()} options={[{ value: true, label: t("on") }, { value: false, label: t("off") }]} onChange={pinned.set} /></Line>
            <Line label={t("label_learns")}><Choice id="label-learns" value={learns()} options={[{ value: true, label: t("on") }, { value: false, label: t("off") }]} onChange={learns.set} /></Line>
          </Card>
          <Note>{t("label_learns_note")}</Note>
          <Text class="px-1 pt-5 pb-2 text-[13px] text-foreground">{t("label_rule")}</Text>
          <View class="flex-row"><Field id="label-rule" lines={4} value={rule()} hint={t("label_rule_hint")} onChange={rule.set} /></View>
          <Note>{t("label_note")}</Note>
          <PastPicker value={past()} onChange={past.set} />
          <Wrong text={work.error()} />
        </View>
      </Scroll>
      <View class="flex-row justify-end gap-2 border-t border-border px-5 py-3">
        <Button id="label-cancel" label={t("cancel")} onPress={() => window.close()} />
        <Button id="label-save" label={t("save_only")} disabled={!name().trim() || work.busy()} onPress={() => save(false)} />
        <Button id="label-run" primary label={t("save_and_run")} disabled={!name().trim() || !rule().trim() || !reach(past()) || !settings().ai.hasKey || work.busy()} onPress={() => save(true)} />
      </View>
    </View>
  );
}
/** `l` without a number: a new one, with this filled in. */
export const openLabel = (l?: Partial<Label>) =>
  void Window.open(() => <EditLabel label={l} />, { id: `label-${l?.id ?? "new"}`, title: t(l?.id ? "edit_label" : "new_label"), defaultSize: { width: 520, height: 740 }, minSize: { width: 480, height: 420 }, maximizable: false, closeOnEscape: true });
