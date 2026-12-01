import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ForYouNowAnswer, type AttentionItemView, type InteractionHistoryView } from "@attache/contracts";
import { startMachines, type TestMachine, type TestWorld } from "./machines.ts";

const AFTER_WRITE = 30_000;

let world: TestWorld | null = null;

afterEach(async () => {
  await world?.stop();
  world = null;
});

/** Every file in the data folder, .git's objects included, as text. */
function allFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? allFiles(path) : [readFileSync(path, "latin1")];
  });
}

describe("the interaction history stays on its Machine", () => {
  it("never reaches the data folder or the Replication remote", async () => {
    world = await startMachines(["Mac"]);
    const [mac] = world.machines as [TestMachine];
    await mac.put("/features", { changes: { "adaptive-for-you-now": true }, cascade: true });
    mkdirSync(join(mac.dataDir, "memory/projects"), { recursive: true });
    const today = mac.clock.now().toISOString().slice(0, 10);
    writeFileSync(join(mac.dataDir, "memory/projects/launch.md"), `# Launch\n\n- [ ] Book the venue 📅 ${today}\n`);
    const { job } = await mac.post("/briefings", { kind: "manual" });
    expect((await mac.waitJob(job.id)).job.status).toBe("succeeded");

    // For you now shows the task; the Dashboard says so, and the owner marks it done from the Inbox.
    const [entry] = ForYouNowAnswer.parse(await mac.get("/for-you-now?zone=UTC")).entries;
    const item = ((await mac.get("/attention?state=open")).items as AttentionItemView[]).find((i) => i.id === entry!.itemId)!;
    const shown = { occurrenceId: entry!.occurrenceId, itemKey: item.key, reason: entry!.reason, event: "shown", at: mac.clock.now().toISOString(), endsAt: entry!.endsAt };
    const opened = { ...shown, event: "opened" };
    expect((await mac.call("POST", "/for-you-now/interactions", { events: [shown, opened] })).body).toEqual({ stored: 2 });
    await mac.post(`/attention/${item.id}/decision`, { decision: "done" });
    expect(((await mac.get("/for-you-now/interactions")) as InteractionHistoryView).events.map((e) => e.event)).toEqual(["shown", "opened", "done"]);

    // Replication commits and pushes the decided item; the history goes nowhere with it.
    await mac.clock.advance(AFTER_WRITE);
    const pushed = world.remote.git("log", "--all", "-p", "--format=%H");
    expect(pushed).toContain("review/inbox/");
    expect(pushed).not.toContain(entry!.occurrenceId);
    expect(allFiles(mac.dataDir).some((text) => text.includes(entry!.occurrenceId))).toBe(false);
  });
});
