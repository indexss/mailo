// mailo on a server: the same engine, reached by windows elsewhere over one WebSocket each.
import { Database } from "bun:sqlite";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import type { Server, ServerWebSocket } from "bun";
import { seedDemo } from "./demo";
import { leaf } from "./files";
import { Gate, Host, type Question } from "./host";
import { type Hello, inTailnet, linkOf, PORT, PROTOCOL } from "./link";
import { filed, type Secrets } from "./secrets";
import { Store, VERSION } from "./store";
import type { Arrival, Event } from "./types";

const MOST = 2 ** 30;
/** Handled by the window's side, for the files are there. */
const AWAY = new Set(["saveAttachment", "attach", "wake"]);
/** For the window that spoke last alone: it is the one the agent is talking to. */
const PRIVATE = new Set(["show", "look", "update"]);

/** The key windows show. Made once; whoever has it has the mail. */
export function key(dir: string): string {
  const file = join(dir, "token");
  if (existsSync(file)) {
    const token = readFileSync(file, "utf8").trim();
    // An empty one would let everybody in.
    if (!/^[\w-]{32,200}$/.test(token)) throw new Error(`The key in ${file} is damaged. Delete the file to get a new one.`);
    return token;
  }
  const token = randomBytes(32).toString("base64url");
  writeFileSync(`${file}.new`, `${token}\n`, { mode: 0o600 });
  renameSync(`${file}.new`, file);
  return token;
}
/** The address of this machine in its Tailscale network. Other networks use the same range, so on Linux only the interface of that name counts. */
export const tailscale = () => Object.entries(networkInterfaces()).filter(([name]) => process.platform !== "linux" || name.startsWith("tailscale")).flatMap(([, all]) => all ?? []).find((a) => a.family === "IPv4" && inTailnet(a.address))?.address;

type Options = { dir: string; host?: string; port?: number; demo?: boolean; secrets?: Secrets; engine?: ConstructorParameters<typeof Host>[4]; log?: (line: string) => void };
type Window = { alive: boolean };

export function serve(o: Options) {
  const { dir } = o, log = o.log ?? (() => {});
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const token = key(dir), digest = (s: string) => createHash("sha256").update(s).digest(), right = digest(token);
  const secrets = o.secrets ?? filed(join(dir, "secrets.json"));
  const db = join(dir, "mail.sqlite"), outbox = join(dir, "outbox");
  const windows = new Set<ServerWebSocket<Window>>();
  let last: ServerWebSocket<Window> | null = null;
  const pictures = new Map<string, { n: number; data: string }>(), news: { n: number; mails: Arrival[] }[] = [];
  // Starts anywhere, so that a window that knew this server before it was started anew is not taken for up to date.
  let count = Date.now();
  const gate = new Gate();
  let moving = false;
  /** An answer that does not fit through any more must not be missing in silence: the window asks again on a new line. */
  const put = (w: ServerWebSocket<Window>, o: object | string) => { if (w.send(typeof o === "string" ? o : JSON.stringify(o)) === 0) w.terminate(); };

  const emit = (e: Event) => {
    let out: object = e;
    if (e.event === "picture") {
      pictures.delete(e.key);
      pictures.set(e.key, { n: ++count, data: e.data });
      // Older ones are drawn again when their mail is looked at.
      if (pictures.size > 1500) pictures.delete(pictures.keys().next().value!);
      out = { ...e, n: count };
    }
    if (e.event === "arrived") { news.push({ n: ++count, mails: e.mails }); news.splice(0, news.length - 50); out = { ...e, n: count }; }
    const text = JSON.stringify(out);
    if (PRIVATE.has(e.event)) { if (last) put(last, text); return; }
    for (const w of windows) put(w, text);
  };
  // A move that was cut off in the middle left the former file aside.
  const old = `${db}.old`;
  if (!o.demo && !existsSync(db) && existsSync(old)) renameSync(old, db);
  const open = () => {
    const store = new Store(o.demo ? ":memory:" : db);
    if (o.demo) seedDemo(store, 1);
    else for (const f of [db, `${db}-wal`, `${db}-shm`]) if (existsSync(f)) chmodSync(f, 0o600);
    // A server lives by the clock of the person, not by its own.
    const zone = store.get<string>("zone", "");
    if (zone) process.env.TZ = zone;
    const h = new Host(store, secrets, emit, o.demo, { note: o.demo ? undefined : (line) => log(line), ...o.engine, outbox });
    h.start();
    return h;
  };
  let host = open();
  const zone = (name: string | null) => {
    if (!name || name === host.store.get("zone", "")) return;
    try { new Intl.DateTimeFormat("en", { timeZone: name }); } catch { return; }
    host.store.set("zone", name);
    process.env.TZ = name;
    host.brief();
  };
  const hello = (): Hello => ({ app: "mailo", protocol: PROTOCOL, accounts: host.store.accounts().length, bare: !o.demo && host.store.bare });
  const no = (status: number, message: string, kind: string | null = null) => Response.json({ message, kind }, { status });

  /** Takes over what a computer had: its mail, settings, passwords and unsent files. Only while nobody has done anything here. */
  async function take(req: Request) {
    const taken = () => no(409, "This server has mailboxes already", "taken");
    if (moving || o.demo || !host.store.bare) return taken();
    moving = true;
    const fresh = join(dir, "import.sqlite"), parcels = join(dir, "import.outbox"), set: string[] = [], moved: string[] = [];
    const clear = (path: string) => { for (const end of ["", "-wal", "-shm"]) rmSync(path + end, { force: true }); };
    let swapped = false;
    try {
      // First all of it is brought here and looked at. The mail in use is not touched before that is done.
      const form = await req.formData(), file = form.get("db"), words = form.get("secrets");
      if (!(file instanceof Blob) || typeof words !== "string") return no(400, "Something is missing", "notmoved");
      const given = Object.entries(JSON.parse(words) as Record<string, string>);
      clear(fresh);
      await Bun.write(fresh, file);
      chmodSync(fresh, 0o600);
      const look = new Database(fresh);
      try {
        if (look.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version > VERSION) return no(409, "The server runs an older mailo", "oldserver");
        if (look.query<{ quick_check: string }, []>("PRAGMA quick_check").get()!.quick_check !== "ok" || !look.query("SELECT 1 FROM sqlite_master WHERE name = 'accounts'").get()) return no(400, "The mail did not arrive whole", "notmoved");
      } finally { look.close(); }
      new Store(fresh).db.close();
      rmSync(parcels, { recursive: true, force: true });
      for (const d of [parcels, outbox]) mkdirSync(d, { recursive: true, mode: 0o700 });
      for (const f of form.getAll("outbox")) if (typeof f !== "string") await Bun.write(join(parcels, leaf((f as File).name)), f as Blob);
      if (!(await gate.close(10_000))) return no(409, "Something is still being done there", "busy");
      // Another window may have begun here meanwhile.
      if (!host.store.bare) return taken();
      for (const [name, value] of given) { set.push(name); await secrets.set(name, String(value)); }
      await host.close(3000);
      host.store.db.close();
      swapped = true;
      clear(old);
      renameSync(db, old);
      for (const end of ["-wal", "-shm"]) rmSync(db + end, { force: true });
      renameSync(fresh, db);
      for (const f of readdirSync(parcels)) { renameSync(join(parcels, f), join(outbox, f)); moved.push(f); }
      host = open();
      // From here on it has moved: nothing is taken back any more.
      swapped = false;
      set.length = moved.length = 0;
      try { clear(old); } catch (e) { log((e as Error).message); }
      host.brief();
      emit({ event: "state" });
      emit({ event: "changed" });
      log(`Took over ${host.store.accounts().length} mailboxes`);
      return Response.json(hello());
    } catch (e) {
      log(`Import failed: ${(e as Error).message}`);
      for (const name of set) await Promise.resolve(secrets.delete(name)).catch(() => {});
      for (const f of moved) rmSync(join(outbox, f), { force: true });
      if (swapped) { if (existsSync(old)) { clear(db); renameSync(old, db); } host = open(); host.brief(); }
      return no(400, "The mail did not arrive whole", "notmoved");
    } finally { clear(fresh); rmSync(parcels, { recursive: true, force: true }); gate.open(); moving = false; }
  }

  const server: Server<Window> = Bun.serve<Window>({
    hostname: o.host ?? "127.0.0.1", port: o.port ?? PORT, maxRequestBodySize: MOST, idleTimeout: 120,
    async fetch(req, server) {
      // Web pages have no business here, whatever they know.
      const said = req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1] ?? "";
      if (req.headers.has("origin") || !said || !timingSafeEqual(digest(said), right)) { await Bun.sleep(300); return no(401, "Not allowed"); }
      const url = new URL(req.url), at = `${req.method} ${url.pathname}`;
      try {
        if (at === "GET /hello") return Response.json(hello());
        if (at === "GET /ws") return server.upgrade(req, { data: { alive: true, since: Number(url.searchParams.get("since")) || 0, zone: url.searchParams.get("zone") } as Window }) ? undefined : no(400, "A WebSocket is needed");
        if (at === "POST /import") return await take(req);
        if (at === "POST /attach") {
          const name = `${crypto.randomUUID()}.piece`;
          mkdirSync(outbox, { recursive: true, mode: 0o700 });
          await Bun.write(join(outbox, name), await req.arrayBuffer());
          return Response.json(await gate.pass(() => host.engine.attach({ parts: [name], name: url.searchParams.get("name") ?? "", type: url.searchParams.get("type") ?? "" })));
        }
        if (at === "GET /attachment") {
          const f = await host.engine.file({ id: Number(url.searchParams.get("id")), index: Number(url.searchParams.get("index")) });
          return new Response(new Uint8Array(f.content), { headers: { "content-type": "application/octet-stream", "x-name": encodeURIComponent(f.name) } });
        }
      } catch (e) { return no(500, (e as Error).message); }
      return no(404, "Nothing here");
    },
    websocket: {
      maxPayloadLength: 64 * 2 ** 20, backpressureLimit: 256 * 2 ** 20, idleTimeout: 90, perMessageDeflate: true,
      open(w) {
        const { since, zone: name } = w.data as Window & { since: number; zone: string | null };
        windows.add(w);
        zone(name);
        put(w, { hello: hello() });
        for (const [key, p] of pictures) if (p.n > since) put(w, { event: "picture", key, data: p.data });
        // What came in while the line was down.
        const missed = since ? news.filter((x) => x.n > since).flatMap((x) => x.mails) : [];
        if (missed.length) put(w, { event: "arrived", mails: missed });
        // Only now the window has all of it; should the line break before, it is told once more.
        put(w, { n: count });
      },
      async message(w, text) {
        if (text === "ping") { w.send("pong"); return; }
        let q: Question;
        try { q = JSON.parse(String(text)); } catch { return; }
        if (q.method === "say" || q.method === "decide" || q.method === "undo") last = w;
        const a = AWAY.has(q.method) ? { id: q.id, error: { message: `Not here: ${q.method}`, kind: null } } : await gate.pass(() => host.answer(q));
        if (windows.has(w)) put(w, a);
      },
      close(w) { windows.delete(w); if (last === w) last = null; },
    },
  });
  if (!o.demo) host.brief();
  return {
    link: linkOf({ host: server.hostname!, port: server.port!, tls: false }, token), port: server.port!,
    get host() { return host; },
    async stop() { for (const w of windows) w.close(1001); await server.stop(true); await host.close(); },
  };
}
