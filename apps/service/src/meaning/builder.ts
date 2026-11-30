import { setImmediate as nextTurn } from "node:timers/promises";
import type { Db } from "../core/db.ts";
import type { Embedder } from "./embedder.ts";
import { pendingTexts, pruneVectors, storeVectors, type PendingText } from "./vectors.ts";

/** Small batches keep each pause of the service's event loop short. */
const BATCH = 8;

/** A passage any working model embeds, to tell a model that stopped working from one passage it cannot read. */
const PROBE = "A short note.";

export interface BuilderDeps {
  db: Db;
  modelId: string;
  embedder: () => Promise<Embedder>;
  /** After each stored batch. */
  onProgress: () => void;
  /** When a run stops on an error; the builder does nothing more until `kick` is called again. */
  onError: (e: Error) => void;
  /** When the model cannot embed one passage; the passage gets a zero vector and the run goes on. */
  onPassageFailed: (passage: PendingText, e: Error) => void;
}

/**
 * Builds vectors for every chunk that lacks one, in the background, one run at
 * a time. A kick during a run makes the run look again before it ends, so a
 * file changed mid-run is not missed.
 *
 * A passage the model cannot embed while it embeds others gets a zero vector,
 * the vector of text the model has nothing to say about: it is found by
 * keywords only, and the rest of the Brain is still ranked by meaning. The
 * passage is tried again when its text changes and when the service starts.
 */
export class VectorBuilder {
  private readonly deps: BuilderDeps;
  private run: Promise<void> | null = null;
  private again = false;
  private stopped = false;

  constructor(deps: BuilderDeps) {
    this.deps = deps;
  }

  kick(): void {
    if (this.stopped) return;
    if (this.run) {
      this.again = true;
      return;
    }
    this.run = this.loop().finally(() => {
      this.run = null;
    });
  }

  /** Stop after the batch in hand; resolves once nothing more touches the database. */
  async stop(): Promise<void> {
    this.stopped = true;
    await this.run;
  }

  private async loop(): Promise<void> {
    try {
      do {
        this.again = false;
        await this.drain();
      } while (this.again && !this.stopped);
      if (!this.stopped) pruneVectors(this.deps.db, this.deps.modelId);
    } catch (e) {
      if (!this.stopped) this.deps.onError(e as Error);
    }
  }

  private async drain(): Promise<void> {
    for (;;) {
      if (this.stopped) return;
      const batch = pendingTexts(this.deps.db, this.deps.modelId, BATCH);
      if (!batch.length) return;
      const vectors = await this.embed(await this.deps.embedder(), batch);
      if (this.stopped) return;
      storeVectors(this.deps.db, this.deps.modelId, batch.map((b, i) => ({ hash: b.hash, vector: vectors[i]! })));
      this.deps.onProgress();
      await nextTurn();
    }
  }

  /** A vector for each passage, in order. Throws only when the model cannot embed anything. */
  private async embed(embedder: Embedder, batch: readonly PendingText[]): Promise<Float32Array[]> {
    let vectors: Float32Array[];
    try {
      vectors = await embedder.embedPassages(batch.map((b) => b.text));
    } catch (e) {
      return this.embedOneByOne(embedder, batch, e as Error);
    }
    return oneEach(vectors, batch.length);
  }

  /**
   * After a batch failed: each passage on its own, so one the model cannot
   * read does not hold up the others. The batch's own error is dropped once the
   * model is shown to work, since each failed passage reports its own.
   */
  private async embedOneByOne(embedder: Embedder, batch: readonly PendingText[], batchError: Error): Promise<Float32Array[]> {
    // One after another: the model runs one passage at a time, and each pause of the event loop stays short.
    const results: Array<Float32Array | Error> = [];
    for (const b of batch) {
      if (this.stopped) return [];
      results.push(await this.embedOne(embedder, b.text));
    }
    const failed = batch.flatMap((b, i) => (results[i] instanceof Error ? [{ passage: b, error: results[i] }] : []));
    if (failed.length === batch.length && (await this.embedOne(embedder, PROBE)) instanceof Error) throw batchError;
    for (const f of failed) this.deps.onPassageFailed(f.passage, f.error);
    return results.map((r) => (r instanceof Error ? new Float32Array(embedder.dimensions) : r));
  }

  private async embedOne(embedder: Embedder, text: string): Promise<Float32Array | Error> {
    try {
      return oneEach(await embedder.embedPassages([text]), 1)[0]!;
    } catch (e) {
      return e as Error;
    }
  }
}

/** The model's vectors, once it is shown to have returned one for each of `count` passages. */
function oneEach(vectors: Float32Array[], count: number): Float32Array[] {
  if (vectors.length !== count) throw new Error(`The model returned ${vectors.length} vectors for ${count} passages.`);
  return vectors;
}
