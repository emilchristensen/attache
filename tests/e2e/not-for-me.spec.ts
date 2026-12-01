/**
 * Not for me (#164 of spec #158): the icon action on a Connection's Inbox rows, its panel of scopes with "Why?", the
 * decided row that names the rule it made, Undo, and the Hidden view, driven through the Dashboard against the real
 * bundled service and the TEST-ONLY fixtures (GitHub and a notes folder).
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RulesAuditView } from "@attache/contracts";
import { axeFindings } from "./a11y.ts";
import { api, JourneyBrowser } from "./browser.ts";
import { inboxRow, inboxView, openRow } from "./inbox.ts";
import { buildAll, startStack, type Stack } from "./stack.ts";

let stack: Stack;
let journeys: JourneyBrowser;

test.describe.configure({ mode: "serial" });

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

test.beforeAll(async ({ browser }) => {
  buildAll();
  stack = await startStack();
  writeFileSync(join(stack.vaultDir, "Projects/Launch.md"), `# Launch\n\n- [ ] Book the venue 📅 ${day(2)}\n`);
  journeys = await JourneyBrowser.start(browser, stack.url);
  const page = await journeys.newPage();
  await page.goto(stack.pairUrl());
  await expect(page.getByRole("heading", { name: "Where should Attache keep your knowledge?" })).toBeVisible();
  await api(page, "POST", "/setup/data-folder", { path: stack.dataDir });
  await api(page, "POST", "/setup/identity", { name: "Test User", email: "alex@example.com", confirm: true });
  await api(page, "POST", "/connections/github/configure", { method: "token", fields: { token: "ghp_fixturetokenfixturetoken12345678" } });
  await api(page, "POST", "/setup/complete");
  await api(page, "POST", "/import", { path: stack.vaultDir });
  await api(page, "POST", "/connections/github/refresh");
  const kinds = async () => new Set((await api<{ items: Array<{ kind: string }> }>(page, "GET", "/attention?state=open")).items.map((i) => i.kind));
  await expect.poll(async () => [...(await kinds())].sort(), { timeout: 60_000 }).toEqual(expect.arrayContaining(["deadline", "review_request"]));
  await page.close();
});
test.afterAll(async () => {
  await journeys?.close();
  await stack?.stop();
});

/** A row's Not for me icon, collapsed or opened, by the start of its accessible name. */
const notForMe = (row: Locator) => row.getByRole("button", { name: /^Not for me:/ });
/** The panel Not for me opened for a row's subject. */
const panel = (page: Page, subject: string) => page.getByRole("group", { name: `Not for me: ${subject}` });
const rules = async (page: Page) => (await api<RulesAuditView>(page, "GET", "/audit/rules")).rules;

test("a Connection's row offers Not for me, collapsed and opened, with the item's scopes, the narrowest chosen; a notes folder's row does not; the panel passes axe", async () => {
  const page = await journeys.open("/");
  const review = inboxRow(page, "Add checkout retry");
  await expect(review).toBeVisible({ timeout: 15_000 });
  await notForMe(review).click();
  const scopes = panel(page, "Add checkout retry");
  await expect(scopes).toBeVisible();
  await expect(scopes.getByRole("radio")).toHaveCount(4);
  await expect(scopes.getByRole("radio", { name: "This pull request" })).toBeChecked();
  for (const name of ["This author: mia", "This repository: acme/web", "Everything of this type from GitHub: review requests"]) await expect(scopes.getByRole("radio", { name })).not.toBeChecked();
  await expect(scopes.getByRole("textbox", { name: /^Why\?/ })).toBeVisible();
  // Without a model, the panel does not offer a rule in the owner's own words.
  await expect(scopes.getByRole("radio", { name: "Or say it in your own words" })).toHaveCount(0);
  expect(await axeFindings(page)).toEqual([]);
  // Escape closes it, with focus back on the icon, and nothing was decided.
  await page.keyboard.press("Escape");
  await expect(scopes).toHaveCount(0);
  await expect(notForMe(review)).toBeFocused();
  expect(await rules(page)).toEqual([]);

  // Opened, the row offers it among its decisions too.
  await openRow(review);
  await expect(review.locator(".inbox-actions").getByRole("button", { name: /^Not for me:/ })).toBeVisible();

  const deadline = inboxRow(page, "Book the venue");
  await expect(notForMe(deadline)).toHaveCount(0);
  await openRow(deadline);
  await expect(deadline.locator(".inbox-actions").getByRole("button", { name: "Dismiss: Book the venue" })).toBeVisible();
  await expect(notForMe(deadline)).toHaveCount(0);
  await page.close();
});

test("Not for me at a scope closes the item and shows the decided row with its rule; Undo removes the rule and brings it back", async () => {
  const page = await journeys.open("/");
  const row = inboxRow(page, "Rate limit search");
  await openRow(row);
  await row.locator(".inbox-actions").getByRole("button", { name: /^Not for me:/ }).click();
  const scopes = panel(page, "Rate limit search");
  await scopes.getByRole("radio", { name: "This repository: acme/api" }).check();
  await scopes.getByRole("textbox", { name: /^Why\?/ }).fill("Not my team's repository");
  await scopes.getByRole("button", { name: "Not for me", exact: true }).click();

  await expect(row).toHaveAttribute("data-decided", "not_for_me");
  await expect(row.getByRole("status")).toHaveText("Not for me: Rate limit search · rule: repository acme/api");
  const made = await rules(page);
  expect(made).toEqual([expect.objectContaining({ words: "GitHub: repository acme/api is noise", rule: expect.objectContaining({ reason: "Not my team's repository" }) })]);
  await expect(inboxRow(page, "Add checkout retry")).not.toHaveAttribute("data-decided");

  await row.getByRole("button", { name: "Undo" }).click();
  await expect(row).not.toHaveAttribute("data-decided", { timeout: 15_000 });
  await expect(row.locator("[data-row-toggle]")).toHaveText("Rate limit search");
  expect(await rules(page)).toEqual([]);
  await page.close();
});

test("the Hidden view lists an item closed as Not for me as Not for me, and Reopen there removes its rule", async () => {
  const page = await journeys.open("/");
  const row = inboxRow(page, "Add checkout retry");
  await notForMe(row).click();
  const scopes = panel(page, "Add checkout retry");
  await scopes.getByRole("radio", { name: "This author: mia" }).check();
  await scopes.getByRole("button", { name: "Not for me", exact: true }).click();
  await expect(row.getByRole("status")).toHaveText("Not for me: Add checkout retry · rule: author mia");

  await inboxView(page, "Hidden");
  const hidden = inboxRow(page, "Add checkout retry");
  await expect(hidden.locator(".inbox-source")).toContainText("Not for me");
  await openRow(hidden);
  await hidden.getByRole("button", { name: /^Reopen/ }).click();
  await expect(hidden).toContainText("Back in the Inbox");
  expect(await rules(page)).toEqual([]);
  await inboxView(page, "Priority order");
  await expect(inboxRow(page, "Add checkout retry")).not.toHaveAttribute("data-decided");
  await page.close();
});

test("with a model, Not for me's own words draft a wider rule, show what it would have matched, and close every item it matches", async () => {
  const page = await journeys.open("/");
  await api(page, "POST", "/connections/model/configure", { method: "openai-compatible", fields: { baseUrl: `${stack.fixtureUrl}/model`, model: "fixture-model" } });
  const row = inboxRow(page, "Add checkout retry");
  await notForMe(row).click();
  const scopes = panel(page, "Add checkout retry");
  await scopes.getByRole("radio", { name: "Or say it in your own words" }).check();
  const confirm = scopes.getByRole("button", { name: "Not for me", exact: true });
  // Nothing is made from words the owner has not seen drafted.
  await expect(confirm).toBeDisabled();
  const words = scopes.getByRole("textbox", { name: "Your words" });
  await words.fill("Pull requests in acme/web or acme/api");
  await words.press("Enter");
  const preview = scopes.locator(".rule-draft-preview");
  await expect(preview).toContainText("GitHub: repository is one of acme/web, acme/api");
  await expect(preview).toContainText("Would have kept 2 things out of what this Machine read in 7 days.");
  expect(await axeFindings(page), "Not for me with a drafted rule").toEqual([]);
  await confirm.click();

  await expect(row.getByRole("status")).toHaveText("Not for me: Add checkout retry · rule: repository is one of acme/web, acme/api");
  const openTitles = async () => (await api<{ items: Array<{ title: string }> }>(page, "GET", "/attention?state=open")).items.map((i) => i.title);
  expect((await openTitles()).filter((t) => /Add checkout retry|Rate limit search/.test(t))).toEqual([]);
  expect(await rules(page)).toEqual([expect.objectContaining({ words: "Pull requests in acme/web or acme/api", rule: expect.objectContaining({ kind: "noise", source: "github", origin: expect.objectContaining({ kind: "not_for_me" }) }) })]);

  await row.getByRole("button", { name: "Undo" }).click();
  await expect(row).not.toHaveAttribute("data-decided", { timeout: 15_000 });
  await expect.poll(async () => (await openTitles()).filter((t) => /Add checkout retry|Rate limit search/.test(t)).length).toBe(2);
  expect(await rules(page)).toEqual([]);
  await page.close();
});
