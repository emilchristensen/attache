import { useCallback, useRef, useState } from "react";
import { RULE_SOURCE_LABELS, type RuleDraft, type RuleDraftInput, type RuleTyping } from "@attache/contracts";
import { ApiError, post } from "../api.ts";
import { useResource } from "../live.ts";
import { Time } from "../components/ui.tsx";
import { Icon } from "../components/icons.tsx";
import { previewWords, TYPING_EVENTS } from "../rule-draft.ts";

/** Whether a rule can be typed in words here now: a model is connected and the Brain format lets this Machine write rules. */
export function useRuleTyping(): RuleTyping | null {
  return useResource<RuleTyping>("/rules/typing", TYPING_EVENTS).data;
}

/**
 * A typed rule's draft: ask the model for conditions in the owner's words (`POST /rules/draft`), and hold the answer
 * or the reason it failed. Only the latest ask counts; `clear` drops the draft when the words change, so a rule is
 * never saved from words other than the ones the preview showed.
 */
export function useRuleDraft() {
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const seq = useRef(0);
  const ask = useCallback(async (input: RuleDraftInput): Promise<RuleDraft | null> => {
    const mine = ++seq.current;
    setDrafting(true);
    setProblem(null);
    setDraft(null);
    try {
      const answer = await post<RuleDraft>("/rules/draft", input);
      if (mine === seq.current) setDraft(answer);
      return answer;
    } catch (e) {
      if (mine === seq.current) setProblem(e instanceof ApiError || e instanceof Error ? e.message : "The rule could not be drafted.");
      return null;
    } finally {
      if (mine === seq.current) setDrafting(false);
    }
  }, []);
  const clear = useCallback(() => {
    seq.current++;
    setDraft(null);
    setProblem(null);
    setDrafting(false);
  }, []);
  return { draft, problem, drafting, ask, clear };
}

/**
 * A drafted rule before it is saved: its conditions in plain words, what it would have matched on this Machine in
 * the last week with the newest few, and for a Signal rule each place no Connection reads.
 */
export function DraftPreview({ draft, className }: { draft: Pick<RuleDraft, "kind" | "plainWords" | "preview" | "warnings">; className?: string }) {
  return (
    <div className={["rule-draft-preview", className].filter(Boolean).join(" ")}>
      <p className="rule-draft-conditions">{draft.plainWords}</p>
      <p className="rule-draft-count">{previewWords(draft.kind, draft.preview)}</p>
      {draft.preview.examples.length > 0 && (
        <ul className="rule-draft-examples" aria-label="Would have matched">
          {draft.preview.examples.map((e, i) => (
            <li key={`${e.at}-${i}`}>
              <span className="rule-draft-example-subject">{e.subject}</span>
              <span className="rule-draft-example-meta separated">
                <span>{RULE_SOURCE_LABELS[e.source]}</span>
                {e.from && <span>{e.from}</span>}
                <Time iso={e.at} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {draft.warnings.map((w) => (
        <p key={w.message} className="audit-rule-warning">
          <Icon name="warning" size={16} />
          <span>{w.message}</span>
        </p>
      ))}
    </div>
  );
}
