import { describe, expect, it } from "vitest";
import { machinesNotReading, unsentFormatCause } from "../src/replication/unsent-format.ts";
import type { MachineRecord } from "../src/replication/machine-records.ts";

const NOW = new Date("2026-12-01T12:00:00.000Z");
const DAY = 24 * 60 * 60_000;
const SELF = "00000000-0000-4000-8000-000000000001";
let n = 1;
const machine = (name: string, reads: number | undefined, age = DAY, id = `00000000-0000-4000-8000-00000000000${++n}`): MachineRecord => ({
  id,
  name,
  standby: false,
  updatedAt: new Date(NOW.getTime() - age).toISOString(),
  ...(reads === undefined ? {} : { readsBrainFormat: reads }),
});

describe("the Machines that cannot read what was written while Replication was off", () => {
  it.each<[string, MachineRecord[], string[]]>([
    ["one that reads an older format", [machine("PC", 1)], ["PC"]],
    ["a record from before formats counts as format 1", [machine("Old laptop", undefined)], ["Old laptop"]],
    ["one that reads the format is fine", [machine("PC", 2)], []],
    ["one not heard from in 30 days does not hold it back", [machine("Drawer", 1, 31 * DAY)], []],
    ["this Machine is never named", [machine("Mac", 1, DAY, SELF)], []],
    ["several, in record order", [machine("PC", 1), machine("Studio", 2), machine("Laptop", 1)], ["PC", "Laptop"]],
  ])("%s", (_, records, names) => {
    expect(machinesNotReading(records, 2, NOW, SELF)).toEqual(names);
  });

  it("the cause names them, and what to do", () => {
    expect(unsentFormatCause(["PC"])).toBe("This Machine wrote rules while Replication was off, and PC cannot read them yet, so nothing is sent. Update Attache on PC; Replication sends everything once it reads them. Saves carry on here.");
    expect(unsentFormatCause(["PC", "Laptop"])).toContain("Update Attache on PC, Laptop; Replication sends everything once they read them.");
  });
});
