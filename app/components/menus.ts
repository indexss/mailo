import { Menu, type MenuItem } from "nsh/desktop";
import { t } from "nsh/i18n";
import { accounts, act, label, labels, pickAll, picked, type Draft, type Mail } from "../state";
import { answer, openDraft, removeDrafts } from "./Compose";
import { openLabel } from "./Settings";

export const labelItems = (ms: Mail[]): MenuItem[] => [
  ...labels().map((l) => { const on = ms.every((m) => m.labels.includes(l.id)); return { label: l.name, checked: on, onSelect: () => label(ms, l, !on) }; }),
  { type: "separator" as const },
  { label: t("new_label"), onSelect: () => openLabel() },
];
export const popDraft = (ds: Draft[], at?: { x: number; y: number }) => void Menu.popup([
  ds.length === 1 && { label: t("open_draft"), onSelect: () => openDraft(ds[0]) },
  { label: ds.length === 1 ? t("do_trash") : t("drafts_delete", { n: ds.length }), onSelect: () => removeDrafts(ds) },
  { type: "separator" },
  { label: t("select_all"), onSelect: pickAll },
], at);
/** What can be done with a mail, or with several at once: then it goes by the first. `list`: asked for in the list, where all can be picked. */
export function popMail(ms: Mail[], at?: { x: number; y: number }, list = false) {
  const [m] = ms;
  const answers: MenuItem[] = [
    { label: t("reply"), onSelect: () => void answer(m, "reply") },
    { label: t("reply_all"), onSelect: () => void answer(m, "all") },
    { label: t("forward"), onSelect: () => void answer(m, "forward") },
    { type: "separator" },
  ];
  // Folders belong to one account.
  const own = ms.every((x) => x.account === m.account) ? accounts().find((a) => a.email === m.account)?.folders ?? [] : [];
  const pins = labels().filter((l) => l.pinned).map((l): MenuItem => { const on = ms.every((x) => x.labels.includes(l.id)); return { label: t(on ? "out_of" : "into", { l: l.name }), onSelect: () => label(ms, l, !on) }; });
  void Menu.popup([
    ...(ms.length === 1 ? answers : []),
    ...(pins.length ? [...pins, { type: "separator" as const }] : []),
    m.folder !== "archive" && m.folder !== "sent" && { label: t("do_archive"), onSelect: () => act(ms, "archive") },
    m.folder !== "inbox" && m.folder !== "sent" && { label: t("to_inbox"), onSelect: () => act(ms, "inbox") },
    m.folder !== "trash" && { label: t("do_trash"), onSelect: () => act(ms, "trash") },
    own.length > 0 && m.folder !== "sent" && { label: t("move_to"), submenu: own.map((f) => ({ label: `${"    ".repeat(f.depth)}${f.name}`, disabled: ms.every((x) => x.folder === f.id), onSelect: () => act(ms, f.id) })) },
    { type: "separator" },
    { label: t(m.starred ? "unstar" : "star"), onSelect: () => act(ms, m.starred ? "unstar" : "star") },
    { label: t(m.unread ? "mark_read" : "mark_unread"), onSelect: () => act(ms, m.unread ? "read" : "unread") },
    { label: t("add_label"), submenu: labelItems(ms) },
    ...(list ? [{ type: "separator" as const }, { label: t("select_all"), onSelect: pickAll }, picked().size > 0 && { label: t("select_none"), onSelect: () => picked.set(new Set()) }] : []),
  ], at);
}
