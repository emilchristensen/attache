import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DECISION_COUNT_PATH, type AttentionItemView, type DecisionTotals, type ProposalView, type RulesAuditView } from "@attache/contracts";
import { startFixtureServer, type FixtureServer } from "../fixtures/fixture-server.ts";
import { installFixtureModel } from "../fixtures/fixture-model.ts";
import { connectModel } from "./consolidation-kit.ts";
import { startMachines, type TestMachine, type TestWorld } from "./machines.ts";
import { AFTER_WRITE, CHECK, waitUntilIdle } from "./reader-helpers.ts";

// Two Machines, each a service and a git checkout, start slowly on a Windows runner.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

/** Pull requests waiting for the owner's review in one repository, each by another author, as GitHub's search answers. */
const PRS: Array<{ repo: string; number: number; title: string; author: string }> = [
  { repo: "acme/shop", number: 3, title: "Bump lodash", author: "ana" },
  { repo: "acme/shop", number: 4, title: "Bump react", author: "ben" },
  { repo: "acme/shop", number: 5, title: "Bump vite", author: "cy" },
];

let world: TestWorld;
let fx: FixtureServer;
let mac: TestMachine;
let pc: TestMachine;

beforeAll(async () => {
  fx = await startFixtureServer();
  installFixtureModel(fx);
  fx.route("GET", "/gh/user", () => ({ json: { login: "alex" }, headers: { "x-oauth-scopes": "repo" } }));
  fx.route("GET", "/gh/search/issues", (req) => {
    const items = (req.query.get("q") ?? "").includes("review-requested:@me")
      ? PRS.map((p) => ({ number: p.number, title: p.title, html_url: `https://github.com/${p.repo}/pull/${p.number}`, state: "open", draft: false, user: { login: p.author }, repository_url: `https://api.github.com/repos/${p.repo}`, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), body: "", labels: [], pull_request: {} }))
      : [];
    return { json: { total_count: items.length, incomplete_results: false, items } };
  });
  fx.route("GET", /^\/gh\/repos\/acme\/[a-z]+\/pulls\/\d+$/, () => ({ json: { head: { sha: "abc123" } } }));
  world = await startMachines(["Mac", "PC"]);
  [mac, pc] = world.machines as [TestMachine, TestMachine];
  // The Machine that set Replication up is the Reader; the PC hears so at its first check.
  await pc.clock.advance(CHECK);
  await connectModel(mac, fx);
  await mac.post("/connections/github/configure", { method: "token", fields: { token: "ghp_fixturetokenfixturetoken12345678", apiBaseUrl: `${fx.url}/gh` } });
  await refreshGithub(mac);
  // Both Machines read rules, so the Brain format rises at a check and the Reader may write rules.
  for (let i = 0; i < 10 && !(await items(mac)).find((it) => it.title.includes("Bump lodash"))?.notForMe.length; i++) await replicate(mac, pc);
});
afterAll(async () => {
  await world.stop();
  await fx.close();
});

const items = async (m: TestMachine, state = "open") => (await m.get<{ items: AttentionItemView[] }>(`/attention?state=${state}`)).items;
const learned = async (m: TestMachine, status = "proposed") => (await m.get<{ proposals: ProposalView[] }>(`/memory/proposals?status=${status}`)).proposals.filter((p) => p.rule);

/** Push what `from` wrote, then let `to` pick it up. */
async function replicate(from: TestMachine, to: TestMachine) {
  await from.clock.advance(AFTER_WRITE);
  await to.clock.advance(CHECK);
}

async function refreshGithub(m: TestMachine) {
  await waitUntilIdle(m);
  const { job } = await m.post("/connections/github/refresh");
  expect((await m.waitJob(job.id)).job.status).toBe("succeeded");
}

describe("A learned rule across Machines", () => {
  it("is proposed on the Reader, replicates like other Proposals and counts on the other Machine", async () => {
    for (const title of ["Bump lodash", "Bump react", "Bump vite"]) {
      const item = (await items(mac)).find((i) => i.title.includes(title))!;
      await mac.post(`/attention/${item.id}/decision`, { decision: "not_for_me", scope: "item" });
      await waitUntilIdle(mac);
    }
    const [made] = await learned(mac);
    expect(made).toMatchObject({ proposedOn: "Mac", rule: { source: "github", conditionsText: "repository is `acme/shop`" } });

    await replicate(mac, pc);
    const [onPc] = await learned(pc);
    expect(onPc).toMatchObject({ id: made!.id, status: "proposed", item: { action: "create", type: "rule" }, rule: made!.rule });
    expect((await pc.get<DecisionTotals>(DECISION_COUNT_PATH)).proposals).toBe(1);
  });

  it("applied on the other Machine, the rule reaches the Reader and keeps the repository out there", async () => {
    const [p] = await learned(pc);
    const applied = await pc.post<ProposalView>(`/memory/proposals/${p!.id}/apply`);
    expect(applied).toMatchObject({ status: "applied", decidedOn: "PC" });

    await replicate(pc, mac);
    expect(await learned(mac)).toEqual([]);
    const rule = (await mac.get<RulesAuditView>("/audit/rules")).rules.find((r) => r.relPath === applied.target)!;
    expect(rule.rule).toMatchObject({ kind: "noise", source: "github", origin: { kind: "learned" }, conditions: [{ field: "repository", op: "is", value: "acme/shop" }] });

    PRS.push({ repo: "acme/shop", number: 6, title: "Bump eslint", author: "dee" });
    await refreshGithub(mac);
    expect((await items(mac)).map((i) => i.title)).not.toContainEqual(expect.stringContaining("Bump eslint"));
  });
});
