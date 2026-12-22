// An office for the agent's tests: a mailbox, the engine, and an AI that follows a script.
import { afterEach, expect } from "bun:test";
import { join } from "node:path";
import { Engine } from "../engine";
import { memory, type Secrets } from "../secrets";
import { Store } from "../store";
import type { Event, TalkItem } from "../types";
import { ca, FakeMail, fakeAi, temporary, toolTurn } from "./fake";

export const running: { engine: Engine; ai?: { stop: () => void } }[] = [];
afterEach(async () => { for (const r of running.splice(0)) { await r.engine.close(200); r.ai?.stop(); } });
export async function until(what: () => unknown, ms = 4000) {
  const end = Date.now() + ms;
  while (!(await what())) { if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`); await Bun.sleep(5); }
}
export const letter = (n: number, o: { from?: string; subject?: string; body?: string; refs?: string } = {}) =>
  `From: ${o.from ?? `Person ${n} <p${n}@example.org>`}\nTo: me@x.org\nSubject: ${o.subject ?? `Mail ${n}`}\nMessage-ID: <${n}@example.org>\n${o.refs ? `References: ${o.refs}\n` : ""}Date: Mon, 7 Dec 2026 10:00:00 +0100\nContent-Type: text/plain; charset=utf-8\n\n${o.body ?? `Body ${n}`}\n`;

export type Step = (results: { content: any; error: boolean }[], body: any) => { text?: string; calls?: [string, object][] } | Response;
/** A mailbox with an AI that follows `steps` when it plays the agent. */
export async function office(kind: "anthropic" | "openai", fill: (m: FakeMail) => void, steps: Step[], other?: (q: any) => unknown, o: { server?: FakeMail; secrets?: Secrets; patience?: number } = {}) {
  const server = o.server ?? new FakeMail("me@x.org", "pw");
  fill(server);
  await server.start();
  const events: Event[] = [], asked: any[] = [], bodies: any[] = [];
  const store = new Store(":memory:");
  const engine = new Engine(store, o.secrets ?? memory(), (e) => events.push(structuredClone(e)), { ca, downloads: join(temporary, "Downloads"), patience: o.patience });
  const service = fakeAi((q) => {
    if (q.user === "Say OK.") return "OK";
    if (q.body.tools) {
      bodies.push(structuredClone(q.body));
      const last = q.body.messages.slice(q.body.messages.findLastIndex((m: any) => m.role === "assistant") + 1);
      const results = kind === "anthropic" ? last.flatMap((m: any) => m.content).filter((c: any) => c.type === "tool_result").map((c: any) => ({ content: c.content, error: !!c.is_error })) : last.filter((m: any) => m.role === "tool").map((m: any) => ({ content: m.content, error: m.content.startsWith("Error: ") }));
      const s = steps.shift()?.(results, q.body) ?? { text: "Done." };
      return s instanceof Response ? s : toolTurn(q.path, s.text ?? "", s.calls);
    }
    asked.push(q);
    const own = other?.(q);
    if (own) return own;
    const m = JSON.parse(q.user);
    return { subject: `概括 ${m.subject}`, gist: "一句", points: ["一"], todo: /todo/.test(m.subject) ? `处理 ${m.subject}` : null, due: null, archive: false, recall: "谁", rule: null, labels: [], star: false };
  });
  running.push({ engine, ai: service });
  await engine.addAccount({ email: "me@x.org", name: "Me", password: "pw", imap: { host: "localhost", port: server.imapPort }, smtp: { host: "localhost", port: server.smtpPort } });
  const count = server.boxes.get("INBOX")!.mails.length;
  await until(() => engine.list({ view: "inbox", limit: 1 }).total >= Math.min(200, count));
  await engine.setAi({ kind, baseUrl: `${service.url}/v1`, model: "m", key: "k" });
  await until(async () => (await engine.state()).processing === 0 && engine.list({ view: "inbox", limit: 300 }).mails.some((m) => m.digest));
  const say = async (text: string, n = 50, here = {}) => { engine.say({ text, past: { "me@x.org": n }, look: { card_size: "medium" }, here }); await until(() => !engine.talk().busy); return engine.talk().items; };
  const plan = () => engine.talk().items.findLast((i) => i.kind === "plan") as TalkItem & { kind: "plan" };
  const rest = () => until(() => !engine.talk().busy);
  return { server, store, engine, events, asked, bodies, steps, say, plan, rest, id: (subject: string) => store.find({ words: [subject] })[0].id };
}
/** Every tool the model called was answered right after, as the services demand. */
export function sound(messages: any[]) {
  messages.forEach((m, i) => {
    const calls = Array.isArray(m.content) ? m.content.filter((c: any) => c.type === "tool_use").map((c: any) => c.id) : [];
    if (m.role === "assistant" && calls.length) expect(messages[i + 1].content.slice(0, calls.length).map((c: any) => c.tool_use_id)).toEqual(calls);
  });
}
export const chase = (m: FakeMail) => { for (let i = 1; i <= 5; i++) m.add("INBOX", letter(i, { from: "Chase <no-reply@chase.example>", subject: `Statement ${i}` })); m.add("INBOX", letter(9, { subject: "Dinner" })); };

