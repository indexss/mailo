import { Storage } from "nsh";
import process from "process";
import { CALENDAR_ASKS, SIGN_IN_AGAIN } from "../core/types";

// Stands between the window and the core with the sample mail, and says what that one never would: that Microsoft wants to be asked again.
// `says`: how something ended that the assistant was to do. The sign-in only repeats what it was started with.
const real = process.spawn, says = await Storage.getItem("says"), box = "me@gmail.example", of = "ms:double", id = "main";
const made = { of, calendar: id, title: "Run", when: { day: "2030-01-01", until: "2030-01-02" }, where: "", people: [] };
const ENDS: Record<string, object> = { created: { event: "created", ok: false, made }, responded: { event: "responded", ok: false, answer: "accepted", title: "Meeting" }, shelved: { event: "shelved", ok: false, name: "Sport" } };
const double = (line: string) => {
  const m = JSON.parse(line), r = m.result;
  if (r?.accounts) Object.assign(r.accounts.find((a: { email: string }) => a.email === box), { status: "error", error: SIGN_IN_AGAIN });
  if (r?.homes) Object.assign(r, { homes: [{ of, whose: box, microsoft: true, making: [] }], list: [{ of, id, name: "Mine", whose: box, color: "#0a84ff", hidden: false, may: true, into: true, kind: "account", at: Date.now(), error: CALENDAR_ASKS }], undone: [{ id: "1", made, reason: CALENDAR_ASKS }] });
  return JSON.stringify(m);
};
(process as { spawn: unknown }).spawn = (program: string, args: string[], o: object) => {
  if (args[0] === "signin") return { write() {}, end() {}, on(what: string, f: (line: string) => void) { if (what === "stdout") setTimeout(() => f(JSON.stringify({ error: { message: `started with ${args.slice(1).join(" ")}.`, kind: "refused" } })), 50); } };
  const child = real(program, args, o as never);
  return { write: (s: string) => child.write(s), end: () => child.end(), on(what: string, f: (line: string) => void) {
    if (what !== "stdout") return child.on(what as "exit", f as never);
    child.on("stdout", (line: string) => f(double(line)));
    if (says) setTimeout(() => f(JSON.stringify({ ...ENDS[says], reason: CALENDAR_ASKS })), 1500);
  } };
};
