import { expect, test } from "bun:test";
import { letter, office, until } from "./office";

const news = (events: any[]) => events.flatMap((e) => (e.event === "arrived" ? e.mails : []));

test("new mail is told of with the title and summary the AI gave it, and once", async () => {
  const { server, events } = await office("anthropic", (m) => m.add("INBOX", letter(1)), []);
  await until(() => server.idlers.size === 1);
  server.add("INBOX", letter(2, { from: "Ada <ada@example.org>", subject: "Lunch?" }));
  await until(() => news(events).length);
  expect(news(events)[0]).toMatchObject({ from: "Ada", subject: "概括 Lunch?", snippet: "一句", avatar: { initials: "A" } });
  await Bun.sleep(80);
  expect(news(events).length).toBe(1);
});

test("an AI that is slow or refuses does not keep the news back", async () => {
  const { server, events } = await office("anthropic", (m) => m.add("INBOX", letter(1)), [], (q) => (/Slow/.test(q.user) ? Bun.sleep(1500).then(() => null) : undefined), { patience: 60 });
  await until(() => server.idlers.size === 1);
  server.add("INBOX", letter(2, { subject: "Slow one" }));
  await until(() => news(events).length);
  expect(news(events)[0]).toMatchObject({ subject: "Slow one", snippet: "Body 2" });
  await Bun.sleep(1700);
  expect(news(events).length).toBe(1);
});

test("mail read elsewhere before the news is out is not told of", async () => {
  const { server, events, engine } = await office("anthropic", (m) => m.add("INBOX", letter(1)), [], (q) => (/Quick/.test(q.user) ? Bun.sleep(400).then(() => null) : undefined));
  await until(() => server.idlers.size === 1);
  server.add("INBOX", letter(2, { subject: "Quick one" }));
  await until(() => engine.list({ view: "inbox", limit: 5 }).mails.some((m) => m.subject === "Quick one"));
  engine.act({ ids: [engine.list({ view: "inbox", limit: 5 }).mails.find((m) => m.subject === "Quick one")!.id], action: "read" });
  await Bun.sleep(700);
  expect(news(events)).toEqual([]);
});
