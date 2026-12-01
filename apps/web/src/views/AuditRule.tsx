import { useId, useRef, useState, type FormEvent } from "react";
import { conditionsText, RULE_FIELDS, RULE_SOURCE_LABELS, type RuleAuditEntry, type RuleEditAnswer, type RuleSource } from "@attache/contracts";
import { ApiError, del, put } from "../api.ts";
import { Link, Time, useAction, useToast } from "../components/ui.tsx";
import { Icon } from "../components/icons.tsx";
import { Tag } from "../components/Tag.tsx";
import { FieldError, fieldProps, focusField } from "../components/FieldError.tsx";
import { brainHref } from "../brain.ts";
import { keptOutWords, originWords } from "../rules-audit.ts";

/** A rule's conditions as plain words: the line its note writes, without the backticks. */
function plainConditions(entry: RuleAuditEntry): string | null {
  const rule = entry.rule;
  return rule ? `${RULE_SOURCE_LABELS[rule.source]}: ${conditionsText(rule.source, rule.conditions).replace(/`/g, "")}` : null;
}

/** What one rule kept out on this Machine, newest first, each with Open in the source. */
function Caught({ entry }: { entry: RuleAuditEntry }) {
  return (
    <ul className="audit-caught" aria-label="Kept out">
      {entry.caught.map((c, i) => (
        <li key={`${c.at}-${i}`}>
          <span className="audit-caught-subject">{c.subject}</span>
          <span className="audit-caught-meta separated">
            <span>{RULE_SOURCE_LABELS[c.source]}</span>
            {c.from && <span>{c.from}</span>}
            <Time iso={c.at} />
          </span>
          {c.url && (
            <a className="audit-caught-open" href={c.url} target="_blank" rel="noreferrer" aria-label={`Open in the source: ${c.subject}`}>
              Open in the source
              <Icon name="external" size={14} />
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The fields a source's conditions may name, for the help under the field. */
const fieldWords = (source: RuleSource) => RULE_FIELDS[source].map((f) => f.label).join(", ");

/** Edit a rule's words and conditions; Save replaces them in its note, through the Change log. */
function EditRule({ entry, onDone }: { entry: RuleAuditEntry; onDone: (saved: boolean) => void }) {
  const rule = entry.rule!;
  const id = useId();
  const toast = useToast();
  const [words, setWords] = useState(entry.words);
  const [conditions, setConditions] = useState(conditionsText(rule.source, rule.conditions));
  const [problem, setProblem] = useState<{ field: "words" | "conditions"; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fields = { words: useRef<HTMLInputElement>(null), conditions: useRef<HTMLInputElement>(null) };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const field = !words.trim() ? "words" : !conditions.trim() ? "conditions" : null;
    if (field) {
      setProblem({ field, message: field === "words" ? "Say what the rule does in a few words." : "A rule needs at least one condition." });
      focusField(fields[field].current);
      return;
    }
    setBusy(true);
    try {
      await put<RuleEditAnswer>(`/rules/${encodeURIComponent(rule.id)}`, { words: words.trim(), conditions: conditions.trim() });
      toast("Rule changed. Revert it in Recent saves.", "ok");
      onDone(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === "invalid_request") {
        setProblem({ field: "conditions", message: err.message });
        focusField(fields.conditions.current);
      } else toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const message = (field: "words" | "conditions") => (problem?.field === field ? problem.message : null);
  return (
    <form className="audit-rule-edit" onSubmit={(e) => void save(e)} noValidate>
      <div className="field-group">
        <label htmlFor={`${id}-words`}>Words</label>
        <input ref={fields.words} id={`${id}-words`} type="text" value={words} onChange={(e) => setWords(e.target.value)} {...fieldProps(`${id}-words-error`, message("words"))} />
        <FieldError id={`${id}-words-error`} message={message("words")} />
      </div>
      <div className="field-group">
        <label htmlFor={`${id}-conditions`}>Conditions</label>
        <input
          ref={fields.conditions}
          id={`${id}-conditions`}
          type="text"
          value={conditions}
          spellCheck={false}
          onChange={(e) => {
            setConditions(e.target.value);
            if (problem?.field === "conditions") setProblem(null);
          }}
          {...fieldProps(`${id}-conditions-error`, message("conditions"), `${id}-conditions-help`)}
        />
        <FieldError id={`${id}-conditions-error`} message={message("conditions")} />
        <span className="help" id={`${id}-conditions-help`}>
          {RULE_SOURCE_LABELS[rule.source]} reads {fieldWords(rule.source)}. Put each value in backticks and join conditions with “and”; every condition must hold.
        </span>
      </div>
      <div className="row">
        <button type="submit" className="primary small" disabled={busy}>
          Save
        </button>
        <button type="button" className="ghost small" disabled={busy} onClick={() => onDone(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/**
 * One rule in the Audit: Noise or Signal, its words and conditions, who made it and why, and on the Reader how
 * often a Noise rule kept something out, which opens into the list. Edit narrows it, Remove takes it away; both are
 * changes in the Change log, so Revert undoes them. A note that cannot be read as a rule says why and links to it.
 */
export function AuditRule({ entry, here, keptDays, open, onToggle, onRemoved }: { entry: RuleAuditEntry; here: boolean; keptDays: number; open: boolean; onToggle: () => void; onRemoved: () => void }) {
  const { busy, run } = useAction();
  const [editing, setEditing] = useState(false);
  const editRef = useRef<HTMLButtonElement>(null);
  const rule = entry.rule;
  const target = rule?.id ?? entry.relPath;
  const caughtId = useId();
  const counted = here && rule?.kind === "noise";
  const stopEditing = (saved: boolean) => {
    setEditing(false);
    if (saved) requestAnimationFrame(() => editRef.current?.focus());
  };
  const remove = () => void run("remove", () => del(`/rules/${encodeURIComponent(target)}`).then(onRemoved), "Rule removed. Revert it in Recent saves.");
  return (
    <li className="audit-rule" data-rule={entry.relPath}>
      <div className="audit-rule-head">
        {rule ? <Tag {...(rule.kind === "signal" ? { hue: "blue" as const } : { tone: "neutral" as const })}>{rule.kind === "signal" ? "Signal" : "Noise"}</Tag> : <Tag tone="danger">Not applied</Tag>}
        <h3 className="audit-rule-words">{entry.words}</h3>
      </div>
      {rule && <p className="audit-rule-conditions">{plainConditions(entry)}</p>}
      {rule && (
        <p className="audit-rule-meta separated">
          <span>{originWords(rule.origin)}</span>
          {rule.reason && <span>{rule.reason}</span>}
        </p>
      )}
      {entry.warnings.map((w) => (
        <p key={w.message} className="audit-rule-warning">
          <Icon name="warning" size={16} />
          <span>{w.message}</span>
        </p>
      ))}
      <div className="audit-rule-actions">
        {counted &&
          (entry.matches > 0 ? (
            <button className="ghost small audit-rule-count" aria-expanded={open} aria-controls={open ? caughtId : undefined} onClick={onToggle}>
              {keptOutWords(entry.matches, keptDays)}
              <Icon name="chevron" size={14} />
            </button>
          ) : (
            <span className="audit-rule-count">{keptOutWords(0, keptDays)}</span>
          ))}
        {rule ? (
          !editing && (
            <button ref={editRef} className="ghost small" aria-label={`Edit: ${entry.words}`} onClick={() => setEditing(true)}>
              Edit
            </button>
          )
        ) : (
          <Link to={brainHref({ view: "library", collection: "rule", path: entry.relPath })} aria-label={`Open the note: ${entry.words}`}>
            Open the note
          </Link>
        )}
        <button className="ghost small danger" aria-label={`Remove: ${entry.words}`} disabled={busy !== null} onClick={remove}>
          Remove
        </button>
      </div>
      {editing && <EditRule entry={entry} onDone={stopEditing} />}
      {counted && open && entry.matches > 0 && (
        <div id={caughtId}>
          <Caught entry={entry} />
        </div>
      )}
    </li>
  );
}
