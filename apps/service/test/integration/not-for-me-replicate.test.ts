import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { AttentionItemView, NotForMeAnswer, RulesAuditView } from "@attache/contracts";
import { startFixtureServer, type FixtureServer } from "../fixtures/fixture-server.ts";
import { startMachines, type TestMachine, type TestWorld } from "./machines.ts";
import { AFTER_WRITE, CHECK, waitUntilIdle } from "./reader-helpers.ts";

// Two Machines, each a service and a git checkout, start slowly on a Windows runner.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

/** Pull requests waiting for the owner's review, as GitHub's search answers. */
const PRS: Array<{ repo: string; number: number; title: string; author: string }> = [
  { repo: "acme/web", number: 42, title: "Add checkout retry", author: "mia" },
  { repo: "acme/shop", number: 3, title: "Bump lodash", author: "dependabot[bot]" },
  { repo: "acme/shop", number: 4, title: "Bump react", author: "dependabot[bot]" },
];

let world: TestWorld;
let fx: FixtureServer;
let mac: TestMachine;
let pc: TestMachine;

beforeAll(async () => {
  fx = await startFixtureServer();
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
  await mac.post("/connections/github/configure", { method: "token", fields: { token: "ghp_fixturetokenfixturetoken12345678", apiBaseUrl: `${fx.url}/gh` } });
  await refreshGithub(mac);
  await replicate(mac, pc);
});
afterAll(async () => {
  await world.stop();
  await fx.close();
});

const items = async (m: TestMachine, state = "open") => (await m.get<{ items: AttentionItemView[] }>(`/attention?state=${state}`)).items;
const openTitles = async (m: TestMachine) => (await items(m)).map((i) => i.title);
const audit = (m: TestMachine) => m.get<RulesAuditView>("/audit/rules");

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

describe("Not for me across Machines", () => {
  it("is offered on another Machine's items once the Brain is in a format every Machine reads", async () => {
    // Both Machines read rules, so the Brain format rises at a check, and the PC offers the scopes Mac's read reported.
    await expect
      .poll(async () => {
        await replicate(mac, pc);
        return (await items(pc)).find((i) => i.title.includes("Bump lodash"))?.notForMe.map((s) => s.id);
      })
      .toEqual(["item", "author", "repository", "kind"]);
  });

  it("a decision made on the PC replicates with its rule note: the Reader has the items closed and keeps what the rule matches out", async () => {
    const lodash = (await items(pc)).find((i) => i.title.includes("Bump lodash"))!;
    const answer = await pc.post<NotForMeAnswer>(`/attention/${lodash.id}/decision`, { decision: "not_for_me", scope: "repository", reason: "CI handles bumps" });
    expect(answer.closed).toHaveLength(1);

    await replicate(pc, mac);

    const open = await openTitles(mac);
    expect(open).not.toContainEqual(expect.stringContaining("Bump lodash"));
    expect(open).not.toContainEqual(expect.stringContaining("Bump react"));
    expect(open).toContainEqual(expect.stringContaining("Add checkout retry"));
    const hidden = await items(mac, "dismissed");
    expect(hidden.filter((i) => i.notForMeRule?.id === answer.rule.id).map((i) => i.title)).toEqual(expect.arrayContaining([expect.stringContaining("Bump lodash"), expect.stringContaining("Bump react")]));
    expect((await audit(mac)).rules).toContainEqual(expect.objectContaining({ id: answer.rule.id, rule: expect.objectContaining({ kind: "noise", source: "github", origin: expect.objectContaining({ kind: "not_for_me" }), reason: "CI handles bumps" }) }));

    PRS.push({ repo: "acme/shop", number: 5, title: "Bump vite", author: "dependabot[bot]" });
    await refreshGithub(mac);
    expect(await openTitles(mac)).not.toContainEqual(expect.stringContaining("Bump vite"));
    expect((await audit(mac)).rules.find((r) => r.id === answer.rule.id)!.caught.map((c) => c.subject)).toContain("Bump vite");
  });

  it("Undo on the Reader removes the rule on both Machines and brings the items back", async () => {
    const lodash = (await items(mac, "dismissed")).find((i) => i.title.includes("Bump lodash"))!;
    const relPath = (await audit(mac)).rules.find((r) => r.id === lodash.notForMeRule!.id)!.relPath;
    await mac.post(`/attention/${lodash.id}/decision`, { decision: "reopen" });
    await refreshGithub(mac);
    for (const title of ["Bump lodash", "Bump react", "Bump vite"]) expect(await openTitles(mac)).toContainEqual(expect.stringContaining(title));

    await replicate(mac, pc);

    expect(existsSync(join(pc.dataDir, relPath))).toBe(false);
    expect((await audit(pc)).rules).toEqual([]);
    for (const title of ["Bump lodash", "Bump react", "Bump vite"]) expect(await openTitles(pc)).toContainEqual(expect.stringContaining(title));
  });
});
