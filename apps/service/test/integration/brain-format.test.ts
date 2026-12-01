import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ManualClock } from "../fixtures/manual-clock.ts";
import { startTestService, type TestService } from "./harness.ts";
import { startMachines, type TestMachine, type TestWorld } from "./machines.ts";
import { RELEASE_BRAIN_FORMAT } from "../../src/replication/brain-format.ts";

const CHECK = 60_000;
const AFTER_WRITE = 30_000;
const DAY = 24 * 60 * 60_000;
const FORMAT_FILE = "machines/brain-format.json";
/** The newest Brain format this release reads. */
const READS = RELEASE_BRAIN_FORMAT.reads;
/** The Brain format this release writes once every Machine reads it: what a Brain of Machines on this release is in. */
const WRITES = RELEASE_BRAIN_FORMAT.writes;
/** The Brain format after the newest one this release reads. */
const NEXT = READS + 1;
/** What a later release that reads and writes the next Brain format says; no release does yet. */
const READS_NEXT = { reads: NEXT, writes: NEXT };
/** A release from before any format change, as a rolled-back Update leaves. */
const READS_1 = { reads: 1, writes: 1 };

let world: TestWorld | null = null;
let joining: TestService | null = null;

afterEach(async () => {
  await world?.stop();
  await joining?.stop();
  world = null;
  joining = null;
});

/** The Brain format record as the repository holds it, which is what every Machine reads. */
const pushedFormat = (w: TestWorld) => JSON.parse(w.remote.git("show", `main:${FORMAT_FILE}`)) as Record<string, unknown>;
const idOf = async (m: TestService) => ((await m.get("/machine")) as { id: string }).id;
const pushedRecord = (w: TestWorld, id: string) => JSON.parse(w.remote.git("show", `main:machines/${id}.json`)) as Record<string, unknown>;
const localHead = (m: TestMachine) => execFileSync("git", ["rev-parse", "HEAD"], { cwd: m.dataDir, encoding: "utf8" }).trim();

/** Let every Machine send what it has and hear the others, twice round, so each has heard the others' latest. */
async function settle(machines: readonly TestMachine[]) {
  for (let round = 0; round < 2; round++) for (const m of machines) await m.clock.advance(AFTER_WRITE + CHECK);
}

/** A note the owner wrote by hand in the data folder; the next check commits it. */
function handNote(m: TestMachine, name: string) {
  mkdirSync(join(m.dataDir, "memory/notes"), { recursive: true });
  writeFileSync(join(m.dataDir, `memory/notes/${name}.md`), `# ${name}\n\nWritten on ${m.name}.\n`);
}

describe("The Brain format rises only when every Machine can read it", () => {
  it("is written when Replication is set up, at the format this release writes since its one Machine reads it, and a Machine that joins replicates on it", async () => {
    world = await startMachines(["Mac", "PC"]);
    const [mac, pc] = world.machines as [TestMachine, TestMachine];
    expect(pushedFormat(world)).toMatchObject({ format: WRITES });

    handNote(pc, "from-pc");
    await settle([pc, mac]);
    expect((await pc.get("/replication")).status).toBe("up_to_date");
    expect(readFileSync(join(mac.dataDir, "memory/notes/from-pc.md"), "utf8")).toContain("Written on PC");
  });

  it("stays at this release's format while a Machine heard from in the last 30 days cannot read the next format, and rises once every Machine can", async () => {
    world = await startMachines(["Mac", "PC"]);
    let [mac, pc] = world.machines as [TestMachine, TestMachine];
    await settle([pc, mac]);

    mac = await world.restart(mac, { brainFormat: READS_NEXT });
    await settle([mac, pc]);
    expect(pushedRecord(world, await idOf(mac))).toMatchObject({ readsBrainFormat: NEXT });
    expect(pushedFormat(world)).toMatchObject({ format: WRITES });
    expect((await pc.get("/replication")).status).toBe("up_to_date");

    pc = await world.restart(pc, { brainFormat: READS_NEXT });
    await settle([pc, mac]);
    expect(pushedFormat(world)).toMatchObject({ format: NEXT });
    for (const m of [mac, pc]) expect((await m.get("/replication")).status).toBe("up_to_date");
  });

  it("rises once the Machine that cannot read it was last heard from more than 30 days ago, keeping fields a later release added to the record", async () => {
    world = await startMachines(["Mac", "PC"]);
    const [first, pc] = world.machines as [TestMachine, TestMachine];
    let mac = first;
    await settle([pc, mac]);
    // A later release recorded something this one does not know.
    const file = join(mac.dataDir, FORMAT_FILE);
    writeFileSync(file, `${JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), laterField: { kept: true } }, null, 2)}\n`);
    mac = await world.restart(mac, { brainFormat: READS_NEXT });
    await settle([mac, pc]);
    expect(pushedFormat(world)).toMatchObject({ format: WRITES, laterField: { kept: true } });

    // PC is put away: its clock stands still, so its record is not refreshed.
    mac.clock.skip(29 * DAY);
    await settle([mac]);
    expect(pushedFormat(world)).toMatchObject({ format: WRITES });
    mac.clock.skip(2 * DAY);
    await settle([mac]);
    expect(pushedFormat(world)).toMatchObject({ format: NEXT, laterField: { kept: true } });
  });

  it("a Machine that finds a newer format writes nothing, shows Replication as paused with the reason, and resumes once it is updated", async () => {
    world = await startMachines(["Mac", "PC"]);
    let [mac, pc] = world.machines as [TestMachine, TestMachine];
    await settle([pc, mac]);
    const pcId = await idOf(pc);
    const pcRecord = pushedRecord(world, pcId);
    mac = await world.restart(mac, { brainFormat: READS_NEXT });
    mac.clock.skip(31 * DAY);
    await settle([mac]);
    expect(pushedFormat(world)).toMatchObject({ format: NEXT });

    // PC comes back from the drawer, still on this release, with a note written meanwhile.
    pc = await world.restart(pc, { after: 31 * DAY });
    handNote(pc, "while-paused");
    await settle([pc]);
    const sent = world.remote.git("rev-parse", "main");
    await settle([pc]);
    expect(world.remote.git("rev-parse", "main")).toBe(sent);
    expect(pushedRecord(world, pcId)).toEqual(pcRecord);
    expect(world.remote.git("ls-tree", "-r", "--name-only", "main")).not.toContain("memory/notes/while-paused.md");
    const paused = await pc.get("/replication");
    expect(paused).toMatchObject({ status: "paused", pause: { reason: "newer_brain_format", brainFormat: NEXT, readsBrainFormat: READS } });
    expect(paused.cause).toContain("Update this Machine to keep replicating");
    // Nothing of the newer Brain was merged into PC's copy.
    expect(JSON.parse(readFileSync(join(pc.dataDir, FORMAT_FILE), "utf8"))).toMatchObject({ format: WRITES });
    // The owner's changes to the Machines are refused rather than kept back silently.
    expect((await pc.call("PUT", "/replication/standby", { standby: true })).status).toBe(409);

    // Mac keeps replicating meanwhile.
    handNote(mac, "from-mac");
    await settle([mac, pc]);
    expect(world.remote.git("ls-tree", "-r", "--name-only", "main")).toContain("memory/notes/from-mac.md");
    expect((await pc.get("/replication")).status).toBe("paused");

    pc = await world.restart(pc, { brainFormat: READS_NEXT });
    await settle([pc, mac]);
    expect(await pc.get("/replication")).toMatchObject({ status: "up_to_date", pause: null });
    expect(world.remote.git("ls-tree", "-r", "--name-only", "main")).toContain("memory/notes/while-paused.md");
    expect(pushedRecord(world, pcId)).toMatchObject({ readsBrainFormat: NEXT });
    expect(readFileSync(join(pc.dataDir, "memory/notes/from-mac.md"), "utf8")).toContain("Written on Mac");
  });

  it("a Machine that joins a Brain in a newer format is paused by the join itself, and writes no record of itself", async () => {
    world = await startMachines(["Mac"], { brainFormat: READS_NEXT });
    expect(pushedFormat(world)).toMatchObject({ format: NEXT });
    const sent = world.remote.git("rev-parse", "main");
    joining = await startTestService({ clock: new ManualClock(), setup: false });
    const pc = joining;

    expect(await pc.post("/replication/join", { remote: world.remote.url, path: pc.dataDir })).toMatchObject({ status: "paused", pause: { brainFormat: NEXT, readsBrainFormat: READS } });
    expect(existsSync(join(pc.dataDir, `machines/${await idOf(pc)}.json`))).toBe(false);
    expect(world.remote.git("rev-parse", "main")).toBe(sent);
  });

  it("a Machine that joins a Brain in a newer format writes nothing into it, at the join and after a restart while still paused", async () => {
    world = await startMachines(["Mac"], { brainFormat: READS_NEXT });
    const [mac] = world.machines as [TestMachine];
    rmSync(join(mac.dataDir, "README.md"));
    await settle([mac]);
    expect(world.remote.git("ls-tree", "-r", "--name-only", "main")).not.toContain("README.md");
    const clock = new ManualClock();
    joining = await startTestService({ clock });
    let pc = joining;
    const due = new Date(Date.now() + DAY).toISOString().slice(0, 10);
    mkdirSync(join(pc.dataDir, "memory/projects"), { recursive: true });
    writeFileSync(join(pc.dataDir, "memory/projects/launch.md"), `# Launch\n\n- [ ] Book the venue 📅 ${due}\n`);
    const { job } = await pc.post("/briefings", { kind: "manual" });
    expect((await pc.waitJob(job.id)).job.status).toBe("succeeded");
    expect(readdirSync(join(pc.dataDir, "review/inbox"))).toHaveLength(1);
    const target = join(mkdtempSync(join(tmpdir(), "attache-it-join-")), "brain");

    expect(await pc.post("/replication/join", { remote: world.remote.url, path: target })).toMatchObject({ status: "paused" });
    expect(existsSync(join(target, "review/inbox"))).toBe(false);
    expect(existsSync(join(target, "README.md"))).toBe(false);

    await pc.stop();
    joining = pc = await startTestService({ stateDir: pc.stateDir, clock });
    expect(await pc.get("/replication")).toMatchObject({ status: "paused" });
    expect(existsSync(join(target, "review/inbox"))).toBe(false);
    expect(existsSync(join(target, "README.md"))).toBe(false);
  });

  it("a Machine restarted while paused leaves an approval a later rejection overruled in place, and undoes it once it is updated", async () => {
    world = await startMachines(["Mac", "PC"], { brainFormat: READS_NEXT });
    const [first, pc] = world.machines as [TestMachine, TestMachine];
    let mac = first;
    const note = join(mac.dataDir, "memory/projects/atlas-rollout.md");
    await mac.post("/memory/save", { confirmed: true, items: [{ action: "create", type: "project", title: "Atlas rollout", facts: [{ subject: "Status", value: "Pilot in Copenhagen" }] }] });
    const made = await mac.post("/memory/proposals", { item: { action: "update", path: "memory/projects/atlas-rollout.md", facts: [{ subject: "Status", value: "Rolled out to Aarhus", reason: "seen in standup" }] }, reason: "Mentioned in standup" });
    await settle([mac, pc]);
    expect(JSON.parse(readFileSync(join(mac.dataDir, FORMAT_FILE), "utf8"))).toMatchObject({ format: NEXT });
    world.remote.goOffline();
    await mac.post(`/memory/proposals/${made.id}/apply`);
    await pc.clock.advance(10 * 60_000);
    await pc.post(`/memory/proposals/${made.id}/reject`);
    world.remote.goOnline();
    // Mac sends its approval; PC merges it with its later rejection.
    await mac.clock.advance(AFTER_WRITE);
    await pc.clock.advance(AFTER_WRITE + CHECK);
    const [file] = readdirSync(join(pc.dataDir, "review/proposals"));
    const merged = readFileSync(join(pc.dataDir, "review/proposals", file!), "utf8");
    expect(merged).toContain("applied");

    // The merged Proposal reaches Mac's folder before Mac reads it, as from a pull cut short, and Mac comes back on a release that reads format 1.
    writeFileSync(join(mac.dataDir, "review/proposals", file!), merged);
    mac = await world.restart(mac, { brainFormat: READS_1 });
    expect(readFileSync(note, "utf8").split("## History")[0]).toContain("Rolled out to Aarhus");

    mac = await world.restart(mac, { brainFormat: READS_NEXT });
    const current = readFileSync(note, "utf8").split("## History")[0]!;
    expect(current).toContain("Pilot in Copenhagen");
    expect(current).not.toContain("Rolled out to Aarhus");
  });

  it("is not raised from what a Machine heard before it was away: it fetches the others' records first", async () => {
    world = await startMachines(["Mac", "PC"]);
    const [first, pc] = world.machines as [TestMachine, TestMachine];
    let mac = first;
    await settle([pc, mac]);
    // PC keeps working for 31 days and sends its record again; Mac is away all that time, so its copy of PC's record is 31 days old.
    pc.clock.skip(31 * DAY);
    await settle([pc]);
    mac = await world.restart(mac, { brainFormat: READS_NEXT, after: 31 * DAY });
    await settle([mac, pc]);
    expect(pushedFormat(world)).toMatchObject({ format: WRITES });
    expect((await pc.get("/replication")).status).toBe("up_to_date");
  });

  it("the check that first finds a newer format commits and writes nothing", async () => {
    world = await startMachines(["Mac", "PC"]);
    let [mac, pc] = world.machines as [TestMachine, TestMachine];
    await settle([pc, mac]);
    const recordFile = join(pc.dataDir, `machines/${await idOf(pc)}.json`);
    mac = await world.restart(mac, { brainFormat: READS_NEXT });
    mac.clock.skip(31 * DAY);
    await settle([mac]);
    expect(pushedFormat(world)).toMatchObject({ format: NEXT });

    // PC comes back after 31 days, when its own record is due to be written again, with a note written meanwhile.
    pc = await world.restart(pc, { after: 31 * DAY });
    const head = localHead(pc);
    const record = readFileSync(recordFile, "utf8");
    const format = readFileSync(join(pc.dataDir, FORMAT_FILE), "utf8");
    handNote(pc, "while-paused");
    await settle([pc]);
    expect((await pc.get("/replication")).status).toBe("paused");
    expect(localHead(pc)).toBe(head);
    expect(readFileSync(recordFile, "utf8")).toBe(record);
    expect(readFileSync(join(pc.dataDir, FORMAT_FILE), "utf8")).toBe(format);
  });

  it("a Machine paused by a newer format it fetched writes nothing into its folder after a restart, though its folder still holds the older format", async () => {
    world = await startMachines(["Mac", "PC"]);
    let [mac, pc] = world.machines as [TestMachine, TestMachine];
    await settle([pc, mac]);
    mac = await world.restart(mac, { brainFormat: READS_NEXT });
    mac.clock.skip(31 * DAY);
    await settle([mac]);
    expect(pushedFormat(world)).toMatchObject({ format: NEXT });
    pc = await world.restart(pc, { after: 31 * DAY });
    await settle([pc]);
    expect((await pc.get("/replication")).status).toBe("paused");
    expect(JSON.parse(readFileSync(join(pc.dataDir, FORMAT_FILE), "utf8"))).toMatchObject({ format: WRITES });

    rmSync(join(pc.dataDir, "README.md"));
    pc = await world.restart(pc);
    expect((await pc.get("/replication")).status).toBe("paused");
    expect(existsSync(join(pc.dataDir, "README.md"))).toBe(false);
  });

  it("a Machine back on a release that cannot read the format, as after a rolled-back Update, pauses at once and commits nothing", async () => {
    world = await startMachines(["Mac", "PC"], { brainFormat: READS_NEXT });
    const [mac, first] = world.machines as [TestMachine, TestMachine];
    let pc = first;
    await settle([pc, mac]);
    expect(pushedFormat(world)).toMatchObject({ format: NEXT });

    pc = await world.restart(pc, { brainFormat: READS_1 });
    const head = localHead(pc);
    handNote(pc, "after-rollback");
    await settle([pc]);
    expect(localHead(pc)).toBe(head);
    expect(await pc.get("/replication")).toMatchObject({ status: "paused", pause: { brainFormat: NEXT, readsBrainFormat: 1 } });
    expect((await mac.get("/replication")).status).toBe("up_to_date");
  });

  it("a rule written while Replication was off is not pushed when it is switched on again, while another Machine cannot read it", async () => {
    world = await startMachines(["Mac", "PC"], { brainFormat: READS_1 });
    let [mac, pc] = world.machines as [TestMachine, TestMachine];
    await settle([mac, pc]);
    mac = await world.restart(mac, { brainFormat: RELEASE_BRAIN_FORMAT });
    await settle([mac, pc]);
    expect(pushedFormat(world)).toMatchObject({ format: 1 });
    const rule = { words: "Gmail: mail from the shop is noise", kind: "noise", source: "gmail", conditions: "sender domain ends with `shop.example`" };
    expect(await mac.call("POST", "/rules", rule)).toMatchObject({ status: 409, body: { error: { code: "brain_format" } } });

    await mac.post("/replication/off");
    expect(await mac.call("POST", "/rules", rule)).toMatchObject({ status: 200 });
    const resumed = await mac.post("/replication/setup", { remote: world.remote.url });
    await settle([mac]);

    expect(resumed).toMatchObject({ status: "blocked", cause: expect.stringContaining("PC") });
    expect(await mac.get("/replication")).toMatchObject({ status: "blocked", cause: expect.stringContaining("PC") });
    const pushed = () => world!.remote.git("ls-tree", "-r", "--name-only", "main");
    expect(pushed()).not.toContain("memory/rules/");
    expect(pushedFormat(world)).toMatchObject({ format: 1 });
    expect((await pc.get("/replication")).status).toBe("up_to_date");

    // Once PC runs a release that reads the rule, Mac raises the format and sends it.
    pc = await world.restart(pc, { brainFormat: RELEASE_BRAIN_FORMAT });
    await settle([pc, mac, pc]);
    expect((await mac.get("/replication")).status).toBe("up_to_date");
    expect(pushedFormat(world)).toMatchObject({ format: WRITES });
    expect(pushed()).toContain("memory/rules/");
  });
});

