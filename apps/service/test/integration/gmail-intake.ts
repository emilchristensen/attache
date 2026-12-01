import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import type { TestService } from "./harness.ts";
import type { ScenarioState } from "../fixtures/scenarios.ts";
import type { Clock } from "../../src/replication/clock.ts";

const HOUR = 60 * 60_000;

/** Gmail Source refreshes in a rules test: wait for the queue to drain, refresh, and read what the refresh stored. */
export function gmailIntake(svc: TestService, scenario: ScenarioState, clock: Clock) {
  /** Waits until no job runs, such as the first Source refresh that connecting starts. */
  async function idle() {
    for (;;) {
      const busy = ((await svc.get("/jobs")) as Array<{ id: string; status: string }>).find((j) => j.status === "queued" || j.status === "running");
      if (!busy) return;
      await svc.waitJob(busy.id);
    }
  }

  async function refresh() {
    await idle();
    const { job } = await svc.post("/connections/gmail/refresh");
    expect((await svc.waitJob(job.id)).job.status).toBe("succeeded");
  }

  /** Each day's Gmail snapshot on this Machine, as the evidence folder holds it, by date. */
  function snapshots(): Map<string, string> {
    const dir = join(svc.dataDir, "evidence/connectors/gmail");
    return new Map(readdirSync(dir).map((f) => [f.slice(0, 10), readFileSync(join(dir, f), "utf8")] as const));
  }

  const openTitles = async () => ((await svc.get("/attention")).items as Array<{ title: string }>).map((i) => i.title);

  /** A new unread, important thread in the fixture inbox, an hour old, with any extra Gmail labels such as a category. */
  function addThread(id: string, from: string, subject: string, labels: string[] = []) {
    scenario.gmail.threads.set(id, [{ id: `${id}m1`, from, subject, labels: ["INBOX", "UNREAD", "IMPORTANT", ...labels], at: clock.now().getTime() - HOUR }]);
  }

  return { idle, refresh, snapshots, openTitles, addThread };
}
