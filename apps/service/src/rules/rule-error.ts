/** Why a rule cannot be made, changed or removed now, by the code the route answers with. */
export type RuleErrorCode = "invalid_scope" | "invalid_request" | "brain_format" | "model_required" | "rule_unreadable" | "not_found";

/**
 * The one refusal the rules modules throw (Not for me, typed rules, the Audit's edit and remove); the route turns it
 * into its answer (`http/routes-rules.ts` `ruleHttpError`). The message is the owner's to read.
 */
export class RuleError extends Error {
  readonly code: RuleErrorCode;

  constructor(code: RuleErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}
