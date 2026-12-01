/**
 * The rule learner (#169 of spec #158): three Not for me decisions on Promotions emails from three senders make the
 * Brain propose "Gmail: category is Promotions" as a Noise rule. It waits in Approvals with the decisions it was learned
 * from and the preview a typed rule gets, and Apply makes the rule. Driven through the Dashboard against the real
 * bundled service, the TEST-ONLY Gmail fixture and the fixture model.
 */
import { test, expect } from "@playwright/test";
import type { AttentionItemView, NotForMeAnswer, ProposalView, RulesAuditView } from "@attache/contracts";
import { axeFindings } from "./a11y.ts";
import { approvalRow, openApprovalRow, proposalsGroup } from "./approvals.ts";
import { api, JourneyBrowser } from "./browser.ts";
import { buildAll, startStack, type Stack } from "./stack.ts";

let stack: Stack;
let journeys: JourneyBrowser;

test.describe.configure({ mode: "serial" });

/** Three sale emails, each from a sender at a domain of its own, all in Gmail's Promotions tab. */
const SALES = [
  { id: "sale1", from: "Shop One <deals@one.example>", subject: "Winter sale starts now" },
  { id: "sale2", from: "Shop Two <news@two.example>", subject: "Your weekly offers" },
  { id: "sale3", from: "Shop Three <hello@three.example>", subject: "Last chance: 40% off" },
];
const WORDS = "Gmail: category Promotions is noise";

test.beforeAll(async ({ browser }) => {
  buildAll();
  stack = await startStack();
  journeys = await JourneyBrowser.start(browser, stack.url);
  const page = await journeys.newPage();
  await page.goto(stack.pairUrl());
  await expect(page.getByRole("heading", { name: "Where should Attache keep your knowledge?" })).toBeVisible();
  await api(page, "POST", "/setup/data-folder", { path: stack.dataDir });
  await api(page, "POST", "/setup/identity", { name: "Test User", email: "alex@example.com", confirm: true });
  await api(page, "POST", "/setup/complete");
  await api(page, "POST", "/connections/model/configure", { method: "openai-compatible", fields: { baseUrl: `${stack.fixtureUrl}/model`, model: "fixture-model" } });
  const added = await page.request.post(`${stack.fixtureUrl}/__control/gmail-threads`, { data: { threads: SALES.map((s) => ({ ...s, labels: ["INBOX", "UNREAD", "IMPORTANT", "CATEGORY_PROMOTIONS"] })) } });
  expect(added.ok()).toBe(true);
  await api(page, "POST", "/connections/gmail/configure", { method: "claude-ai", fields: {} });
  await api(page, "POST", "/connections/gmail/refresh");
  const sales = async () => (await api<{ items: AttentionItemView[] }>(page, "GET", "/attention?state=open")).items.filter((i) => SALES.some((s) => i.title.endsWith(s.subject)));
  await expect.poll(async () => (await sales()).filter((i) => i.notForMe.length).length, { timeout: 60_000 }).toBe(3);
  // Not for me at each sender: three narrower rules that all point at the Promotions tab.
  for (const item of await sales()) await api<NotForMeAnswer>(page, "POST", `/attention/${item.id}/decision`, { decision: "not_for_me", scope: "sender", reason: "I never read sales mail" });
  await expect.poll(async () => (await api<{ proposals: ProposalView[] }>(page, "GET", "/memory/proposals")).proposals.filter((p) => p.rule).length, { timeout: 30_000 }).toBe(1);
  await page.close();
});
test.afterAll(async () => {
  await journeys?.close();
  await stack?.stop();
});

test("a learned rule waits in Approvals with the decisions it was learned from and its preview, and passes axe", async () => {
  const page = await journeys.open("/approvals");
  const row = approvalRow(proposalsGroup(page), "proposal", WORDS);
  await expect(row).toBeVisible({ timeout: 15_000 });
  await expect(row).toContainText("New rule");
  await expect(row).toContainText("Gmail: category is Promotions · from 3 Not for me decisions");
  await openApprovalRow(row);

  const learned = row.locator("[data-learned-rule]");
  await expect(learned.locator(".rule-draft-conditions")).toHaveText("Gmail: category is Promotions");
  await expect(learned.locator(".rule-draft-count")).toHaveText("Would have kept 3 things out of what this Machine read in 7 days.");
  const examples = learned.getByRole("list", { name: "Would have matched" }).getByRole("listitem");
  await expect(examples).toHaveCount(3);
  const decisions = learned.getByRole("list", { name: "Learned from your Not for me decisions" }).getByRole("listitem");
  await expect(decisions).toHaveCount(3);
  for (const s of SALES) {
    await expect(examples.filter({ hasText: s.subject })).toHaveCount(1);
    await expect(decisions.filter({ hasText: s.subject })).toContainText(s.from.replace(/^.*<|>$/g, ""));
  }
  await expect(row.locator("[data-why]")).toContainText("3 of your Not for me decisions in the last 30 days point the same way");
  await expect(row).toContainText("Proposed by rule learner");
  expect(await axeFindings(page)).toEqual([]);
});

test("Apply makes the rule: the Audit lists it as learned and accepted", async () => {
  const page = await journeys.open("/approvals");
  const row = approvalRow(proposalsGroup(page), "proposal", WORDS);
  await openApprovalRow(row);
  await row.getByRole("button", { name: "Apply" }).click();
  await expect(row).toHaveAttribute("data-decided", "Applied");

  const rule = async () => (await api<RulesAuditView>(page, "GET", "/audit/rules")).rules.find((r) => r.words === WORDS);
  await expect.poll(async () => (await rule())?.rule?.origin.kind).toBe("learned");
  expect((await rule())!.rule).toMatchObject({ kind: "noise", source: "gmail", conditions: [{ field: "category", op: "is", value: "Promotions" }] });

  const audit = await journeys.open(`/brain/audit?rule=${encodeURIComponent((await rule())!.relPath)}`);
  await expect(audit.getByText(WORDS).first()).toBeVisible();
  await expect(audit.getByText("Learned and accepted").first()).toBeVisible();
});
