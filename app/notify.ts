import type { Arrival } from "./core/types";

/** `subtitle`: a line of its own where the system has one for us. */
export type Told = { id: string; title: string; subtitle: string; body: string; avatar?: Arrival["avatar"] };
/** So many at once get a notification each. */
const EACH = 3;

/** Turns mail that came in into notifications, which say what its card says: who, to which mailbox, title and summary. One for each, or one for all when a pile arrives, as after a night's sleep. */
export function group(show: (n: Told) => void, box: (email: string) => string, many: (n: number) => string, untitled: () => string, now = Date.now) {
  let pile: Arrival[] = [];
  let last = 0;
  return (mails: Arrival[]) => {
    if (now() - last > 10_000) pile = [];
    last = now();
    pile = [...pile, ...mails];
    if (pile.length > EACH) return show({ id: "many", title: many(pile.length), subtitle: "", body: [...new Set(pile.map((m) => m.from))].slice(0, 5).join(", ") });
    for (const m of mails) show({ id: `mail:${m.id}`, title: box(m.account) ? `${m.from} · ${box(m.account)}` : m.from, subtitle: m.subject || untitled(), body: m.snippet.slice(0, 160), avatar: m.avatar });
  };
}
