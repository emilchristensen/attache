import { useId, useState, type FormEvent } from "react";
import { NOT_FOR_ME_REASON_MAX, rowText, type AttentionItemView } from "@attache/contracts";
import type { usePopover } from "../components/menu.ts";

/**
 * Not for me's panel: the scopes the item offers (served on the item, narrowest first and chosen), an optional
 * "Why?", and the button that makes the Noise rule. Shown in place under an opened row, or as the collapsed row's
 * popover (`popover`, from `usePopover`), which Escape or a pointer outside closes.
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
  onConfirm: (scope: string, reason: string) => void;
  onCancel: () => void;
  id?: string;
  popover?: ReturnType<typeof usePopover>["listProps"];
}) {
  const [scope, setScope] = useState(item.notForMe[0]?.id ?? "");
  const [reason, setReason] = useState("");
  const name = useId();
  const why = useId();
  const subject = rowText(item).subject;
  const confirm = () => {
    if (scope && !busy) onConfirm(scope, reason.trim());
  };
  // Enter in "Why?" confirms too. The button confirms on its own click, before a popover closes on it.
  const submit = (e: FormEvent) => {
    e.preventDefault();
    confirm();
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
        </fieldset>
        <label className="inbox-not-for-me-why" htmlFor={why}>
          Why? <span className="inbox-not-for-me-optional">(optional)</span>
        </label>
        <input id={why} type="text" value={reason} maxLength={NOT_FOR_ME_REASON_MAX} onChange={(e) => setReason(e.target.value)} />
        <p className="inbox-not-for-me-note">This makes a Noise rule and closes every open item it matches. Undo removes it.</p>
        <div className="inbox-not-for-me-buttons">
          <button type="button" className="small primary" disabled={busy || !scope} onClick={confirm}>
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
