import { RuleEditInput, type RuleEditAnswer } from "@attache/contracts";
import { HttpError, type Router } from "./router.ts";
import type { App } from "../app.ts";
import { auditRules } from "../rules/audit.ts";
import { editRule, removeRule } from "../rules/edit.ts";
import { requireData } from "./routes-data.ts";

/** Noise and Signal rules (spec #158). */
export function registerRulesRoutes(r: Router, app: App) {
  const audit = () => auditRules({ rules: app.rules, caught: app.caught, reader: () => app.reader.view() });

  r.get("/audit/rules", () => {
    requireData(app);
    return audit();
  });
  r.put("/rules/:id", async (c): Promise<RuleEditAnswer> => {
    requireData(app);
    const relPath = editRule({ memory: app.memory, rules: app.rules }, c.params.id!, await c.body(RuleEditInput));
    app.bus.emit("event", { type: "memory.changed" });
    const rule = audit().rules.find((x) => x.relPath === relPath);
    if (!rule) throw new HttpError(409, "rule_unreadable", "The rule changed, but its note could not be read back. Open it in the Library.");
    return { rule };
  });
  r.delete("/rules/:id", (c) => {
    requireData(app);
    removeRule({ memory: app.memory, rules: app.rules }, c.params.id!);
    app.bus.emit("event", { type: "memory.changed" });
    return { ok: true };
  });
}
