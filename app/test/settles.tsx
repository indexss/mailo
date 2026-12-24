import { effect, untracked } from "nsh";
import "../App";
import { offers } from "../state";

// The whole app, but the sample mail about a dinner settles whole days instead of an evening.
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, "0")).join("-"); };
effect(() => {
  const o = offers();
  if (o?.list.some((e) => "start" in e.when)) untracked(() => offers.set({ id: o.id, list: o.list.map((e) => ({ ...e, title: "Summer school", where: "Berlin", when: { day: day(3), until: day(5) } })) }));
});
