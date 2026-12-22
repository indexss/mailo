// The address of a mailo server, and what both ends agree on.
import { MailError } from "./wire";

/** Raised whenever window and server would no longer understand each other. */
export const PROTOCOL = 1;
export const PORT = 4870;
export type Remote = { host: string; port: number; tls: boolean };
export type Hello = { app: "mailo"; protocol: number; accounts: number; bare: boolean };

const four = (host: string) => { const p = host.split("."); return p.length === 4 && p.every((x) => /^(0|[1-9]\d{0,2})$/.test(x) && +x < 256) ? p.map(Number) : null; };
/** Addresses of a Tailscale network, whose traffic is encrypted on its way. */
export const inTailnet = (host: string) => { const p = four(host); return p ? p[0] === 100 && p[1] >= 64 && p[1] < 128 : /^\[?fd7a:115c:a1e0:/i.test(host) || /\.ts\.net$/i.test(host); };
const local = (host: string) => host === "localhost" || host === "[::1]" || four(host)?.[0] === 127;

/** As it will be used: "100.064.1.1" is another address than it looks. */
function plainHost(host: string) { try { return new URL(`http://${host}`).hostname; } catch { throw new MailError("This is not the address of a mailo server", "badlink"); } }

/** `mailo://100.x.y.z:4870/#token`, or `mailos://` for a server behind https. */
export function readLink(link: string): { remote: Remote; token: string } {
  const m = link.trim().match(/^(mailos?):\/\/(\[[0-9a-f:]+\]|[\w.-]+)(?::(\d{1,5}))?\/?#([\w-]{20,200})$/i);
  if (!m) throw new MailError("This is not the address of a mailo server", "badlink");
  const tls = m[1].toLowerCase() === "mailos", host = plainHost(m[2]), port = Number(m[3] ?? (tls ? 443 : PORT));
  if (port < 1 || port > 65535) throw new MailError("This is not the address of a mailo server", "badlink");
  // The key and all mail would be readable on the way.
  if (!tls && !inTailnet(host) && !local(host)) throw new MailError("Without https only addresses in a Tailscale network are safe", "openline");
  return { remote: { host, port, tls }, token: m[4] };
}
export const linkOf = (r: Remote, token: string) => `mailo${r.tls ? "s" : ""}://${r.host}:${r.port}/#${token}`;
export const addressOf = (r: Remote) => `${r.host}:${r.port}`;
export const webOf = (r: Remote, kind: "http" | "ws" = "http") => `${kind}${r.tls ? "s" : ""}://${r.host}:${r.port}`;
/** What the server says of itself; also finds out whether it takes the key. */
export async function greet(r: Remote, token: string, ms = 8000): Promise<Hello> {
  let answer: Response;
  try { answer = await fetch(`${webOf(r)}/hello`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(ms), redirect: "error" }); }
  catch { throw new MailError("The server does not answer", "offline"); }
  if (answer.status === 401) throw new MailError("The server does not take this key", "badkey");
  const h = await answer.json().catch(() => null) as Hello | null;
  if (h?.app !== "mailo") throw new MailError("There is no mailo server at this address", "badlink");
  if (h.protocol !== PROTOCOL) throw new MailError(h.protocol < PROTOCOL ? "The server runs an older mailo" : "The server runs a newer mailo", h.protocol < PROTOCOL ? "oldserver" : "newserver");
  return h;
}
