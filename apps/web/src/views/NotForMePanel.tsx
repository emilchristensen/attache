import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import { isRuleSource, NOT_FOR_ME_REASON_MAX, RULE_WORDS_MAX, rowText, type AttentionItemView } from "@attache/contracts";
import type { usePopover } from "../components/menu.ts";
import { FieldError, fieldProps } from "../components/FieldError.tsx";
import type { NotForMeChoice } from "../rule-draft.ts";
import { DraftPreview, useRuleDraft, useRuleTyping } from "./RuleDraftParts.tsx";

/** The radio that stands for "Or say it in your own words" among the scopes. */
const OWN = "own-words";

/**
 * Not for me's panel: the scopes the item offers (served on the item, narrowest first and chosen), an optional
 * "Why?", and the button that makes the Noise rule. With a model connected it also offers "Or say it in your own
 * words": the model drafts a wider rule for the item's source, its preview shows what it would have matched, and
 * the button makes that rule instead. Shown in place under an opened row, or as the collapsed row's popover
 * (`popover`, from `usePopover`), which Escape or a pointer outside closes.
 */
export function NotForMePanel({
  item,
  busy,
  onConfirm,
  onCancel,
  id,
  popover,
}: {
  item: AttentionItemView;
  busy: boolean;
  onConfirm: (choice: NotForMeChoice, reason: string) => void;
  onCancel: () => void;
  id?: string;
  popover?: ReturnType<typeof usePopover>["listProps"];
}) {
  const [scope, setScope] = useState(item.notForMe[0]?.id ?? "");
  const [reason, setReason] = useState("");
  const [words, setWords] = useState("");
  const name = useId();
  const why = useId();
  const own = useId();
  const typing = useRuleTyping();
  const { draft, problem, drafting, ask, clear } = useRuleDraft();
  const source = isRuleSource(item.sourceKind) ? item.sourceKind : null;
  const offersOwn = !!typing?.model && source !== null;
  const ownChosen = offersOwn && scope === OWN;
  const subject = rowText(item).subject;
  const choice: NotForMeChoice | null = ownChosen ? (draft ? { rule: { words: draft.words, conditions: draft.conditionsText } } : null) : scope ? { scope } : null;
  const confirm = () => {
    if (choice && !busy) onConfirm(choice, reason.trim());
  };
  const draftOwn = () => {
    if (words.trim() && source && !drafting) void ask({ words: words.trim(), kind: "noise", source });
  };
  // Enter in "Why?" confirms too. The button confirms on its own click, before a popover closes on it.
  const submit = (e: FormEvent) => {
    e.preventDefault();
    confirm();
  };
  // Enter in the own words drafts; it never makes a rule the owner has not seen.
  const ownKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    draftOwn();
  };
  return (
    <div className="inbox-not-for-me" id={id} role="group" aria-label={`Not for me: ${subject}`} {...popover}>
      <form onSubmit={submit}>
        <fieldset>
          <legend>Keep out of Attache</legend>
          {item.notForMe.map((s) => (
            <label key={s.id} className="check inbox-not-for-me-scope">
              <input type="radio" name={name} value={s.id} checked={scope === s.id} onChange={() => setScope(s.id)} />
              <span>{s.words}</span>
            </label>
          ))}
          {offersOwn && (
            <label className="check inbox-not-for-me-scope">
              <input type="radio" name={name} value={OWN} checked={scope === OWN} onChange={() => setScope(OWN)} />
              <span>Or say it in your own words</span>
            </label>
          )}
        </fieldset>
        {ownChosen && (
          <div className="inbox-not-for-me-own">
            <label htmlFor={own}>Your words</label>
            <div className="inbox-not-for-me-own-field">
              <input
                id={own}
                type="text"
                value={words}
                maxLength={RULE_WORDS_MAX}
                onChange={(e) => {
                  setWords(e.target.value);
                  clear();
                }}
                onKeyDown={ownKey}
                {...fieldProps(`${own}-error`, problem)}
              />
              <button type="button" className="small" disabled={drafting || !words.trim()} onClick={draftOwn}>
                {drafting ? "Drafting…" : "Draft"}
              </button>
            </div>
            <FieldError id={`${own}-error`} message={problem} />
            <div aria-live="polite">{draft && <DraftPreview draft={draft} />}</div>
          </div>
        )}
        <label className="inbox-not-for-me-why" htmlFor={why}>
          Why? <span className="inbox-not-for-me-optional">(optional)</span>
        </label>
        <input id={why} type="text" value={reason} maxLength={NOT_FOR_ME_REASON_MAX} onChange={(e) => setReason(e.target.value)} />
        <p className="inbox-not-for-me-note">This makes a Noise rule and closes every open item it matches. Undo removes it.</p>
        <div className="inbox-not-for-me-buttons">
          <button type="button" className="small primary" disabled={busy || !choice} onClick={confirm}>
            Not for me
          </button>
          <button type="button" className="small" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
