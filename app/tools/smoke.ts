// Whether a packaged core starts and answers, with the sample mail: bun tools/smoke.ts PATH
const core = Bun.spawn([process.argv[2]!, "--demo=1"], { stdin: "pipe", stdout: "pipe", stderr: "inherit" });
const late = setTimeout(() => { console.error("The core did not answer"); core.kill(); process.exit(1); }, 20_000);
core.stdin.write(`${JSON.stringify({ id: 1, method: "state", params: {} })}\n`);
core.stdin.flush();
let text = "";
for await (const chunk of core.stdout) {
  text += new TextDecoder().decode(chunk);
  const line = text.split("\n").slice(0, -1).map((l) => JSON.parse(l)).find((m) => m.id === 1);
  if (!line) continue;
  clearTimeout(late);
  if (line.error || !line.result.accounts.length) { console.error("The core answered with", line); process.exit(1); }
  console.log(`core ok: ${line.result.accounts.length} sample mailboxes`);
  core.stdin.end();
  break;
}
process.exit(await core.exited);
