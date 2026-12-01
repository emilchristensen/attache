import { useRef } from "react";
import type { MemoryAuditReport, RulesAuditView } from "@attache/contracts";
import { useResource } from "../live.ts";
import { Empty, ErrorState, Link, Loading, navigate } from "../components/ui.tsx";
import { brainHref, collectionOf } from "../brain.ts";
import { caughtOnWords, factGroups, groupCountWords } from "../rules-audit.ts";
import { Disclosure } from "../components/Disclosure.tsx";
import { AuditRule } from "./AuditRule.tsx";
import { AddRule } from "./AddRule.tsx";

/** What changes the rules and what they matched: a rule note, a Source refresh, the Reader moving. */
const RULES_EVENTS = ["rules.changed", "memory.changed", "connections.changed", "reader.changed"];

/** Every rule note, Noise and Signal, with what each kept out or brought forward on the Reader. */
function Rules({ open }: { open: string | null }) {
  const res = useResource<RulesAuditView>("/audit/rules", RULES_EVENTS);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const view = res.data;
  const where = view ? caughtOnWords(view) : null;
  const toggle = (relPath: string) => navigate(brainHref({ view: "audit", rule: open === relPath ? null : relPath }), { replace: true });
  const removed = (relPath: string) => {
    if (open === relPath) navigate(brainHref({ view: "audit" }), { replace: true });
    res.reload();
    headingRef.current?.focus();
  };
  return (
    <section className="audit-section" aria-labelledby="audit-rules-title">
      <h2 id="audit-rules-title" ref={headingRef} tabIndex={-1} className="audit-title">
        Rules
      </h2>
      {where && <p className="audit-lead">{where.words}</p>}
      <AddRule onSaved={res.reload} />
      {res.loading && !view && <Loading lines={3} label="Loading rules" />}
      <ErrorState error={res.error} retry={res.reload} title="Rules could not load" />
      {view && !view.rules.length && <Empty title="No rules yet.">A rule you add here, make with Not for me or write in your Brain’s Rules area shows here, with what it keeps out.</Empty>}
      {view && view.rules.length > 0 && (
        <ul className="audit-rules">
          {view.rules.map((r) => (
            <AuditRule key={r.relPath} entry={r} here={where!.here} keptDays={view.keptDays} open={open === r.relPath} onToggle={() => toggle(r.relPath)} onRemoved={() => removed(r.relPath)} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** What the fact audit finds in curated notes, read-only: each fact links to its note in the Library. */
function Facts() {
  const res = useResource<MemoryAuditReport>("/memory/audit", ["memory.changed"]);
  const groups = res.data ? factGroups(res.data) : [];
  return (
    <section className="audit-section" aria-labelledby="audit-facts-title">
      <h2 id="audit-facts-title" className="audit-title">
        Facts to check
      </h2>
      <p className="audit-lead">Facts past their Review date, without a source, with a source that is gone, or written twice. Open a note to check it; a Harness corrects it.</p>
      {res.loading && !res.data && <Loading lines={3} label="Loading the fact audit" />}
      <ErrorState error={res.error} retry={res.reload} title="The fact audit could not load" />
      {res.data && !groups.length && <Empty title="Nothing to check.">Every fact has a source that is still there, none is past its Review date and no note repeats a subject.</Empty>}
      {groups.length > 0 && (
        <div className="audit-facts">
          {groups.map((g) => (
            <Disclosure key={g.id} title={g.label} meta={groupCountWords(g)} lazy>
              <ul className="audit-fact-list">
                {g.items.map((item, i) => (
                  <li key={`${item.relPath}-${item.subject ?? ""}-${i}`}>
                    <Link to={brainHref({ view: "library", path: item.relPath, collection: collectionOf(item.relPath) ?? undefined })} className="audit-fact-note">
                      {item.subject ? `${item.title}: ${item.subject}` : item.title}
                    </Link>
                    <span className="audit-fact-value">{item.value ?? item.relPath}</span>
                  </li>
                ))}
              </ul>
            </Disclosure>
          ))}
        </div>
      )}
    </section>
  );
}

/** The Audit, the Brain's third view: its rules and what they matched, and the facts worth checking. */
export function Audit({ rule }: { rule: string | null }) {
  return (
    <div className="brain-audit">
      <Rules open={rule} />
      <Facts />
    </div>
  );
}
