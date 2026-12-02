import { HttpError } from "./router.ts";
import { ModelError } from "../models/providers.ts";
import { RuleDraftError } from "../rules/draft.ts";
import { RuleError, type RuleErrorCode } from "../rules/rule-error.ts";

const RULE_ERROR_STATUS: Readonly<Record<RuleErrorCode, number>> = { invalid_scope: 400, invalid_request: 400, brain_format: 409, model_required: 409, rule_unreadable: 409, not_found: 404 };

/** A rule's refusal, a draft the model could not make, or a model that failed, as every rules route answers it; anything else as it is. */
export function ruleHttpError(e: unknown): unknown {
  if (e instanceof RuleError) return new HttpError(RULE_ERROR_STATUS[e.code], e.code, e.message);
  if (e instanceof RuleDraftError) return new HttpError(422, "draft_failed", e.message);
  if (e instanceof ModelError) return new HttpError(503, "model_unavailable", `The model could not draft the rule: ${e.message}`);
  return e;
}
