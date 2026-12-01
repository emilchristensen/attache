import type { Router } from "./router.ts";
import type { App } from "../app.ts";
import { auditRules } from "../rules/audit.ts";
import { requireData } from "./routes-data.ts";

/** Noise and Signal rules (spec #158). */
export function registerRulesRoutes(r: Router, app: App) {
  r.get("/audit/rules", () => {
    requireData(app);
    return auditRules({ rules: app.rules, caught: app.caught, reader: () => app.reader.view() });
  });
}
