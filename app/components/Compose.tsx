import { mkdir, writeFile } from "fs/promises";
import process from "process";
import { computed, effect, Image, platform, Picker, signal, Text, untracked, View } from "nsh";
import { Input, createRichEditor, insertText, RichEditor, RichEditorPlugin, starterKit, toggleList, toggleMark, toggleWrap, type RichCommand } from "nsh/base";
import { currentWindow, Window } from "nsh/desktop";
import { t } from "nsh/i18n";
import { predict } from "../complete";
import { ask, CoreError, sample } from "../core";
import { GAP } from "../core/writing";
import attachIcon from "../icons/attach.svg";
import boldIcon from "../icons/bold.svg";
import bulletsIcon from "../icons/bullets.svg";
import checkIcon from "../icons/check.svg";
import closeIcon from "../icons/close.svg";
import italicIcon from "../icons/italic.svg";
import numbersIcon from "../icons/numbers.svg";
import quoteIcon from "../icons/quote.svg";
import sentIcon from "../icons/sent.svg";
import signatureIcon from "../icons/signature.svg";
import sparkle from "../icons/sparkle.svg";
import strikeIcon from "../icons/strike.svg";
import translateIcon from "../icons/translate.svg";
import { accent, accounts, attempt, completion, hasAi, inView, explain, holdKeys, isMine, letters, moving, notice, picked, place, say, setAside, settings, signatures, size, type Address, type Draft, type Mail } from "../state";
import { popText } from "./edit";
import { beside, Button, IconButton, later, task, tip } from "./kit";
import { openSettings } from "./Settings";
import { popSignatures, Signed } from "./Signature";

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const LIMIT = 24 * 1024 * 1024;

// ---- opening one

/** `wish`: the AI starts writing at once, and this is what it is to say. `sent`: what to do once the mail is gone. */
type Start = { wish: string; sent?: () => void };
let opened = 0;
function open(draft: Draft, before = "", start?: Start) {
  if (moving()) return say(t("server_moving"));
  const id = draft.id ? `draft-${draft.id}` : `compose-${++opened}`;
  Window.open(() => <Compose draft={draft} before={before} id={id} start={start} />, { id, title: draft.subject || t("compose"), defaultSize: { width: 660, height: 600 }, minSize: { width: 520, height: 380 }, titleBar: { style: "hidden", height: 52, controlsOffset: { x: 19, y: 19 } } });
}
const from = (account?: string) => account ?? place().account ?? accounts()[0]?.email ?? "";
export const newMail = () => open({ account: from(), to: [], cc: [], bcc: [], subject: "", html: "", text: "", source: null, quote: false, files: [] });
/** A new mail to somebody, which the AI drafts from `wish`. */
export const writeTo = (to: Address[], wish: string, account?: string, sent?: () => void) => open({ account: from(account), to, cc: [], bcc: [], subject: "", html: "", text: "", source: null, quote: false, files: [] }, "", { wish, sent });
/** The windows whose mail is among the drafts, by its number there. */
const writing = new Map<number, { focus(): void; /** Closes it, and gives what was in it. */ discard(): Draft }>();
export const openDraft = (d: Draft) => { const w = writing.get(d.id!); if (w) w.focus(); else open(d); };
export function removeDrafts(list: Draft[]) {
  if (!list.length) return;
  // A window that is still open would save its mail again.
  list = list.map((d) => writing.get(d.id!)?.discard() ?? d);
  picked.set(new Set());
  const gone = ask("deleteDrafts", { ids: list.map((d) => d.id!) });
  attempt(gone);
  say(t("drafts_gone", { n: list.length }), () => { notice.set(null); attempt(gone.then(() => Promise.all([...list].reverse().map((d) => ask("saveDraft", { ...d, id: undefined }))))); });
}

/** Answers or forwards a mail, addressed as its headers ask. `wish`: the AI drafts it, saying this, or what the mail asks for. */
export async function answer(m: Mail, how: "reply" | "all" | "forward", wish?: string) {
  // Without knowing where the answer is to go, there is none.
  const body = await ask("body", { id: m.id, known: true }).catch((e) => void say(explain(e)));
  if (!body) return;
  const { replyTo, text } = body;
  const others = (l: Address[]) => l.filter((a, i) => !isMine(a.email) && l.findIndex((b) => b.email.toLowerCase() === a.email.toLowerCase()) === i);
  // Answering a mail of one's own continues the talk with the people it went to.
  const back = m.folder === "sent" ? m.to : replyTo.length ? replyTo : [m.from];
  const to = how === "forward" ? [] : how === "all" ? others([...back, ...(m.folder === "sent" ? [] : m.to)]) : back;
  const cc = how === "all" ? others(m.cc).filter((a) => !to.some((b) => b.email.toLowerCase() === a.email.toLowerCase())) : [];
  const prefix = how === "forward" ? "Fwd: " : "Re: ";
  open({ account: m.account, to, cc, bcc: [], subject: new RegExp(`^${prefix.trim()}`, "i").test(m.subject) ? m.subject : prefix + m.subject, html: "", text: "", source: { id: m.id, kind: how === "forward" ? "forward" : "reply" }, quote: true, files: [] }, text, wish === undefined ? undefined : { wish });
}
export const answerCurrent = (how: "reply" | "all" | "forward") => { const m = inView(); if (m) void answer(m, how); };

// ---- people

export function People(props: { id: string; label: string; value: Address[]; onChange: (v: Address[]) => void; onMore?: () => void; focus?: boolean; /** Takes in what is typed but not yet a person. */ onReady?: (commit: () => void) => void }) {
  const text = signal("");
  const hints = signal<Address[]>([]);
  const at = signal(0);
  /** What the suggestions on show were looked up for. */
  let asked: string | null = null;
  let field: { focus(): void } | undefined;
  let turn = 0;
  const put = (a: Address) => {
    if (!props.value.some((x) => x.email.toLowerCase() === a.email.toLowerCase())) props.onChange([...props.value, a]);
    text.set("");
    hints.set([]);
  };
  const commit = () => {
    const m = text().trim().match(/^(.*?)\s*<([^<>]+)>$/);
    const email = (m ? m[2] : text()).trim();
    if (email) put({ name: m ? m[1].replace(/^"|"$/g, "") : "", email });
  };
  untracked(() => props.onReady?.(commit));
  const change = (value: string) => {
    // A list pasted from elsewhere becomes one person each.
    if (/[,;，；\n]/.test(value)) {
      const parts = value.split(/[,;，；\n]/);
      const rest = parts.pop()!;
      for (const p of parts) { text.set(p); commit(); }
      value = rest.trimStart();
    }
    text.set(value);
    at.set(0);
    if (value.includes("@")) hints.set([]);
    const mine = ++turn;
    if (!value.trim()) { hints.set([]); return; }
    ask("contacts", { query: value.trim() }).then((l) => { if (mine === turn) { asked = value; hints.set(l.filter((a) => !props.value.some((x) => x.email === a.email))); } }, () => {});
  };
  const submit = () => {
    const h = hints()[at()], now = text().trim();
    // An address is taken as it stands, and a suggestion for something typed before only when it still fits.
    const fits = h && (asked === text() || `${h.name} ${h.email}`.toLowerCase().includes(now.toLowerCase()));
    if (fits && !EMAIL.test(now.match(/<([^<>]+)>$/)?.[1] ?? now)) put(h); else commit();
  };
  return (
    <View class="mx-5 min-h-[38px] flex-row items-center border-b border-border" style={{ zIndex: hints().length ? 20 : 0 }}>
      <Text class="w-[60px] text-[13px] text-muted-foreground">{props.label}</Text>
      <View class="flex-1 flex-row flex-wrap items-center gap-1 py-1.5">
        <Each of={props.value}>
          {(a) => (
            <View class="h-6 flex-row items-center gap-1 rounded-full bg-control pr-1 pl-2.5" testID={`${props.id}-chip`}>
              <Text class="text-[12px]" classList={{ "text-foreground": EMAIL.test(a().email), "text-warning": !EMAIL.test(a().email) }}>{a().name && a().name !== a().email ? `${a().name}  ${a().email}` : a().email}</Text>
              <View role="button" accessibilityLabel={t("delete")} onPress={() => props.onChange(props.value.filter((x) => x !== a()))} class="h-4 w-4 items-center justify-center"><Image src={closeIcon} class="tint-muted-foreground" style={{ width: 11, height: 11 }} /></View>
            </View>
          )}
        </Each>
        <Input
          testID={props.id}
          ref={(r) => (field = r)}
          accessibilityLabel={props.label}
          value={text()}
          autoFocus={!!props.focus}
          autoCorrect={false}
          autoCapitalize="none"
          submitBehavior="submit"
          onChange={({ value }) => change(value)}
          onSubmit={submit}
          onBlur={() => setTimeout(() => { commit(); }, 150)}
          onKeyPress={({ key }) => { if (key === "Backspace" && !text() && props.value.length) props.onChange(props.value.slice(0, -1)); }}
          class="h-6 min-w-[120px] flex-1 text-[13px] text-foreground"
        />
      </View>
      <If when={props.onMore}><Text role="button" testID="more-people" class="text-[12px] text-muted-foreground" onPress={() => props.onMore!()}>{t("cc_bcc")}</Text></If>
      <If when={hints().length}>
        <View class="absolute rounded-lg border border-border bg-popover p-1 shadow-md" style={{ left: 60, top: "100%", minWidth: 300, zIndex: 20 }}>
          <Each of={hints()}>
            {(a, i) => (
              <View role="button" testID={`${props.id}-hint-${i()}`} onPressDown={() => { put(a()); field?.focus(); }} class="flex-row items-baseline gap-2 rounded-md px-2 py-1" style={{ backgroundColor: at() === i() ? accent() : undefined }}>
                <Text class="text-[13px]" classList={{ "text-white": at() === i(), "text-foreground": at() !== i() }}>{a().name}</Text>
                <Text class="text-[12px]" classList={{ "text-white/80": at() === i(), "text-muted-foreground": at() !== i() }}>{a().email}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

// ---- the text, with its completion

type Node = { type: string; text?: string; content?: Node[] };
const length = (n: Node): number => (n.type === "text" ? n.text!.length : n.content || n.type === "paragraph" ? 2 + (n.content ?? []).reduce((s, c) => s + length(c), 0) : 1);

/** The paragraph the caret is at the end of: where it starts, and its text. */
function lineBefore(doc: Node, caret: number): { block: number; text: string } | null {
  let pos = 0;
  for (const block of doc.content ?? []) {
    const end = pos + length(block);
    if (caret > pos && caret < end) return block.type === "paragraph" && caret === end - 1 ? { block: pos, text: (block.content ?? []).map((c) => c.text ?? "\n").join("") } : null;
    pos = end;
  }
  return null;
}

type Box = { x: number; y: number; width: number; height: number };
type Ghost = { text: string; x: number; y: number };

function writer(before: string, changed: () => void) {
  const ghost = signal<Ghost | null>(null);
  const keys = new RichEditorPlugin("completion").captureKeys(["Tab", "Escape"], (key) => {
    const g = ghost();
    clear();
    if (key === "Tab" && g) editor.run(insertText(g.text));
  });
  const editor = createRichEditor({ plugins: [keys, starterKit()] });
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function clear() {
    turn++;
    clearTimeout(timer);
    keys.capturing = false;
    ghost.set(null);
  }
  // The gray text is a layer over the editor and never part of the document, so it cannot be sent by accident.
  async function suggest() {
    const mine = turn;
    const { anchor, head } = editor.selection;
    // While an input method composes, Tab and the space after the caret belong to it.
    if (editor.composing || head == null || anchor !== head) return;
    const line = lineBefore(editor.doc as Node, head);
    if (!line?.text.trim()) return;
    const text = await (sample() ? predict(line.text) : ask("complete", { before: editor.getText(), context: before }).catch(() => null));
    if (!text || mine !== turn || editor.composing) return;
    const caret = editor.coordsAtPos(head) as Box | null;
    const start = editor.coordsAtPos(line.block + 1) as Box | null;
    const block = editor.nodeRect(line.block) as Box | null;
    if (!caret || !start || !block) return;
    ghost.set({ text, x: block.x + caret.x - start.x, y: block.y + caret.y - start.y });
    keys.capturing = true;
  }
  const touched = () => {
    clear();
    if (completion() && (sample() || settings().ai.hasKey)) timer = setTimeout(suggest, sample() ? 60 : 450);
  };
  editor.on("revision", () => { touched(); changed(); });
  return { editor, ghost, touched, stop: clear };
}

/** Gives a file to the core through the outbox folder, in pieces: one write takes at most 8 MB. */
async function hand(file: File, name: string, type: string) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const folder = `${process.dataDir}/outbox`;
  await mkdir(folder, { recursive: true });
  const parts: string[] = [];
  for (let i = 0; i === 0 || i < bytes.length; i += 6_000_000) {
    const part = `${Date.now()}-${++pieces}.piece`;
    await writeFile(`${folder}/${part}`, bytes.subarray(i, i + 6_000_000));
    parts.push(part);
  }
  return ask("attach", { parts, name, type });
}
let pieces = 0;

// ---- the window

export function Compose(props: { draft: Draft; before: string; id: string; start?: Start }) {
  const d = untracked(() => props.draft);
  const window = currentWindow();
  const account = signal(d.account);
  const to = signal(d.to), cc = signal(d.cc), bcc = signal(d.bcc);
  const more = signal(d.cc.length + d.bcc.length > 0);
  const subject = signal(d.subject);
  const files = signal(d.files);
  const quote = signal(d.quote);
  const sending = task();
  const translating = task();
  /** The very mail the user was told lacks something. Changed, it is another one. */
  let warned = "";
  const unsigned = signal(!!d.unsigned);
  /** Another one than the mailbox has. */
  const sign = signal(d.sign);
  const signature = () => {
    const of = (id?: number) => signatures().find((s) => s.id === id);
    const s = unsigned() ? undefined : of(sign()) ?? of(accounts().find((a) => a.email === account())?.signature);
    return s?.lines.length ? s : undefined;
  };
  const chooseSignature = (at?: { x: number; y: number }) => popSignatures({ now: signature()?.id, email: account(), pick: (id) => { set(unsigned)(id === null); if (id !== null) set(sign)(id); } }, at);
  const active = signal(0);
  let id = d.id, updated = d.updated;
  const by = `${Date.now()}-${Math.random()}`;
  /** Sent, or put away: nothing that comes back late may touch it any more. */
  let finished = false, closed = false;
  let dirty = false;
  let saving: Promise<unknown> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const self = { focus: () => window.focus(), discard: () => { const last = draft(); finished = true; clearTimeout(timer); window.close(); return last; } };
  if (id) writing.set(id, self);
  /** The draft it had is not this window's any more. */
  const leave = () => { if (id && writing.get(id) === self) writing.delete(id); };
  const { editor, ghost, touched, stop } = writer(untracked(() => props.before), () => { active.update((n) => n + 1); edited(); });
  if (d.html) editor.setContent(d.html, "html");
  dirty = false;
  clearTimeout(timer);

  let attempt = d.attempt ?? `${Date.now()}-${Math.random()}`;
  const draft = (): Draft => ({ id, updated, by, attempt, account: account(), to: to(), cc: cc(), bcc: bcc(), subject: subject(), html: editor.getHTML(), text: editor.getText(), source: d.source, quote: quote(), unsigned: unsigned(), sign: sign(), files: files() });
  const written = () => [account(), to(), cc(), bcc(), subject(), editor.getHTML(), unsigned(), sign(), quote(), files().map((f) => f.path)];
  async function keep(now = draft()) {
    clearTimeout(timer);
    if (!dirty || finished) return;
    dirty = false;
    // One after the other: the second one must know the number the first one got.
    const mine = saving.catch(() => {}).then(async () => {
      if (finished) return;
      try {
        const kept = await ask("saveDraft", { ...now, id, updated });
        if (kept.id !== id) leave();
        ({ id, updated } = kept);
        if (kept.apart) say(t("draft_apart"));
        if (!closed && !finished) writing.set(id, self);
      }
      // Not saved is not saved: the next try, or the closing of the window, has it to do.
      catch (e) { dirty = true; if (!closed && !sending.busy()) timer = setTimeout(() => void keep().catch(() => {}), 5000); throw e; }
    });
    saving = mine;
    await mine;
  }
  /** Nobody could be reached who keeps drafts, and the window is gone: it stays on this computer until then. */
  const hold = async (last: Draft, e: unknown) => { await setAside({ ...last, id, updated }); say(`${explain(e)} ${t("draft_aside")}`); };
  function edited() {
    if (closed || sending.busy()) return;
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(() => void keep().catch(() => {}), 1000);
  }
  const set = <T,>(s: { set: (v: T) => void }) => (v: T) => { if (sending.busy()) return; s.set(v); sending.error.set(null); edited(); };
  // Another mailbox must not be opened under a mail that is being written: it would be saved over a draft there.
  letters.update((n) => n + 1);
  const gone = () => letters.update((n) => n - 1);
  effect(() => window.on("close", () => {
    stop();
    closed = true;
    holdKeys();
    leave();
    // What is on its way is kept only if it does not get through.
    if (sending.busy() && !finished) return;
    if (finished) return void saving.catch(() => {}).then(gone);
    for (const commit of typed) commit();
    const last = draft();
    const empty = !editor.getText().trim() && !files().length && (d.source ? true : !subject().trim() && !to().length);
    if (empty) { clearTimeout(timer); void saving.catch(() => {}).then(() => id && ask("deleteDrafts", { ids: [id] })).catch(() => {}).then(gone); return; }
    void saving.catch(() => {}).then(async () => { if (dirty) { await keep(last); say(t("draft_kept")); } }).catch((e) => hold(last, e)).then(gone);
  }));
  effect(() => window.set({ title: subject() || t("compose") }));

  async function attach(chosen?: { file: File | null; name: string; type: string }[]) {
    try {
      for (const f of chosen ?? (await Picker.pickFiles({ multiple: true, maxSize: LIMIT }))) {
        if (!f.file) { sending.error.set(t("too_big")); continue; }
        const one = await hand(f.file, f.name, f.type);
        set(files)([...files(), one]);
      }
    } catch (e) { sending.error.set(explain(e)); }
  }
  const typed: (() => void)[] = [];
  const send = () => {
    if (sending.busy()) return;
    for (const commit of typed) commit();
    const people = [...to(), ...cc(), ...bcc()];
    const bad = people.find((a) => !EMAIL.test(a.email));
    const problem = !people.length ? t("no_recipient") : bad ? t("bad_address", { a: bad.email }) : files().reduce((s, f) => s + f.size, 0) > LIMIT ? t("too_big") : null;
    if (problem) return sending.error.set(problem);
    // What looks forgotten is said once. Pressed again, the mail goes as it is.
    const gap = `${subject()}\n${editor.getText()}`.match(GAP)?.[0];
    const lack = gap ? t("gap_left", { g: gap }) : subject().trim() ? "" : t("no_subject");
    const now = JSON.stringify([lack, ...written()]);
    if (lack && warned !== now) { warned = now; return sending.error.set(lack); }
    // This is the mail that was looked at and checked. Nothing gets into it any more.
    const mail = { ...draft(), signature: signature() ?? null };
    void sending.run(async () => {
      clearTimeout(timer);
      editor.setEditable(false);
      try {
        await saving.catch(() => {});
        await ask("send", { ...mail, id, updated });
      } catch (e) {
        dirty = true;
        // Gone out from another window. Pressed again, this one is a mail of its own.
        if (e instanceof CoreError && e.kind === "gone") { leave(); attempt = `${Date.now()}-${Math.random()}`; id = updated = undefined; mail.attempt = attempt; }
        if (closed) { await keep(mail).then(() => say(`${explain(e)} ${t("draft_kept")}`), () => hold(mail, e)).finally(gone); return; }
        editor.setEditable(true);
        timer = setTimeout(() => void keep().catch(() => {}), 1000);
        throw e;
      }
      finished = true;
      untracked(() => props.start)?.sent?.();
      say(t(sample() ? "sent_demo" : "sent_done"));
      if (closed) gone(); else window.close();
    }, explain);
  };
  // ---- drafting

  const drafting = task();
  const strip = signal(!!untracked(() => props.start));
  const wish = signal(untracked(() => props.start?.wish ?? ""));
  /** A draft that came back to a text the user had changed meanwhile: it waits for their word. */
  const waiting = signal<{ subject: string; text: string } | null>(null);
  let wishes: { focus(): void } | undefined;
  /** The subject the AI gave, which it may change again; one of the user's own it leaves alone. */
  let given = "";
  const put = (r: { subject: string; text: string }) => {
    waiting.set(null);
    // One undo brings back what was there.
    editor.setContent(r.text.split("\n").map((l) => ({ type: "paragraph", content: l ? [{ type: "text", text: l }] : [] })));
    if (!d.source && r.subject && (!subject().trim() || subject() === given)) { given = r.subject; set(subject)(r.subject); }
    editor.focus();
  };
  const compose = (say = wish()) => void drafting.run(async () => {
    const now = editor.getText().trim(), asked = JSON.stringify(written());
    waiting.set(null);
    const r = await ask("compose", { account: account(), wish: say, to: to(), subject: subject(), source: d.source, now: now || undefined, signed: !!signature() });
    if (finished || closed) return;
    // Another reader, another sender or other words: then it was written for a mail that is no more.
    if (!sending.busy() && JSON.stringify(written()) === asked) { put(r); wish.set(""); } else waiting.set(r);
  }, explain);
  const HOW = ["shorter", "warmer", "formal"] as const;
  if (untracked(() => props.start) && untracked(hasAi)) later(() => compose());

  const translate = () => void translating.run(async () => {
    const text = editor.getText().trim();
    if (!text) return;
    if (!settings().ai.hasKey) throw new Error(t("need_ai"));
    const english = await ask("translate", { text });
    if (closed || sending.busy() || editor.getText().trim() !== text) return;
    // One undo brings the original back.
    editor.setContent(english.split(/\n+/).map((l) => ({ type: "paragraph", content: l ? [{ type: "text", text: l }] : [] })));
  }, explain);

  const format = (icon: typeof boldIcon, label: string, name: string, command: RichCommand) => (
    <IconButton id={`format-${name}`} size={28} icon={icon} label={label} on={(active(), editor.isActive(name))} onPress={() => { editor.run(command); editor.focus(); active.update((n) => n + 1); }} />
  );
  later(() => { if (d.to.length) editor.focus(); });
  const fromItems = computed(() => accounts().map((a) => a.email));
  const bar = () => window.titleBar();

  return (
    <View class="flex-1 bg-background" onFileDrop={(e) => void attach(e.files)}>
      <View desktop={{ windowDrag: true }} class="h-[52px] flex-row items-center justify-end gap-2 pr-4" style={{ paddingLeft: platform.os === "macos" ? 88 : 20 + bar().left, ...beside(true, bar()) }}>
        <Text class="flex-1 text-[13px] font-semibold text-foreground" style={{ numberOfLines: 1 }}>{subject() || t("compose")}</Text>
        <Button id="draft" icon={sparkle} tinted={strip()} label={t("ai_draft")} onPress={() => { if (!hasAi()) return openSettings("ai"); strip.set(!strip()); if (strip()) setTimeout(() => wishes?.focus(), 30); }} />
        <IconButton id="attach" icon={attachIcon} label={t("attach")} onPress={() => void attach()} />
        <Button id="send" primary icon={sentIcon} label={t(sending.busy() ? "sending" : "send")} disabled={sending.busy()} onPress={send} />
      </View>
      <People id="to" label={t("to")} value={to()} focus={!d.to.length} onChange={set(to)} onMore={more() ? undefined : () => more.set(true)} onReady={(f) => typed.push(f)} />
      <If when={more()}>
        <People id="cc" label={t("cc")} value={cc()} onChange={set(cc)} onReady={(f) => typed.push(f)} />
        <People id="bcc" label={t("bcc")} value={bcc()} onChange={set(bcc)} onReady={(f) => typed.push(f)} />
      </If>
      <View class="mx-5 h-[38px] flex-row items-center border-b border-border">
        <Text class="w-[60px] text-[13px] text-muted-foreground">{t("subject")}</Text>
        <Input testID="subject" accessibilityLabel={t("subject")} value={subject()} onChange={({ value }) => set(subject)(value)} onSubmit={() => editor.focus()} class="flex-1 text-[13px] font-medium text-foreground" />
      </View>
      <If when={fromItems().length > 1}>
        <View class="mx-5 h-[38px] flex-row items-center border-b border-border">
          <Text class="w-[60px] text-[13px] text-muted-foreground">{t("from")}</Text>
          <View class="flex-1 flex-row gap-1">
            <Each of={fromItems()}>
              {(a) => (
                <View role="radio" testID={`from-${a()}`} accessibilityState={{ checked: account() === a() }} onPress={() => set(account)(a())} class="h-6 justify-center rounded-full px-2.5" classList={{ "bg-control": account() === a() }}>
                  <Text class="text-[12px]" classList={{ "text-foreground": account() === a(), "text-muted-foreground": account() !== a() }}>{a()}</Text>
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>
      <If when={strip()}>
        <View class="mx-4 mt-3 gap-2 rounded-xl bg-muted px-3 py-2.5" style={{ borderCurve: "continuous" }} testID="draft-strip">
          <View class="flex-row items-center gap-2">
            <Input testID="wish" ref={(r) => (wishes = r)} value={wish()} autoCorrect={false} submitBehavior="submit" placeholder={t((active(), editor.getText().trim()) ? "wish_change" : d.source ? "wish_reply" : "wish_new")} onChange={({ value }) => wish.set(value)} onSubmit={() => compose()} class="h-7 flex-1 text-[13px] text-foreground placeholder:text-muted-foreground" />
            <Button id="write" primary label={t(drafting.busy() ? "drafting" : (active(), editor.getText().trim()) ? "rewrite_draft" : "write_draft")} disabled={drafting.busy() || (!wish().trim() && !d.source)} onPress={() => compose()} />
          </View>
          <If when={(active(), editor.getText().trim()) && !drafting.busy()}>
            <View class="flex-row items-center gap-1.5">
              <Each of={HOW}>{(h) => <View role="button" testID={`how-${h()}`} onPress={() => compose(t(`how_${h()}`))} class="h-6 justify-center rounded-full bg-control px-2.5 active:opacity-70"><Text class="text-[12px] text-foreground">{t(h())}</Text></View>}</Each>
            </View>
          </If>
          <If when={waiting()}>
            <View class="flex-row items-center gap-3">
              <Text class="shrink text-[12px] text-muted-foreground">{t("draft_waits")}</Text>
              <Text role="button" testID="use-draft" class="text-[12px]" style={{ color: accent() }} onPress={() => { if (!sending.busy()) put(waiting()!); }}>{t("use_draft")}</Text>
              <Text role="button" testID="drop-draft" class="text-[12px] text-muted-foreground" onPress={() => waiting.set(null)}>{t("keep_mine")}</Text>
            </View>
          </If>
          <If when={drafting.error()}><View selectable><Text testID="draft-error" class="text-[12px] text-warning">{drafting.error()}</Text></View></If>
        </View>
      </If>
      <RichEditor
        editor={editor}
        testID="composer"
        onContextMenu={(e) => popText(editor, e)}
        placeholder={t("write_here")}
        autoCorrect={false}
        onCompositionChange={touched}
        class="flex-1"
        classes={{ content: "px-5 py-3", nodes: { paragraph: "text-[14px] leading-[22px]", bulletList: "pl-5", orderedList: "pl-5", blockquote: "border-l-2 border-border pl-3 text-muted-foreground" } }}
        contentLayer={
          <If when={ghost()}>
            {(g) => <Text testID="ghost" class="absolute text-[14px] leading-[22px] text-tertiary" style={{ left: g().x, top: g().y, numberOfLines: 1 }}>{g().text}</Text>}
          </If>
        }
      />
      <If when={signature()}>
        <View class="group flex-row items-start px-5 pt-1 pb-3">
          <View class="flex-1" role="button" testID="change-signature" accessibilityLabel={t("signature_menu")} onPress={() => chooseSignature()}><Signed of={signature()!} /></View>
          <View role="button" testID="unsign" accessibilityLabel={t("leave_out")} tooltip={tip(t("leave_out"))} onPress={() => set(unsigned)(true)} class="h-5 w-5 items-center justify-center opacity-0 group-hover:opacity-100"><Image src={closeIcon} class="tint-muted-foreground" style={{ width: 12, height: 12 }} /></View>
        </View>
      </If>
      <If when={files().length}>
        <View class="flex-row flex-wrap gap-2 px-5 pb-2">
          <Each of={files()}>
            {(f) => (
              <View class="h-7 max-w-[260px] flex-row items-center gap-1.5 rounded-lg border border-border px-2" testID="file">
                <Text class="shrink text-[12px] text-foreground" style={{ numberOfLines: 1 }}>{f().name}</Text>
                <Text class="text-[11px] text-muted-foreground">{size(f().size)}</Text>
                <View role="button" accessibilityLabel={t("delete")} onPress={() => set(files)(files().filter((x) => x !== f()))}><Image src={closeIcon} class="tint-muted-foreground" style={{ width: 12, height: 12 }} /></View>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={sending.error() || translating.error()}><View selectable class="px-5 pb-2"><Text testID="compose-error" class="text-[12px] text-warning">{sending.error() || translating.error()}</Text></View></If>
      <View class="h-10 flex-row items-center gap-0.5 border-t border-border px-3.5">
        {format(boldIcon, t("bold"), "bold", toggleMark("bold"))}
        {format(italicIcon, t("italic"), "italic", toggleMark("italic"))}
        {format(strikeIcon, t("strike"), "strike", toggleMark("strike"))}
        {format(bulletsIcon, t("bullets"), "bulletList", toggleList("bulletList", "listItem"))}
        {format(numbersIcon, t("numbers"), "orderedList", toggleList("orderedList", "listItem"))}
        {format(quoteIcon, t("quote"), "blockquote", toggleWrap("blockquote"))}
        <View class="mx-1.5 h-4 w-px bg-border" />
        <IconButton id="sign" size={28} icon={signatureIcon} label={t("signature_menu")} onPress={() => chooseSignature()} />
        <IconButton id="translate" size={28} icon={translateIcon} label={t("translate")} disabled={translating.busy()} onPress={translate} />
        <Text class="flex-1 pl-1.5 text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>{translating.busy() ? t("translating") : ghost() ? t("tab_hint") : ""}</Text>
        <If when={d.source}>
          <View role="checkbox" testID="quote-original" accessibilityState={{ checked: quote() }} onPress={() => set(quote)(!quote())} class="flex-row items-center gap-1.5">
            <View class="size-[15px] items-center justify-center rounded-[4px] border border-tertiary" style={{ backgroundColor: quote() ? accent() : undefined, borderColor: quote() ? accent() : undefined }}>
              <If when={quote()}><Image src={checkIcon} style={{ width: 12, height: 12, tintColor: "#ffffff" }} /></If>
            </View>
            <Text class="text-[12px] text-foreground">{t("include_original")}</Text>
          </View>
        </If>
      </View>
    </View>
  );
}
