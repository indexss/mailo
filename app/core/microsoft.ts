// Microsoft mailboxes take no passwords from programs. The person signs in on Microsoft's own page in the browser, and mailo gets
// a token that opens the mail, and the calendar if they want it there, and nothing else (OAuth 2.0 with PKCE, RFC 7636 and 8252). Receiving is IMAP like everywhere; sending
// goes over Microsoft Graph, because SMTP is switched off for many of these mailboxes.
import { createHash, randomBytes } from "node:crypto";
import type { Secrets } from "./secrets";
import { CALENDAR_ASKS, IMAP_OFF, NOT_REGISTERED, SIGN_IN_AGAIN, SIGN_IN_STOPPED, type Server } from "./types";
import { MailError } from "./wire";

export type Place = { /** The number mailo is registered under with Microsoft. Everybody may know it. */ client: string; authority: string; graph: string; imap: Server; smtp: Server; smtpWork: Server };
export const MICROSOFT: Place = {
  client: "0a15e518-2e9a-4b56-a624-68fdb229d165",
  authority: "https://login.microsoftonline.com/common/oauth2/v2.0", graph: "https://graph.microsoft.com/v1.0",
  imap: { host: "outlook.office365.com", port: 993 }, smtp: { host: "smtp-mail.outlook.com", port: 587, start: true }, smtpWork: { host: "smtp.office365.com", port: 587, start: true },
};
/** A token is for one service only; one sign-in may ask for several. */
const SCOPES = { mail: "https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send", graph: "https://graph.microsoft.com/Mail.Send", calendar: "https://graph.microsoft.com/Calendars.ReadWrite" };
type What = keyof typeof SCOPES;
const WHO = "openid profile email offline_access";
/** Private mailboxes all belong to this one tenant. */
const PRIVATE = "9188040d-6c67-4c5b-b112-36a304b66dad";
/** What Graph takes in one piece is 4 MB, and a mail grows by a third on the way. */
export const MOST = 2_900_000;

type Answer = { access_token: string; refresh_token?: string; id_token?: string; expires_in: number; /** What the token is for. */ scope?: string };
async function ask(place: Place, form: Record<string, string>, what: What = "mail"): Promise<Answer> {
  let r: Response, said: any;
  try {
    r = await fetch(`${place.authority}/token`, { method: "POST", body: new URLSearchParams({ client_id: place.client, ...form }), signal: AbortSignal.timeout(20_000) });
    said = await r.json();
  } catch (e) { throw new MailError(`Microsoft: ${(e as Error).message}`, "network"); }
  // The calendar is allowed by itself: without it the mail goes on as before, so this is no reason to sign in to the mailbox again.
  const asks = what === "calendar";
  if (r.ok && said?.access_token) {
    if (asks && typeof said.scope === "string" && !/(?:^|[\s/])Calendars\.ReadWrite(?:\s|$)/i.test(said.scope)) throw new MailError(CALENDAR_ASKS, "login");
    return said;
  }
  said ??= {};
  if (asks && ["invalid_grant", "invalid_scope", "interaction_required", "consent_required", "login_required"].includes(said.error)) throw new MailError(CALENDAR_ASKS, "login");
  if (["invalid_grant", "interaction_required", "consent_required", "login_required"].includes(said.error)) throw new MailError(SIGN_IN_AGAIN, "login");
  throw new MailError(brief(said.error_description ?? said.error ?? `${r.status}`), r.status >= 500 || r.status === 429 || said.error === "temporarily_unavailable" ? "network" : "refused");
}
/** Without the numbers for Microsoft's own people. */
const brief = (s: string) => `Microsoft: ${s.split(/\r?\n|\s+Trace ID:/)[0].slice(0, 300)}`;

export type SignedIn = { email: string; name: string; user: string; personal: boolean; refresh: string };
/** Has the person sign in with their browser, which comes back to an address on this very computer. `open` is to show them the page.
 *  `calendar`: they are asked to allow the calendar as well. `hint`: the address of the one who is to sign in, who need not be chosen then. */
export async function signIn(o: { place: Place; open: (url: string) => void; signal: AbortSignal; zh?: boolean; ms?: number; calendar?: boolean; hint?: string }): Promise<SignedIn> {
  if (!o.place.client) throw new MailError(NOT_REGISTERED, "refused");
  const verifier = randomBytes(48).toString("base64url"), state = randomBytes(24).toString("base64url");
  let done!: (code: string) => void, fail!: (e: Error) => void;
  const code = new Promise<string>((y, n) => { done = y; fail = n; });
  code.catch(() => {});
  const page = (ok: boolean) => new Response(`<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>mailo</title><body style="font:17px -apple-system,system-ui,sans-serif;display:grid;place-items:center;height:90vh;margin:0"><p>${ok ? (o.zh ? "登录好了，可以回到 mailo 了。" : "You are signed in. You can go back to mailo.") : (o.zh ? "没有登录成功。请回到 mailo 再试一次。" : "That did not work. Please go back to mailo and try again.")}</p>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", connection: "close" } });
  const fetch = (req: Request) => {
    const said = new URL(req.url).searchParams;
    // Anything on this computer can knock here; only Microsoft's answer knows the word.
    if (req.method !== "GET" || said.get("state") !== state) return new Response(null, { status: 404 });
    const got = said.get("code");
    if (got) done(got);
    else fail(new MailError(said.get("error") === "access_denied" && !/AADSTS/.test(said.get("error_description") ?? "") ? SIGN_IN_STOPPED : brief(said.get("error_description") ?? said.get("error") ?? ""), "refused"));
    return page(!!got);
  };
  const doors = [Bun.serve({ hostname: "127.0.0.1", port: 0, fetch })];
  // Browsers may look for "localhost" at the other address first, where the same number can be another program's: then a new number is drawn. Where none will do there is no IPv6.
  for (let tries = 0; tries < 8 && doors.length < 2; tries++) {
    try { doors.push(Bun.serve({ hostname: "::1", port: doors[0].port, fetch })); }
    catch { const next = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch }); void doors[0].stop(); doors[0] = next; }
  }
  const stop = () => fail(new MailError(SIGN_IN_STOPPED, "refused")), timer = setTimeout(stop, o.ms ?? 10 * 60_000);
  o.signal.addEventListener("abort", stop, { once: true });
  if (o.signal.aborted) stop();
  try {
    const redirect_uri = `http://localhost:${doors[0].port}`;
    if (!o.signal.aborted) o.open(`${o.place.authority}/authorize?${new URLSearchParams({
      client_id: o.place.client, response_type: "code", redirect_uri, scope: `${WHO} ${SCOPES.mail} ${SCOPES.graph}${o.calendar ? ` ${SCOPES.calendar}` : ""}`, state, ...(o.hint ? { login_hint: o.hint } : { prompt: "select_account" }),
      code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" })}`);
    const said = await ask(o.place, { grant_type: "authorization_code", code: await code, redirect_uri, code_verifier: verifier, scope: `${WHO} ${SCOPES.mail}` });
    // It came from Microsoft itself over TLS, so its signature need not be looked at.
    const who = JSON.parse(Buffer.from(said.id_token?.split(".")[1] ?? "e30", "base64url").toString("utf8"));
    const user = String(who.preferred_username ?? who.email ?? ""), mail = String(who.email ?? "");
    const email = (/^[^\s@]+@[^\s@]+$/.test(mail) ? mail : user).toLowerCase();
    if (!said.refresh_token || !/^[^\s@]+@[^\s@]+$/.test(email)) throw new MailError(brief("no mail address came back"), "refused");
    return { email, name: String(who.name ?? ""), user: user || email, personal: who.tid === PRIVATE, refresh: said.refresh_token };
  } finally {
    clearTimeout(timer);
    o.signal.removeEventListener("abort", stop);
    // The last page still has to get out.
    for (const d of doors) void d.stop();
  }
}

/** What is kept in the keychain for such a mailbox. */
export const kept = (refresh: string, at = Date.now()) => JSON.stringify({ refresh, at });
/** Null for anything else that is kept there, such as a password. It must not get into an error, so the parser may not speak of it. */
export function lastingOf(text: string): { refresh: string; at: number } | null {
  try { const k = JSON.parse(text); return typeof k?.refresh === "string" ? { refresh: k.refresh, at: Number(k.at) || 0 } : null; } catch { return null; }
}
/** The keys that open the mailboxes. Each works for about an hour and is fetched anew in time, with the lasting one from the keychain. */
export class Tokens {
  private held = new Map<string, { token: string; until: number }>();
  private asked = new Map<string, Promise<string>>();
  constructor(readonly place: Place, private secrets: Secrets) {}
  /** `anew`: the one in hand was refused. */
  get(email: string, what: What, anew = false): Promise<string> {
    const key = `${what} ${email}`, have = this.held.get(key);
    if (!anew && have && have.until > Date.now()) return Promise.resolve(have.token);
    const going = this.asked.get(key);
    if (going) return going;
    const mine = this.fetch(email, what, key).finally(() => { if (this.asked.get(key) === mine) this.asked.delete(key); });
    this.asked.set(key, mine);
    return mine;
  }
  private async fetch(email: string, what: What, key: string): Promise<string> {
    const text = await this.secrets.get(email), lasting = text && lastingOf(text);
    if (!lasting) throw new MailError(what === "calendar" ? CALENDAR_ASKS : SIGN_IN_AGAIN, "login");
    const { refresh, at } = lasting;
    const said = await ask(this.place, { grant_type: "refresh_token", refresh_token: refresh, scope: `${WHO} ${SCOPES[what]}` }, what);
    this.held.set(key, { token: said.access_token, until: Date.now() + Math.max(30, said.expires_in - 300) * 1000 });
    // The former one goes on working, so once a day is enough. It may have been taken away or replaced meanwhile.
    if (said.refresh_token && said.refresh_token !== refresh && Date.now() - at > 86_400_000 && (await this.secrets.get(email)) === text) await this.secrets.set(email, kept(said.refresh_token)).catch(() => {});
    return said.access_token;
  }
  /** A token made with another lasting one, which is only being tried: nothing of it is kept here. */
  async tried(refresh: string, what: What): Promise<string> { return (await ask(this.place, { grant_type: "refresh_token", refresh_token: refresh, scope: `${WHO} ${SCOPES[what]}` }, what)).access_token; }
  forget(email: string, only?: What) { for (const what of only ? [only] : Object.keys(SCOPES)) { this.held.delete(`${what} ${email}`); this.asked.delete(`${what} ${email}`); } }
}

/** Sends a mail through Graph. Everybody it goes to must stand in it: `Bcc` lines are taken out there. */
export async function post(place: Place, token: string, raw: Buffer) {
  let r: Response;
  try { r = await fetch(`${place.graph}/me/sendMail`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "text/plain" }, body: raw.toString("base64"), signal: AbortSignal.timeout(90_000) }); }
  // It may have been taken all the same.
  catch (e) { throw new MailError((e as Error).message, "unsure"); }
  if (r.ok) return;
  const said = await r.json().then((x: any) => x?.error?.message as string | undefined, () => undefined);
  throw new MailError(brief(said ?? `${r.status}`), r.status === 401 ? "login" : r.status === 429 || r.status === 503 ? "network" : r.status >= 500 ? "unsure" : "refused");
}
/** Such a mailbox lets nobody in by IMAP until its owner allows it. */
export const barred = (e: unknown) => (e instanceof MailError && /not connected|disabled|LOGINDISABLED/i.test(e.message) ? new MailError(IMAP_OFF, "login") : e);
