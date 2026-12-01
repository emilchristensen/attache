import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AttentionItemView, DecisionTotals, NotForMeAnswer, RulesAuditView } from "@attache/contracts";
import { DECISION_COUNT_PATH } from "@attache/contracts";
import { brainFile, startTestService, type TestService } from "./harness.ts";
import { startFixtureServer, type FixtureServer } from "../fixtures/fixture-server.ts";
import { ATLASSIAN_SITE, ATLASSIAN_TOKEN, installScenarios, type ScenarioState } from "../fixtures/scenarios.ts";
import { useFakeClaude } from "../fixtures/claude-connectors.ts";

/** What GitHub's search answers: pull requests waiting for the owner's review, and issues assigned to them. */
const PRS: Array<{ repo: string; number: number; title: string; author: string }> = [
  { repo: "acme/web", number: 42, title: "Add checkout retry", author: "mia" },
  { repo: "acme/web", number: 43, title: "Tidy the cart page", author: "mia" },
  { repo: "acme/shop", number: 3, title: "Bump lodash", author: "dependabot[bot]" },
  { repo: "acme/shop", number: 4, title: "Bump react", author: "dependabot[bot]" },
];

let svc: TestService;
let fx: FixtureServer;

const asItem = (p: { repo: string; number: number; title: string; author: string }) => ({
  number: p.number,
  title: p.title,
  html_url: `https://github.com/${p.repo}/pull/${p.number}`,
  state: "open",
  draft: false,
  user: { login: p.author, type: p.author.endsWith("[bot]") ? "Bot" : "User" },
  repository_url: `https://api.github.com/repos/${p.repo}`,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  body: "",
  labels: [],
  pull_request: {},
});

beforeAll(async () => {
  fx = await startFixtureServer();
  fx.route("GET", "/gh/user", () => ({ json: { login: "alex" }, headers: { "x-oauth-scopes": "repo" } }));
  fx.route("GET", "/gh/search/issues", (req) => {
    const q = req.query.get("q") ?? "";
    const items = q.includes("review-requested:@me") ? PRS.map(asItem) : [];
    return { json: { total_count: items.length, incomplete_results: false, items } };
  });
  fx.route("GET", /^\/gh\/repos\/acme\/[a-z]+\/pulls\/\d+$/, () => ({ json: { head: { sha: "abc123" } } }));
  svc = await startTestService();
  // A deadline in the Brain: an item the data folder raises, from no source rules apply to.
  mkdirSync(join(svc.dataDir, "memory/projects"), { recursive: true });
  writeFileSync(join(svc.dataDir, "memory/projects/launch.md"), `# Launch\n\n- [ ] Book the venue 📅 ${new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)}\n`);
  await svc.post("/connections/github/configure", { method: "token", fields: { token: "ghp_fixturetokenfixturetoken12345678", apiBaseUrl: `${fx.url}/gh` } });
  await refresh("github");
  await refresh("vault-data");
});
afterAll(async () => {
  await svc.stop();
  await fx.close();
});

async function refresh(id: string) {
  for (;;) {
    const busy = ((await svc.get("/jobs")) as Array<{ id: string; status: string }>).find((j) => j.status === "queued" || j.status === "running");
    if (!busy) break;
    await svc.waitJob(busy.id);
  }
  const { job } = await svc.post(`/connections/${id}/refresh`);
  expect((await svc.waitJob(job.id)).job.status).toBe("succeeded");
}

const items = async (state = "open") => (await svc.get<{ items: AttentionItemView[] }>(`/attention?state=${state}`)).items;
const titled = async (title: string, state = "open") => (await items(state)).find((i) => i.title.includes(title))!;
const openTitles = async () => (await items()).map((i) => i.title);
const inboxCount = async () => (await svc.get<DecisionTotals>(DECISION_COUNT_PATH)).inbox as number;
const notForMe = (item: AttentionItemView, scope: string, reason?: string) => svc.post<NotForMeAnswer>(`/attention/${item.id}/decision`, { decision: "not_for_me", scope, ...(reason ? { reason } : {}) });
const undo = (item: AttentionItemView) => svc.post<AttentionItemView>(`/attention/${item.id}/decision`, { decision: "reopen" });
const rules = async () => (await svc.get<RulesAuditView>("/audit/rules")).rules;

describe("Not for me", () => {
  it("is offered on a Connection's items with the scopes their source supports, narrowest first, and not on the data folder's", async () => {
    expect((await titled("Bump lodash")).notForMe).toEqual([
      { id: "item", words: "This pull request", rule: "this pull request" },
      { id: "author", words: "This author: dependabot[bot]", rule: "author dependabot[bot]" },
      { id: "repository", words: "This repository: acme/shop", rule: "repository acme/shop" },
      { id: "kind", words: "Everything of this type from GitHub: review requests", rule: "every review request from GitHub" },
    ]);
    const venue = await titled("Book the venue");
    expect(venue).toMatchObject({ notForMe: [], notForMeRule: null });
    const refused = await svc.call("POST", `/attention/${venue.id}/decision`, { decision: "not_for_me", scope: "kind" });
    expect(refused).toMatchObject({ status: 400, body: { error: { code: "invalid_scope" } } });
  });

  it("refuses a scope the item does not offer, and a Not for me without one", async () => {
    const lodash = await titled("Bump lodash");
    expect(await svc.call("POST", `/attention/${lodash.id}/decision`, { decision: "not_for_me", scope: "sender" })).toMatchObject({ status: 400, body: { error: { code: "invalid_scope" } } });
    expect((await svc.call("POST", `/attention/${lodash.id}/decision`, { decision: "not_for_me" })).status).toBe(400);
    expect(await rules()).toEqual([]);
  });

  it("closes the item, writes the Noise rule note, closes every other open item it matches and lowers the Decision count", async () => {
    const lodash = await titled("Bump lodash");
    const react = await titled("Bump react");
    const before = await inboxCount();

    const answer = await notForMe(lodash, "repository", "Dependency bumps are handled by CI");

    expect(answer.item).toMatchObject({ id: lodash.id, state: "dismissed", notForMeRule: { id: answer.rule.id, rule: "repository acme/shop" } });
    expect(answer.rule).toMatchObject({ title: "GitHub: repository acme/shop is noise", rule: "repository acme/shop", relPath: expect.stringMatching(/^memory\/rules\/.+\.md$/) });
    expect(answer.closed).toEqual([react.id]);
    const open = await openTitles();
    expect(open).not.toContainEqual(expect.stringContaining("Bump lodash"));
    expect(open).not.toContainEqual(expect.stringContaining("Bump react"));
    expect(open).toContainEqual(expect.stringContaining("Add checkout retry"));
    expect(await inboxCount()).toBe(before - 2);

    const note = brainFile(svc, answer.rule.relPath);
    expect(note).toContain("# GitHub: repository acme/shop is noise");
    expect(note).toContain("**Conditions**");
    expect(note).toContain("repository is `acme/shop`");
    expect(note).toContain("**Origin**");
    expect(note).toContain("Not for me");
    expect(note).toContain("Dependency bumps are handled by CI");
    expect(await rules()).toEqual([expect.objectContaining({ id: answer.rule.id, rule: expect.objectContaining({ kind: "noise", source: "github", origin: expect.objectContaining({ kind: "not_for_me" }) }) })]);
    // The Hidden view lists each item it closed as Not for me.
    const hidden = await items("dismissed,snoozed");
    for (const id of [lodash.id, react.id]) expect(hidden.find((i) => i.id === id)).toMatchObject({ notForMeRule: { id: answer.rule.id, rule: "repository acme/shop" } });
  });

  it("keeps a later matching observation out, and lets one that matches nothing in", async () => {
    PRS.push({ repo: "acme/shop", number: 5, title: "Bump vite", author: "dependabot[bot]" }, { repo: "acme/web", number: 44, title: "Speed up search", author: "mia" });
    await refresh("github");
    const open = await openTitles();
    expect(open).not.toContainEqual(expect.stringContaining("Bump vite"));
    expect(open).toContainEqual(expect.stringContaining("Speed up search"));
    // What it closed is still reported by GitHub, only kept out: the Hidden view keeps it, with its Undo.
    const hidden = (await items("dismissed,snoozed")).filter((i) => i.notForMeRule).map((i) => i.title);
    expect(hidden).toEqual(expect.arrayContaining([expect.stringContaining("Bump lodash"), expect.stringContaining("Bump react")]));
    expect(hidden).not.toContainEqual(expect.stringContaining("Bump vite"));
  });

  it("Undo removes the rule through the Change log and reopens every item the decision closed", async () => {
    const lodash = await titled("Bump lodash", "dismissed");
    const ruleId = lodash.notForMeRule!.id;
    const relPath = (await rules()).find((r) => r.id === ruleId)!.relPath;
    const before = await inboxCount();

    const reopened = await undo(lodash);

    expect(reopened).toMatchObject({ id: lodash.id, state: "open", notForMeRule: null });
    expect(existsSync(join(svc.dataDir, relPath))).toBe(false);
    expect(await rules()).toEqual([]);
    const changes = (await svc.get("/memory/recent-changes")).changes as Array<{ relPath: string; kind: string }>;
    expect(changes).toContainEqual(expect.objectContaining({ relPath, kind: "delete" }));
    const open = await openTitles();
    for (const title of ["Bump lodash", "Bump react"]) expect(open).toContainEqual(expect.stringContaining(title));
    expect(await inboxCount()).toBe(before + 2);
    // With the rule gone, what it kept out comes in again at the next Source refresh.
    await refresh("github");
    expect(await openTitles()).toContainEqual(expect.stringContaining("Bump vite"));
  });

  it.each([
    ["item", "Add checkout retry", ["Add checkout retry"]],
    ["author", "Add checkout retry", ["Add checkout retry", "Tidy the cart page", "Speed up search"]],
    ["kind", "Add checkout retry", ["Add checkout retry", "Tidy the cart page", "Speed up search", "Bump lodash", "Bump react", "Bump vite"]],
  ])("at the %s scope closes just what that rule matches, and Undo brings them back", async (scope, title, expected) => {
    const item = await titled(title);
    const before = await inboxCount();
    const answer = await notForMe(item, scope);
    const closedTitles = (await items("dismissed")).filter((i) => i.notForMeRule?.id === answer.rule.id).map((i) => i.title);
    expect(closedTitles.length).toBe(expected.length);
    for (const t of expected) expect(closedTitles).toContainEqual(expect.stringContaining(t));
    expect(answer.closed.length).toBe(expected.length - 1);
    expect(await inboxCount()).toBe(before - expected.length);
    // An open item the rule does not match stays.
    expect(await openTitles()).toContainEqual(expect.stringContaining("Book the venue"));

    await undo(item);
    expect(await inboxCount()).toBe(before);
    expect(await rules()).toEqual([]);
  });
});

describe("Undo of Not for me after the rule was edited", () => {
  it("keeps the rule and reopens only the item Undo was pressed on", async () => {
    const lodash = await titled("Bump lodash");
    const react = await titled("Bump react");
    const answer = await notForMe(lodash, "repository");
    expect(answer.closed).toContain(react.id);
    const edited = "repository is `acme/shop` and author is `dependabot[bot]`";
    expect(await svc.call("PUT", `/rules/${encodeURIComponent(answer.rule.id)}`, { conditions: edited })).toMatchObject({ status: 200 });

    expect(await undo(lodash)).toMatchObject({ id: lodash.id, state: "open", notForMeRule: null });

    expect(existsSync(join(svc.dataDir, answer.rule.relPath))).toBe(true);
    expect((await rules()).map((r) => r.id)).toEqual([answer.rule.id]);
    expect((await items("dismissed")).find((i) => i.id === react.id)).toMatchObject({ notForMeRule: { id: answer.rule.id } });
    // Removed in the Audit, the rule lets later matches in again.
    expect(await svc.call("DELETE", `/rules/${encodeURIComponent(answer.rule.id)}`)).toMatchObject({ status: 200 });
    await undo(react);
  });
});

describe("Not for me and the Brain format", () => {
  it("is not offered, and refused, while this Machine writes an older Brain format", async () => {
    const older = await startTestService({ brainFormat: { reads: 2, writes: 1 } });
    try {
      await older.post("/connections/github/configure", { method: "token", fields: { token: "ghp_fixturetokenfixturetoken12345678", apiBaseUrl: `${fx.url}/gh` } });
      for (;;) {
        const busy = ((await older.get("/jobs")) as Array<{ id: string; status: string }>).find((j) => j.status === "queued" || j.status === "running");
        if (!busy) break;
        await older.waitJob(busy.id);
      }
      const { job } = await older.post("/connections/github/refresh");
      await older.waitJob(job.id);
      const lodash = ((await older.get<{ items: AttentionItemView[] }>("/attention")).items).find((i) => i.title.includes("Bump lodash"))!;
      expect(lodash.notForMe).toEqual([]);
      expect(await older.call("POST", `/attention/${lodash.id}/decision`, { decision: "not_for_me", scope: "item" })).toMatchObject({ status: 409, body: { error: { code: "brain_format" } } });
    } finally {
      await older.stop();
    }
  });
});

describe("Not for me through the decision route, at every scope of every source", () => {
  // Every Source refresh through claude.ai starts a fake Claude Code process, which is slow while other suites share the machine.
  vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });
  const HOUR = 3_600_000;
  let all: TestService;
  let fixtures: FixtureServer;

  /** The scenario's items, plus a second one for each scope wider than one item, so each rule has another item to close. */
  function widen(s: ScenarioState) {
    const now = Date.now();
    s.gmail.threads.set("thr8", [{ id: "msg8", from: "Mia Jensen <mia@client.example>", subject: "Contract follow-up", labels: ["INBOX", "UNREAD", "IMPORTANT"], at: now - HOUR }]);
    s.gmail.threads.set("thr9", [{ id: "msg9", from: "Ida <ida@client.example>", subject: "Invoice question", labels: ["INBOX", "UNREAD", "IMPORTANT"], at: now - HOUR }]);
    s.github.prs = [...s.github.prs, { repo: "acme/api", number: 8, title: "Speed up search", author: "mia", headSha: "0a0b0c", draft: false, body: "", files: [] }];
    s.jira.issues = [...s.jira.issues, { key: "ABC-3", summary: "Prepare demo", status: "To Do", duedate: s.jira.issues[0]!.duedate, priority: "High" }];
    s.confluence.pages = [...s.confluence.pages, { id: "1003", title: "Release notes", version: 1, space: "ENG", mentionsMe: true }, { id: "1004", title: "On-call rota", version: 1, space: "OPS", mentionsMe: true }];
    const at = (h: number) => new Date(now + h * HOUR).toISOString();
    const people = [{ email: "alex@example.com", self: true, responseStatus: "accepted" }, { email: "ole@studio.example", displayName: "Ole", responseStatus: "accepted" }];
    s.gcal.events = [
      ...s.gcal.events,
      { id: "evt4", summary: "Studio standup", start: { dateTime: at(5) }, end: { dateTime: at(6) }, attendees: people, recurringEventId: "standup", organizer: { email: "ole@studio.example" } },
      { id: "evt5", summary: "Studio standup", start: { dateTime: at(20) }, end: { dateTime: at(21) }, attendees: people, recurringEventId: "standup", organizer: { email: "ole@studio.example" } },
      { id: "evt6", summary: "Studio budget", start: { dateTime: at(7) }, end: { dateTime: at(8) }, attendees: people, organizer: { email: "ole@studio.example" } },
    ];
  }

  beforeAll(async () => {
    fixtures = await startFixtureServer();
    widen(installScenarios(fixtures, { selfEmail: "alex@example.com" }).state);
    useFakeClaude(fixtures.url);
    process.env.ATTACHE_TEST_ENDPOINTS = "1";
    process.env.ATTACHE_FIXTURE_URL = fixtures.url;
    all = await startTestService();
    await all.post("/setup/identity", { name: "Alex", email: "alex@example.com", confirm: true });
    const connect = async (kind: string, body: Record<string, unknown>) => expect((await all.post(`/connections/${kind}/configure`, body)).test).toMatchObject({ ok: true });
    for (const kind of ["gmail", "gcal"]) await connect(kind, { method: "claude-ai", fields: {} });
    await connect("slack", { method: "claude-ai", fields: { channels: "C0000001" }, readScopes: ["dms", "mentions", "channels"] });
    await connect("github", { method: "token", fields: { token: "ghp_fixturetokenfixturetoken12345678" } });
    for (const kind of ["jira", "confluence"]) await connect(kind, { method: "api-token", fields: { siteUrl: ATLASSIAN_SITE, email: "alex@example.com", apiToken: ATLASSIAN_TOKEN } });
    for (const kind of ["gmail", "gcal", "slack", "github", "jira", "confluence"]) {
      for (;;) {
        const busy = ((await all.get("/jobs")) as Array<{ id: string; status: string }>).find((j) => j.status === "queued" || j.status === "running");
        if (!busy) break;
        await all.waitJob(busy.id);
      }
      const { job } = await all.post(`/connections/${kind}/refresh`);
      expect((await all.waitJob(job.id)).job.status).toBe("succeeded");
    }
  });
  afterAll(async () => {
    await all.stop();
    await fixtures.close();
    delete process.env.ATTACHE_TEST_ENDPOINTS;
    delete process.env.ATTACHE_FIXTURE_URL;
  });

  const listed = async (state: string) => (await all.get<{ items: AttentionItemView[] }>(`/attention?state=${state}`)).items;
  const count = async () => (await all.get<DecisionTotals>(DECISION_COUNT_PATH)).inbox as number;

  // [source, scope, the item decided on, every item the rule closes]
  it.each<[string, string, string, string[]]>([
    ["gmail", "thread", "Contract renewal", ["Contract renewal"]],
    ["gmail", "sender", "Contract renewal", ["Contract renewal", "Contract follow-up"]],
    ["gmail", "sender_domain", "Contract renewal", ["Contract renewal", "Contract follow-up", "Invoice question"]],
    ["gmail", "kind", "Contract renewal", ["Contract renewal", "Contract follow-up", "Invoice question"]],
    ["slack", "thread", "Reply to Mia Jensen in Slack", ["Reply to Mia Jensen in Slack"]],
    ["slack", "person", "Reply to Mia Jensen in Slack", ["Reply to Mia Jensen in Slack", "Mentioned in #general"]],
    ["slack", "channel", "Mentioned in #general", ["Mentioned in #general"]],
    ["slack", "kind", "Reply to Mia Jensen in Slack", ["Reply to Mia Jensen in Slack"]],
    ["github", "item", "Add checkout retry", ["Add checkout retry"]],
    ["github", "author", "Add checkout retry", ["Add checkout retry", "Speed up search"]],
    ["github", "repository", "Rate limit search", ["Rate limit search", "Speed up search"]],
    ["github", "kind", "Rate limit search", ["Rate limit search", "Speed up search", "Add checkout retry"]],
    ["jira", "item", "Finish quarterly report", ["Finish quarterly report"]],
    ["jira", "project", "Finish quarterly report", ["Finish quarterly report", "Prepare demo"]],
    ["jira", "kind", "Finish quarterly report", ["Finish quarterly report", "Prepare demo"]],
    ["confluence", "item", "Q4 planning", ["Q4 planning"]],
    ["confluence", "space", "Q4 planning", ["Q4 planning", "Release notes"]],
    ["confluence", "kind", "Q4 planning", ["Q4 planning", "Release notes", "On-call rota"]],
    ["gcal", "series", "Studio standup", ["Studio standup"]],
    ["gcal", "organiser", "Studio standup", ["Studio standup", "Studio budget"]],
  ])("%s at the %s scope closes the item and each other open item its rule matches, and Undo brings them back", async (source, scope, title, closes) => {
    const open = (await listed("open")).filter((i) => i.sourceKind === source);
    const item = open.find((i) => i.title.includes(title))!;
    expect(item.notForMe.map((s) => s.id)).toContain(scope);
    const expected = open.filter((i) => closes.some((t) => i.title.includes(t))).map((i) => i.id).sort();
    expect(expected.length).toBeGreaterThanOrEqual(closes.length);
    const before = await count();

    const answer = await all.post<NotForMeAnswer>(`/attention/${item.id}/decision`, { decision: "not_for_me", scope });

    expect(answer.item).toMatchObject({ id: item.id, state: "dismissed", notForMeRule: { id: answer.rule.id } });
    expect([item.id, ...answer.closed].sort()).toEqual(expected);
    expect((await listed("dismissed")).filter((i) => i.notForMeRule?.id === answer.rule.id).map((i) => i.id).sort()).toEqual(expected);
    expect(await count()).toBe(before - expected.length);
    expect(brainFile(all, answer.rule.relPath)).toContain("**Conditions**");

    expect(await all.post<AttentionItemView>(`/attention/${item.id}/decision`, { decision: "reopen" })).toMatchObject({ id: item.id, state: "open" });
    expect(existsSync(join(all.dataDir, answer.rule.relPath))).toBe(false);
    expect((await all.get<RulesAuditView>("/audit/rules")).rules).toEqual([]);
    expect(await count()).toBe(before);
  });
});

