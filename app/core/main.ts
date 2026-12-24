// The core as a program. Beside a window: one JSON request a line on standard input, one JSON answer or event a line on standard output.
// `signin`: the sign-in in the browser, beside a window. `serve`: on a server, for windows elsewhere. `link`: prints the address of that server again.
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { bridge } from "./bridge";
import { seedDemo } from "./demo";
import { type Answer, Gate, Host, type Question, wrong } from "./host";
import { linkOf, PORT } from "./link";
import { MICROSOFT, signIn } from "./microsoft";
import { leaveServer, remoteOf, tryServer, useServer } from "./place";
import { filed, keychain, memory } from "./secrets";
import { key, serve, tailscale } from "./serve";
import { Store } from "./store";
import { MailError } from "./wire";

const option = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
// `--demo=N` repeats the sample mail N times, to measure a large inbox.
const demo = process.argv.some((a) => a.startsWith("--demo"));

// `--microsoft=JSON`: another place to sign in, for the tests.
const place = () => ({ ...MICROSOFT, ...JSON.parse(option("microsoft") ?? "{}") });

/** Has the person sign in with the browser of this computer, says who it was, and ends. `--calendar`: they are to allow the calendar too; `--hint=ADDRESS`: who is to sign in. It touches no keys and no mail, and gives up when the window lets go of it. */
async function enter() {
  const say = (o: object) => process.stdout.write(`${JSON.stringify(o)}\n`), c = new AbortController();
  void (async () => { for await (const _ of Bun.stdin.stream()) { /* only its end counts */ } c.abort(); })();
  try { say({ who: await signIn({ place: place(), open: (url) => say({ open: url }), signal: c.signal, zh: option("lang") !== "en", calendar: process.argv.includes("--calendar"), hint: option("hint") }) }); }
  catch (e) { say({ error: wrong(null, e).error }); }
  // The page that says it is done still has to reach the browser.
  await Bun.sleep(300);
  process.exit(0);
}

async function window() {
  const dir = option("data") ?? ".";
  // Window tests run in a folder of their own, and must not reach the person's real keys.
  const testing = /[\\/]nsh-test-/.test(resolve(dir));
  if (!demo) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const say = (o: object) => process.stdout.write(`${JSON.stringify(o)}\n`);
  process.on("unhandledRejection", (e) => say({ event: "error", message: String((e as Error)?.message ?? e) }));
  const secrets = demo ? memory() : testing ? filed(join(dir, "secrets.json")) : keychain;
  const remote = demo ? null : remoteOf(dir);
  const outbox = join(resolve(dir), "outbox");
  const there = remote && bridge({ remote, secrets, say, outbox });
  let here: Host | null = null;
  const gate = new Gate();
  if (!there) {
    const store = new Store(demo ? ":memory:" : join(dir, "mail.sqlite"));
    if (option("lang") === "en") store.first = "en";
    if (demo) seedDemo(store, Math.max(1, Number(option("demo")) || 1));
    here = new Host(store, secrets, say, demo, { outbox, microsoft: place() });
    here.start();
  }

  async function answer(q: Question): Promise<Answer> {
    try {
      const p = q.params ?? {};
      if (q.method === "server") return { id: q.id, result: there ? there.state : { address: null, state: "here" } };
      if (q.method === "tryServer") return { id: q.id, result: { ...(await tryServer(p.link)), here: here?.store.accounts().filter((a) => a.kind !== "demo").length ?? 0 } };
      if (q.method === "useServer") {
        if (!here || demo) throw new Error("This window has a server already");
        // Nothing may change any more while it is copied. The window starts anew afterwards, whichever way this ends.
        if (p.bring) {
          if (!(await gate.close(20_000))) throw new MailError("Something is still being done here", "busy");
          await here.close();
        }
        await useServer({ dir, secrets, store: here.store, link: p.link, bring: p.bring });
        return { id: q.id, result: null };
      }
      if (q.method === "leaveServer") { await leaveServer(dir, secrets); return { id: q.id, result: null }; }
      return await gate.pass(() => (there ?? here!).answer(q));
    } catch (e) { return wrong(q.id, e); }
  }
  let rest = "";
  const decoder = new TextDecoder();
  for await (const chunk of Bun.stdin.stream()) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = lines.pop()!;
    for (const l of lines) if (l.trim()) {
      let q: Question;
      try { q = JSON.parse(l); } catch (e) { say(wrong(null, e)); continue; }
      void answer(q).then(say);
    }
  }
  // The window is gone: finish what was asked, then stop.
  await (there ?? here!).close();
  process.exit(0);
}

async function server(only: boolean) {
  const dir = resolve(option("data") ?? join(homedir(), ".local/share/mailo"));
  const listen = option("listen") ?? "", m = listen.match(/^(.*?)(?::(\d+))?$/)!, port = Number(m[2] ?? PORT);
  let host = m[1] || tailscale() || "127.0.0.1";
  if (host === "tailscale") {
    // After a start of the machine its address comes up a little later.
    for (let told = false; !(host = tailscale() ?? ""); told = true) { if (only) { console.error("This machine has no Tailscale address yet"); process.exit(3); } if (!told) console.log("Waiting for Tailscale…"); await Bun.sleep(2000); }
  }
  // Inside a container the address outside is not known.
  const outside = option("address") ?? host;
  if (only) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const link = linkOf({ host: outside, port, tls: false }, key(dir));
    // `--check`: only once the server really answers there.
    if (process.argv.includes("--check")) await tryServer(link).catch((e) => { console.error((e as Error).message); process.exit(4); });
    console.log(link);
    return;
  }
  process.on("unhandledRejection", (e) => console.error(String((e as Error)?.message ?? e)));
  let s: ReturnType<typeof serve>;
  try { s = serve({ dir, host, port, demo, log: (l) => console.log(l) }); } catch (e) { console.error((e as Error).message); process.exit(1); }
  console.log(`mailo is running on ${host}:${s.port}. Its address, with the key, is printed by: link`);
  let ending = false;
  for (const sign of ["SIGINT", "SIGTERM"] as const) process.on(sign, () => { if (ending) return; ending = true; void s.stop().then(() => process.exit(0)); });
}

const what = process.argv.slice(2).find((a) => !a.startsWith("-"));
void (what === "signin" ? enter() : what === "serve" || what === "link" ? server(what === "link") : window());
