import { RuleDraftInput, RuleEditInput, RuleSaveInput, type RuleDraft, type RuleEditAnswer, type RuleSaveAnswer, type RuleTyping } from "@attache/contracts";
import { HttpError, type Router } from "./router.ts";
import type { App } from "../app.ts";
import { ModelError } from "../models/providers.ts";
import { auditRules } from "../rules/audit.ts";
import { RuleDraftError } from "../rules/draft.ts";
import { editRule, removeRule } from "../rules/edit.ts";
import { TypedRuleError } from "../rules/typed.ts";
import { requireData } from "./routes-data.ts";

/** A typed rule's refusal as the route answers it. */
function typedRuleHttpError(e: unknown): unknown {
  if (e instanceof TypedRuleError) return new HttpError(e.code === "invalid_request" ? 400 : 409, e.code, e.message);
  if (e instanceof RuleDraftError) return new HttpError(422, "draft_failed", e.message);
  if (e instanceof ModelError) return new HttpError(503, "model_unavailable", `The model could not draft the rule: ${e.message}`);
  return e;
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
    try {
      return await app.typedRules.draft(input);
    } catch (e) {
      throw typedRuleHttpError(e);
    }
  });
  r.post("/rules", async (c): Promise<RuleSaveAnswer> => {
    requireData(app);
    const input = await c.body(RuleSaveInput);
    let relPath: string;
    try {
      relPath = app.typedRules.save(input);
    } catch (e) {
      throw typedRuleHttpError(e);
    }
    app.bus.emit("event", { type: "memory.changed" });
    return { rule: listed(relPath) };
  });
  r.put("/rules/:id", async (c): Promise<RuleEditAnswer> => {
    requireData(app);
    const relPath = editRule({ memory: app.memory, rules: app.rules }, c.params.id!, await c.body(RuleEditInput));
    app.bus.emit("event", { type: "memory.changed" });
    return { rule: listed(relPath) };
  });
  r.delete("/rules/:id", (c) => {
    requireData(app);
    removeRule({ memory: app.memory, rules: app.rules }, c.params.id!);
    app.bus.emit("event", { type: "memory.changed" });
    return { ok: true };
  });
}
