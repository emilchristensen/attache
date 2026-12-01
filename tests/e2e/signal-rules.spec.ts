/**
 * Signal rules at intake (#166 of spec #158): a Signal rule written by hand raises a Followed item for a Gmail thread
 * the Connection would not raise, the Priority view lists it first in Everything else, Group by type lists it under
 * Followed, and the Audit counts what the rule brought forward. Driven through the Dashboard against the real bundled
 * service and the TEST-ONLY fixtures.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test, expect, type Locator, type Page } from "@playwright/test";
import type { AttentionItemView, RulesAuditView } from "@attache/contracts";
import { axeFindings } from "./a11y.ts";
import { api, JourneyBrowser } from "./browser.ts";
import { inboxView } from "./inbox.ts";
import { buildAll, startStack, type Stack } from "./stack.ts";

let stack: Stack;
let journeys: JourneyBrowser;

test.describe.configure({ mode: "serial" });

const RULE = "memory/rules/calendar-mail.md";
const WORDS = "Gmail: mail from Google Calendar";
/** The fixture inbox's calendar notification: the Gmail Connection raises no item for it. */
const FOLLOWED = "Invitation: Design review";

const ruleNote = `---
id: rule-calendar-mail
type: rule
title: "${WORDS}"
---
# ${WORDS}

## Current State
- **Rule** (2026-12-01): signal
- **Source** (2026-12-01): Gmail
- **Conditions** (2026-12-01): sender domain ends with \`google.com\`
- **Reason** (2026-12-01): Invitations should not wait
`;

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
  const file = join(stack.dataDir, RULE);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, ruleNote);
  await api(page, "POST", "/memory/reindex");
  await expect.poll(async () => (await api<RulesAuditView>(page, "GET", "/audit/rules")).rules.find((r) => r.relPath === RULE)?.rule?.kind, { timeout: 30_000 }).toBe("signal");
  await api(page, "POST", "/connections/gmail/configure", { method: "claude-ai", fields: {} });
  await api(page, "POST", "/connections/gmail/refresh");
  const kinds = async () => (await api<{ items: AttentionItemView[] }>(page, "GET", "/attention?state=open")).items.map((i) => i.kind).sort();
  await expect.poll(kinds, { timeout: 60_000 }).toEqual(["pending_reply", "signal_match"]);
  await page.close();
});
test.afterAll(async () => {
  await journeys?.close();
  await stack?.stop();
});

/** The rows of the one list below For you now, in the order they are drawn. */
const listRows = (page: Page): Locator => page.locator("#inbox [data-inbox-row]:not([data-for-you-now] [data-inbox-row])");

test("the Priority view lists a Followed item first in Everything else, as an Email, and Group by type lists it under Followed", async () => {
  const page = await journeys.open("/");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator("#inbox [data-everything-else]")).toBeVisible({ timeout: 15_000 });
  const rows = listRows(page);
  await expect(rows.first()).toContainText(FOLLOWED);
  await expect(rows.first().locator(".inbox-kind-word")).toHaveText("Email");
  await expect(rows.filter({ hasText: "Contract renewal" })).toHaveCount(1);
  expect(await axeFindings(page), "the Priority view with a Followed item").toEqual([]);
  await page.locator("#inbox").screenshot({ path: test.info().outputPath("priority-followed.png") });

  await inboxView(page, "Group by type");
  const followed = page.getByRole("region", { name: "Followed" });
  await expect(followed).toBeVisible();
  await expect(followed.locator("[data-inbox-row]")).toHaveCount(1);
  await expect(followed).toContainText(FOLLOWED);
  await page.locator("#inbox").screenshot({ path: test.info().outputPath("grouped-followed.png") });
  await page.close();
});

test("the Audit counts what a Signal rule brought forward and lists it with Open in the source", async () => {
  const page = await journeys.open("/brain/audit");
  await page.setViewportSize({ width: 1280, height: 800 });
  const row = page.locator(".brain-audit .audit-rule").filter({ has: page.getByRole("heading", { name: WORDS }) });
  await expect(row).toContainText("Signal");
  const count = row.getByRole("button", { name: "Brought 1 thing forward in 7 days" });
  await count.click();
  const matched = row.getByRole("list", { name: "Brought forward" }).getByRole("listitem");
  await expect(matched).toHaveCount(1);
  await expect(matched).toContainText(FOLLOWED);
  await expect(matched.getByRole("link", { name: `Open in the source: ${FOLLOWED}` })).toHaveAttribute("href", /thr3/);
  expect(await axeFindings(page), "the Audit with a Signal rule open").toEqual([]);
  await page.locator(".brain-audit").screenshot({ path: test.info().outputPath("audit-signal.png") });
  await page.close();
});
