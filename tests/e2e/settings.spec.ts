/**
 * Settings (#32 of spec #14): a section list in four groups beside the one section the address names, every setting
 * and action in exactly one section, feature switches that only speak up about a problem, and Schedules and
 * notifications' For you now part: the meeting prep lead time (#116), set and reset with its source, then Learn my
 * timing and Clear history (#115), and a learned lead time waiting for review with Use it, Reject and "1 to review"
 * (#117), all while Adaptive For you now is on. Updates on a development install are here;
 * their other states are in `settings-updates.spec.ts`. Driven through the
 * Dashboard against the real bundled service and the TEST-ONLY fixtures; set up through the API, so it runs on its own.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FeatureStatus, InteractionHistoryView } from "@attache/contracts";
import { api, JourneyBrowser, settled } from "./browser.ts";
import { buildAll, seedMeetingPrepOpens, startStack, type Stack } from "./stack.ts";

let stack: Stack;
let journeys: JourneyBrowser;

test.describe.configure({ mode: "serial" });

/** The section list as the owner reads it: each group's name, then its sections, in order. */
const GROUPS = [
  ["Attache", ["Features", "Schedules and notifications", "Identity"]],
  ["Brain", ["Saving and review", "Meaning-based search", "Backup and export"]],
  ["Machines", ["Machines and Replication", "Paired clients"]],
  ["Service", ["Service health", "Updates"]],
] as const;

const SECTIONS: Record<string, string> = {
  features: "Features",
  schedules: "Schedules and notifications",
  identity: "Identity",
  saving: "Saving and review",
  "meaning-search": "Meaning-based search",
  backup: "Backup and export",
  machines: "Machines and Replication",
  clients: "Paired clients",
  service: "Service health",
  updates: "Updates",
};

type Role = "button" | "checkbox" | "textbox" | "spinbutton" | "tab" | "combobox";

/** Every setting and action Settings has, and the one section that holds it. */
const INVENTORY: ReadonlyArray<[section: string, role: Role, name: string | RegExp]> = [
  ["features", "checkbox", /^Attention and briefings/],
  ["features", "checkbox", /^Drafts and approvals/],
  ["features", "checkbox", /^Adaptive For you now/],
  ["schedules", "spinbutton", "Refresh sources every (minutes)"],
  ["schedules", "checkbox", "Prepare a daily briefing"],
  ["schedules", "checkbox", "Desktop notification for new urgent items"],
  ["schedules", "button", "Save"],
  ["schedules", "checkbox", "Learn my timing"],
  ["schedules", "button", "Clear history"],
  ["identity", "textbox", "Email"],
  ["identity", "checkbox", "I want to change my protected identity record"],
  ["identity", "button", "Save identity"],
  ["saving", "checkbox", "Consolidation"],
  ["meaning-search", "button", /^Download model/],
  ["backup", "button", "Create backup now"],
  ["machines", "button", "Rename"],
  ["machines", "tab", "Start with this Brain"],
  ["machines", "tab", "Join another Machine"],
  ["machines", "button", "Set up Replication"],
  ["clients", "button", "Create pairing code"],
  ["service", "button", "Rebuild index"],
];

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
  await page.close();
});
test.afterAll(async () => {
  await journeys?.close();
  await stack?.stop();
});

const sectionList = (page: Page) => page.getByRole("navigation", { name: "Settings sections" });
/** The one section on screen. */
const shown = (page: Page) => page.locator("[data-settings-section]");
const sectionHeading = (page: Page) => shown(page).getByRole("heading", { level: 2 }).first();

async function expectSection(page: Page, id: string) {
  await expect(shown(page)).toHaveAttribute("data-settings-section", id);
  await expect(sectionHeading(page)).toHaveText(SECTIONS[id]!);
  await expect(shown(page)).toHaveCount(1);
}

test("sections: a list in four groups beside one section; each section has its own address and browser Back goes through them", async () => {
  const page = await journeys.open("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  const list = sectionList(page);
  for (const [group, sections] of GROUPS) {
    const g = list.getByRole("group", { name: group });
    await expect(g.getByRole("link")).toHaveText([...sections]);
  }
  // Settings itself opens the first section, marked as the current one.
  await expectSection(page, "features");
  await expect(list.getByRole("link", { name: "Features" })).toHaveAttribute("aria-current", "page");
  // The list sits beside the section, to its left.
  const listBox = (await list.boundingBox())!;
  const sectionBox = (await shown(page).boundingBox())!;
  expect(listBox.x + listBox.width).toBeLessThanOrEqual(sectionBox.x);

  await list.getByRole("link", { name: "Identity" }).click();
  await expect(page).toHaveURL(`${stack.url}/settings/identity`);
  await expectSection(page, "identity");
  await expect(list.getByRole("link", { name: "Identity" })).toHaveAttribute("aria-current", "page");
  await expect(list.getByRole("link", { name: "Features" })).not.toHaveAttribute("aria-current", /.*/);
  // Chosen from the list, focus stays on the list, so the next section is one key away.
  await expect(list.getByRole("link", { name: "Identity" })).toBeFocused();

  await list.getByRole("link", { name: "Service health" }).click();
  await expect(page).toHaveURL(`${stack.url}/settings/service`);
  await expectSection(page, "service");

  await page.goBack();
  await expect(page).toHaveURL(`${stack.url}/settings/identity`);
  await expectSection(page, "identity");
  await page.goBack();
  await expect(page).toHaveURL(`${stack.url}/settings`);
  await expectSection(page, "features");
  await page.goForward();
  await expectSection(page, "identity");

  // Each address opens its section directly, after a reload too; an address with no section says so.
  for (const id of Object.keys(SECTIONS)) {
    await page.goto(`${stack.url}/settings/${id}`);
    await expectSection(page, id);
  }
  await page.reload();
  await expectSection(page, "updates");
  await page.goto(`${stack.url}/settings/nothing-here`);
  await expect(shown(page)).toHaveCount(0);
  await expect(page.getByText("There is no Settings section at this address.")).toBeVisible();
  await sectionList(page).getByRole("link", { name: "Paired clients" }).click();
  await expectSection(page, "clients");
});

test("sections: in a window too short to keep the list in view, a link chosen low in the list hands focus to its section", async () => {
  const page = await journeys.open("/settings/features");
  await page.setViewportSize({ width: 1360, height: 500 });
  const link = sectionList(page).getByRole("link", { name: "Service health" });
  await link.scrollIntoViewIfNeeded();
  await link.click();
  await expectSection(page, "service");
  await expect(shown(page)).toBeFocused();
  await expect(shown(page)).toBeInViewport();
  // A link that stays in view after the page goes back to the top keeps focus.
  const features = sectionList(page).getByRole("link", { name: "Features" });
  await features.click();
  await expectSection(page, "features");
  await expect(features).toBeFocused();
  await page.setViewportSize({ width: 1360, height: 900 });
});

test("features: Adaptive For you now is off on a fresh install and needs Attention and briefings", async () => {
  const page = await journeys.open("/settings/features");
  const row = featureRow(page, "adaptive-for-you-now");
  await expect(row.getByRole("checkbox", { name: "Adaptive For you now" })).not.toBeChecked();
  await expect(row.locator(".deps")).toHaveText("Needs: Attention and briefings");
});

/** A control in the section on screen, by its whole name. */
const control = (page: Page, role: Role, name: string | RegExp) => shown(page).getByRole(role, { name, exact: typeof name === "string" });

/** Adaptive For you now on or off, with Attention and briefings it needs. */
const setAdaptive = (page: Page, on: boolean) => api(page, "PUT", "/features", { changes: { "adaptive-for-you-now": on }, cascade: true });

test("sections: every setting and action is in exactly one section", async () => {
  const page = await journeys.open("/settings");
  // Every part shows, For you now's included.
  await setAdaptive(page, true);
  for (const id of Object.keys(SECTIONS)) {
    await page.goto(`${stack.url}/settings/${id}`);
    await expectSection(page, id);
    // Each part loads on its own; wait for the ones this section holds.
    for (const [section, role, name] of INVENTORY.filter(([s]) => s === id)) await expect(control(page, role, name), `${name} in ${section}`).toHaveCount(1);
    for (const [section, role, name] of INVENTORY.filter(([s]) => s !== id)) await expect(control(page, role, name), `${name} (of ${section}) not in ${id}`).toHaveCount(0);
  }
  // What the old page showed beside the controls is still somewhere: the secret store in Service health, this Machine's id beside its name.
  await page.goto(`${stack.url}/settings/service`);
  await expect(shown(page).locator("[data-credential-store]")).toBeVisible();
  await page.goto(`${stack.url}/settings/machines`);
  await expect(shown(page).getByRole("region", { name: "Replication" })).toBeVisible();
  await expect(shown(page).locator("[data-machine-name]")).not.toHaveValue("");
  await setAdaptive(page, false);
});

test("identity: a change still asks for confirmation, and the confirmation is asked again for the next change", async () => {
  const page = await journeys.open("/settings/identity");
  const section = shown(page);
  const save = section.getByRole("button", { name: "Save identity" });
  const confirm = section.getByRole("checkbox", { name: "I want to change my protected identity record" });
  await expect(section.getByRole("textbox", { name: "Name" })).toHaveValue("Test User");
  await section.getByRole("textbox", { name: "Name" }).fill("Alex Example");
  await expect(save).toBeDisabled();
  await confirm.check();
  await save.click();
  await expect(page.getByText("Identity saved")).toBeVisible();
  await expect(confirm).not.toBeChecked();
  await expect(save).toBeDisabled();
  const { config } = await api<{ config: { identity: { name: string } } }>(page, "GET", "/config");
  expect(config.identity.name).toBe("Alex Example");
});

/** The switch row of a feature. */
const featureRow = (page: Page, id: string): Locator => shown(page).locator(`[data-feature="${id}"]`);

test("features: a switch names only a problem, with its reason; a healthy or switched-off feature is quiet", async () => {
  const page = await journeys.open("/settings/features");
  const { features } = await api<{ features: FeatureStatus[] }>(page, "GET", "/capabilities");
  const problems = features.filter((f) => f.enabled && ["needs_setup", "partial", "unavailable"].includes(f.readiness));
  const quiet = features.filter((f) => !problems.includes(f));
  // A fresh install with no Connection has at least one feature waiting for its setup.
  expect(problems.length).toBeGreaterThan(0);
  const words = { needs_setup: "needs setup", partial: "partly working", unavailable: "unavailable" } as Record<string, string>;
  for (const f of problems) {
    const row = featureRow(page, f.id);
    await expect(row.locator("[data-feature-problem]")).toHaveText(words[f.readiness]!);
    if (f.reason) await expect(row).toContainText(f.reason);
    // The switch itself says so: its description is the problem, why, then what the feature does.
    await expect(row.getByRole("checkbox")).toHaveAccessibleDescription([words[f.readiness], f.reason, f.description].filter(Boolean).join(" "));
  }
  for (const f of quiet) {
    const row = featureRow(page, f.id);
    await expect(row).toBeVisible();
    await expect(row.locator("[data-feature-problem]")).toHaveCount(0);
    for (const word of ["ready", "disabled", "needs setup", "partly working", "unavailable"]) await expect(row.getByText(word, { exact: true })).toHaveCount(0);
    if (f.reason) await expect(row).not.toContainText(f.reason);
  }
});

/** How many interaction events this Machine holds, as the service answers it. */
const historyCount = async (page: Page) => (await api<InteractionHistoryView>(page, "GET", "/for-you-now/interactions")).events.length;

test("for you now: Learn my timing switches recording on this Machine, and Clear history asks first, then deletes the history", async () => {
  const page = await journeys.open("/settings/schedules");
  const part = shown(page).getByRole("region", { name: "For you now" });
  // Off with Adaptive For you now, so the part offers no switch and no Clear history.
  await expect(shown(page).getByRole("button", { name: "Save", exact: true })).toBeVisible();
  await expect(part).toContainText("Adaptive For you now is off");
  await expect(part.getByRole("checkbox")).toHaveCount(0);
  await expect(part.getByRole("button")).toHaveCount(0);

  await setAdaptive(page, true);
  try {
    const learn = part.getByRole("checkbox", { name: "Learn my timing" });
    await expect(learn).toBeChecked();
    await expect(learn).toHaveAccessibleDescription(/^Keeps a private record, on this Machine only/);
    const event = { occurrenceId: "f".repeat(32), itemKey: "gcal:e2e", reason: "meeting-prep", event: "shown", at: new Date().toISOString() };
    expect(await api(page, "POST", "/for-you-now/interactions", { events: [event] })).toEqual({ stored: 1 });

    // Off: recorded nothing more, and says so.
    await learn.click();
    await expect(page.getByText("Attache records nothing on this Machine")).toBeVisible();
    await expect(learn).not.toBeChecked();
    await expect(learn).toHaveAccessibleDescription("Records nothing on this Machine. Your meeting prep lead time stays as it is.");
    expect(await api(page, "POST", "/for-you-now/interactions", { events: [event] })).toEqual({ stored: 0 });
    await learn.click();
    await expect(learn).toBeChecked();

    // Clear history asks first, saying the lead time stays; Cancel keeps everything and hands focus back.
    const clear = part.getByRole("button", { name: "Clear history" });
    await clear.click();
    const confirm = part.getByRole("alertdialog", { name: "Clear this Machine’s history?" });
    await expect(confirm).toHaveAccessibleDescription("Attache deletes what it recorded here about the Heads-ups you saw, opened and decided on. Your meeting prep lead time stays as it is.");
    await expect(confirm.getByRole("button", { name: "Clear history" })).toBeFocused();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toHaveCount(0);
    await expect(clear).toBeFocused();
    expect(await historyCount(page)).toBe(1);

    // Escape cancels too.
    await clear.click();
    await page.keyboard.press("Escape");
    await expect(confirm).toHaveCount(0);
    await expect(clear).toBeFocused();

    // The confirmation as it looks, light, dark and narrow.
    await clear.click();
    for (const [scheme, viewport] of [["light", { width: 1280, height: 800 }], ["dark", { width: 1280, height: 800 }], ["narrow", { width: 390, height: 844 }]] as const) {
      await page.emulateMedia({ colorScheme: scheme === "dark" ? "dark" : "light" });
      await page.setViewportSize(viewport);
      await settled(page);
      await part.screenshot({ path: `test-results/screens/${scheme}-settings-for-you-now-clear.png` });
    }
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 1360, height: 900 });
    await confirm.getByRole("button", { name: "Clear history" }).click();
    await expect(page.getByText("History cleared on this Machine")).toBeVisible();
    await expect(confirm).toHaveCount(0);
    expect(await historyCount(page)).toBe(0);
  } finally {
    // Off again, as the other For you now tests expect; the whole part on is in the captures below.
    await setAdaptive(page, false);
  }
});

test("narrow: Settings opens on the section list; a section fills the screen with a way back to the list, and Back works", async () => {
  const page = await journeys.open("/settings");
  await page.setViewportSize({ width: 390, height: 844 });
  const list = sectionList(page);
  await expect(list).toBeVisible();
  await expect(shown(page)).toBeHidden();
  for (const [group] of GROUPS) await expect(list.getByRole("group", { name: group })).toBeVisible();
  await list.getByRole("link", { name: "Paired clients" }).click();
  await expect(page).toHaveURL(`${stack.url}/settings/clients`);
  await expect(shown(page)).toBeVisible();
  await expect(sectionHeading(page)).toHaveText("Paired clients");
  await expect(list).toBeHidden();
  // Focus goes to the section, since the list it was on is gone.
  await expect(shown(page)).toBeFocused();
  const back = page.getByRole("link", { name: "All settings" });
  await expect(back).toBeVisible();
  await page.goBack();
  await expect(list).toBeVisible();
  await expect(shown(page)).toBeHidden();
  await list.getByRole("link", { name: "Backup and export" }).click();
  await back.click();
  await expect(page).toHaveURL(`${stack.url}/settings`);
  await expect(list).toBeVisible();
  // Nothing is wider than the window.
  for (const id of Object.keys(SECTIONS)) {
    await page.goto(`${stack.url}/settings/${id}`);
    await expectSection(page, id);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${id} fits 390 px`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1360, height: 900 });
});

test("tablet: a wide touch window keeps the list beside the section, with no way back to a list already in view", async ({ browser }) => {
  const tablet = await JourneyBrowser.start(browser, stack.url, { storageState: await journeys.context.storageState(), hasTouch: true, isMobile: true, viewport: { width: 1024, height: 768 } });
  try {
    for (const path of ["/settings", "/settings/clients"]) {
      const page = await tablet.open(path);
      await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
      await expect(sectionList(page), path).toBeVisible();
      await expect(shown(page), path).toBeVisible();
      await expect(page.getByRole("link", { name: "All settings" }), path).toBeHidden();
    }
  } finally {
    await tablet.close();
  }
});

test("machines: each Machine shows the Attache version it runs, and a Machine on an earlier version shows version unknown", async () => {
  const page = await journeys.open("/settings/machines");
  const { version } = await api<{ version: string }>(page, "GET", "/health");
  const row = (name: string) => shown(page).locator(`.machine-row[data-machine="${name}"]`);
  const { name: mine } = await api<{ name: string }>(page, "GET", "/machine");
  const base = mkdtempSync(join(tmpdir(), "attache-settings-remote-"));
  const remote = join(base, "brain.git");
  execFileSync("git", ["init", "--bare", "--quiet", "-b", "main", remote]);
  await api(page, "POST", "/replication/setup", { remote });
  try {
    // Two other Machines' records, as they arrive from the repository: one on this version, one on a version that did not record it.
    const records = [
      { id: "6b1f0c7e-2d4a-4c55-9a8e-1f2e3d4c5b6a", name: "Work Mac", standby: false, version, readsBrainFormat: 1 },
      { id: "0f3c2b1a-9e8d-4c7b-8a6f-5e4d3c2b1a09", name: "Old Laptop", standby: false },
    ];
    mkdirSync(join(stack.dataDir, "machines"), { recursive: true });
    for (const r of records) writeFileSync(join(stack.dataDir, "machines", `${r.id}.json`), `${JSON.stringify({ ...r, updatedAt: new Date().toISOString() }, null, 2)}\n`);
    await api(page, "POST", "/replication/check");
    await page.reload();
    await expect(row(mine).getByText(`Attache ${version}`, { exact: true })).toBeVisible();
    await expect(row("Work Mac").getByText(`Attache ${version}`, { exact: true })).toBeVisible();
    await expect(row("Old Laptop").getByText("Version unknown", { exact: true })).toBeVisible();
  } finally {
    await api(page, "POST", "/replication/off");
  }
});

test("updates: a development install shows Updates as unavailable, why, and the version it runs, with nothing to set or start", async () => {
  const page = await journeys.open("/settings/updates");
  await expectSection(page, "updates");
  const { version, reason } = await api<{ version: string; reason: string }>(page, "GET", "/updates");
  const status = shown(page).locator('[data-updates-status="unavailable"]');
  await expect(status.getByRole("heading", { name: "Updates are unavailable on this Machine" })).toBeVisible();
  await expect(status.getByText(reason, { exact: true })).toBeVisible();
  await expect(status.locator("[data-installed-version]")).toHaveText(`Attache ${version}`);
  // The service never replaces a development install, so there is no setting or action to offer.
  await expect(shown(page).getByRole("button")).toHaveCount(0);
  await expect(shown(page).getByRole("radio")).toHaveCount(0);
});

/** Settings' For you now part, in Schedules and notifications. */
const forYouNowPart = (page: Page) => shown(page).getByRole("region", { name: "For you now" });

test("for you now: with Adaptive For you now off, the part says where to turn it on and offers no lead time", async () => {
  const page = await journeys.open("/settings/schedules");
  const part = forYouNowPart(page);
  await expect(part).toContainText("Adaptive For you now is off");
  await expect(part.getByRole("spinbutton")).toHaveCount(0);
  await part.getByRole("link", { name: "Turn it on in Features" }).click();
  await expectSection(page, "features");
});

test("for you now: the owner sets the meeting prep lead time and resets it, with where it comes from shown", async () => {
  const page = await journeys.open("/settings/schedules");
  await api(page, "PUT", "/features", { changes: { "adaptive-for-you-now": true }, cascade: true });
  try {
    const part = forYouNowPart(page);
    const field = part.getByRole("spinbutton", { name: "Meeting prep lead time (minutes)" });
    const source = part.locator("[data-lead-time-source]");
    const save = part.getByRole("button", { name: "Save lead time" });
    const reset = part.getByRole("button", { name: "Reset" });
    await expect(field).toHaveValue("15");
    await expect(source).toHaveText("Default");
    await expect(reset).toBeDisabled();
    await expect(field).toHaveAccessibleDescription(/before a meeting/);

    // Out of range: named beside the field, which keeps focus, and nothing is saved.
    await field.fill("4");
    await save.click();
    await expect(part.locator(".field-error")).toHaveText("Enter whole minutes from 5 to 120.");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toBeFocused();
    expect((await api<{ leadTime: { source: string } }>(page, "GET", "/for-you-now/settings")).leadTime.source).toBe("default");

    await field.fill("30");
    await expect(part.locator(".field-error")).toHaveCount(0);
    await field.press("Enter");
    await expect(page.getByText("Meeting prep now shows 30 minutes before a meeting")).toBeVisible();
    await expect(source).toHaveText("Set by you");
    await expect(reset).toBeEnabled();
    expect((await api<{ leadTime: unknown }>(page, "GET", "/for-you-now/settings")).leadTime).toMatchObject({ minutes: 30, source: "set" });
    // A Preference, not the Brain: it follows the owner to every Machine and nothing shows in Recent saves.
    await page.reload();
    await expect(field).toHaveValue("30");
    await expect(source).toHaveText("Set by you");

    await reset.click();
    await expect(page.getByText("Meeting prep shows 15 minutes before a meeting again")).toBeVisible();
    await expect(source).toHaveText("Default");
    await expect(field).toHaveValue("15");
    await expect(reset).toBeDisabled();
  } finally {
    await api(page, "DELETE", "/for-you-now/lead-time");
    await api(page, "PUT", "/features", { changes: { "adaptive-for-you-now": false } });
  }
});

test("for you now captures: the whole part, lead time first, light, dark and narrow", async () => {
  const page = await journeys.open("/settings/schedules");
  await api(page, "PUT", "/features", { changes: { "adaptive-for-you-now": true }, cascade: true });
  await api(page, "PUT", "/for-you-now/lead-time", { minutes: 30 });
  try {
    for (const [scheme, viewport] of [["light", { width: 1280, height: 800 }], ["dark", { width: 1280, height: 800 }], ["narrow", { width: 390, height: 844 }]] as const) {
      await page.emulateMedia({ colorScheme: scheme === "dark" ? "dark" : "light" });
      await page.setViewportSize(viewport);
      await page.reload();
      const part = forYouNowPart(page);
      await expect(part.locator("[data-lead-time-source]")).toHaveText("Set by you");
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      await settled(page);
      await part.screenshot({ path: `test-results/screens/${scheme}-settings-for-you-now.png` });
    }
  } finally {
    await page.setViewportSize({ width: 1360, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await api(page, "DELETE", "/for-you-now/lead-time");
    await api(page, "PUT", "/features", { changes: { "adaptive-for-you-now": false } });
  }
});

test("for you now: a learned lead time waits for review, says 1 to review in the navigation, and Use it or Reject decides it", async () => {
  const page = await journeys.open("/settings/schedules");
  await api(page, "PUT", "/features", { changes: { "adaptive-for-you-now": true }, cascade: true });
  const countBefore = await api(page, "GET", "/decision-count");
  const dotsBefore = await page.locator(".masthead .brand .logo-dot").count();
  try {
    const part = forYouNowPart(page);
    const card = part.getByRole("group", { name: "Show meeting prep 30 minutes before a meeting?" });
    const settingsLink = page.locator(".masthead-nav").getByRole("link", { name: /^Settings/ });
    const schedulesLink = page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: /^Schedules and notifications/ });
    await expect(part.locator("[data-lead-time-source]")).toHaveText("Default");
    await expect(part.locator("[data-learned-lead-time]")).toHaveCount(0);
    await expect(settingsLink).toHaveAccessibleName("Settings");

    seedMeetingPrepOpens(stack, [30, 31, 28]);
    // Any change to Learn my timing runs the rule; switching it on again keeps it on.
    await api(page, "PUT", "/for-you-now/learning", { on: true });
    await expect(card).toBeVisible();
    await expect(card).toHaveAccessibleDescription(/^You opened prep 28, 31 and 30 minutes before three meetings since \w+\.$/);
    await expect(card.locator("dl")).toContainText("Now15 min");
    await expect(card.locator("dl")).toContainText("Learned30 min");
    // Above the lead time, which has not changed: nothing changes until the owner presses Use it.
    await expect(part.locator("[data-learned-lead-time] ~ form.lead-time")).toHaveCount(1);
    await expect(part.getByRole("spinbutton", { name: "Meeting prep lead time (minutes)" })).toHaveValue("15");

    // Settings' entry in the navigation and its section in the list say so in words, with no dot and no count.
    await expect(settingsLink).toHaveAccessibleName("Settings, 1 to review");
    await expect(settingsLink).toContainText("1 to review");
    await expect(settingsLink.locator(".attention-dot")).toHaveCount(0);
    await expect(schedulesLink).toHaveAccessibleName("Schedules and notifications, 1 to review");
    await expect(page.locator(".masthead .brand .logo-dot")).toHaveCount(dotsBefore);
    expect(await api(page, "GET", "/decision-count")).toEqual(countBefore);

    for (const [scheme, viewport] of [["light", { width: 1280, height: 800 }], ["dark", { width: 1280, height: 800 }], ["narrow", { width: 390, height: 844 }]] as const) {
      await page.emulateMedia({ colorScheme: scheme === "dark" ? "dark" : "light" });
      await page.setViewportSize(viewport);
      await page.reload();
      await expect(card).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      await settled(page);
      await card.screenshot({ path: `test-results/screens/${scheme}-settings-learned-lead-time.png` });
      if (scheme === "narrow") {
        // On a narrow window More reads it out, still with no dot, and its sheet shows it on Settings.
        const more = page.locator(".bottom-bar").getByRole("button", { name: /^More/ });
        await expect(more).toHaveAccessibleName(/1 to review$/);
        await more.click();
        const sheetLink = page.getByRole("dialog", { name: "More" }).getByRole("link", { name: /^Settings/ });
        await expect(sheetLink).toContainText("1 to review");
        await settled(page);
        await page.getByRole("dialog", { name: "More" }).screenshot({ path: "test-results/screens/narrow-more-learned-lead-time.png" });
        await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: "Close" }).click();
      } else {
        await page.locator(".masthead").screenshot({ path: `test-results/screens/${scheme}-masthead-learned-lead-time.png` });
      }
    }
    // The narrowest window with the masthead still has room for the words beside Settings.
    await page.setViewportSize({ width: 961, height: 800 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.reload();
    await expect(settingsLink).toContainText("1 to review");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await expect.poll(() => page.locator(".masthead-nav").evaluate((nav) => nav.scrollWidth - nav.clientWidth)).toBeLessThanOrEqual(0);
    await settled(page);
    await page.locator(".masthead").screenshot({ path: "test-results/screens/light-masthead-961-learned-lead-time.png" });
    await page.setViewportSize({ width: 1360, height: 900 });
    await page.reload();

    await card.getByRole("button", { name: "Use it" }).click();
    await expect(page.getByText("Meeting prep now shows 30 minutes before a meeting")).toBeVisible();
    await expect(part.locator("[data-learned-lead-time]")).toHaveCount(0);
    await expect(part.locator("[data-lead-time-source]")).toHaveText(/^Learned on \d{1,2} \w{3}$/);
    await expect(part.getByRole("spinbutton", { name: "Meeting prep lead time (minutes)" })).toHaveValue("30");
    await expect(settingsLink).toHaveAccessibleName("Settings");

    // A later habit only brings a new offer, and Reject keeps the approved lead time.
    await api(page, "DELETE", "/for-you-now/interactions");
    seedMeetingPrepOpens(stack, [10, 11, 10]);
    await api(page, "PUT", "/for-you-now/learning", { on: true });
    const later = part.getByRole("group", { name: "Show meeting prep 10 minutes before a meeting?" });
    await expect(later.locator("dl")).toContainText("Now30 min");
    await expect(settingsLink).toHaveAccessibleName("Settings, 1 to review");
    await later.getByRole("button", { name: "Reject" }).click();
    await expect(page.getByText("Kept 30 minutes.")).toBeVisible();
    await expect(part.locator("[data-learned-lead-time]")).toHaveCount(0);
    await expect(part.locator("[data-lead-time-source]")).toHaveText(/^Learned on/);
    await expect(settingsLink).toHaveAccessibleName("Settings");
    expect((await api<{ leadTime: { minutes: number }; learned: unknown }>(page, "GET", "/for-you-now/settings"))).toMatchObject({ leadTime: { minutes: 30 }, learned: null });
  } finally {
    await page.setViewportSize({ width: 1360, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await api(page, "DELETE", "/for-you-now/interactions");
    await api(page, "DELETE", "/for-you-now/lead-time");
    await api(page, "PUT", "/features", { changes: { "adaptive-for-you-now": false } });
  }
});

test("settings captures: every section, light, dark and narrow", async () => {
  const page = await journeys.open("/settings");
  const shots = "test-results/screens";
  for (const [scheme, viewport] of [["light", { width: 1280, height: 800 }], ["dark", { width: 1280, height: 800 }], ["narrow", { width: 390, height: 844 }]] as const) {
    await page.emulateMedia({ colorScheme: scheme === "dark" ? "dark" : "light" });
    await page.setViewportSize(viewport);
    if (scheme === "narrow") {
      await page.goto(`${stack.url}/settings`);
      await expect(sectionList(page)).toBeVisible();
      await settled(page);
      await page.screenshot({ path: `${shots}/narrow-settings-list.png` });
    }
    for (const id of Object.keys(SECTIONS)) {
      await page.goto(`${stack.url}/settings/${id}`);
      await expectSection(page, id);
      await page.waitForLoadState("networkidle");
      await settled(page);
      await page.screenshot({ path: `${shots}/${scheme}-settings-${id}.png` });
    }
  }
  expect(journeys.consoleErrors).toEqual([]);
});
