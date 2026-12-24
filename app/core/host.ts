// The engine with all that keeps it going, wherever it runs: beside the window, or on a server.
import { Engine } from "./engine";
import type { Secrets } from "./secrets";
import type { Store } from "./store";
import type { Event } from "./types";
import { MailError } from "./wire";

export const METHODS = new Set(["day", "respond", "waiting", "calendar", "offered", "letGo", "findEvents", "planEvent", "createEvent", "changeEvent", "forgetEvent", "calendars", "near", "addCalendar", "setCalendar", "makeCalendar", "removeCalendar", "state", "addAccount", "removeAccount", "sync", "folders", "older", "wake", "list", "body", "images", "act", "digest", "saveAttachment", "contacts", "attach", "send", "saveDraft", "drafts", "deleteDrafts", "todos", "addTodo", "setTodo", "removeTodo", "saveLabel", "removeLabel", "labelMail", "putMarks", "spare", "setRules", "setView", "setColor", "saveSignature", "deleteSignature", "useSignature", "askSignature", "designSignatures", "ideas", "dropIdea", "setIdeas", "compose", "setLanguage", "setReadFirst", "readPast", "translateMail", "setAi", "briefing", "makeBriefing", "countBetween", "makeTodo", "setMemory", "talk", "say", "decide", "undo", "stopTalk", "newTalk", "complete", "translate"]);
export type Question = { id: unknown; method: string; params?: any };
export type Answer = { id: unknown; result?: unknown; error?: { message: string; kind: string | null } };
export const wrong = (id: unknown, e: unknown): Answer => ({ id, error: { message: (e as Error).message, kind: e instanceof MailError ? e.kind : null } });

/** Lets work through, or holds it back while everything is carried elsewhere. */
export class Gate {
  private shut: Promise<void> | null = null;
  private lift = () => {};
  private inside = 0;
  async pass<T>(work: () => Promise<T>): Promise<T> {
    while (this.shut) await this.shut;
    this.inside++;
    try { return await work(); } finally { this.inside--; }
  }
  /** Nothing gets in any more. Waits for what is inside; when that takes too long all goes on as before, and it says no. */
  async close(ms: number): Promise<boolean> {
    this.shut ??= new Promise((done) => (this.lift = done));
    for (const end = Date.now() + ms; this.inside && Date.now() < end; ) await Bun.sleep(20);
    if (this.inside) this.open();
    return !this.inside;
  }
  open() { this.shut = null; this.lift(); }
}

export class Host {
  readonly engine: Engine;
  private soon: ReturnType<typeof setTimeout> | undefined;
  private next: ReturnType<typeof setTimeout> | undefined;
  private over = false;
  constructor(readonly store: Store, secrets: Secrets, emit: (e: Event) => void, private demo = false, options: ConstructorParameters<typeof Engine>[3] = {}) {
    this.engine = new Engine(store, secrets, (e) => {
      emit(e);
      // The AI may just have finished with the mail a briefing was waiting for.
      if (!demo && e.event === "state" && !this.over) { clearTimeout(this.soon); this.soon = setTimeout(() => this.brief(), 5000); }
    }, options);
  }
  /** The sample mailbox knows nothing of the drafts whose files lie in the same place. */
  start() { if (this.demo) return; this.engine.sweep(); void this.engine.sync(); }
  /** Writes the briefing when one is due, and sleeps until the next one is. */
  brief() {
    if (this.over || this.demo) return;
    void this.engine.tick();
    clearTimeout(this.next);
    const now = new Date();
    const at = [9, 14, 33].map((h) => new Date(now).setHours(h, 0, 5, 0)).find((t) => t > now.getTime())!;
    this.next = setTimeout(() => this.brief(), at - now.getTime());
  }
  async answer(q: Question): Promise<Answer> {
    try {
      if (!METHODS.has(q.method)) throw new Error(`Unknown method ${q.method}`);
      return { id: q.id, result: (await (this.engine as any)[q.method](q.params ?? {})) ?? null };
    } catch (e) { return wrong(q.id, e); }
  }
  async close(ms?: number) {
    this.over = true;
    clearTimeout(this.soon);
    clearTimeout(this.next);
    await this.engine.close(ms);
  }
}
