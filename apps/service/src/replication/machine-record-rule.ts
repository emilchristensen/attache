import { DatedRecord, isMachineRecordPath } from "./machine-records.ts";
import { laterSaveRule } from "./later-save-rule.ts";

/**
 * Settles a Machine record or the Preferred Reader that two Machines changed:
 * the later choice wins, and a record one side deleted is kept from the other.
 */
export const machineRecordRule = laterSaveRule({ name: "machine records", appliesTo: isMachineRecordPath, schema: DatedRecord });
