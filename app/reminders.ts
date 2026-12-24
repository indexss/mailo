import type { Dated, Reminder, Reminders } from "./core/types";

export const minutes = [0, 5, 10, 15, 30, 60], days = [0, 1];
const minute = 60_000;
export const shelfKey = (of: string, calendar: string) => JSON.stringify([of, calendar]);
export const eventKey = (e: Dated) => JSON.stringify([e.of, e.calendar, e.id]);
export const startOf = (e: Dated) => "start" in e.when ? e.when.start : new Date(`${e.when.day}T00:00`).getTime();
export const canSnooze = (e: Dated, now: number) => startOf(e) <= now + 86_400_000 && now < ("start" in e.when ? e.when.end : new Date(`${e.when.until}T00:00`).getTime());
export const later = (e: Dated, now: number): Reminder => ({ later: { start: startOf(e), at: now + 5 * minute } });
export const ruleFor = (r: Reminders, shelf?: string, event?: string) => ({
  timed: [15], days: [] as number[], ...r.all, ...(shelf && r[shelf]), ...(event && r[event]),
});
export function changed(r: Reminders, key: string, rule: Reminder): Reminders {
  const next = { ...r, [key]: rule };
  if (!Object.keys(rule).length) delete next[key];
  return next;
}

/** Keep just enough to follow a press after a restart. A changed start gets a fresh reminder. */
type Receipt = { through: number; start: number; event: string; id: string };
export type Receipts = Record<string, Receipt>;
export function due(events: Dated[], rules: Reminders, seen: Receipts, now: number, visible?: Set<string>) {
  const ring: { e: Dated; key: string; receipt: Receipt }[] = [];
  let next = Infinity;
  const checked = new Set<string>();
  for (const e of events) {
    if (e.off || e.answer === "declined") continue;
    const shelf = shelfKey(e.of, e.calendar);
    if (visible && !visible.has(shelf)) continue;
    const start = startOf(e), event = eventKey(e), key = JSON.stringify([e.uid || event, start]);
    if (checked.has(key)) continue;
    checked.add(key);
    const rule = ruleFor(rules, shelf, event), through = seen[key]?.through ?? 0;
    let last = 0;
    const consider = (at: number) => {
      if (at <= through) return;
      if (at > now) next = Math.min(next, at);
      else last = Math.max(last, at);
    };
    const snooze = rule.later;
    if (snooze && snooze.start === start && snooze.at > through && (now < start || now < snooze.at + 5 * minute)) {
      consider(snooze.at);
      if (now < snooze.at) continue;
    }
    if ("start" in e.when) {
      for (const n of rule.timed) {
        // Allow for timer drift at the start, but never catch up on earlier alerts once it began.
        if (now < start || (n === 0 && now < start + minute)) consider(start - n * minute);
      }
    } else {
      for (const n of rule.days) {
        const d = new Date(start);
        d.setDate(d.getDate() - n);
        const at = d.setHours(9);
        if (now < d.setHours(24)) consider(at);
      }
    }
    if (last) ring.push({ e, key, receipt: { through: last, start, event, id: seen[key]?.id ?? `remind:${now}:${ring.length}` } });
  }
  return { ring, next };
}
