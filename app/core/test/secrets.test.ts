import { expect, test } from "bun:test";
import { entries, memory, vault, type Secrets } from "../secrets";

/** A keychain that counts what it is asked for, since every reading may be a dialog. */
function counting(start: Record<string, string>) {
  const m = new Map(Object.entries(start)), reads: string[] = [];
  const no = new Set<string>();
  const k: Secrets = {
    async get(n) { reads.push(n); await Bun.sleep(1); if (no.has(n)) throw new Error("denied"); return m.get(n) ?? null; },
    async set(n, v) { m.set(n, v); }, async delete(n) { m.delete(n); },
  };
  return { m, reads, no, k };
}
const OLD = { "a@x.org": "one", "b@x.org": "two", "c@x.org": "three", ai: "key" };

test("four entries become one, and from then on one reading is enough", async () => {
  const c = counting(OLD);
  const first = vault(c.k);
  expect(await Promise.all([...Object.keys(OLD), ...Object.keys(OLD)].map((n) => first.get(n)))).toEqual([...Object.values(OLD), ...Object.values(OLD)]);
  expect([...c.m.keys()]).toEqual(["passwords"]);
  expect(c.reads.filter((n) => n !== "passwords").sort()).toEqual(Object.keys(OLD).sort());
  c.reads.length = 0;
  const next = vault(c.k);
  for (let i = 0; i < 3; i++) for (const [n, v] of Object.entries(OLD)) expect(await next.get(n)).toBe(v);
  expect(c.reads).toEqual(["passwords"]);
});
test("a no loses nothing and is not asked again at once", async () => {
  const c = counting({ passwords: JSON.stringify({ "a@x.org": "one" }) });
  c.no.add("passwords");
  const v = vault(c.k);
  await expect(v.get("a@x.org")).rejects.toMatchObject({ kind: "locked" });
  await expect(v.set("b@x.org", "two")).rejects.toMatchObject({ kind: "locked" });
  await expect(v.delete("a@x.org")).rejects.toMatchObject({ kind: "locked" });
  expect(c.reads).toEqual(["passwords"]);
  expect(JSON.parse(c.m.get("passwords")!)).toEqual({ "a@x.org": "one" });
  // One old entry refused: the others move, it stays where it is.
  const d = counting(OLD);
  d.no.add("b@x.org");
  const w = vault(d.k);
  expect(await w.get("a@x.org")).toBe("one");
  await expect(w.get("b@x.org")).rejects.toMatchObject({ kind: "locked" });
  expect(await w.get("ai")).toBe("key");
  expect([...d.m.keys()].sort()).toEqual(["b@x.org", "c@x.org", "passwords"]);
});
test("old entries stay until the new one has proved itself", async () => {
  for (const spoil of [async () => { throw new Error("full"); }, async () => {}]) {
    const c = counting(OLD);
    const v = vault({ ...c.k, set: spoil });
    for (const [n, value] of Object.entries(OLD)) expect(await v.get(n)).toBe(value);
    expect(Object.fromEntries(c.m)).toEqual(OLD);
    const before = c.reads.filter((n) => n !== "passwords").length;
    await v.get("ai");
    expect(c.reads.filter((n) => n !== "passwords")).toHaveLength(before);
    await expect(v.set("ai", "new")).rejects.toThrow();
    expect(await v.get("ai")).toBe("key");
  }
});
test("sets, replaces and deletes", async () => {
  const k = memory();
  const v = vault(k);
  expect(await v.get("ai")).toBeNull();
  await v.set("ai", "1"); await v.set("a@x.org", 'q"\\é'); await v.set("ai", "2");
  await v.delete("ai");
  expect(await v.get("ai")).toBeNull();
  expect(await vault(k).get("a@x.org")).toBe('q"\\é');
});
test.if(process.platform === "darwin")("in the real keychain, under a name of the test's own", async () => {
  const real = entries(`app.mailo.test.${process.pid}`);
  try {
    await real.set("a@x.org", "one"); await real.set("ai", "key");
    expect(await vault(real).get("a@x.org")).toBe("one");
    expect(await vault(real).get("ai")).toBe("key");
    expect(await real.get("a@x.org")).toBeNull();
    expect(JSON.parse((await real.get("passwords"))!)).toEqual({ "a@x.org": "one", ai: "key" });
  } finally { for (const n of ["a@x.org", "ai", "passwords"]) await real.delete(n); }
});
