import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { due, type Fresh, NONE, Updates, type Update } from "../../updates";

const NEW: Fresh = { version: "0.4.0", notes: "- One", canInstall: true };
/** A place to get mailo from that does as it is told. */
function shop(o: { fresh?: Fresh | null; check?: () => void; download?: () => void; install?: () => void } = {}) {
  const did: string[] = [], seen: Update[] = [], held: boolean[] = [], desk = { letters: 0 };
  const u = new Updates({
    async check() { did.push("check"); await Bun.sleep(1); o.check?.(); return o.fresh === undefined ? NEW : o.fresh; },
    async download(heard) { did.push("download"); heard({ received: 1, total: 3 }); heard({ received: 3, total: 3 }); o.download?.(); },
    async install() { did.push("install"); o.install?.(); },
  }, { show: (x) => seen.push(x), writing: () => desk.letters > 0, hold: (on) => held.push(on) });
  return { u, did, seen, held, desk, o };
}
const fail = () => { throw new Error("no"); };

test("looks, fetches and starts the new one, telling each step", async () => {
  const s = shop();
  expect(s.u.now).toEqual(NONE);
  expect(await s.u.look()).toBe(true);
  expect(s.u.now).toMatchObject({ at: "there", fresh: NEW, wrong: null });
  await s.u.install("0.4.0");
  expect(s.did).toEqual(["check", "check", "download", "install"]);
  expect(s.seen.map((x) => `${x.at} ${x.part}`)).toEqual(["looking 0", "there 0", "looking 0", "there 0", "loading 0", "loading 33", "loading 100", "restarting 100"]);
  expect(s.held).toEqual([true]);
});

test("the newest is said to be the newest, and nothing is installed then", async () => {
  const s = shop({ fresh: null });
  await s.u.install("0.4.0");
  expect(s.u.now.at).toBe("latest");
  expect(s.did).toEqual(["check"]);
});

test("a look nobody asked for keeps its failure to itself; one that was asked for tells it", async () => {
  const s = shop({ check: fail });
  expect(await s.u.look(true)).toBe(false);
  expect(s.seen).toEqual([]);
  expect(await s.u.look()).toBe(false);
  expect(s.u.now).toMatchObject({ at: "none", wrong: "check" });
  // Asked while the quiet one is still under way: one look, and its failure is told.
  const both = shop({ check: fail });
  await Promise.all([both.u.look(true), both.u.look()]);
  expect(both.did).toEqual(["check"]);
  expect(both.u.now.wrong).toBe("check");
});

test("a mail being written stops it, before it is fetched and after", async () => {
  const s = shop({ download: () => { s.desk.letters = 1; } });
  s.desk.letters = 1;
  await s.u.look();
  await s.u.install("0.4.0");
  expect(s.did).toEqual(["check"]);
  expect(s.u.now).toMatchObject({ at: "there", wrong: "letters" });
  s.desk.letters = 0;
  await s.u.install("0.4.0");
  expect(s.did).toEqual(["check", "check", "download"]);
  expect(s.u.now).toMatchObject({ at: "there", wrong: "letters" });
  expect(s.held).toEqual([]);
  // Withdrawn while the mail was being written: what was fetched before is not installed.
  s.desk.letters = 0;
  s.o.fresh = null;
  await s.u.install("0.4.0");
  expect(s.did).toEqual(["check", "check", "download", "check"]);
  expect(s.u.now).toMatchObject({ at: "latest", fresh: null });
});

test("what fails leaves mailo as it was, and can be tried again", async () => {
  const s = shop({ download: fail });
  await s.u.look();
  await s.u.install("0.4.0");
  expect(s.u.now).toMatchObject({ at: "there", wrong: "download" });
  s.o.download = undefined; s.o.install = fail;
  await s.u.install("0.4.0");
  expect(s.u.now).toMatchObject({ at: "there", wrong: "install" });
  expect(s.held).toEqual([true, false]);
  // It may have come damaged or been withdrawn, so each try asks anew and fetches anew.
  s.o.install = undefined;
  await s.u.install("0.4.0");
  expect(s.did).toEqual(["check", "check", "download", "check", "download", "install", "check", "download", "install"]);
});

test("a version that was withdrawn is let go of, by itself or at the next try", async () => {
  const s = shop();
  await s.u.look(true);
  s.o.fresh = null;
  await s.u.look(true);
  expect(s.u.now).toMatchObject({ at: "latest", fresh: null });
  const late = shop({ download: fail });
  await late.u.look();
  await late.u.install("0.4.0");
  late.o.fresh = null;
  await late.u.install("0.4.0");
  expect(late.u.now).toMatchObject({ at: "latest", fresh: null, wrong: null });
  expect(late.did).toEqual(["check", "check", "download", "check"]);
});

test("a yes is for one version: another one waits for a yes of its own", async () => {
  // An old card, answered after mailo was started again: what there is now has to be asked first.
  const s = shop({ fresh: { ...NEW, version: "0.4.1" } });
  await s.u.install("0.4.0");
  expect(s.u.now).toMatchObject({ at: "there", fresh: { version: "0.4.1" }, wrong: "changed" });
  await s.u.install("0.4.0");
  expect(s.did).toEqual(["check", "check"]);
  await s.u.install("0.4.1");
  expect(s.did).toEqual(["check", "check", "check", "download", "install"]);
});

test("two presses install once, and where mailo may not replace itself it does not try", async () => {
  const s = shop();
  await Promise.all([s.u.install("0.4.0"), s.u.install("0.4.0")]);
  expect(s.did).toEqual(["check", "download", "install"]);
  const not = shop({ fresh: { ...NEW, canInstall: false } });
  await not.u.install("0.4.0");
  expect(not.did).toEqual(["check"]);
});

test("once a day is enough", () => {
  const now = 1_800_000_000_000;
  expect([due(0, now), due(now - 3_600_000, now), due(now - 86_400_000, now), due(now + 5, now)]).toEqual([true, false, true, true]);
});

test("what is published tells each kind of Mac where its own is, and what is new", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mailo-manifest-"));
  const write = (tag: string) => Bun.spawnSync(["sh", join(import.meta.dir, "../../tools/manifest.sh"), tag, dir, join(dir, "notes.md")]);
  writeFileSync(join(dir, "notes.md"), "New\n\n- 日历 “a”\n");
  writeFileSync(join(dir, "mailo-macos-arm64.zip"), "one");
  // Half a release is none.
  expect(write("v0.4.0").exitCode).not.toBe(0);
  writeFileSync(join(dir, "mailo-macos-x86_64.zip"), "three");
  expect(write("main").exitCode).not.toBe(0);
  const m = JSON.parse(write("v0.4.0").stdout.toString());
  expect(m).toMatchObject({ id: "app.mailo.desktop", version: "0.4.0", notes: "New\n\n- 日历 “a”" });
  expect(m.platforms["macos-aarch64"]).toEqual({ url: "https://github.com/indexss/mailo/releases/download/v0.4.0/mailo-macos-arm64.zip", sha256: new Bun.CryptoHasher("sha256").update("one").digest("hex"), size: 3 });
  expect(m.platforms["macos-x86_64"]).toMatchObject({ url: "https://github.com/indexss/mailo/releases/download/v0.4.0/mailo-macos-x86_64.zip", size: 5 });
});
