import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UPSTREAM_PATCHES } from "../lib/plan.ts";

// The turn-body-over-cap patch, run for real: upstream's repoBody on a git diff larger than its cap.
const PAYLOAD = join(import.meta.dir, "..", "..", "LifeOS/install/LIFEOS");
const patch = UPSTREAM_PATCHES.find((p) => p.id === "turn-body-over-cap")!;
let dir = "", repo = "", turn = "", upstream = "";

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "life2-turn-"));
  for (const part of ["REPLAY", "TOOLS", "CENSUS"]) {
    cpSync(join(PAYLOAD, part), join(dir, "LIFEOS", part), { recursive: true, filter: (s) => !s.includes("node_modules") });
  }
  turn = join(dir, "LIFEOS/REPLAY/lib/turn.ts");
  upstream = readFileSync(turn, "utf8");
  repo = join(dir, "repo");
  mkdirSync(repo);
  const git = (...a: string[]) => {
    const r = Bun.spawnSync(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a]);
    if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  };
  git("init", "-q");
  writeFileSync(join(repo, "a.txt"), "small\n");
  git("add", "a.txt");
  git("commit", "-qm", "one");
  writeFileSync(join(repo, "a.txt"), "a changed line of text\n".repeat(100_000)); // about 2.3 MB, far past a pipe's buffer
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// repoBody's answer from a child process, or "hung" when it has none after `ms`.
async function run(source: string, cap: number, ms: number): Promise<string> {
  writeFileSync(turn, source);
  const code = `const { repoBody } = await import(${JSON.stringify(turn)});
    const r = await repoBody(${JSON.stringify(repo)}, ["."], { repo: "config", head: null, cap: ${cap}, store: () => "0".repeat(64) });
    console.log(r.status); process.exit(0);`;
  const p = Bun.spawn([process.execPath, "--no-env-file", "-e", code], { cwd: dir, env: { PATH: process.env.PATH ?? "", HOME: dir }, stdout: "pipe", stderr: "pipe" });
  const done = await Promise.race([p.exited.then(() => true), Bun.sleep(ms).then(() => false)]);
  if (!done) {
    p.kill();
    await p.exited;
    return "hung";
  }
  return (await new Response(p.stdout).text()).trim() || (await new Response(p.stderr).text()).trim();
}

test("a diff over the cap is recorded as too-large instead of hanging the hook", async () => {
  const fixed = upstream.replace(patch.find, () => patch.replace);
  expect(fixed).not.toBe(upstream);
  expect(await run(fixed, 100_000, 15_000)).toBe("too-large");
  expect(await run(fixed, 50_000_000, 15_000)).toBe("stored");
}, 40_000);

test("upstream still hangs without the patch; drop the patch when this fails", async () => {
  expect(await run(upstream, 100_000, 4_000)).toBe("hung");
}, 15_000);
