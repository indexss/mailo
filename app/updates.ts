// Getting a newer mailo from inside mailo: looks for one, fetches it, and puts it in place. It knows nothing of windows, so that the tests can try it.

export type Fresh = { version: string; /** What is new, with the few marks of the changelog. */ notes?: string | null; /** False where mailo may not replace itself. */ canInstall: boolean };
/** What does the work: the framework, or a stand-in in the tests. */
export type Source = { check(): Promise<Fresh | null>; download(heard: (p: { received: number; total?: number | null }) => void): Promise<void>; /** Ends mailo and starts the new one: it only comes back when that failed. */ install(): Promise<void> };
export type Update = { at: "none" | "looking" | "latest" | "there" | "loading" | "restarting"; fresh: Fresh | null; /** How much has arrived, in percent. */ part: number; wrong: "check" | "download" | "install" | "letters" | "changed" | null };
export const NONE: Update = { at: "none", fresh: null, part: 0, wrong: null };

const DAY = 86_400_000;
/** Whether it is time to look again. A clock that was set back does not put it off. */
export const due = (last: number, now: number) => now - last >= DAY || last > now;

export class Updates {
  now = NONE;
  private asking: Promise<boolean> | null = null;
  /** `writing`: whether a mail is being written. `hold`: nothing new may be begun, for mailo is about to end. */
  constructor(public source: Source, private o: { show: (u: Update) => void; writing: () => boolean; hold: (on: boolean) => void }) {}
  private put(u: Partial<Update>) { this.now = { ...this.now, ...u }; this.o.show(this.now); }
  private get away() { return this.now.at === "loading" || this.now.at === "restarting"; }

  /** Says whether an answer came. `quiet`: nobody asked, so nothing is said when none does. */
  look(quiet = false): Promise<boolean> {
    if (this.away) return Promise.resolve(false);
    if (!quiet) this.put({ at: "looking", wrong: null });
    // Only one at a time; who asks meanwhile gets the same answer.
    return (this.asking ??= this.ask().finally(() => { this.asking = null; }));
  }
  private async ask() {
    try {
      const fresh = await this.source.check();
      this.put({ at: fresh ? "there" : "latest", fresh, wrong: null });
      return true;
    } catch {
      if (this.now.at === "looking") this.put({ at: this.now.fresh ? "there" : "none", wrong: "check" });
      return false;
    }
  }

  /** `version`: the one the person said yes to. When another one has taken its place, that one is shown and waits for a yes of its own. */
  async install(version: string): Promise<void> {
    if (this.away) return;
    if (this.o.writing()) return this.put({ wrong: "letters" });
    // Every yes asks anew what there is: the version may have been withdrawn since, also one that was fetched already.
    if (!(await this.look()) || this.now.at !== "there" || !this.now.fresh) return;
    if (this.now.fresh.version !== version) return this.put({ wrong: "changed" });
    if (!this.now.fresh.canInstall) return;
    let step: "download" | "install" = "download";
    try {
      this.put({ at: "loading", part: 0, wrong: null });
      await this.source.download(({ received, total }) => { const part = total ? Math.min(100, Math.floor((received / total) * 100)) : 0; if (part !== this.now.part) this.put({ part }); });
      // One may have been begun while it came.
      if (this.o.writing()) return this.put({ at: "there", wrong: "letters" });
      step = "install";
      this.o.hold(true);
      this.put({ at: "restarting", wrong: null });
      await this.source.install();
    } catch {
      if (step === "install") this.o.hold(false);
      this.put({ at: "there", wrong: step });
    }
  }
}
