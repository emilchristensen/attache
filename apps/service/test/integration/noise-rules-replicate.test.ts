import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RulesAuditView } from "@attache/contracts";
import { startFixtureServer, type FixtureServer } from "../fixtures/fixture-server.ts";
import { startMachines, type TestMachine, type TestWorld } from "./machines.ts";
import { AFTER_WRITE, CHECK, idOf, waitUntilIdle } from "./reader-helpers.ts";
import { writeRuleNote } from "../../src/rules/rule-note.ts";

// Two Machines, each a service and a git checkout, start slowly on a Windows runner.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

/** Pull requests waiting for the owner's review, as GitHub's search answers. */
const PRS: Array<{ repo: string; number: number; title: string; author: string }> = [
  { repo: "acme/web", number: 42, title: "Add checkout retry", author: "mia" },
  { repo: "acme/shop", number: 3, title: "Bump lodash", author: "dependabot[bot]" },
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
});
afterAll(async () => {
  await world.stop();
  await fx.close();
});

const audit = (m: TestMachine) => m.get<RulesAuditView>("/audit/rules");
const openTitles = async (m: TestMachine) => ((await m.get("/attention")).items as Array<{ title: string }>).map((i) => i.title);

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

/** Every file in a Machine's data folder outside its git store, with what it holds. */
function brainFiles(dir: string, rel = ""): Array<[string, string]> {
  return readdirSync(join(dir, rel)).flatMap((name) => {
    const path = rel ? `${rel}/${name}` : name;
    if (path === ".git") return [];
    return statSync(join(dir, path)).isDirectory() ? brainFiles(dir, path) : [[path, readFileSync(join(dir, path), "utf8")] as [string, string]];
  });
}

describe("Noise rules across Machines", () => {
  it("a rule note made on another Machine applies on the Reader once Replication brings it, and the PC names the Reader", async () => {
    expect(await openTitles(mac)).toContainEqual(expect.stringContaining("Bump lodash"));
    const { relPath } = writeRuleNote(pc.app.memory, { words: "GitHub: anything in acme/shop is noise", kind: "noise", source: "github", conditions: [{ field: "repository", op: "is", value: "acme/shop" }], origin: "typed" }, "user");
    await replicate(pc, mac);
    await expect.poll(async () => (await audit(mac)).rules.find((r) => r.relPath === relPath)?.rule?.kind).toBe("noise");

    await refreshGithub(mac);

    const open = await openTitles(mac);
    expect(open).not.toContainEqual(expect.stringContaining("Bump lodash"));
    expect(open).toContainEqual(expect.stringContaining("Add checkout retry"));
    const onMac = (await audit(mac)).rules.find((r) => r.relPath === relPath)!;
    expect(onMac).toMatchObject({ matches: 1, caught: [expect.objectContaining({ source: "github", from: "acme/shop", subject: "Bump lodash", url: "https://github.com/acme/shop/pull/3" })] });
    expect((await audit(mac)).caughtOn).toEqual({ thisMachine: true, machine: { id: await idOf(mac), name: "Mac" } });

    // The PC reads the same rule, and points at the Machine whose caught list holds its matches.
    const onPc = await audit(pc);
    expect(onPc.rules.find((r) => r.relPath === relPath)).toMatchObject({ rule: { kind: "noise", source: "github" }, matches: 0, caught: [] });
    expect(onPc.caughtOn).toEqual({ thisMachine: false, machine: { id: await idOf(mac), name: "Mac" } });
  });

  it("never puts the caught list in the data folder or the Replication remote", async () => {
    PRS.push({ repo: "acme/shop", number: 4, title: "Bump zebrafish-loader", author: "dependabot[bot]" });
    await refreshGithub(mac);
    expect((await audit(mac)).rules.flatMap((r) => r.caught.map((c) => c.subject))).toContain("Bump zebrafish-loader");
    await replicate(mac, pc);
    for (const m of [mac, pc]) for (const [path, text] of brainFiles(m.dataDir)) expect(text, path).not.toContain("zebrafish");
    expect(world.remote.git("log", "--all", "-p", "--no-color")).not.toContain("zebrafish");
    // What it kept is in the Brain as usual.
    expect(world.remote.git("log", "--all", "-p", "--no-color")).toContain("Add checkout retry");
  });

  it("skips a rule note that does not parse and reports it, applying nothing", async () => {
    mkdirSync(join(pc.dataDir, "memory/rules"), { recursive: true });
    writeFileSync(
      join(pc.dataDir, "memory/rules/broken.md"),
      ["---", "id: broken-rule", "type: rule", 'title: "GitHub: acme/web is noise"', "---", "# GitHub: acme/web is noise", "", "## Current State", "- **Rule** (2026-12-01): noise", "- **Source** (2026-12-01): GitHub", "- **Conditions** (2026-12-01): repository equals `acme/web`", ""].join("\n"),
    );
    await expect.poll(async () => (await audit(pc)).rules.some((r) => r.relPath === "memory/rules/broken.md")).toBe(true);
    await replicate(pc, mac);
    await expect.poll(async () => (await audit(mac)).rules.find((r) => r.relPath === "memory/rules/broken.md")?.warnings).toEqual([{ code: "unparseable", message: expect.stringMatching(/Conditions.*cannot be read.*not applied/s) }]);
    expect((await audit(mac)).rules.find((r) => r.relPath === "memory/rules/broken.md")).toMatchObject({ id: "broken-rule", words: "GitHub: acme/web is noise", rule: null, matches: 0 });

    await refreshGithub(mac);
    expect(await openTitles(mac)).toContainEqual(expect.stringContaining("Add checkout retry"));
  });
});
