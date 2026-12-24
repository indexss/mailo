// Microsoft mailboxes: signing in in the browser, tokens, new mail the moment it is there, and sending without SMTP.
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Engine } from "../engine";
import { readLink } from "../link";
import { signIn, Tokens } from "../microsoft";
import { memory } from "../secrets";
import { serve } from "../serve";
import { Store } from "../store";
import { IMAP_OFF, NOT_REGISTERED, SIGN_IN_AGAIN, SIGN_IN_STOPPED, TOO_BIG, type Event } from "../types";
import { ca, FakeMail, FakeMicrosoft, temporary } from "./fake";
import { letter, until } from "./office";

const ME = "mia@outlook.example";
const closing: (() => unknown)[] = [];
afterEach(async () => { for (const c of closing.splice(0).reverse()) await c(); });
async function town() {
  const box = await new FakeMail(ME, "").start(), ms = new FakeMicrosoft(ME, box);
  for (let i = 1; i <= 3; i++) box.add("INBOX", letter(i));
  closing.push(() => { ms.stop(); box.drop(); });
  return { box, ms };
}
async function home(o: { idle?: number } = {}) {
  const { box, ms } = await town(), store = new Store(":memory:"), secrets = memory(), events: Event[] = [], outbox = mkdtempSync(join(temporary, "ms-outbox-"));
  const engine = new Engine(store, secrets, (e) => events.push(e), { ca, outbox, microsoft: ms.place, ...o });
  closing.push(() => engine.close(200));
  const enter = async () => {
    const who = await signIn({ place: ms.place, open: (u) => void ms.browse(u), signal: new AbortController().signal });
    await engine.addAccount({ email: who.email, name: who.name, password: who.refresh, microsoft: { user: who.user, personal: who.personal } });
  };
  const total = () => engine.list({ view: "inbox", limit: 100 }).total;
  const status = async () => (await engine.state()).accounts[0];
  return { box, ms, store, secrets, events, outbox, engine, enter, total, status };
}
const mail = (o: object = {}) => ({ account: ME, to: [{ name: "Ann", email: "ann@example.org" }], cc: [], bcc: [], subject: "Lunch", html: "<p>Noon?</p>", text: "Noon?", quote: false, source: null, files: [], ...o }) as any;

test("the browser signs in, and only the answer to our own question counts", async () => {
  const { ms } = await town();
  let url = "";
  const going = signIn({ place: ms.place, open: (u) => (url = u), signal: new AbortController().signal, zh: true });
  await until(() => url);
  const q = new URL(url).searchParams, back = q.get("redirect_uri")!;
  expect(back).toMatch(/^http:\/\/localhost:\d+$/);
  expect(q.get("code_challenge_method")).toBe("S256");
  expect(q.get("scope")).toContain("offline_access");
  expect((await fetch(`${back}/?code=stolen&state=guess`)).status).toBe(404);
  expect((await fetch(`${back}/favicon.ico`)).status).toBe(404);
  const page = await ms.browse(url);
  expect(await page.text()).toContain("登录好了");
  expect(await going).toMatchObject({ email: ME, name: "Mia Müller", user: ME, personal: true });
  await until(() => fetch(back).then(() => false, () => true));
});

test("where another program has the same number at the other address, the browser does not end up there", async () => {
  const { ms } = await town(), real = Bun.serve;
  let other: ReturnType<typeof Bun.serve> | undefined, port = "", visits = 0;
  Bun.serve = ((o: any) => { const s = real(o); if (o.hostname === "127.0.0.1" && !other) other = real({ hostname: "::1", port: s.port, fetch: () => { visits++; return new Response("somebody else"); } }); return s; }) as typeof Bun.serve;
  try {
    const who = await signIn({ place: ms.place, open: (u) => { port = new URL(new URL(u).searchParams.get("redirect_uri")!).port; void ms.browse(u).catch(() => {}); }, signal: new AbortController().signal, ms: 3000 });
    expect(who.email).toBe(ME);
    expect(port).not.toBe(`${other!.port}`);
    expect(visits).toBe(0);
  } finally { Bun.serve = real; void other?.stop(true); }
});

test("a sign-in that is refused, given up or takes too long ends, and says so", async () => {
  const { ms } = await town(), signal = new AbortController().signal;
  await expect(signIn({ place: ms.place, open: (u) => void ms.browse(u, "no"), signal })).rejects.toThrow(SIGN_IN_STOPPED);
  const c = new AbortController();
  await expect(signIn({ place: ms.place, open: () => c.abort(), signal: c.signal })).rejects.toThrow(SIGN_IN_STOPPED);
  await expect(signIn({ place: ms.place, open: () => {}, signal, ms: 30 })).rejects.toThrow(SIGN_IN_STOPPED);
  await expect(signIn({ place: { ...ms.place, client: "" }, open: () => {}, signal })).rejects.toThrow(NOT_REGISTERED);
});

test("new mail is pushed: it shows the moment the server has it", async () => {
  const h = await home();
  await h.enter();
  await until(() => h.total() === 3 && h.box.idlers.size === 1);
  expect(await h.status()).toMatchObject({ status: "ok", push: true });
  const times: number[] = [];
  for (let i = 10; i < 20; i++) {
    const start = performance.now();
    h.box.add("INBOX", letter(i));
    await until(() => h.total() === i - 6);
    times.push(performance.now() - start);
    await until(() => h.box.idlers.size === 1);
  }
  console.log(`pushed: ${times.map((t) => t.toFixed(1)).join(", ")} ms`);
  expect(Math.max(...times)).toBeLessThan(200);
});

test("push goes on when the token runs out and the server hangs up, and nothing that came meanwhile is missed", async () => {
  const h = await home();
  await h.enter();
  await until(() => h.total() === 3 && h.box.idlers.size === 1);
  for (let i = 0; i < 3; i++) {
    // The hour is over: the old tokens are worth nothing, and the line is cut.
    h.ms.mail.clear();
    h.box.drop();
    h.box.add("INBOX", letter(50 + i));
    await until(() => h.total() === 4 + 2 * i && h.box.idlers.size === 1, 2500);
    h.box.add("INBOX", letter(60 + i));
    await until(() => h.total() === 5 + 2 * i && h.box.idlers.size === 1, 300);
  }
  expect(await h.status()).toMatchObject({ status: "ok", push: true });
});

test("a login turned away now and then does not stop push for long", async () => {
  const h = await home();
  await h.enter();
  await until(() => h.total() === 3 && h.box.idlers.size === 1);
  h.box.no = { at: /^AUTHENTICATE/, times: 4 };
  h.box.drop();
  h.box.add("INBOX", letter(70));
  await until(() => h.total() === 4 && h.box.idlers.size === 1, 4500);
  expect(await h.status()).toMatchObject({ status: "ok", push: true });
}, 8000);

test("push that failed to speak up once is believed again when it does", async () => {
  const h = await home({ idle: 60 });
  await h.enter();
  await until(() => h.total() === 3 && h.box.idlers.size === 1);
  h.box.mute = true;
  h.box.add("INBOX", letter(80));
  await until(async () => h.total() === 4 && (await h.status()).push === false);
  h.box.mute = false;
  await until(async () => { h.box.add("INBOX", letter(81 + h.box.boxes.get("INBOX")!.mails.length)); await Bun.sleep(20); return (await h.status()).push === true; });
});

test("a machine of theirs that takes the login and says nothing is passed over, also when push has to come back", async () => {
  const h = await home();
  h.box.dumb = 1;
  await h.enter();
  await until(() => h.total() === 3 && h.box.idlers.size === 1);
  h.box.dumb = 2;
  h.box.drop();
  h.box.add("INBOX", letter(71));
  await until(() => h.total() === 4 && h.box.idlers.size === 1, 3000);
  expect(await h.status()).toMatchObject({ status: "ok", push: true });
  // Nothing is left hanging there.
  await until(() => h.box.sockets.size <= 2);
});

test("access taken back is told once, the server is not stormed, and signing in again mends it", async () => {
  const h = await home();
  await h.enter();
  await until(() => h.total() === 3 && h.box.idlers.size === 1);
  h.ms.lasting.clear(); h.ms.mail.clear();
  const before = h.ms.asked.length;
  h.box.drop();
  await until(async () => (await h.status()).error === SIGN_IN_AGAIN);
  await Bun.sleep(1200);
  expect(h.ms.asked.length - before).toBeLessThanOrEqual(2);
  h.box.add("INBOX", letter(90));
  await h.enter();
  await until(async () => h.total() === 4 && h.box.idlers.size === 1 && (await h.status()).status === "ok");
});

test("a mailbox with IMAP switched off is not added, and nothing of it stays", async () => {
  const h = await home();
  h.box.tokens = () => false;
  await expect(h.enter()).rejects.toThrow(IMAP_OFF);
  h.box.tokens = (t) => h.ms.mail.has(t);
  h.box.no = { at: /^SELECT/, times: 1 };
  await expect(h.enter()).rejects.toThrow();
  expect(h.store.accounts()).toEqual([]);
  expect(await h.secrets.get(ME)).toBeNull();
});

test("a mail goes out over Graph, with those nobody sees, and stands in Sent once", async () => {
  const h = await home();
  await h.enter();
  await until(() => h.box.idlers.size === 1);
  h.ms.graph.clear();
  await h.engine.send(mail({ bcc: [{ name: "Zoë", email: "zoe@example.org" }] }));
  expect(h.ms.posted.length).toBe(1);
  expect(h.ms.posted[0].raw).toMatch(/^Bcc: .*<zoe@example\.org>\r\nFrom: /);
  expect(h.box.sent).toEqual([]);
  const sent = () => h.store.db.query<any, []>("SELECT uid, msgid FROM mails WHERE folder = 'sent'").all();
  await until(() => sent()[0]?.uid);
  expect(sent()).toEqual([{ uid: 1, msgid: "<own-1@outlook.example>" }].map((x) => ({ ...x, msgid: expect.stringContaining("own-1@outlook.example") })) as any);
  expect(h.box.commands.some((c) => c.startsWith("APPEND"))).toBe(false);
  // Two alike, one after the other: each finds its own.
  await h.engine.send(mail()); await h.engine.send(mail());
  await until(() => sent().length === 3 && sent().every((m) => m.uid));
  expect(new Set(sent().map((m) => m.msgid)).size).toBe(3);
});

test("what Microsoft says against a mail is told, and one it may have taken is not called unsent", async () => {
  const h = await home();
  await h.enter();
  h.ms.full = { status: 403, body: { error: { message: "Message rejected as spam" } } };
  await expect(h.engine.send(mail())).rejects.toMatchObject({ kind: "refused", message: "Microsoft: Message rejected as spam" });
  h.ms.full = { status: 504, body: {} };
  await expect(h.engine.send(mail())).rejects.toMatchObject({ kind: "unsure" });
  writeFileSync(join(h.outbox, "big.bin"), Buffer.alloc(3_000_000, 1));
  await expect(h.engine.send(mail({ files: [{ name: "big.bin", type: "application/x-big", size: 3_000_000, path: "big.bin" }] }))).rejects.toThrow(TOO_BIG);
  expect(h.ms.posted.length).toBe(0);
});

test("one token serves all who ask at once, and the lasting one is written down once a day at most", async () => {
  const { ms } = await town(), secrets = memory(), now = Date.now();
  ms.lasting.add("first");
  let writes = 0;
  const set = secrets.set.bind(secrets);
  secrets.set = async (...a) => { writes++; await set(...a); };
  await set(ME, JSON.stringify({ refresh: "first", at: now }));
  const t = new Tokens(ms.place, secrets);
  expect(new Set(await Promise.all([1, 2, 3, 4].map(() => t.get(ME, "mail")))).size).toBe(1);
  expect(ms.asked.length).toBe(1);
  await t.get(ME, "mail", true);
  expect(writes).toBe(0);
  await set(ME, JSON.stringify({ refresh: "first", at: now - 90_000_000 }));
  await t.get(ME, "mail", true);
  expect(writes).toBe(1);
  expect(JSON.parse((await secrets.get(ME))!).refresh).toMatch(/^lasting-/);
  ms.wrong = { status: 503, body: { error: "temporarily_unavailable" } };
  await expect(t.get(ME, "mail", true)).rejects.toMatchObject({ kind: "network" });
});

for (const away of [false, true]) test(`the program signs in with the browser of this computer, and the mail lives ${away ? "on the server" : "here"}`, async () => {
  const { box, ms } = await town();
  // A folder with this name keeps its keys in a file of its own, never in the keychain.
  const dir = join(temporary, `nsh-test-ms-${away}`);
  mkdirSync(join(dir, "outbox"), { recursive: true });
  writeFileSync(join(dir, "ca.pem"), ca);
  if (away) {
    const s = serve({ dir: join(temporary, "ms-server"), port: 0, engine: { ca, microsoft: ms.place } });
    closing.push(() => s.stop());
    const { remote, token } = readLink(s.link);
    writeFileSync(join(dir, "remote.json"), JSON.stringify(remote));
    writeFileSync(join(dir, "secrets.json"), JSON.stringify({ server: token }), { mode: 0o600 });
  }
  const run = (...args: string[]) => {
    const said: any[] = [], p = Bun.spawn([process.execPath, join(import.meta.dir, "../main.ts"), ...args, `--microsoft=${JSON.stringify(ms.place)}`], { stdin: "pipe", stdout: "pipe", stderr: "inherit", env: { ...process.env, NODE_EXTRA_CA_CERTS: join(dir, "ca.pem") } });
    void (async () => { let rest = ""; for await (const c of p.stdout.pipeThrough(new TextDecoderStream() as any) as any) { const l = (rest + c).split("\n"); rest = l.pop()!; for (const x of l) said.push(JSON.parse(x)); } })();
    return { p, said };
  };
  // Let go of, it gives up.
  const dropped = run("signin");
  await until(() => dropped.said[0]?.open, 8000);
  dropped.p.stdin.end();
  await dropped.p.exited;
  expect(dropped.said[1].error.message).toBe(SIGN_IN_STOPPED);
  const browser = run("signin");
  await until(() => browser.said[0]?.open, 8000);
  await ms.browse(browser.said[0].open);
  await browser.p.exited;
  const { who } = browser.said[1];
  const { p, said } = run(`--data=${dir}`);
  closing.push(async () => { p.stdin.end(); await p.exited; });
  const ask = async (id: number, method: string, params: object = {}) => { p.stdin.write(`${JSON.stringify({ id, method, params })}\n`); await p.stdin.flush(); await until(() => said.some((x) => x.id === id), 8000); return said.find((x) => x.id === id); };
  expect(await ask(1, "addAccount", { email: who.email, name: who.name, password: who.refresh, microsoft: { user: who.user, personal: who.personal } })).toEqual({ id: 1, result: null });
  expect((await ask(2, "state")).result.accounts[0]).toMatchObject({ email: ME, name: "Mia Müller" });
  await until(() => box.idlers.size === 1);
  if (away) expect((await ask(3, "server")).result).toMatchObject({ state: "connected" });
  const n = said.length;
  box.add("INBOX", letter(5));
  await until(() => said.slice(n).some((e) => e.event === "changed"), 1000);
  expect(readFileSync(join(dir, "secrets.json"), "utf8").includes("lasting-")).toBe(!away);
}, 15000);
