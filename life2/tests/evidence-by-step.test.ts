// ADR-037: work counts toward a milestone step only when it names the step ID (option 1, named only).
import { describe, expect, test } from "bun:test";
import { buildGithubEvidence, type GithubResult } from "../sessions/github.ts";
import { buildEvidence, buildLedger, parseEvidence, type LedgerConfig } from "../sessions/ledger.ts";
import { parseProject } from "../sessions/projects.ts";
import type { SessionRow, SourceResult } from "../sessions/source.ts";

const TODAY = "2026-11-28";
const CFG: LedgerConfig = {
  parallel_days: 7, repeat_days: 14, drift_days: 2, recent_days: 14, now: "2026-11-28T12:00:00.000Z",
  match: { lifeRoots: ["/Users/a/USER"], systemDirs: ["CONFIG", "STATE"], mountNames: [] },
};
const LADDER =
  "| ID | Stage | Milestone | Done when | Status | Date |\n|---|---|---|---|---|---|\n" +
  "| M-AA-01 | Build | Export | a | done | 2026-10-01 |\n" +
  "| M-AA-02 | Build | Parser | b | doing | |\n" +
  "| M-AA-03 | Ship | Release | c | todo | |\n";
const ALPHA = parseProject(
  "alpha",
  `---\nstatus: active\nwork_paths:\n  - '/work/alpha'\nrepos:\n  - o/alpha\n---\n# ALPHA\n\n## Milestones\n${LADDER}\n## Change History\n| Date | Agent | Change |\n|---|---|---|\n| 2026-11-27 | Codex | [M-AA-02] x |\n`,
);
function row(id: string, ids: string[], day = "2026-11-27"): SessionRow {
  return {
    id, agent: "Claude Code", project: "", machine: "m", git_branch: null,
    started_at: `${day}T10:00:00Z`, ended_at: `${day}T10:30:00Z`, last_activity_at: `${day}T10:30:00Z`,
    parent_session_id: null, is_automated: false, message_count: 3, cost_microdollars: null,
    input_tokens: null, output_tokens: null, title: "t", cwd: "/work/alpha", touched_paths: [], written_paths: [],
    milestone_ids_seen: ids,
  };
}
const ok = (rows: SessionRow[]): SourceResult => ({ status: "ok", rows, schema_version: 6, fetched_at: CFG.now });
const alpha = (e: { per_project: { slug: string }[] }) => e.per_project.find((p) => p.slug === "alpha") as any;

describe("per-step evidence (ADR-037)", () => {
  test("a session counts for each step it names, including ones older than the recent window", () => {
    const e = buildEvidence("mac", ok([row("s1", ["M-AA-02"]), row("s2", ["M-AA-02", "M-AA-03"], "2026-09-01"), row("s3", [])]), [ALPHA], TODAY, CFG);
    expect(alpha(e).steps).toEqual({
      "M-AA-02": { count: 2, last_activity: "2026-11-27" },
      "M-AA-03": { count: 1, last_activity: "2026-09-01" },
    });
  });

  test("untagged work is never credited to a step", () => {
    const e = buildEvidence("mac", ok([row("s1", []), row("s2", [])]), [ALPHA], TODAY, CFG);
    expect(alpha(e).sessions).toBe(2);
    expect(alpha(e).steps).toBeUndefined();
  });

  test("an ID that is not on the project's ladder is not credited", () => {
    const e = buildEvidence("mac", ok([row("s1", ["M-ZZ-09"])]), [ALPHA], TODAY, CFG);
    expect(alpha(e).steps).toBeUndefined();
  });

  test("GitHub commits and PRs count for the steps they name", () => {
    const gh: GithubResult = {
      status: "ok", repos: 1,
      items: [
        { repo: "o/alpha", id: "commit:abc1234", date: "2026-11-20T09:00:00Z", ids: ["M-AA-02"] },
        { repo: "o/alpha", id: "pr:7", date: "2026-11-25T09:00:00Z", ids: ["M-AA-02"] },
        { repo: "o/alpha", id: "commit:def5678", date: "2026-11-26T09:00:00Z", ids: [] },
      ],
    };
    const e = buildGithubEvidence(gh, [ALPHA], TODAY, CFG);
    expect(alpha(e).sessions).toBe(3);
    expect(alpha(e).steps).toEqual({ "M-AA-02": { count: 2, last_activity: "2026-11-25" } });
  });

  test("evidence with steps round-trips, and a malformed steps field is rejected", () => {
    const e = buildEvidence("mac", ok([row("s1", ["M-AA-02"])]), [ALPHA], TODAY, CFG);
    expect(parseEvidence(JSON.stringify(e))).not.toBeNull();
    const bad = JSON.parse(JSON.stringify(e));
    alpha(bad).steps = { "M-AA-02": { count: "two", last_activity: null } };
    expect(parseEvidence(JSON.stringify(bad))).toBeNull();
  });

  test("older evidence files without steps still parse and give an empty step record", () => {
    const e = buildEvidence("mac", ok([row("s1", [])]), [ALPHA], TODAY, CFG);
    const parsed = parseEvidence(JSON.stringify(e))!;
    const p = buildLedger([parsed], [ALPHA], TODAY, CFG).projects[0]!;
    expect(p.evidence_by_step).toEqual({});
  });

  test("the ledger merges steps across computers and GitHub, by machine", () => {
    const mac = buildEvidence("mac", ok([row("s1", ["M-AA-02"]), row("s2", ["M-AA-02"], "2026-11-26")]), [ALPHA], TODAY, CFG);
    const gh = buildGithubEvidence(
      { status: "ok", repos: 1, items: [{ repo: "o/alpha", id: "pr:7", date: "2026-11-28T09:00:00Z", ids: ["M-AA-02", "M-AA-01"] }] },
      [ALPHA], TODAY, CFG,
    );
    const p = buildLedger([mac, gh], [ALPHA], TODAY, CFG).projects[0]!;
    expect(p.evidence_by_step).toEqual({
      "M-AA-01": { count: 1, last_activity: "2026-11-28", by_machine: { github: 1 } },
      "M-AA-02": { count: 3, last_activity: "2026-11-28", by_machine: { github: 1, mac: 2 } },
    });
  });
});
