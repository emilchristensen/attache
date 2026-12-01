/**
 * TEST-ONLY meaning model: a tiny ONNX model and tokenizer with the same files
 * and the same interface as the real one, served by the fixture server. Tests
 * and browser journeys download it instead of the real model, so they never
 * reach Hugging Face and still run the real ONNX runtime and tokenizer.
 *
 * Each dimension is one concept; a word's vector is its concept, in English or
 * Danish, and any other word is the unknown token with a zero vector. So
 * "arbejder" and "works" point the same way, which is enough for tests to tell
 * a meaning match from a keyword match.
 *
 * The `unigram` variant tokenizes the way multilingual-e5-small does: a
 * Metaspace pre-tokenizer that keeps a passage whole and a Unigram model with a
 * piece for every printable ASCII character. Like the real tokenizer, it
 * overflows the stack on a passage of a few hundred thousand tokens.
 */
import { createHash } from "node:crypto";
import type { FixtureServer } from "./fixture-server.ts";
import { gatherEmbeddingModel } from "./onnx-writer.ts";

const CONCEPTS: readonly string[][] = [
  ["work", "works", "worked", "job", "employer", "arbejder", "arbejde", "arbejdsgiver"],
  ["school", "schools", "skole", "class", "klasse"],
  ["start", "starts", "begin", "begins", "begynder", "starter"],
  ["deploy", "deploys", "deployment", "release", "ship", "udrulning"],
  ["pipeline", "ci", "build", "actions"],
  ["daughter", "datter", "child", "barn"],
  ["meeting", "meetings", "møde", "call"],
  ["coffee", "kaffe", "tea", "te"],
  ["standup", "morgenmøde"],
  ["statistics", "statistik", "analytics", "tracking"],
  ["why", "hvorfor", "reason", "because"],
];

const UNKNOWN = "[UNK]";

export const FIXTURE_MODEL_FILES = ["model.onnx", "tokenizer.json", "tokenizer_config.json"] as const;
export type FixtureModelFile = (typeof FIXTURE_MODEL_FILES)[number];

export type FixtureTokenizer = "wordpiece" | "unigram";

/** Every concept word, in token-id order after the unknown token, with its row of the embedding table. */
function conceptRows(): { words: string[]; table: number[][] } {
  const words: string[] = [];
  const table: number[][] = [CONCEPTS.map(() => 0)];
  CONCEPTS.forEach((group, concept) => {
    for (const word of group) {
      words.push(word);
      table.push(CONCEPTS.map((_, d) => (d === concept ? 1 : 0)));
    }
  });
  return { words, table };
}

function buildFiles(kind: FixtureTokenizer): Record<FixtureModelFile, Buffer> {
  const { words, table } = conceptRows();
  const { pre_tokenizer, model, size } = kind === "wordpiece" ? wordPiece(words) : unigram(words);
  // A Unigram piece that is not a concept word (a single character) has a zero vector, like the unknown token.
  while (table.length < size) table.push(CONCEPTS.map(() => 0));
  const tokenizer = {
    version: "1.0",
    truncation: null,
    padding: null,
    added_tokens: [{ id: 0, content: UNKNOWN, single_word: false, lstrip: false, rstrip: false, normalized: false, special: true }],
    normalizer: { type: "Lowercase" },
    pre_tokenizer,
    post_processor: null,
    decoder: null,
    model,
  };
  return {
    "model.onnx": Buffer.from(gatherEmbeddingModel(table)),
    "tokenizer.json": Buffer.from(JSON.stringify(tokenizer)),
    "tokenizer_config.json": Buffer.from(JSON.stringify({ model_max_length: 64, unk_token: UNKNOWN })),
  };
}

function wordPiece(words: readonly string[]) {
  const vocab: Record<string, number> = { [UNKNOWN]: 0 };
  words.forEach((word, i) => (vocab[word] = i + 1));
  return {
    // Split on spaces and punctuation, not on letters outside ASCII, so Danish words such as "møde" stay whole.
    pre_tokenizer: { type: "Sequence", pretokenizers: [{ type: "WhitespaceSplit" }, { type: "Punctuation", behavior: "Isolated" }] },
    model: { type: "WordPiece", unk_token: UNKNOWN, continuing_subword_prefix: "##", max_input_chars_per_word: 100, vocab },
    size: words.length + 1,
  };
}

const SPACE = "\u2581";

function unigram(words: readonly string[]) {
  const characters = Array.from({ length: 0x7f - 0x21 }, (_, i) => String.fromCharCode(0x21 + i));
  const vocab: Array<[string, number]> = [[UNKNOWN, 0], ...words.map((w): [string, number] => [SPACE + w, -1]), [SPACE, -5], ...characters.map((c): [string, number] => [c, -10])];
  return {
    pre_tokenizer: { type: "Metaspace", replacement: SPACE, add_prefix_space: true },
    model: { type: "Unigram", unk_id: 0, vocab },
    size: vocab.length,
  };
}

const FILES: Readonly<Record<FixtureTokenizer, Readonly<Record<FixtureModelFile, Buffer>>>> = { wordpiece: buildFiles("wordpiece"), unigram: buildFiles("unigram") };

/**
 * One line of about 1.2 MB, like a blob pasted into an agent session: the
 * chunker cannot split it, and a tokenizer built like multilingual-e5-small's
 * overflows the stack on it.
 */
export const OVERSIZED_PASSAGE = '{"type":"tool_result","content":"build log line 1234"} '.repeat(25_000);

/** The model description Attache reads from `ATTACHE_MEANING_MODEL`, pointing at files under `baseUrl`. */
export function fixtureModelDescription(baseUrl: string, kind: FixtureTokenizer = "wordpiece") {
  const files = FILES[kind];
  const file = (name: FixtureModelFile) => ({ url: `${baseUrl}/${name}`, sha256: createHash("sha256").update(files[name]).digest("hex"), bytes: files[name].length });
  return {
    id: kind === "wordpiece" ? "fixture-meaning-model-1" : "fixture-meaning-model-unigram-1",
    name: "Fixture meaning model",
    dimensions: CONCEPTS.length,
    maxTokens: 64,
    queryPrefix: "",
    passagePrefix: "",
    files: { model: file("model.onnx"), tokenizer: file("tokenizer.json"), tokenizerConfig: file("tokenizer_config.json") },
  };
}

export interface FixtureModelServer {
  /** The model description for files served at this prefix. */
  description(): ReturnType<typeof fixtureModelDescription>;
  /** Hold every file request until `release` is called, so a download stays in progress. */
  hold(): void;
  release(): void;
  /** Serve these bytes for a file instead of the real ones, or stop doing so with `null`. */
  replace(name: FixtureModelFile, bytes: Buffer | null): void;
  /** File requests served so far. */
  requests(): number;
}

/** Serve the fixture model's files: the `wordpiece` tokenizer under `/meaning-model`, the `unigram` one under `/meaning-model-unigram`. */
export function installFixtureMeaningModel(fx: FixtureServer, kind: FixtureTokenizer = "wordpiece"): FixtureModelServer {
  const prefix = kind === "wordpiece" ? "/meaning-model" : "/meaning-model-unigram";
  let gate: { promise: Promise<void>; open: () => void } | null = null;
  const replaced = new Map<FixtureModelFile, Buffer>();
  let served = 0;
  for (const name of FIXTURE_MODEL_FILES) {
    fx.route("GET", `${prefix}/${name}`, async () => {
      served++;
      if (gate) await gate.promise;
      return { body: replaced.get(name) ?? FILES[kind][name] };
    });
  }
  return {
    description: () => fixtureModelDescription(`${fx.url}${prefix}`, kind),
    hold() {
      if (gate) return;
      let open = () => {};
      const promise = new Promise<void>((resolve) => (open = resolve));
      gate = { promise, open };
    },
    release() {
      gate?.open();
      gate = null;
    },
    replace(name, bytes) {
      if (bytes) replaced.set(name, bytes);
      else replaced.delete(name);
    },
    requests: () => served,
  };
}
