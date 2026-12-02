import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { RULE_WORDS_MAX, type RuleDraft, type RuleKind, type RuleSaveAnswer } from "@attache/contracts";
import { post } from "../api.ts";
import { Link, useAction } from "../components/ui.tsx";
import { FieldError, fieldProps, focusField } from "../components/FieldError.tsx";
import { typingWords } from "../rule-draft.ts";
import { DraftPreview, useRuleDraft, useRuleTyping } from "./RuleDraftParts.tsx";

const KINDS: ReadonlyArray<{ kind: RuleKind; words: string }> = [
  { kind: "noise", words: "Noise: keep it out" },
  { kind: "signal", words: "Signal: bring it forward" },
];

/** The form: noise or signal, the owner's words, Draft; then the draft's preview with Save. */
function AddRuleForm({ onDone }: { onDone: (saved: RuleSaveAnswer | null) => void }) {
  const id = useId();
  const [kind, setKind] = useState<RuleKind>("noise");
  const [words, setWords] = useState("");
  const [empty, setEmpty] = useState(false);
  const wordsRef = useRef<HTMLInputElement>(null);
  const { draft, problem, drafting, ask, clear } = useRuleDraft();
  const { busy, run } = useAction();
  const message = empty ? "Say the rule in a few words." : problem;
  // Opening the form is asking for the words.
  useEffect(() => wordsRef.current?.focus(), []);
  const change = (next: () => void) => {
    next();
    setEmpty(false);
    clear();
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!words.trim()) {
      setEmpty(true);
      focusField(wordsRef.current);
      return;
    }
    if (!(await ask({ words: words.trim(), kind }))) focusField(wordsRef.current);
  };
  const save = (d: RuleDraft) =>
    void run(
      "save",
      async () => {
        onDone(await post<RuleSaveAnswer>("/rules", { words: d.words, kind: d.kind, source: d.source, conditions: d.conditionsText }));
      },
      "Rule added. Revert it in Recent saves.",
    );
  return (
    <form className="audit-add-rule-form" onSubmit={(e) => void submit(e)} noValidate aria-label="Add a rule">
      <fieldset className="audit-add-rule-kind">
        <legend>What should the rule do?</legend>
        {KINDS.map((k) => (
          <label key={k.kind} className="check">
            <input type="radio" name={`${id}-kind`} value={k.kind} checked={kind === k.kind} onChange={() => change(() => setKind(k.kind))} />
            <span>{k.words}</span>
          </label>
        ))}
      </fieldset>
      <div className="field-group">
        <label htmlFor={`${id}-words`}>In your own words</label>
        <input
          ref={wordsRef}
          id={`${id}-words`}
          type="text"
          value={words}
          maxLength={RULE_WORDS_MAX}
          placeholder="Gmail: marketing emails"
          onChange={(e) => change(() => setWords(e.target.value))}
          {...fieldProps(`${id}-words-error`, message, `${id}-words-help`)}
        />
        <FieldError id={`${id}-words-error`} message={message} />
        <span className="help" id={`${id}-words-help`}>
          Name the source and what to match, as in “Slack: everything in #releases”. The model turns it into conditions, and you see what it would have matched before you save.
        </span>
      </div>
      <div aria-live="polite">{draft && <DraftPreview draft={draft} />}</div>
      <div className="row">
        {draft ? (
          <button type="button" className="primary small" disabled={busy !== null} onClick={() => save(draft)}>
            Save
          </button>
        ) : (
          <button type="submit" className="primary small" disabled={drafting}>
            {drafting ? "Drafting…" : "Draft"}
          </button>
        )}
        <button type="button" className="ghost small" disabled={busy !== null} onClick={() => onDone(null)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/**
 * "Add a rule" in the Audit: a Noise or Signal rule said in the owner's own words. The model drafts its conditions
 * from the vocabulary, the preview shows what it would have matched, and Save writes the rule note. Without a model,
 * or while the Brain format does not let this Machine write rules, it says why instead.
 */
export function AddRule({ onSaved }: { onSaved: () => void }) {
  const typing = useRuleTyping();
  const [open, setOpen] = useState(false);
  const openRef = useRef<HTMLButtonElement>(null);
  if (!typing) return null;
  const why = typingWords(typing);
  if (why)
    return (
      <p className="audit-add-rule-unavailable">
        {why} {!typing.model && <Link to="/connections">Open Connections</Link>}
      </p>
    );
  const done = (saved: RuleSaveAnswer | null) => {
    setOpen(false);
    if (saved) onSaved();
    requestAnimationFrame(() => openRef.current?.focus());
  };
  return (
    <div className="audit-add-rule">
      {open ? (
        <AddRuleForm onDone={done} />
      ) : (
        <button ref={openRef} className="small" onClick={() => setOpen(true)}>
          Add a rule
        </button>
      )}
    </div>
  );
}
