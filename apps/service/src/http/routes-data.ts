import { ArchiveInput, AttentionDecision, type AttentionDecisionBody, type AttentionItemView, type NotForMeAnswer, MemorySaveInput, MemorySaveProposalInput, ProposalInput, type FeatureId, type ProposalView, type RecentChangesResult } from "@attache/contracts";
import type { Router } from "./router.ts";
import { HttpError } from "./router.ts";
import type { App } from "../app.ts";
import { RECALL_EXCLUDE, searchByMeaning } from "../memory/search.ts";
import { getItem, listItems } from "../attention/engine.ts";
import { latestBriefing, latestBriefings } from "../attention/briefing.ts";
import { readFileSync, existsSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { resolveInside } from "../memory/policy.ts";
import { parseMarkdown, parseStateEntries, toLf } from "../memory/markdown.ts";
import { isPastReview } from "../memory/review-date.ts";
import { json } from "../core/db.ts";
import { checkSave, proposeSave, saveToMemory } from "../memory/save.ts";
import { auditMemory } from "../memory/audit.ts";
import { expandHome } from "../platform/locations.ts";
import { recentChanges, unreviewedChanges } from "../memory/recent-changes.ts";
import { revertChange } from "../memory/revert.ts";
import { NotForMeError } from "../rules/not-for-me.ts";

const PROPOSAL_STATUSES = ["proposed", "applied", "rejected"];

export function requireFeature(app: App, id: FeatureId) {
  if (!app.featureEnabled(id)) throw new HttpError(409, "feature_disabled", `${app.featureLabel(id)} is turned off. Turn it on in Settings.`, { feature: id });
}

export function requireData(app: App) {
  if (!app.memory.dataRoot) throw new HttpError(409, "needs_data_folder", "Choose a data folder first.");
}

function rootPath(app: App, root: string): string {
  if (root === "data") {
    requireData(app);
    return app.memory.dataRoot!;
  }
  const id = root.replace(/^import:/, "");
  const rec = app.connections.record(id);
  if (!rec || rec.kind !== "vault") throw new HttpError(404, "not_found", "Unknown source folder");
  return String(rec.settings.path);
}

/**
 * One decision on an Inbox item. Not for me makes its rule and answers what it closed; `reopen` on an item closed as
 * Not for me is its Undo, which removes that rule; every other decision answers the item.
 */
function decideItem(app: App, id: string, body: AttentionDecisionBody, actor: string): AttentionItemView | NotForMeAnswer {
  if (body.decision === "not_for_me") {
    requireData(app);
    return app.notForMe.decide(id, { scope: body.scope, rule: body.rule, reason: body.reason }, actor);
  }
  if (body.decision === "reopen") {
    const undone = app.notForMe.undo(id, actor);
    if (undone) return undone;
  }
  app.inbox.decide(id, body.decision, actor, { until: body.until });
  return getItem(app.db, id, { notForMe: app.notForMe.offered() })!;
}

export function memoryRoots(app: App): Array<{ root: string; path: string; label: string }> {
  const out: Array<{ root: string; path: string; label: string }> = [];
  if (app.memory.dataRoot) out.push({ root: "data", path: app.memory.dataRoot, label: "Attache data folder" });
  for (const rec of app.connections.records()) {
    if (rec.kind === "vault" && !rec.settings.builtin && rec.status !== "disconnected") out.push({ root: `import:${rec.id}`, path: String(rec.settings.path), label: rec.label });
  }
  return out;
}

/** Map an absolute file path (e.g. a note open in an editor) to an indexed root and relative path. */
export function resolveAbsolute(app: App, absPath: string): { root: string; relPath: string } | null {
  const roots = memoryRoots(app).sort((a, b) => b.path.length - a.path.length);
  for (const r of roots) {
    // `relative` knows the separators and, on Windows, that case does not matter.
    const rel = relative(r.path, absPath);
    if (rel && !rel.startsWith("..") && !isAbsolute(rel)) return { root: r.root, relPath: rel.split(sep).join("/") };
  }
  return null;
}

/** The note a document request names: a root and a path inside it, or an absolute path inside the Brain or another indexed folder. */
function documentTarget(app: App, root: string | null | undefined, path: string | null | undefined): { root: string; rel: string } {
  if (!path) throw new HttpError(400, "invalid_request", "path is required");
  if (root || !isAbsolute(path)) return { root: root ?? "data", rel: path };
  const found = resolveAbsolute(app, path);
  if (!found) throw new HttpError(404, "not_found", `${path} is not in the Brain or another folder Attache indexes.`);
  return { root: found.root, rel: found.relPath };
}

export function registerDataRoutes(r: Router, app: App) {
  // ---- memory ------------------------------------------------------------------
  r.get("/memory/search", async (c) => {
    requireFeature(app, "recall");
    const q = c.query("q") ?? "";
    const area = c.query("area");
    const type = c.query("type");
    // `recall=1` searches the way recall does: old chat archives and session transcripts stay out, their summaries stay in.
    const recall = c.query("recall") === "1";
    const hits = await searchByMeaning(app.db, q, (query, n) => app.meaning.nearest(query, n), { limit: Math.min(Number(c.query("limit") ?? 20), 50), ...(area ? { areas: [area] } : {}), ...(type ? { docTypes: [type] } : {}), ...(recall ? { excludePrefixes: RECALL_EXCLUDE } : {}) });
    // Read after searching, so a model that failed while ranking is reported with these results.
    return { query: q, meaning: app.meaning.status(), hits };
  });
  r.get("/memory/documents", (c) => {
    requireFeature(app, "recall");
    return app.memory.listDocuments({ ...(c.query("area") ? { area: c.query("area")! } : {}), ...(c.query("type") ? { docType: c.query("type")! } : {}), ...(c.query("root") ? { root: c.query("root")! } : {}), limit: Number(c.query("limit") ?? 300) });
  });
  r.get("/memory/document", (c) => {
    requireFeature(app, "recall");
    const { root, rel } = documentTarget(app, c.query("root"), c.query("path"));
    const base = rootPath(app, root);
    const abs = resolveInside(base, rel);
    if (!existsSync(abs)) throw new HttpError(404, "not_found", `${rel} no longer exists. The index will drop it on the next refresh.`);
    const raw = toLf(readFileSync(abs, "utf8"));
    const parsed = parseMarkdown(raw, rel);
    const doc = app.db.prepare("select id, area, doc_type as docType, indexed_at as indexedAt from documents where root = ? and rel_path = ?").get(root, rel) as Record<string, unknown> | undefined;
    const rootLabel = root === "data" ? "Attache data folder" : (app.connections.record(root.replace(/^import:/, ""))?.label ?? root);
    return {
      root,
      rootLabel,
      relPath: rel,
      absPath: join(base, rel),
      raw,
      title: parsed.title,
      frontmatter: parsed.frontmatter,
      state: parseStateEntries(raw).map((e) => ({ ...e, unverified: isPastReview(e.review) })),
      area: doc?.area ?? (root === "data" ? rel.split("/")[0] : "import"),
      docType: doc?.docType ?? null,
      indexedAt: doc?.indexedAt ?? null,
      protected: root === "data" && rel === "memory/self.md",
      changes: root === "data" ? app.memory.listChanges({ relPath: rel, limit: 50 }) : [],
    };
  });
  r.post("/memory/archive", async (c) => {
    requireFeature(app, "capture");
    requireData(app);
    const input = await c.body(ArchiveInput);
    const path = resolve(expandHome(input.path));
    if (!existsSync(path) || !statSync(path).isDirectory()) throw new HttpError(400, "not_found", `Folder not found: ${path}`);
    const out = app.memory.archiveFolder({ path, label: input.label, exclude: input.exclude, ...(input.origin ? { origin: input.origin } : {}) });
    app.bus.emit("event", { type: "memory.changed" });
    return out;
  });
  r.post("/memory/save", async (c) => {
    requireFeature(app, "capture");
    requireData(app);
    // The Dashboard shows and decides (ADR 0003): only a Harness, through the MCP server and the CLI token, saves.
    if (c.client?.kind !== "cli") throw new HttpError(403, "dashboard_cannot_save", "The Dashboard does not write to the Brain. Save from a Harness instead.");
    const input = await c.body(MemorySaveInput);
    const out = saveToMemory(app, input, c.client?.id ?? null);
    app.bus.emit("event", { type: "memory.changed" });
    return out;
  });
  r.post("/memory/save/check", async (c) => {
    requireFeature(app, "capture");
    requireData(app);
    const input = await c.body(MemorySaveInput);
    return checkSave(app, input);
  });
  r.post("/memory/save/proposals", async (c) => {
    requireFeature(app, "capture");
    requireData(app);
    const input = await c.body(MemorySaveProposalInput);
    const out = proposeSave(app, input);
    app.bus.emit("event", { type: "memory.changed" });
    return out;
  });
  r.get("/memory/audit", () => {
    requireFeature(app, "recall");
    requireData(app);
    return auditMemory(app);
  });
  r.get("/memory/recent-changes", (c): RecentChangesResult => {
    requireFeature(app, "recall");
    requireData(app);
    const unreviewed = c.query("unreviewed");
    if (unreviewed !== null) {
      if (unreviewed !== "1") throw new HttpError(400, "invalid_request", "unreviewed must be 1");
      return { changes: unreviewedChanges(app.db, app.memory, app.clock.now()) };
    }
    const limit = Number(c.query("limit") ?? 50);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new HttpError(400, "invalid_request", "limit must be a whole number between 1 and 200");
    return { changes: recentChanges(app.db, app.memory, limit) };
  });
  r.post("/memory/changes/:id/revert", (c) => {
    requireFeature(app, "capture");
    requireData(app);
    const change = revertChange(app.memory, c.params.id!);
    app.bus.emit("event", { type: "memory.changed" });
    return { change: recentChanges(app.db, app.memory, 1).find((v) => v.id === change.id) ?? null };
  });
  r.get("/memory/changes", (c) => app.memory.listChanges({ ...(c.query("status") ? { status: c.query("status")! } : {}), limit: Number(c.query("limit") ?? 100) }));
  r.get("/memory/proposals", (c) => {
    const statuses = (c.query("status") ?? "proposed").split(",");
    if (!statuses.every((s) => PROPOSAL_STATUSES.includes(s))) throw new HttpError(400, "invalid_request", `status must be one or more of ${PROPOSAL_STATUSES.join(", ")}, separated by commas`);
    return { proposals: app.proposals.list({ statuses: statuses as ProposalView["status"][], limit: Number(c.query("limit") ?? 100) }) };
  });
  r.post("/memory/proposals", async (c) => {
    requireFeature(app, "capture");
    const input = await c.body(ProposalInput);
    const out = app.proposals.propose(input, "model");
    app.bus.emit("event", { type: "memory.changed" });
    return out;
  });
  r.post("/memory/proposals/:id/:decision", (c) => {
    requireFeature(app, "capture");
    const d = c.params.decision;
    if (d !== "apply" && d !== "reject") throw new HttpError(400, "invalid_request", "decision must be apply or reject");
    const out = app.proposals.decide(c.params.id!, d);
    app.bus.emit("event", { type: "memory.changed" });
    return out;
  });
  r.get("/memory/entities", () => {
    requireFeature(app, "recall");
    const docs = app.db.prepare("select id, rel_path as relPath, doc_type as docType, title, meta, mtime_ms as mtimeMs from documents where root = 'data' and area = 'memory' order by title collate nocase").all() as Array<Record<string, unknown>>;
    const byType: Record<string, unknown[]> = { person: [], project: [], decision: [], note: [] };
    for (const d of docs) {
      const t = String(d.docType ?? "note");
      const state = app.db.prepare("select text from chunks c where c.doc_id = ? and c.section = 'state' order by ordinal limit 1").get(String(d.id)) as { text: string } | undefined;
      (byType[t] ??= []).push({ ...d, meta: json(d.meta, {}), stateText: state?.text ?? "" });
    }
    return byType;
  });

  r.get("/memory/roots", () => memoryRoots(app));

  // ---- attention ---------------------------------------------------------------------
  r.get("/attention", (c) => {
    requireFeature(app, "attention");
    const states = (c.query("state") ?? "open").split(",").filter(Boolean);
    // Each item carries its draft's status, so drafts past their deadline are settled first, as `GET /actions` does,
    // and announced, so the count and the Drafts lists in other tabs follow.
    app.settleActions();
    return { items: listItems(app.db, { states, limit: Number(c.query("limit") ?? 200), notForMe: app.notForMe.offered() }) };
  });
  r.post("/attention/:id/decision", async (c) => {
    requireFeature(app, "attention");
    const body = await c.body(AttentionDecision);
    const id = c.params.id!;
    const before = getItem(app.db, id);
    if (!before) throw new HttpError(404, "not_found", "Attention item not found");
    let answer: AttentionItemView | NotForMeAnswer;
    try {
      answer = decideItem(app, id, body, c.client!.id);
    } catch (e) {
      if (e instanceof NotForMeError) throw new HttpError(e.code === "brain_format" ? 409 : 400, e.code, e.message);
      throw new HttpError(400, "invalid_decision", (e as Error).message);
    }
    app.bus.emit("event", { type: "attention.changed" });
    // After the decision is made and outside its try: recording never fails or undoes it. It is held against the item
    // as it was when the owner decided, so meeting prep counts as in For you now only if For you now showed it.
    app.recordHeadsUpDecision(before, body.decision);
    // After each Not for me, the Reader looks for a wider rule the owner's decisions point to, and after an Undo it
    // withdraws a learned rule that lost its support; the answer waits only until the learner job is queued, never for
    // the model.
    if (body.decision === "not_for_me" || body.decision === "reopen") await app.ruleLearner.nudge();
    return answer;
  });
  r.get("/briefings/latest", () => {
    requireFeature(app, "attention");
    return { briefing: latestBriefing(app.db) };
  });
  r.get("/briefings", () => {
    requireFeature(app, "attention");
    return latestBriefings(app.db);
  });
}
