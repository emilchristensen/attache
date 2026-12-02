import { RuleDraftInput, RuleEditInput, RuleSaveInput, type RuleDraft, type RuleEditAnswer, type RuleSaveAnswer, type RuleTyping } from "@attache/contracts";
import { HttpError, type Router } from "./router.ts";
import type { App } from "../app.ts";
import { auditRules } from "../rules/audit.ts";
import { editRule, removeRule } from "../rules/edit.ts";
import { ruleHttpError } from "./rule-errors.ts";
import { requireData } from "./routes-data.ts";

/** Run a rules route's work, answering its refusals as `ruleHttpError` says. */
async function asRuleRoute<T>(work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    throw ruleHttpError(e);
  }
}

/** Noise and Signal rules (spec #158). */
export function registerRulesRoutes(r: Router, app: App) {
  const audit = () => auditRules({ rules: app.rules, caught: app.caught, reader: () => app.reader.view(), read: (source) => app.typedRules.readFacts(source) });
  const listed = (relPath: string) => {
    const rule = audit().rules.find((x) => x.relPath === relPath);
    if (!rule) throw new HttpError(409, "rule_unreadable", "The rule changed, but its note could not be read back. Open it in the Library.");
    return rule;
  };

  r.get("/audit/rules", () => {
    requireData(app);
    return audit();
  });
  r.get("/rules/typing", (): Promise<RuleTyping> => app.typedRules.typing());
  r.post("/rules/draft", async (c): Promise<RuleDraft> => {
    requireData(app);
    const input = await c.body(RuleDraftInput);
    return asRuleRoute(() => app.typedRules.draft(input));
  });
  r.post("/rules", async (c): Promise<RuleSaveAnswer> => {
    requireData(app);
    const input = await c.body(RuleSaveInput);
    const relPath = await asRuleRoute(() => app.typedRules.save(input));
    app.bus.emit("event", { type: "memory.changed" });
    return { rule: listed(relPath) };
  });
  r.put("/rules/:id", async (c): Promise<RuleEditAnswer> => {
    requireData(app);
    const input = await c.body(RuleEditInput);
    const relPath = await asRuleRoute(() => editRule({ memory: app.memory, rules: app.rules }, c.params.id!, input));
    app.bus.emit("event", { type: "memory.changed" });
    return { rule: listed(relPath) };
  });
  r.delete("/rules/:id", async (c) => {
    requireData(app);
    await asRuleRoute(() => removeRule({ memory: app.memory, rules: app.rules }, c.params.id!));
    app.bus.emit("event", { type: "memory.changed" });
    return { ok: true };
  });
}
