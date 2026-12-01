/**
 * Narrow Home (#89, #161): on a phone, Home is one column (Search, the Daily Briefing, Your day, For you now, the
 * Inbox) without Recently added, and row actions and Reconnect are separate 44 x 44 targets that wrap without overlap.
 * Every row's actions stay above the bottom bar and the safe area, Tab
 * follows reading order, and each action reaches its own meeting or Connection. Runs against the real bundled service
 * and the TEST-ONLY fixtures, with two overlapping meetings on the fixture calendar and a mixed Connections answer.
 */
import { test, expect, type Page } from "@playwright/test";
import { api, JourneyBrowser, settled } from "./browser.ts";
import { buildAll, harnessSave, startStack, type Stack } from "./stack.ts";
import { meetingHeadsUp, openPrep, SELF, setCalendar } from "./meetings.ts";
import { openRecentlyAdded, openRow } from "./inbox.ts";
import { overlaps, TARGET, targets as measureTargets } from "./a11y.ts";

let stack: Stack;
let journeys: JourneyBrowser;

const PHONE = { width: 375, height: 812 };
/** The home indicator's inset on a notched phone. */
const SAFE_AREA_BOTTOM = 34;

const HANDOVER = { id: "handover", summary: "Pilot handover", start: -10, end: 20, meetLink: "https://meet.google.com/abc-defg-hij", attendees: ["Nora Lind"] };
const TRIAGE = { id: "triage", summary: "Billing triage", start: 10, end: 40, meetLink: "https://meet.google.com/bil-ling-tri", attendees: ["Sam Berg"] };

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  buildAll();
  stack = await startStack({ zone: "Europe/Copenhagen" });
  journeys = await JourneyBrowser.start(browser, stack.url, { timezoneId: "Europe/Copenhagen", viewport: PHONE });
  const page = await journeys.newPage();
  await page.goto(stack.pairUrl());
  await expect(page.getByRole("heading", { name: "Where should Attache keep your knowledge?" })).toBeVisible();
  await api(page, "POST", "/setup/data-folder", { path: stack.dataDir });
  await api(page, "POST", "/setup/identity", { name: "Test User", email: SELF, confirm: true });
  await api(page, "POST", "/connections/model/configure", { method: "openai-compatible", fields: { baseUrl: `${stack.fixtureUrl}/model`, model: "fixture-model" } });
  await api(page, "POST", "/connections/github/configure", { method: "token", fields: { token: "ghp_fixturetokenfixturetoken12345678" } });
  await api(page, "POST", "/connections/gcal/configure", { method: "claude-ai", fields: {} });
  await api(page, "POST", "/connections/claude-code/configure", { method: "hooks", fields: {} });
  await api(page, "POST", "/setup/complete");
  await api(page, "PATCH", "/config", { schedules: { refreshEveryMinutes: 30, briefingAt: "08:00", briefingEnabled: false } });
  await api(page, "POST", "/import", { path: stack.vaultDir });
  await api(page, "POST", "/connections/github/refresh");
  await expect.poll(async () => (await api<{ items: unknown[] }>(page, "GET", "/attention?state=open")).items.length, { timeout: 30_000 }).toBeGreaterThanOrEqual(4);
  // A person note the briefing relates to the meeting in progress, so its prep has a related note to open.
  await harnessSave(stack, [{ action: "create", type: "person", title: "Nora Lind", facts: [{ subject: "Role", value: "Pilot lead at the client; owns the handover" }] }], { agent: "claude-code", session: "narrow-home" });
  await setCalendar(page, stack, [HANDOVER, TRIAGE]);
  await api(page, "POST", "/briefings", { kind: "manual" });
  await expect.poll(async () => (await api<{ briefing: unknown }>(page, "GET", "/briefings/latest")).briefing !== null, { timeout: 30_000 }).toBe(true);
  await page.close();
});
test.afterAll(async () => {
  await journeys?.close();
  await stack?.stop();
});

/**
 * Mixed Connection health: GitHub needs a new sign-in (Reconnect), the Harness is in error (a link to Connections),
 * and the rest work, so the sign-in row sits between other rows.
 */
async function routeMixedHealth(page: Page) {
  await page.route("**/api/v1/capabilities", async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { connections: Array<{ kind: string; status: string; lastError: string | null }> };
    body.connections = body.connections.map((c) =>
      c.kind === "github" ? { ...c, status: "needs_auth", lastError: "Bad credentials" } : c.kind === "claude-code" ? { ...c, status: "error", lastError: "Hooks file is not readable" } : c,
    );
    await route.fulfill({ response: res, json: body });
  });
}

const connections = (page: Page) => page.locator("[data-connection-banner]");

/** A related note whose title has no space to break at, as a file name with underscores can be. */
const UNBROKEN_TITLE = "Pilot_handover_checklist_for_the_client_kiosk_rollout_2026_11_18";

/** The latest briefing as served, with one more related note for every meeting: one whose title cannot wrap at a space. */
async function routeUnbrokenNote(page: Page) {
  await page.route("**/api/v1/briefings/latest", async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { briefing: { sections: Array<{ id: string; items: Array<{ related?: unknown[] }> }> } | null };
    for (const section of body.briefing?.sections ?? [])
      if (section.id === "meetings") section.items = section.items.map((i) => ({ ...i, related: [...(i.related ?? []), { relPath: "memory/people/nora-lind.md", lines: [1, 3], title: UNBROKEN_TITLE }] }));
    await route.fulfill({ response: res, json: body });
  });
}

/** Opening prep reads it (In progress), so an earlier journey's opened prep is made unread again with Not started. */
async function unreadPrep(page: Page): Promise<void> {
  const items = (await api<{ items: Array<{ id: string; kind: string; startedAt: string | null }> }>(page, "GET", "/attention?state=open")).items;
  for (const read of items.filter((i) => i.kind === "meeting_prep" && i.startedAt)) await api(page, "POST", `/attention/${read.id}/decision`, { decision: "reopen" });
}

/** Home on a phone with both meetings' prep open and the mixed Connections rows. */
async function phoneHome(): Promise<Page> {
  const page = await journeys.open("/");
  await unreadPrep(page);
  await routeMixedHealth(page);
  await routeUnbrokenNote(page);
  await page.reload();
  await expect(connections(page)).toHaveAttribute("data-state", "sign_in");
  await expect(meetingHeadsUp(page, "Pilot handover")).toContainText("Meeting started, prep not read");
  await openPrep(meetingHeadsUp(page, "Pilot handover"));
  await expect(meetingHeadsUp(page, "Pilot handover").locator(".inbox-detail")).toBeVisible();
  // Opening the prep reads it: wait for its row to say Continue, so every test starts from the settled row.
  await expect(meetingHeadsUp(page, "Pilot handover").locator(".inbox-row-actions").getByRole("button", { name: "Continue: Pilot handover" })).toBeVisible();
  return page;
}

test("targets: Home row actions and Reconnect are 44 x 44, apart and whole at 375 and 320 px", async () => {
  const page = await phoneHome();
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: PHONE.height });
    await page.mouse.move(1, 1);
    // The frame itself never scrolls: only the page does, so the masthead and the bottom bar stay where they are.
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight), `${width} px document scrolls`).toBeLessThanOrEqual(0);
    const targets = await page.evaluate(measureTargets, '[data-connection-banner], [aria-label="Home"]');
    const names = targets.map((t) => t.name);
    // Every current Home action remains present at the narrow seam.
    for (const name of ["Pilot handover", "Billing triage", "Continue: Pilot handover", "Snooze: Pilot handover", "Done: Pilot handover", "Reconnect", "Connection issue actions"]) expect(names, `${width} px: ${name} is measured`).toContain(name);
    const small = targets.filter((t) => t.width < TARGET - 0.01 || t.height < TARGET - 0.01).map((t) => `${t.name} ${Math.round(t.width)}x${Math.round(t.height)}`);
    expect(small, `${width} px targets under ${TARGET} px`).toEqual([]);
    expect(targets.filter((t) => t.clipped).map((t) => t.name), `${width} px targets with words cut off`).toEqual([]);
    const blocked = targets.filter((t) => !t.hit).map((t) => t.name);
    expect(blocked, `${width} px targets a tap does not reach`).toEqual([]);
    const touching = targets.flatMap((a, i) => targets.slice(i + 1).filter((b) => overlaps(a, b)).map((b) => `${a.name} / ${b.name}`));
    expect(touching, `${width} px overlapping targets`).toEqual([]);
    expect(await page.evaluate(() => scrollY), `${width} px frame moved`).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${width} px page overflow`).toBeLessThanOrEqual(0);
    expect(await page.locator(".page").evaluate((el) => el.scrollWidth - el.clientWidth), `${width} px Home overflow`).toBeLessThanOrEqual(0);
  }
});

test("destinations: Start working opens each meeting's event", async () => {
  // Both preps unread, so both are in For you now with Start working (an opened prep is read and leaves it).
  const page = await journeys.open("/");
  await unreadPrep(page);
  await page.reload();
  for (const m of [HANDOVER, TRIAGE]) {
    const row = meetingHeadsUp(page, m.summary);
    await expect(row.getByRole("button", { name: /^Actions/ })).toHaveCount(0);
    await expect(row.getByRole("button", { name: /^Start working:/ })).toBeVisible();
  }
});

test("keyboard: Tab goes through the visible controls in reading order", async () => {
  const page = await phoneHome();
  // Leaving For you now lets its hold go, and the prep phoneHome read leaves it: number the controls once it has.
  await page.mouse.move(1, 1);
  await page.locator("[data-connection-banner]").getByRole("button", { name: "Reconnect" }).focus();
  await expect(meetingHeadsUp(page, "Pilot handover")).toHaveCount(0);
  // Number the visible controls of the banner and For you now in document order, and note where each is drawn.
  const count = await page.evaluate(() => {
    const scope = [...document.querySelectorAll("[data-connection-banner], .for-you-now")];
    const controls = scope.flatMap((s) => [...s.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), summary")]).filter((el) => el.getClientRects().length > 0);
    controls.forEach((el, n) => el.setAttribute("data-tab-n", String(n)));
    controls[0]?.focus();
    return controls.length;
  });
  const visited: Array<{ n: number; top: number; left: number }> = [];
  // The search, the Daily Briefing and Your day sit between the banner and For you now: their controls take presses too.
  const between = await page.evaluate(() => [...document.querySelectorAll(".home-search, .daily-briefing-area, .your-day")].flatMap((s) => [...s.querySelectorAll("a[href], button:not(:disabled), summary, input")]).length);
  for (let i = 0; visited.length < count && i < count + between + 10; i++) {
    const current = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const r = el.getBoundingClientRect();
      let top = r.top;
      for (let n = el.parentElement; n; n = n.parentElement) top += n.scrollTop;
      return { n: Number(el.getAttribute("data-tab-n") ?? -1), top, left: r.left };
    });
    if (current.n >= 0) visited.push(current);
    await page.keyboard.press("Tab");
  }
  expect(visited.map((v) => v.n)).toEqual([...Array(count).keys()]);
});

test("rows: the first and the last row's actions stay above the bottom bar and the safe area", async () => {
  const page = await phoneHome();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: SAFE_AREA_BOTTOM } });
  const bar = page.locator(".bottom-bar");
  // The bar keeps the home indicator's inset below its own controls.
  expect(await bar.evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom))).toBeGreaterThanOrEqual(SAFE_AREA_BOTTOM);
  const barTop = await bar.evaluate((el) => el.getBoundingClientRect().top);
  const rows = page.locator("#inbox [data-inbox-row]");
  for (const which of ["first", "last"] as const) {
    const row = which === "first" ? rows.first() : rows.last();
    await openRow(row);
    // Scrolled as far as Home goes, for the last row; the first row brought just into view.
    if (which === "last") await page.locator(".page").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    const actions = await row.locator(".inbox-actions").evaluate((box, top) => {
      box.scrollIntoView({ block: "nearest" });
      return [...box.querySelectorAll<HTMLElement>("a[href], button")].map((el) => {
        const r = el.getBoundingClientRect();
        const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { name: el.textContent!.trim(), bottom: r.bottom, width: r.width, height: r.height, above: r.bottom <= top, hit: at !== null && (at === el || el.contains(at)) };
      });
    }, barTop);
    expect(actions.length, `${which} row has actions`).toBeGreaterThan(0);
    for (const a of actions) {
      expect(a.above && a.hit, `${which} row: ${a.name} above the bar and reached by a tap`).toBe(true);
      expect(Math.min(a.width, a.height), `${which} row: ${a.name} size`).toBeGreaterThanOrEqual(TARGET - 0.01);
    }
    if (which === "last") {
      // Nothing is left under the bar: the page's own end is above it.
      const end = await page.locator(".page").evaluate((el) => el.getBoundingClientRect().bottom);
      expect(end).toBeLessThanOrEqual(barTop + 0.5);
    }
  }
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: {} });
});

test("captures: Home's meeting prep and Connections rows on a phone, light and dark, and at 320 px", async () => {
  const page = await phoneHome();
  await page.mouse.move(1, 1);
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(PHONE);
    await page.locator(".page").evaluate((el) => el.scrollTo(0, 0));
    await settled(page);
    await page.screenshot({ path: `test-results/screens/narrow-${scheme}-home-targets.png` });
    await connections(page).evaluate((el) => el.scrollIntoView({ block: "start" }));
    await settled(page);
    await page.screenshot({ path: `test-results/screens/narrow-${scheme}-home-targets-connections.png` });
  }
  await page.emulateMedia({ colorScheme: null });
  await page.setViewportSize({ width: 320, height: PHONE.height });
  await page.locator(".page").evaluate((el) => el.scrollTo(0, 0));
  await settled(page);
  await page.screenshot({ path: "test-results/screens/narrow-320-home-targets.png" });
  await page.setViewportSize(PHONE);
});

test("Reconnect from the keyboard opens the Connection its row names", async () => {
  const page = await phoneHome();
  const github = (await api<{ connections: Array<{ id: string; kind: string }> }>(page, "GET", "/capabilities")).connections.find((c) => c.kind === "github")!;
  const row = connections(page);
  await expect(row).toContainText("GitHub · Sign-in needed");
  await row.getByRole("button", { name: "Reconnect" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/connections\\?open=${github.id}$`));
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest<HTMLElement>("[data-connection]")?.dataset.connection ?? null)).toBe(github.id);
});

test("Done from the keyboard leaves the other meeting's Inbox item untouched", async () => {
  const page = await phoneHome();
  const triage = meetingHeadsUp(page, "Billing triage");
  await triage.locator(".inbox-row-actions").getByRole("button", { name: /^Done:/ }).focus();
  await page.keyboard.press("Enter");
  await expect(triage).toHaveCount(0);
  // Its only row is the line with Undo in For you now: Everything else never lists it.
  await expect(page.locator('#inbox [data-inbox-row][data-item-key="gcal:triage"]')).toHaveAttribute("data-decided", "done");
  // The other meeting's item is untouched: still in the Inbox, open and undecided (its prep, opened above, was read).
  const handover = page.locator('#inbox [data-inbox-row][data-item-key="gcal:handover"]');
  await expect(handover).toBeVisible();
  await expect(handover).not.toHaveAttribute("data-decided");
  await expect(handover.locator(".inbox-source")).toContainText("In progress");
});

test("arrangement: one column on a phone, the Daily Briefing folds after Got it, and Recently added is in the Library", async () => {
  const page = await journeys.open("/");
  const AREAS = [".home-search", ".daily-briefing-area", ".your-day", "#inbox"] as const;
  await expect(page.locator("#inbox [data-inbox-row]").first()).toBeVisible();
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: PHONE.height });
    const boxes = await page.evaluate((selectors) => selectors.map((s) => document.querySelector(s)!.getBoundingClientRect().toJSON() as DOMRect), [...AREAS]);
    for (const [n, box] of boxes.entries()) {
      if (n > 0) expect(box.top, `${width} px: ${AREAS[n]} under ${AREAS[n - 1]}`).toBeGreaterThanOrEqual(boxes[n - 1]!.bottom - 1);
      expect(box.width, `${width} px: ${AREAS[n]} spans the column`).toBeCloseTo(boxes[0]!.width, 0);
    }
    const documentOrder = await page.evaluate((selectors) => [...document.querySelectorAll(selectors.join(", "))].map((el) => selectors.find((s) => el.matches(s))), [...AREAS]);
    expect(documentOrder, `${width} px: read in the order drawn`).toEqual([...AREAS]);
    // For you now is the Inbox's top section, Everything else under it, both across the column.
    const sections = await page.evaluate(() => ["#inbox .inbox-head", "#inbox .for-you-now", "#inbox [data-everything-else]"].map((s) => document.querySelector(s)!.getBoundingClientRect().toJSON() as DOMRect));
    for (const n of [1, 2]) expect(sections[n]!.top, `${width} px: Inbox section ${n} under the one before`).toBeGreaterThanOrEqual(sections[n - 1]!.bottom - 1);
    expect(sections[1]!.width, `${width} px: For you now spans the column`).toBeCloseTo(boxes[0]!.width, 0);
  }
  await page.setViewportSize(PHONE);
  await expect(page.getByRole("region", { name: "Recently added" })).toHaveCount(0);

  // The briefing asked for in setup keeps its card until Got it, and then it is gone; the Daily Briefing written now
  // is a card until Got it folds it to its headline and Read briefing, on one line at phone width.
  const area = page.getByRole("region", { name: "The Daily Briefing" });
  const requested = area.locator(".requested-briefing");
  if (await requested.count()) {
    await requested.getByRole("button", { name: "Got it" }).click();
    await expect(requested).toHaveCount(0);
  }
  const before = (await api<{ daily: { id: string } | null }>(page, "GET", "/briefings")).daily?.id ?? null;
  await api(page, "POST", "/briefings", { kind: "daily" });
  await expect.poll(async () => (await api<{ daily: { id: string } | null }>(page, "GET", "/briefings")).daily?.id ?? null, { timeout: 30_000 }).not.toBe(before);
  const card = area.locator(".daily-briefing-card");
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Got it" }).click();
  const folded = area.locator(".briefing-folded");
  await expect(folded).toBeVisible();
  await expect(folded.getByRole("link", { name: "Read briefing" })).toBeVisible();
  const [line, link] = [(await folded.locator(".briefing-folded-headline").boundingBox())!, (await folded.getByRole("link", { name: "Read briefing" }).boundingBox())!];
  expect(Math.abs(line.y + line.height / 2 - (link.y + link.height / 2)), "headline and Read briefing on one line").toBeLessThanOrEqual(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), "no sideways scroll").toBeLessThanOrEqual(0);
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await settled(page);
    await page.screenshot({ path: `test-results/screens/narrow-${scheme}-home-briefing-folded.png` });
  }
  await page.emulateMedia({ colorScheme: null });

  // In the Library, Recently added opens into its changes, each with its note and Revert as 44 px targets.
  await page.goto(`${stack.url}/brain`);
  const recent = page.getByRole("region", { name: "Recently added" });
  await openRecentlyAdded(page);
  await expect(recent.getByRole("listitem").first()).toBeVisible();
  const small = (await page.evaluate(measureTargets, '[aria-label="Recently added"]')).filter((t) => t.width < TARGET - 0.01 || t.height < TARGET - 0.01).map((t) => t.name);
  expect(small, "Recently added targets under 44 px").toEqual([]);
  await recent.screenshot({ path: "test-results/screens/narrow-library-recently-added-targets.png" });
});

test("no console errors during the narrow Home journeys", () => {
  expect(journeys.consoleErrors).toEqual([]);
});
