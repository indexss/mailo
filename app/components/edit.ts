import { Clipboard } from "nsh";
import { insertText, selectAll, type createRichEditor } from "nsh/base";
import { Menu } from "nsh/desktop";
import { t } from "nsh/i18n";
import { attempt } from "../state";

/** The menu of a right click in a text that is being written. The keys for the same are the system's own. */
export function popText(editor: ReturnType<typeof createRichEditor>, e: { pagePosition: { x: number; y: number } }) {
  const s = editor.selection as { type: string; anchor?: number; head?: number };
  const from = s.anchor === undefined ? undefined : Math.min(s.anchor, s.head ?? s.anchor), to = s.anchor === undefined ? undefined : Math.max(s.anchor, s.head ?? s.anchor);
  const text = from !== undefined && from === to ? "" : editor.textBetween(from, to, "\n"), fixed = () => !editor.isEditable;
  // Nothing is taken out before the clipboard has it.
  const copy = async () => { if ((await Clipboard.writeText(text)) === "failed") throw new Error(t("copy_failed")); };
  void Menu.popup([
    { label: t("cut"), disabled: !text || fixed(), onSelect: () => attempt(copy().then(() => { if (!fixed()) editor.run(insertText("")); })) },
    { label: t("copy"), disabled: !text, onSelect: () => attempt(copy()) },
    { label: t("paste"), disabled: fixed(), onSelect: () => attempt(Clipboard.readText().then((x) => { if (x && !fixed()) editor.pasteText(x); })) },
    { type: "separator" },
    { label: t("select_all"), onSelect: () => { editor.run(selectAll()); editor.focus(); } },
  ], e.pagePosition);
}
