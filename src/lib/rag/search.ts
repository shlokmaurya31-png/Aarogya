import { sqlAlias, sqlColumn, sqlIdent } from "@/lib/sqlSafe";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { RetrievalScope, ScopeSegment } from "./scope";
import { stem } from "./stem";
import { queryTerms, type QueryTerms } from "./queryTerms";
import { QUERY_SCRIPTS, transliterateLatin } from "./romanize";

/**
 * Week 4b — candidate search over the index (docs/RAG_DESIGN.md §7.1–§7.2):
 * the access scope as a SQL predicate on the chunk being ranked, then, in one
 * round trip, the 40 nearest chunks by exact cosine distance in the active
 * embedding space (half-precision vectors, distances computed exactly) and
 * the 40 best keyword matches (ts_rank_cd). No ANN index:
 * a request is about one patient, so this is a scan over that patient's rows
 * (the latency gate holds it under 150 ms at p95 for 20,000 chunks).
 */
export interface Candidate { chunkId: string; vectorRank: number | null; similarity: number | null; keywordRank: number | null; keywordScore: number | null; matchedTerms: number; /** RAG Phase 6a: the passage's source id and chunk number, for a deterministic tie-break. */ tieKey?: string }

export interface EmbeddingSpaceRef { model: string; version: number }

/** Anything that is not part of a word in any of the app's eleven scripts: letters, combining marks, digits and the zero-width (non-)joiner are. */
export const WORD_BREAK = /[^\p{L}\p{M}\p{N}\u200C\u200D]+/u;
const WORD_BREAK_G = new RegExp(WORD_BREAK.source, "gu");

function segmentSql(seg: ScopeSegment, t: Prisma.Sql): Prisma.Sql | null {
  const owner: Prisma.Sql[] = [];
  if (seg.facility && seg.facility.patientIds.length && seg.facility.facilityIds.length) {
    owner.push(Prisma.sql`(${t}."ownerType" = 'FACILITY_PATIENT' AND ${t}."patientId" = ANY(${seg.facility.patientIds}::text[]) AND ${t}."facilityId" = ANY(${seg.facility.facilityIds}::text[]))`);
  }
  if (seg.personId) owner.push(Prisma.sql`(${t}."ownerType" = 'PERSON' AND ${t}."personId" = ${seg.personId})`);
  if (!owner.length || !seg.categories.length || !seg.audiences.length || !seg.origins.length) return null;
  const parts: Prisma.Sql[] = [
    Prisma.sql`(${Prisma.join(owner, " OR ")})`,
    Prisma.sql`${t}."categories" <@ ${seg.categories}::"RagCategory"[]`,
    seg.sensitive.length ? Prisma.sql`(${t}."sensitiveCategory" IS NULL OR ${t}."sensitiveCategory" = ANY(${seg.sensitive}::"RagSensitiveCategory"[]))` : Prisma.sql`${t}."sensitiveCategory" IS NULL`,
    Prisma.sql`${t}."audience" = ANY(${seg.audiences}::"RagAudience"[])`,
    Prisma.sql`${t}."origin" = ANY(${seg.origins}::"RagOrigin"[])`,
  ];
  if (seg.recordedFrom) parts.push(Prisma.sql`${t}."recordedAt" >= ${seg.recordedFrom}`);
  if (seg.recordedTo) parts.push(Prisma.sql`${t}."recordedAt" <= ${seg.recordedTo}`);
  if (seg.sourceIds) parts.push(seg.sourceIds.length ? Prisma.sql`${t}."sourceId" = ANY(${seg.sourceIds}::text[])` : Prisma.sql`false`);
  return Prisma.sql`(${Prisma.join(parts, " AND ")})`;
}

/**
 * The scope as one predicate (ACTIVE only; `false` when nothing is admitted),
 * on chunk `c` — or on embedding `e`, which carries the same filter columns
 * (copied from its chunk by a trigger), so the vector search never joins.
 */
export function scopeSql(scope: RetrievalScope, alias: "c" | "e" = "c"): Prisma.Sql {
  const t = sqlAlias(alias, ["c", "e"]);
  const segs = scope.segments.map((g) => segmentSql(g, t)).filter((x): x is Prisma.Sql => x !== null);
  return segs.length ? Prisma.sql`${t}."status" = 'ACTIVE' AND (${Prisma.join(segs, " OR ")})` : Prisma.sql`false`;
}

/**
 * A word list as an OR tsquery, each word sanitized to letters, combining marks and digits; a stemmed English word matches as a prefix ("allerg:*").
 * RAG Phase 1 fix: Indic vowel signs and viramas are marks (\p{M}), and Telugu/Kannada words carry a zero-width (non-)joiner; dropping them turned
 * "मधुमेह" into "मधमह", which matches nothing (the Indic benchmark: same-script keyword recall 0.18 before the fix).
 */
export function orTsQuery(terms: readonly string[]): string {
  const clean = [...new Set(terms.map((t) => t.toLowerCase().normalize("NFKC").replace(WORD_BREAK_G, "")).filter((t) => t.length > 1))];
  return clean.map((t) => { const s = stem(t); return s !== t ? `${s}:*` : t; }).join(" | ");
}

export const vectorLiteral = (v: readonly number[]) => `[${v.map((x) => (Number.isFinite(x) ? x : 0)).join(",")}]`;

export interface CandidateQuery { scope: RetrievalScope; space: EmbeddingSpaceRef; queryVector: number[]; terms: string[]; limit?: number; vectorLimit?: number; keywordLimit?: number;
  /** RAG Phase 3: each keyword matcher's words (queryTerms.ts); from `terms` when not given. */
  keyword?: QueryTerms }

/** RAG Phase 3, step 3.5: the word-similarity threshold for the trigram matcher (pg_trgm's <%), set per transaction. Tuned on the development split. */
export const TRIGRAM_THRESHOLD = 0.4;
let trigramThreshold = TRIGRAM_THRESHOLD;
export function setTrigramThresholdForTest(t: number | null) { trigramThreshold = t ?? TRIGRAM_THRESHOLD; }
/** RAG Phase 3, step 3.10: the weight of a lexicon expansion's match against the question's own words (1), tuned on the development split. */
export const EXPANSION_WEIGHT = 0.5;
let expansionWeight = EXPANSION_WEIGHT;
export function setExpansionWeightForTest(w: number | null) { expansionWeight = w ?? EXPANSION_WEIGHT; }
/** Typing errors in Latin words: strict word similarity (whole-word extents), with its own, stricter threshold. */
export const TYPO_THRESHOLD = 0.6;
export const trigramThresholdSql = () => Prisma.sql`SELECT set_config('pg_trgm.word_similarity_threshold', ${String(trigramThreshold)}, true), set_config('pg_trgm.strict_word_similarity_threshold', ${String(TYPO_THRESHOLD)}, true)`;

const sanitize = (w: string) => w.toLowerCase().normalize("NFKC").replace(WORD_BREAK_G, "");
/** English words as an OR tsquery for the 'english' configuration (it stems them itself). */
const englishTsQuery = (words: readonly string[]) => [...new Set(words.map(sanitize).filter((w) => /^[a-z0-9]{2,}$/.test(w)))].join(" | ");
/** Plain words as an OR tsquery for 'simple', no prefixes (the shadow text's skeletons). */
const plainTsQuery = (words: readonly string[]) => [...new Set(words.map(sanitize).filter((w) => w.length > 1))].join(" | ");

/** The tables the keyword search may read (the index, and the Indic benchmark's temporary copy) and its text-search columns. */
const SEARCH_TABLES = ["RagChunk", "bench_chunk"] as const;
const SEARCH_COLUMNS = ["tsv", "tsvEnglish", "tsvShadow"] as const;

/**
 * RAG Phase 3, step 3.5 — one indexed check before the search decides which
 * of the costlier matchers are worth running:
 *   - the English-stem and typing-error matchers, and transliteration (3.9),
 *     only for Latin words the exact matcher finds nothing for ("allergic"
 *     against "allergy"; "hygene"; "madhumeh"), so a common word isn't ranked
 *     twice or compared with every chunk that already contains it;
 *   - the shadow-text and transliteration matchers only when the scope holds
 *     a chunk with shadow text at all (an English-only record or library
 *     never pays for them; planning two dozen trigram conditions cost ~30 ms).
 * Same scope predicate as the search.
 */
export async function withoutExactLatin(db: Pick<typeof prisma, "$queryRaw">, where: Prisma.Sql, k: QueryTerms, table = "RagChunk"): Promise<QueryTerms> {
  const latin = [...new Set([...k.trigramLatin, ...k.english, ...k.original].map(sanitize).filter((w) => /^[a-z0-9]{2,}$/.test(w)))];
  const T = sqlIdent(table, SEARCH_TABLES);
  // One EXISTS per word, its value known when planned: through one unnest every word shared a generic estimate, and on a
  // database holding many other records the plan could read all of a large record's chunks to prove each absent word
  // absent ("trend", "hb"; the CI latency gate's whole retrieval went over 150 ms, RAG Phase 6a). A word now gets its own
  // plan: a rare word through the word index, a common one through the record.
  const checks = latin.map((w) => Prisma.sql`SELECT ${w}::text AS w, false AS shadow WHERE EXISTS (SELECT 1 FROM ${T} c WHERE c."tsv" @@ to_tsquery('simple', ${w}) AND ${where} LIMIT 1)`);
  const rows = await db.$queryRaw<{ w: string | null; shadow: boolean }[]>(Prisma.sql`
    ${checks.length ? Prisma.sql`${Prisma.join(checks, " UNION ALL ")} UNION ALL ` : Prisma.empty}SELECT NULL::text AS w, true AS shadow WHERE ${k.shadow.length > 0 || k.trigramTranslit.length > 0} AND EXISTS (SELECT 1 FROM ${T} c WHERE c."shadowText" <> '' AND ${where} LIMIT 1)`);
  const have = new Set(rows.filter((r) => r.w).map((r) => r.w!));
  const hasShadow = rows.some((r) => r.shadow);
  const missing = (xs: readonly string[]) => xs.map(sanitize).filter((w) => latin.includes(w) && !have.has(w));
  const translit = k.trigramTranslit.length ? missing(k.original).filter((w) => w.length >= 4 && !/^\d+$/.test(w)).flatMap((w) => QUERY_SCRIPTS.map((sc) => transliterateLatin(w, sc))) : [];
  return {
    ...k, trigramLatin: missing(k.trigramLatin), english: missing(k.english),
    shadow: hasShadow ? k.shadow : [], trigramShadow: hasShadow ? k.trigramShadow : [], trigramTranslit: hasShadow ? translit : [],
  };
}

/**
 * RAG Phase 3, step 3.5 (docs/RAG_ARCHITECTURE.md §6.3) — the keyword channel
 * over chunk `c` admitted by `where`: four matchers, each taking its best
 * `limit`, fused by reciprocal rank (k = 60) into one keyword rank:
 *   exact     the 'simple' tsvector (every language: names, codes, numbers)
 *   english   the English stems column (English chunks only)
 *   shadow    the romanised shadow text, exactly (step 3.9)
 *   trigram   word similarity (pg_trgm <%, GIN-indexed) on the text and the shadow text
 * Returns ("chunkId", rank, score). `table` is for the Indic benchmark's
 * temporary copy of the same columns (scripts/lib/indicBench.ts).
 */
export function keywordSql(where: Prisma.Sql, k: QueryTerms, limit: number, table = "RagChunk"): Prisma.Sql {
  const T = sqlIdent(table, SEARCH_TABLES);
  // RAG Phase 6a: the tie-break (see the end of this function): the source and chunk number in the index; another table
  // (the Indic benchmark's) has only its row id, which is its insertion order.
  const indexTable = table === "RagChunk";
  // Compared byte by byte (COLLATE "C"): the ids are ASCII, so the order is the same as the locale's, without its cost
  // (ties are frequent: every compare of an en_US string is a full locale comparison).
  const tie = indexTable ? Prisma.raw(`c."sourceId" COLLATE "C", c."chunkNo", c."id" COLLATE "C"`) : Prisma.raw(`c."id" COLLATE "C"`);
  const tieCols = indexTable ? Prisma.raw(`c."sourceId" COLLATE "C" AS ts, c."chunkNo" AS tn`) : Prisma.raw(`c."id" COLLATE "C" AS ts, 0 AS tn`);
  const parts: Prisma.Sql[] = [];
  const tsMatcher = (column: string, config: "simple" | "english", tsq: string, weight: number) => {
    if (!tsq) return;
    const col = sqlColumn("c", column, ["c"], SEARCH_COLUMNS);
    // ts_rank, not ts_rank_cd: over 20,000 matching rows a common word made cover density cost ~50 ms against ~13 (RAG Phase 3 latency gate).
    // RAG Phase 6a: the top `limit` first (a top-N sort), then numbered: the same ranks as numbering every matching row,
    // without sorting them all (over a 20,000-chunk record a common word matches thousands).
    parts.push(Prisma.sql`(SELECT t."chunkId", row_number() OVER (ORDER BY t.rk DESC, t.ts, t.tn, t."chunkId" COLLATE "C") AS r, ${weight}::float8 AS w, t.ts, t.tn FROM (
      SELECT c."id" AS "chunkId", ts_rank(${col}, q) AS rk, ${tieCols} FROM ${T} c, to_tsquery(${config}::regconfig, ${tsq}) q WHERE ${col} @@ q AND ${where} ORDER BY rk DESC, ${tie} LIMIT ${limit}) t)`);
  };
  /** `indicOnly`: only chunks with shadow text (Indic words or a medicine name), the only ones these words can match; keeps an English record's scan cheap. */
  const trigram = (text: readonly string[], shadow: readonly string[], weight: number, indicOnly = false) => {
    const sims = [...text.map((w) => Prisma.sql`word_similarity(${w}, c."text")`), ...shadow.map((w) => Prisma.sql`word_similarity(${w}, coalesce(c."shadowText", ''))`)];
    const ops = [...text.map((w) => Prisma.sql`${w} <% c."text"`), ...shadow.map((w) => Prisma.sql`${w} <% c."shadowText"`)];
    if (!ops.length) return;
    parts.push(Prisma.sql`(SELECT t."chunkId", row_number() OVER (ORDER BY t.sim DESC, t.ts, t.tn, t."chunkId" COLLATE "C") AS r, ${weight}::float8 AS w, t.ts, t.tn FROM (
      SELECT c."id" AS "chunkId", greatest(${Prisma.join(sims, ", ")}) AS sim, ${tieCols} FROM ${T} c WHERE ${indicOnly ? Prisma.sql`c."shadowText" <> '' AND ` : Prisma.empty}(${Prisma.join(ops, " OR ")}) AND ${where}
      ORDER BY sim DESC, ts, tn, c."id" COLLATE "C" LIMIT ${limit}) t)`);
  };
  // The question's own words (and their abbreviations and medicine names), weight 1. The exact matcher is a CTE: the
  // typing-error matcher scores only its candidates (a misspelt word re-ranks what the other words found; searching
  // the whole table for it cost ~130 ms at 20,000 chunks and rarely found anything new).
  const exactTsq = orTsQuery(k.exact);
  const exactCte = exactTsq
    ? Prisma.sql`SELECT t."chunkId", row_number() OVER (ORDER BY t.rk DESC, t.ts, t.tn, t."chunkId" COLLATE "C") AS r, 1::float8 AS w, t.ts, t.tn FROM (
        SELECT c."id" AS "chunkId", ts_rank(c."tsv", q) AS rk, ${tieCols} FROM ${T} c, to_tsquery('simple', ${exactTsq}) q WHERE c."tsv" @@ q AND ${where} ORDER BY rk DESC, ${tie} LIMIT ${limit}) t`
    : Prisma.sql`SELECT NULL::text AS "chunkId", NULL::bigint AS r, 1::float8 AS w, NULL::text AS ts, NULL::int AS tn WHERE false`;
  parts.push(Prisma.sql`(SELECT * FROM ex)`);
  if (k.trigramLatin.length) {
    const sims = k.trigramLatin.map((w) => Prisma.sql`strict_word_similarity(${w}, c."text")`);
    parts.push(Prisma.sql`(SELECT t."chunkId", row_number() OVER (ORDER BY t.sim DESC, t.ts, t.tn, t."chunkId" COLLATE "C") AS r, 1::float8 AS w, t.ts, t.tn FROM (
      SELECT ex."chunkId", greatest(${Prisma.join(sims, ", ")}) AS sim, ex.ts, ex.tn FROM ex JOIN ${T} c ON c."id" = ex."chunkId") t WHERE t.sim >= ${TYPO_THRESHOLD})`);
  }
  tsMatcher("tsvEnglish", "english", englishTsQuery(k.english), 1);
  tsMatcher("tsvShadow", "simple", plainTsQuery(k.shadow), 1);
  trigram([...k.trigramText, ...k.trigramTranslit], k.trigramShadow, 1, true);
  // Step 3.10: the same concept's other names, exactly, weighted below. Not as romanised skeletons or by trigram: a
  // concept's names in related languages romanise alike (madhumeh, madhumeha), so those would match other languages'
  // lines as strongly as the question's own words match its own (found on the held-out split; see the plan's §5.4).
  tsMatcher("tsv", "simple", orTsQuery(k.expansion.exact), expansionWeight);
  // RAG Phase 6a: exact ties are broken by the passage's source (its id, created in order by the service that wrote it)
  // and its chunk number, then the chunk's id, here and in every matcher above: chunk ids are made by the indexer, whose
  // runs may interleave, so a fresh fixture built the same way could otherwise rank its ties differently.
  // Each matcher carries its rows' tie columns, so the final ranking needs no join back to the table (a join planned as a
  // scan right after a bulk load, before autoanalyze, doubled the CI latency gate's whole-retrieval p95).
  return Prisma.sql`WITH ex AS (${exactCte}) SELECT x."chunkId", row_number() OVER (ORDER BY x.s DESC, x.ts, x.tn, x."chunkId" COLLATE "C") AS rank, x.s AS score FROM (
    SELECT u."chunkId", sum(u.w / (60 + u.r)) AS s, min(u.ts) AS ts, min(u.tn) AS tn FROM (${Prisma.join(parts, " UNION ALL ")}) u GROUP BY u."chunkId"
  ) x ORDER BY x.s DESC, x.ts, x.tn, x."chunkId" COLLATE "C" LIMIT ${limit}`;
}

/** The candidate query itself (exported for EXPLAIN in the latency gate). */
export function candidateSql(input: CandidateQuery): Prisma.Sql {
  const where = scopeSql(input.scope);
  // RAG Phase 3, step 3.1: each search's count from the configuration (src/lib/rag/candidates.ts).
  const vectorLimit = input.vectorLimit ?? input.limit ?? 40;
  const keywordLimit = input.keywordLimit ?? input.limit ?? 40;
  const k = input.keyword ?? queryTerms(input.terms.join(" "));
  // The "no record" rule counts the question's own words only, never an expansion.
  const tsq = orTsQuery(k.original);
  const vec = vectorLiteral(input.queryVector);
  return Prisma.sql`
    WITH vec0 AS (
      SELECT e."chunkId", e."embedding" <=> ${vec}::halfvec AS distance
      FROM "RagEmbedding" e
      WHERE e."embeddingModel" = ${input.space.model} AND e."embeddingVersion" = ${input.space.version} AND ${scopeSql(input.scope, "e")}
      ORDER BY distance, e."chunkId"
      LIMIT ${vectorLimit}
    ), vec AS (
      SELECT "chunkId", 1 - distance AS similarity, row_number() OVER (ORDER BY distance, "chunkId") AS rank FROM vec0
    ), kw0 AS (${keywordSql(where, k, keywordLimit)}
    ), kw AS (
      SELECT kw0."chunkId", kw0.score, kw0.rank,
             (SELECT count(*)::int FROM unnest(string_to_array(${tsq}, ' | ')) w WHERE w <> '' AND c."tsv" @@ to_tsquery('simple', w)) AS matched
      FROM kw0 JOIN "RagChunk" c ON c."id" = kw0."chunkId"
    )
    SELECT coalesce(vec."chunkId", kw."chunkId") AS "chunkId", vec.rank AS "vectorRank", vec.similarity, kw.rank AS "keywordRank", kw.score AS "keywordScore", kw.matched AS "matchedTerms"
    FROM vec FULL OUTER JOIN kw ON kw."chunkId" = vec."chunkId"`;
}

type CandidateRow = { chunkId: string; vectorRank: bigint | null; similarity: number | null; keywordRank: bigint | null; keywordScore: number | null; matchedTerms: number | null };

/**
 * Exact-cosine and keyword candidates in the scope, fused later (retrieve.ts).
 * Planned for its own parameters every time (SET LOCAL, this transaction
 * only): after five runs Postgres would otherwise switch the prepared
 * statement to a generic plan, ~100× slower for this query (found by the
 * latency gate).
 */
export async function candidateSearch(input: CandidateQuery): Promise<Candidate[]> {
  const keyword = await withoutExactLatin(prisma, scopeSql(input.scope), input.keyword ?? queryTerms(input.terms.join(" ")));
  input = { ...input, keyword };
  const [, , rows] = await prisma.$transaction([
    prisma.$executeRaw`SET LOCAL plan_cache_mode = force_custom_plan`,
    prisma.$queryRaw(trigramThresholdSql()),
    prisma.$queryRaw<CandidateRow[]>(candidateSql(input)),
  ]);
  // RAG Phase 6a: the candidates' tie keys (source id and chunk number) in one primary-key read, not a subquery per row
  // (a correlated subquery could be planned as repeated scans right after a bulk load, before autoanalyze: the CI
  // latency gate measured p95 157 ms with it).
  const ids = rows.map((r) => r.chunkId);
  const keys = new Map(ids.length ? (await prisma.$queryRaw<{ id: string; k: string }[]>(Prisma.sql`SELECT c."id", c."sourceId" || ':' || lpad(c."chunkNo"::text, 6, '0') AS k FROM "RagChunk" c WHERE c."id" = ANY(${ids}::text[])`)).map((r) => [r.id, r.k]) : []);
  return rows.map((r) => ({ chunkId: r.chunkId, vectorRank: r.vectorRank === null ? null : Number(r.vectorRank), similarity: r.similarity, keywordRank: r.keywordRank === null ? null : Number(r.keywordRank), keywordScore: r.keywordScore, matchedTerms: r.matchedTerms ?? 0, tieKey: keys.get(r.chunkId) ?? "" }));
}
