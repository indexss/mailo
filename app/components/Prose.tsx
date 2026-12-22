import { Text, View } from "nsh";
import { relink } from "../core/links";
import { accent, attempt, glow, openFrom, openId, type Mail } from "../state";
import { Avatar } from "./Avatar";

type Part = { id: number; text: string; bold?: boolean };
const cut = (text: string): Part[] => relink(text).split(/(\[\[\d+\|[^\]]*\]\]|\*\*[^*\n]+\*\*)/).filter(Boolean).map((p) => {
  const link = p.match(/^\[\[(\d+)\|([^\]]*)\]\]$/);
  return link ? { id: Number(link[1]), text: link[2] } : /^\*\*.+\*\*$/.test(p) ? { id: 0, text: p.slice(2, -2), bold: true } : { id: 0, text: p };
});

/** A paragraph whose `[[id|words]]` open the mail they speak of. `at`: the place to come back to and light up. `faces`: who wrote those mails, to stand before the words. */
export function Prose(props: { text: string; class: string; at?: string; faces?: Record<number, Mail["avatar"]> }) {
  return (
    <Text class={props.class}>
      <Each of={cut(props.text)}>
        {(p, i) => (
          <If when={p().id} else={<If when={p().bold} else={<>{p().text}</>}><Text class="font-semibold">{p().text}</Text></If>}>
            <If when={props.faces?.[p().id]}><View testID={`face-${p().id}`} style={{ width: 22, height: 17, verticalAlign: "middle" }}><Avatar of={props.faces![p().id]} size={17} /></View></If>
            <Text testID={`link-${p().id}`} style={{ color: accent(), backgroundColor: props.at ? glow(`${props.at}.${i()}`) : undefined }} onPress={() => attempt(props.at ? openFrom(`${props.at}.${i()}`, p().id) : openId(p().id))}>{p().text}</Text>
          </If>
        )}
      </Each>
    </Text>
  );
}

type Piece = { kind: "text" | "head" | "item" | "table"; text: string; mark?: string; rows?: string[][] };
/** The few marks the assistant writes with: headings, lists, tables. */
export function pieces(text: string): Piece[] {
  const out: Piece[] = [];
  // Half a link, while the words are still coming, is not for reading.
  for (const line of text.replace(/\[\[[^\]]*\]?$/, "").split("\n")) {
    const l = line.trim();
    const last = out.at(-1);
    if (!l) { if (last?.kind === "text" && last.text) out.push({ kind: "text", text: "" }); continue; }
    if (/^\|.*\|?$/.test(l)) {
      // A link has a bar of its own, and a bar behind a stroke is a plain one.
      const cells = l.replace(/^\||\|$/g, "").replace(/\[\[(\d+)\\?\|/g, "[[$1\u0000").replace(/\\\|/g, "\u0000").split("|").map((c) => c.trim().replace(/\u0000/g, "|"));
      if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
      if (last?.kind === "table") last.rows!.push(cells); else out.push({ kind: "table", text: "", rows: [cells] });
      continue;
    }
    const head = l.match(/^#{1,4}\s+(.*)$/), item = l.match(/^(?:[-*•]|(\d+[.)]))\s+(.*)$/);
    if (head) out.push({ kind: "head", text: head[1] });
    else if (item) out.push({ kind: "item", text: item[2], mark: item[1] });
    else if (last?.kind === "text" && last.text) last.text += `\n${l}`;
    else if (last?.kind === "text") last.text = l;
    else out.push({ kind: "text", text: l });
  }
  return out.filter((p) => p.kind === "table" || p.text);
}

const BODY = "text-[13px] leading-[20px] text-foreground";
function Table(props: { rows: string[][] }) {
  const columns = () => props.rows[0].length;
  const number = (c: number) => props.rows.length > 1 && props.rows.slice(1).every((r) => /^[\s\d.,:+\-¥$€£%A-Z]*\d[\s\d.,:+\-¥$€£%A-Z]*$/.test(r[c] ?? "") || !r[c]);
  return (
    <View class="my-1.5 rounded-lg border border-border">
      <Each of={props.rows}>
        {(row, i) => (
          <View class="flex-row gap-2.5 px-2.5 py-1.5" classList={{ "border-t border-border": i() > 0 }}>
            <Each of={Array.from({ length: columns() }, (_, c) => row()[c] ?? "")}>
              {(cell, c) => (
                <View style={{ flex: c() === 0 ? 1.3 : 1 }}>
                  <Prose text={cell()} class={`text-[12px] leading-[17px] ${i() === 0 ? "font-medium text-muted-foreground" : "text-foreground tabular-nums"} ${number(c()) ? "text-right" : ""}`} />
                </View>
              )}
            </Each>
          </View>
        )}
      </Each>
    </View>
  );
}
export function Rich(props: { text: string }) {
  return (
    <View selectable>
      <Each of={pieces(props.text)}>
        {(p, i) => (
          <>
            <If when={p().kind === "head"}><Prose text={p().text} class={`text-[14px] leading-[20px] font-semibold text-foreground ${i() ? "pt-3 pb-1" : "pb-1"}`} /></If>
            <If when={p().kind === "text"}><View class="py-[3px]"><Prose text={p().text} class={BODY} /></View></If>
            <If when={p().kind === "item"}>
              <View class="flex-row gap-2 py-px pl-0.5">
                <If when={p().mark} else={<View class="mt-[8px] h-1 w-1 rounded-full bg-muted-foreground" />}><Text class="text-[13px] leading-[20px] text-muted-foreground tabular-nums">{p().mark!}</Text></If>
                <View class="flex-1"><Prose text={p().text} class={BODY} /></View>
              </View>
            </If>
            <If when={p().kind === "table"}><Table rows={p().rows!} /></If>
          </>
        )}
      </Each>
    </View>
  );
}
