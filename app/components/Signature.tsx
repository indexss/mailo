import { effect, Scroll, signal, Text, untracked, View } from "nsh";
import { createRichEditor, RichEditor, starterKit, toggleMark } from "nsh/base";
import { Menu, Window, type MenuItem } from "nsh/desktop";
import { t } from "nsh/i18n";
import { ask } from "../core";
import { broken, drawn, LOOKS, nameLine, runs } from "../core/signature";
import type { Question, Run } from "../core/types";
import boldIcon from "../icons/bold.svg";
import italicIcon from "../icons/italic.svg";
import sparkle from "../icons/sparkle.svg";
import { accent, accounts, attempt, boxOf, explain, hasAi, signatures, type Signature } from "../state";
import { Colors } from "./Colors";
import { popText } from "./edit";
import { Button, Card, Chip, Choice, Field, IconButton, Line, task } from "./kit";
import { openSettings } from "./Settings";

type Design = Omit<Signature, "id">;
const FACE = { plain: undefined, line: undefined, bar: undefined, formal: "Georgia", mono: "Menlo" } as const;

/** A signature as it will stand under the mail. */
export function Signed(props: { of: Design }) {
  const s = () => props.of, own = () => s().look !== "plain";
  const name = () => nameLine(s().lines);
  return (
    <View testID="signature" class="self-start" classList={{ "border-t pt-2": s().look === "line", "pl-2.5": s().look === "bar" }} style={{ borderColor: s().look === "line" ? s().color : undefined, borderLeftWidth: s().look === "bar" ? 3 : 0, ...(s().look === "bar" ? { borderLeftColor: s().color } : {}), minWidth: s().look === "line" ? 180 : undefined }}>
      <Each of={runs(s())}>
        {(line, i) => {
          const rule = () => drawn(s().lines[i()] ?? ""), first = () => i() === name();
          return (
            <Text
              class="leading-[19px]"
              classList={{ "text-muted-foreground": !first() && s().look !== "mono", "text-foreground": first() || s().look === "mono" }}
              style={{ fontFamily: FACE[s().look], fontSize: s().look === "mono" ? 12 : s().look === "formal" ? (first() ? 16 : 13.5) : 13, color: own() && (rule() || (first() && s().look !== "mono")) ? s().color : undefined }}
            >
              {line().length ? <Each of={line()}>{(r) => <Text classList={{ "font-semibold": !!r().bold, italic: !!r().italic }}>{r().text}</Text>}</Each> : " "}
            </Text>
          );
        }}
      </Each>
    </View>
  );
}

// ---- the text in the editor, as lines of runs

type Node = { type: string; text?: string; content?: Node[]; marks?: { type: string }[] };
const toDoc = (s: Design) => runs(s).map((l) => ({ type: "paragraph", content: l.map((r) => ({ type: "text", text: r.text, ...(r.bold || r.italic ? { marks: [...(r.bold ? [{ type: "bold" }] : []), ...(r.italic ? [{ type: "italic" }] : [])] } : {}) })) }));
function toRuns(doc: Node): Run[][] {
  const out: Run[][] = [];
  const block = (n: Node) => {
    if (n.content?.some((c) => c.type !== "text" && c.type !== "hardBreak")) return n.content.forEach(block);
    let line: Run[] = [];
    for (const c of n.content ?? []) {
      if (c.type === "hardBreak") { out.push(line); line = []; continue; }
      const has = (m: string) => !!c.marks?.some((x) => x.type === m);
      line.push({ text: c.text ?? "", ...(has("bold") ? { bold: true } : {}), ...(has("italic") ? { italic: true } : {}) });
    }
    out.push(line);
  };
  (doc.content ?? []).forEach(block);
  return out.flatMap(broken);
}

/** One signature of the library. Whatever is changed is kept at once. */
function Edit(props: { id: number; onGone: () => void }) {
  const id = untracked(() => props.id), old = untracked(() => signatures().find((s) => s.id === id))!;
  const now = signal<Signature>(old), sure = signal(false), active = signal(0);
  let timer: ReturnType<typeof setTimeout> | undefined, gone = false;
  const save = () => { clearTimeout(timer); timer = undefined; if (!gone) attempt(ask("saveSignature", { signature: now() })); };
  const change = (c: Partial<Signature>) => { now.set({ ...now(), ...c }); clearTimeout(timer); timer = setTimeout(save, 400); };
  const editor = createRichEditor({ plugins: [starterKit()] });
  if (old.lines.length) editor.setContent(toDoc(old));
  editor.on("revision", () => {
    active.update((n) => n + 1);
    const rich = toRuns(editor.doc as Node);
    if (JSON.stringify(rich) === JSON.stringify(runs(now()))) return;
    change({ rich, lines: rich.map((l) => l.map((r) => r.text).join("")) });
  });
  // What was typed last is kept when the window closes, or another one is chosen.
  effect(() => () => { if (timer) save(); });
  const mark = (icon: typeof boldIcon, name: "bold" | "italic") => <IconButton id={`sign-${name}`} size={28} icon={icon} label={t(name)} on={(active(), editor.isActive(name))} onPress={() => { editor.run(toggleMark(name)); editor.focus(); active.update((n) => n + 1); }} />;
  return (
    <View>
      <View class="flex-row items-center gap-2">
        <Field id="signature-name" value={now().name} hint={t("signature_name")} most={40} onChange={(name) => change({ name })} />
        <If when={sure()} else={<Button id="signature-delete" label={t("delete")} onPress={() => sure.set(true)} />}>
          <Button id="signature-keep" label={t("cancel")} onPress={() => sure.set(false)} />
          <Button id="signature-sure" danger label={t("delete")} onPress={() => { gone = true; clearTimeout(timer); attempt(ask("deleteSignature", { id })); props.onGone(); }} />
        </If>
      </View>
      <View class="mt-3 rounded-lg border border-border bg-field">
        <RichEditor
          editor={editor}
          testID="signature-text"
          onContextMenu={(e) => popText(editor, e)}
          placeholder={t("signature_hint")}
          autoCorrect={false}
          class="min-h-[104px]"
          classes={{ content: "px-3 py-2", nodes: { paragraph: `leading-[19px] ${now().look === "mono" ? "font-mono text-[12px]" : now().look === "formal" ? "font-serif text-[13.5px]" : "text-[13px]"}` } }}
        />
        <View class="flex-row gap-0.5 border-t border-border px-1.5 py-0.5">{mark(boldIcon, "bold")}{mark(italicIcon, "italic")}</View>
      </View>
      <Text class="px-1 pt-4 pb-2 text-[12px] text-muted-foreground">{t("preview")}</Text>
      <View class="min-h-[72px] rounded-xl border border-border p-4"><If when={now().lines.some((l) => l.trim())} else={<Text class="text-[13px] text-tertiary">{t("signature_empty")}</Text>}><Signed of={now()} /></If></View>
      <View class="h-4" />
      <Card>
        <Line first label={t("signature_look")}><Choice id="look" value={now().look} options={LOOKS.map((value) => ({ value, label: t(`look_${value}`) }))} onChange={(look) => change({ look })} /></Line>
        <If when={now().look !== "plain"}>
          <View class="mx-3.5 flex-row gap-3 border-t border-border">
            <Text class="w-[86px] pt-3 text-[13px] text-foreground">{t("label_color")}</Text>
            <View class="flex-1"><Colors value={now().color} onPick={(color) => change({ color })} /></View>
          </View>
        </If>
      </Card>
      <Text class="px-1 pt-4 pb-2 text-[12px] text-muted-foreground">{t("signature_use")}</Text>
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={accounts()}>{(a) => <Chip many id={`use-${a().email}`} label={boxOf(a().email)} color={a().color} on={a().signature === id} onPress={() => attempt(ask("useSignature", { email: a().email, id: a().signature === id ? null : id }))} />}</Each>
      </View>
    </View>
  );
}

/** The AI's side: the user says what they want, it asks what it cannot know, then shows several to choose from. */
function Designer(props: { email: string; now?: Signature; onChosen: (id: number) => void }) {
  const wish = signal(""), work = task();
  const questions = signal<Question[]>([]), said = signal<Record<number, string>>({}), designs = signal<Design[]>([]);
  let seen: string[][] = [];
  const design = (again = false) => void work.run(async () => {
    // Somebody with a signature who says what to change has said enough.
    if (!again && !questions().length && !designs().length && !props.now?.lines.length) {
      const q = await ask("askSignature", { email: props.email, wish: wish() });
      if (q.length) { questions.set(q); return; }
    }
    const answers = questions().flatMap((q, i) => (said()[i]?.trim() ? [{ ask: q.ask, answer: said()[i].trim() }] : []));
    const l = await ask("designSignatures", { email: props.email, wish: wish(), answers, now: props.now?.lines.length ? props.now : undefined, seen: again ? seen : undefined });
    seen = [...seen, ...l.map((s) => s.lines)];
    designs.set(l);
  }, explain);
  const choose = (s: Design) => {
    // The one it was made from stays in the list; the mailboxes that had it get the new one.
    const use = accounts().filter((a) => (props.now ? a.signature === props.now.id : a.email === props.email && a.signature === undefined)).map((a) => a.email);
    attempt(ask("saveSignature", { signature: s, use }).then((one) => props.onChosen(one.id)));
  };
  return (
    <View class="mb-5 rounded-xl bg-muted p-3.5" style={{ borderCurve: "continuous" }} testID="designer">
      <If when={hasAi()} else={<View class="flex-row items-center gap-3"><Text class="flex-1 text-[12px] text-muted-foreground">{t("need_ai")}</Text><Button id="designer-ai" label={t("set_up_ai")} onPress={() => openSettings("ai")} /></View>}>
        <View class="flex-row items-center gap-2">
          <Field id="signature-wish" focus value={wish()} hint={t(props.now?.lines.length ? "signature_change_hint" : "signature_wish_hint")} onChange={wish.set} onSubmit={() => design()} />
          <If when={!questions().length || designs().length}><Button id="signature-design" primary label={t(work.busy() ? "designing" : "design")} disabled={work.busy()} onPress={() => design()} /></If>
        </View>
        <If when={questions().length && !designs().length}>
          <Each of={questions()}>
            {(q, i) => (
              <View class="pt-3.5" testID={`question-${i()}`}>
                <Text class="pb-1.5 text-[13px] text-foreground">{q().ask}</Text>
                <View class="flex-row flex-wrap items-center gap-1.5">
                  <Each of={q().options}>{(o) => <View role="radio" accessibilityState={{ checked: said()[i()] === o() }} onPress={() => said.set({ ...said(), [i()]: said()[i()] === o() ? "" : o() })} class="h-6 justify-center rounded-full bg-control px-2.5" style={{ backgroundColor: said()[i()] === o() ? accent() : undefined }}><Text class="text-[12px]" classList={{ "text-white": said()[i()] === o(), "text-foreground": said()[i()] !== o() }}>{o()}</Text></View>}</Each>
                  <View class="min-w-[180px] flex-1 flex-row"><Field id={`answer-${i()}`} value={q().options.includes(said()[i()]) ? "" : said()[i()] ?? ""} hint={t("own_words")} onChange={(v) => said.set({ ...said(), [i()]: v })} onSubmit={() => design()} /></View>
                </View>
              </View>
            )}
          </Each>
          <View class="flex-row items-center gap-3 pt-3.5">
            <Button id="signature-answer" primary label={t(work.busy() ? "designing" : "show_designs")} disabled={work.busy()} onPress={() => design()} />
            <Text class="flex-1 text-[12px] text-muted-foreground">{t("skip_any")}</Text>
          </View>
        </If>
        <If when={designs().length}>
          <Each of={designs()}>
            {(s, i) => (
              <View class="mt-3 flex-row items-center gap-3 rounded-xl bg-background p-4" style={{ borderCurve: "continuous" }} testID={`design-${i()}`}>
                <View class="flex-1"><Signed of={s()} /></View>
                <Button id={`choose-${i()}`} label={t("use_design")} onPress={() => choose(s())} />
              </View>
            )}
          </Each>
          <View class="flex-row pt-3"><Button id="more-designs" label={t(work.busy() ? "designing" : "more_designs")} disabled={work.busy()} onPress={() => design(true)} /></View>
        </If>
        <If when={work.error()}><View selectable class="px-1 pt-2"><Text class="text-[12px] text-warning">{work.error()}</Text></View></If>
      </If>
    </View>
  );
}

function Signatures(props: { email: string }) {
  const email = untracked(() => props.email);
  const chosen = signal<number | null>(untracked(() => accounts().find((a) => a.email === email)?.signature ?? signatures()[0]?.id ?? null));
  const helping = signal(untracked(() => !signatures().length));
  const one = () => signatures().find((s) => s.id === chosen());
  const choose = (id: number) => { chosen.set(id); helping.set(false); };
  const add = () => attempt(ask("saveSignature", { signature: { name: `${t("signature")} ${signatures().length + 1}`, lines: [], look: "plain", color: "#3b6ea5" }, use: accounts().filter((a) => a.email === email && a.signature === undefined).map((a) => a.email) }).then((s) => choose(s.id)));
  return (
    <View class="flex-1 flex-row bg-background">
      <View class="w-[184px] border-r border-border bg-muted p-2.5">
        <Scroll style={{ flex: 1 }}>
          <Each of={signatures()} key={(s) => s.id}>
            {(s) => (
              <View role="button" testID={`pick-${s().id}`} accessibilityState={{ selected: chosen() === s().id }} onPress={() => choose(s().id)} class="mb-0.5 rounded-lg px-2.5 py-1.5" style={{ backgroundColor: chosen() === s().id ? accent() : undefined }}>
                <Text class="text-[13px]" classList={{ "text-white": chosen() === s().id, "text-foreground": chosen() !== s().id }} style={{ numberOfLines: 1 }}>{s().name || t("signature")}</Text>
                <Text class="text-[11px]" classList={{ "text-white/80": chosen() === s().id, "text-muted-foreground": chosen() !== s().id }} style={{ numberOfLines: 1 }}>{accounts().filter((a) => a.signature === s().id).map((a) => boxOf(a.email)).join("、") || " "}</Text>
              </View>
            )}
          </Each>
        </Scroll>
        <View class="items-start pt-2"><Button id="signature-new" label={t("new_signature")} onPress={add} /></View>
      </View>
      <Scroll style={{ flex: 1 }}><View class="p-5">
        <View class="flex-row items-center pb-3">
          <Text class="flex-1 text-[12px] text-muted-foreground">{one() ? t("signature_kept") : t("signature_first")}</Text>
          <Button id="signature-help" icon={sparkle} tinted={helping()} label={t("signature_ai")} onPress={() => helping.set(!helping())} />
        </View>
        <If when={helping()}><Each of={[one()]} key={(s) => s?.id ?? 0}>{(s) => <Designer email={email} now={s()} onChosen={choose} />}</Each></If>
        <Each of={one() ? [chosen()!] : []} key={(id) => id}>{(id) => <Edit id={id()} onGone={() => chosen.set(signatures().find((s) => s.id !== id())?.id ?? null)} />}</Each>
      </View></Scroll>
    </View>
  );
}
export const openSignatures = (email: string) =>
  void Window.open(() => <Signatures email={email} />, { id: "signatures", title: t("signatures"), defaultSize: { width: 760, height: 640 }, minSize: { width: 640, height: 480 }, maximizable: false, closeOnEscape: true });

/** The menu of a mail being written: which signature stands under it. */
export const popSignatures = (o: { now?: number; email: string; pick: (id: number | null) => void }, at?: { x: number; y: number }) => void Menu.popup([
  ...signatures().map((s): MenuItem => ({ label: s.name || t("signature"), checked: s.id === o.now, onSelect: () => o.pick(s.id) })),
  ...(signatures().length ? [{ label: t("no_signature"), checked: o.now === undefined, onSelect: () => o.pick(null) }, { type: "separator" as const }] : []),
  { label: t("manage_signatures"), onSelect: () => openSignatures(o.email) },
], at);
