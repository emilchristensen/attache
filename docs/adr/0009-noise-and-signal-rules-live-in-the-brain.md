---
status: accepted
---

# Noise and Signal rules live in the Brain, and inferred ones wait for the owner

Spec #158 lets the owner tell Attache what should never reach it (Noise rules) and what to bring forward (Signal rules).
Rules are notes of type `rule` in a Rules area of the Brain (`memory/rules/`), beside People, Projects, Decisions and Notes, rather than Preferences or a Machine's configuration.
A rule note says in plain words what it does and holds its conditions as readable text that parses back to data, so the owner can read it like any note and the service can apply it.
Rules apply at intake, once per observation and before anything is stored, on the Machine that reads the Connections (the Reader); what a Noise rule kept out is listed for 7 days in a caught list on that Machine only.
A rule the Brain inferred from the owner's Not for me decisions waits as a Proposal until the owner accepts it, against ADR 0004's default that model findings reach the Brain without review.

## Considered options

- **Rules as Preferences (ADR 0005).**
  They would replicate, but a Preference is replaced whole and never reverted, is not searched and has no History; a rule is knowledge about what matters to the owner, and the Daily Briefing and recall should read it like any note.
- **Rules as each Machine's configuration.**
  Simplest, but a rule made on one Machine would not keep noise out on the Reader, which is where Connections are read.
- **Inferred rules written straight to the Brain, as Consolidation writes facts (ADR 0004).**
  A wrong fact is visible and harmless until corrected; a wrong Noise rule silently keeps things out of Attache, and what it kept out is never stored, so reverting the rule cannot bring them back.

## Consequences

- Rule notes are indexed and recalled, appear in the Change log and can be reverted; reverting or removing a Noise rule lets only future matches in.
- A rule note whose conditions do not parse against the shared vocabulary is skipped and reported in the Audit, never guessed at.
- Consolidation never writes the Rules area (`memory/policy.ts`); a learned rule reaches it only through an accepted Proposal.
- The caught list is Machine-local state in the service database: never in the data folder, never indexed, never replicated and never sent to a model.
- The Rules area is a Brain format change (ADR 0008): format 2. The release that reads it also writes rule notes, but only once every active Machine reads format 2.
