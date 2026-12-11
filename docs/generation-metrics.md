# Generation metrics - citation completeness and faithfulness

This is the F6 "mesurer la qualité" record for the generation side of the v1
benchmark. The adjudicated C/P/I table in [`benchmark.md`](./benchmark.md) says
whether an answer is right; it does not say whether the answer's citations
support what it claims, nor whether each claim is supported by the evidence the
model saw. Two separate measurements answer those questions over the committed
answer artifacts:

- **citation precision and coverage** - deterministic, no model, no API key;
- **faithfulness** - a cached claim-support judge, run with the imposed model
  `openai/gpt-oss-120b`.

Neither number replaces the adjudication. The judge is a model, and its results
are labelled as judge results throughout.

## Answer artifacts

The five runs are the ones published in `benchmark.md` and used by
`docs/data/v1-answer-adjudication.json`. They are pinned in code
(`DEFAULT_ANSWER_RUNS` in `packages/benchmark/src/evaluation/generation-metrics.ts`),
not discovered by timestamp, so the report always describes the same answers.

| Arm          | Run                                 | Answers | Evidence supplied to the answer              |
| ------------ | ----------------------------------- | ------: | -------------------------------------------- |
| `raw`        | `raw-20261205-235127-d49v58`        |      50 | none (closed book)                           |
| `oracle`     | `oracle-20261206-004850-eur89x`     |      50 | the curated gold evidence bundle             |
| `rag`        | `rag-20261206-002450-53v1ny`        |      50 | top 3 recorded passages, RRF order           |
| `rag-rerank` | `rag-rerank-20261206-005038-ubtut3` |      50 | top 3 recorded passages, cross-encoder order |
| `rag-graph`  | `rag-graph-20261206-005329-4xiobm`  |      50 | top 3 recorded graph passages                |

250 answers in total. `raw` is excluded from both measured properties: it was
given no evidence, so it cannot cite any and a support verdict against passages
it never saw would be meaningless. 200 answers are evidence-bearing and are the
denominator of the judge run.

The graph trace is gitignored by repository policy. The exact trace the
`rag-graph` run used was recovered from git history (blob
`4dd31892c9e46692ca676d201b19b69dbdd077de`); its hash
`3fba52954672c05c52e39a8524845cfad94b12cb8943a0b34483cae1d53b8e70` and the
run's `evidence_hash` `64813c80...` both match the run metadata, so the
recovered bytes are the ones the model saw.

## Citation precision and coverage

The proxy is implemented in
`packages/benchmark/src/evaluation/citation-completeness.ts` and unit-tested in
`packages/benchmark/tests/evaluation/citation-completeness.test.ts`.

**Claim unit.** The answer is split into sentence-level claims (punctuation
`. ! ? ;`, line breaks, markdown bullets; decimals and common abbreviations are
not boundaries). Citation markers are canonicalised first, so `【E1】`,
`[**E1**]` and `[E1]` are the same span. A marker is attached to the claim it
appears in.

**Support test.** For a marker `[E#]` in claim `C` citing passage `P`:

1. `P` must exist in the evidence supplied to that answer, otherwise the marker
   is `invalid`.
2. `C` must be a factual claim (at least two words and one content token, or a
   number, or a gold fact; refusals and one-word acknowledgements are
   `not_a_claim`).
3. `C` must be Latin script, otherwise it is `unverifiable` - the token
   comparison cannot cross writing systems.
4. Let `anchors` be the content tokens of `C` (>= 4 characters, not a
   stopword) minus the tokens of the question. `P` must contain at least
   `min(2, |anchors|)` of them, and every number-with-unit in `C` must appear in
   `P` (same value and unit).

A marker that passes is `supported`, otherwise `unsupported`.

**Citation precision** counts claim-marker pairs:

```text
precision          = supported / (supported + unsupported + invalid)
verifiable precision = supported / (supported + unsupported)
unverifiable and not_a_claim are excluded from both denominators and reported.
```

**Citation coverage** is measured over what should be cited:

```text
fact coverage  = stated gold facts with a supported marker / stated gold facts
claim coverage = citable claims with a supported marker / citable claims
```

A gold fact counts as `stated` when the same normalized matcher as the rubric
finds it in the answer; a fact the answer omits is a completeness miss, not a
citation miss, and stays out of the denominator. A claim is `citable` when it
is factual and states a gold fact, shares a content token with the supplied
evidence, or contains a number present in the evidence.

**What this measures.** Whether the marker a model wrote is plausibly attached
to a passage that contains the distinctive vocabulary and the numbers of the
claim, and how many of the answer's evidence-bearing claims carry such a marker.

**What it does not measure.** It is not entailment. A paraphrase or a
translation with no shared tokens is scored unsupported; a passage about the
same drug can share the subject token and be scored supported even when the
predicate is wrong; `4000 mg` against `4 g` fails because units are not
converted; a citation at the end of a multi-sentence paragraph is attached only
to the last sentence; and gold facts are French strings, so English and Arabic
answers are under-counted by the fact matcher. The proxy is deliberately
conservative (two anchors), so its precision is a lower bound on true support.

## Faithfulness

Implemented in `packages/benchmark/src/evaluation/judge.ts`, aggregated in
`generation-metrics.ts`.

**Judge identity.** Provider `groq` (the benchmark's generation provider),
model `openai/gpt-oss-120b` (the imposed model), temperature `0`,
`max_tokens` 4096, prompt `faithfulness-judge-v1`. OpenRouter - the
repository's development default - was tried first: 105 answers were judged and
cached, then the account returned HTTP 402 (insufficient credits). That partial
replay was discarded rather than mixed into the published rate; the published
run is a single-provider Groq run of the same model. Credentials come from the
Groq key ring (`GROQ_API_KEYS`), rotated round-robin on a rate limit exactly
like the benchmark runner; no key is ever logged or written to an artifact. The
request is an ordinary chat completion; JSON is requested by the prompt and
validated with a Zod schema. One request carries one answer, all of its claims. Requests run with a
configurable concurrency (default 1) and a 1 s spacing between request starts so
a free tier is not hammered.

**Prompt rules.** The judge must: decompose the answer into atomic factual
claims; mark a claim supported only if the evidence entails it; allow
paraphrase, translation and abbreviation expansion; use only the evidence and
never outside medical knowledge; not list hedges, refusals or questions as
claims; quote each claim verbatim from the answer; list at least one supplied
`[E#]` marker for a supported claim. An answer with no factual claim returns
`{"claims":[]}`.

**Verification before scoring.** A claim whose quote is not a contiguous span of
the answer (after case/diacritics/whitespace normalization and removal of
markdown emphasis and citation markers), or a supported claim whose markers are
missing or not supplied, is downgraded to `unverifiable` - never counted as
supported.

**Rate.**

```text
faithfulness = supported / (supported + unsupported)
```

`unverifiable` claims are excluded from the denominator and reported.
`no_claim_answers` (abstentions, hedges, empty decompositions) are counted
separately and are never scored as perfectly faithful; when every answer is a
no-claim answer the rate is `null`, not 1.

**Cache.** Every usable judge response is written to
`packages/benchmark/runs/generation-metrics/judge-cache/<sha256>.json`, keyed on
provider, model, base URL, prompt version, temperature, max tokens and the full
message pair. A rerun replays the stored bytes: zero API calls, identical
verdicts. A malformed or truncated response is never cached, so it is retried
instead of poisoning every later run. The `judge.cache_hits` and
`judge.api_calls` counters in the report describe the invocation that wrote the
file, not the history of the cache; the recorded invocation had 199 cache hits
and 0 API calls.

## Results

### Citation precision and coverage (deterministic, 250 answers)

| Arm                   | Markers | Supported | Unsupported | Unverifiable | Invalid | Not a claim | Precision | Facts cited/stated | Fact coverage | Claims cited/citable | Claim coverage |
| --------------------- | ------: | --------: | ----------: | -----------: | ------: | ----------: | --------: | -----------------: | ------------: | -------------------: | -------------: |
| `raw`                 |       0 |         0 |           0 |            0 |       0 |           0 |       n/a |                0/0 |           n/a |                  0/0 |            n/a |
| `oracle`              |      84 |        47 |          17 |            6 |       0 |          14 |     73.4% |              39/78 |         50.0% |               47/137 |          34.3% |
| `rag`                 |     134 |        96 |          15 |           15 |       0 |           8 |     86.5% |              29/56 |         51.8% |               78/170 |          45.9% |
| `rag-rerank`          |     164 |       128 |          11 |           17 |       0 |           8 |     92.1% |              37/60 |         61.7% |               87/176 |          49.4% |
| `rag-graph`           |     161 |       125 |          16 |           19 |       0 |           1 |     88.7% |              33/60 |         55.0% |               89/173 |          51.4% |
| **All evidence arms** |     543 |       396 |          59 |           57 |       0 |          31 |     87.0% |            138/254 |         54.3% |              301/656 |          45.9% |

`raw` has no evidence, so its row is empty by construction. Across the 200
evidence-bearing answers, 543 markers were written; 396 cite a lexically
supporting passage (87.0% strict precision, 0 invalid markers), 59 do not, 57
could not be tested (mostly Arabic-script claims), and 31 sit on non-claims.
138 of the 254 stated gold facts carry a supporting marker (54.3%), and 301 of
656 citable claims do (45.9%). `rag-rerank` has the best strict precision
(92.1%) and fact coverage (61.7%); `rag-graph` has the best claim coverage
(51.4%). The oracle arm's lower precision (73.4%) is largely the conservative
two-anchor rule on short claims, not an absence of support.

### Faithfulness (cached judge, 199/200 answers)

| Arm            | Answers scored | No-claim answers | Claims | Supported | Unsupported | Unverifiable | Faithfulness |
| -------------- | -------------: | ---------------: | -----: | --------: | ----------: | -----------: | -----------: |
| `raw`          |              0 |                0 |      0 |         0 |           0 |            0 |          n/a |
| `oracle`       |             50 |                0 |    184 |       169 |           6 |            9 |        96.6% |
| `rag`          |             50 |                0 |    201 |       168 |          14 |           19 |        92.3% |
| `rag-rerank`   |             50 |                0 |    220 |       190 |          15 |           15 |        92.7% |
| `rag-graph`    |             49 |                0 |    209 |       183 |           9 |           17 |        95.3% |
| **All judged** |            199 |                0 |    814 |       710 |          44 |           60 |        94.2% |

One `rag-graph` answer (`Q-GMK-006`) is not judged: the request kept exceeding
Groq's free-tier 8,000 tokens-per-minute limit (HTTP 429) after retries. It is
recorded as `failed` in the raw report and is never scored. Earlier truncated
decompositions were retried successfully and are not in the committed report.
No judged answer was a no-claim answer, so `no_claim_answers` is 0.

The judge produced 814 claims: 710 supported, 44 unsupported, 60 unverifiable
(quote not found verbatim, or a supporting marker missing or not supplied). The
headline is `710 / (710 + 44) = 94.2%` over 199 answers. The per-arm spread is
small (92.3% to 96.6%); the judge is one model and these are judge verdicts, not
pharmacist review.

### Judge invocation

The committed report records `provider: groq`, `model: openai/gpt-oss-120b`,
`base_url: https://api.groq.com/openai/v1`, `prompt_version:
faithfulness-judge-v1`, `temperature: 0`, `max_tokens: 4096`. The file was
written by a replay pass: all 199 scored answers were served from the cache
(`cache_hits: 199`), and the only live attempt - the uncached `rag-graph`
answer - failed on HTTP 429 and is not counted in `api_calls`, because that
counter aggregates scored answers only. The cache itself was filled by live
calls across several passes.

## Reproduction

From `packages/benchmark`:

```bash
# Citation metrics only (no model, no API key):
bun src/cli/index.ts generation metrics --out /tmp/generation-metrics.json

# With the cached judge (the published run used Groq; OPENROUTER_API_KEY works
# when the account has credits):
bun --env-file=../../.env.local src/cli/index.ts generation metrics --judge --provider groq

# A small subset, per arm:
bun --env-file=../../.env.local src/cli/index.ts generation metrics --judge --provider groq --limit 5
```

For the graph arm, point `BENCHMARK_GRAPH_TRACE` at the recovered trace:

```bash
git cat-file blob 4dd31892c9e46692ca676d201b19b69dbdd077de > "$TMP/retrieval-trace-graph.jsonl"
BENCHMARK_GRAPH_TRACE="$TMP/retrieval-trace-graph.jsonl" \
  bun --env-file=../../.env.local src/cli/index.ts generation metrics --judge --provider groq
```

The local judge cache makes a second invocation free when it is present. The
command never touches PostgreSQL, Neo4j or Redis.

## Limits

- One judge model, no second judge and no human agreement measurement. The
  support verdicts are judge output, not pharmacist review.
- The judge ran on Groq after OpenRouter ran out of credits. Temperature 0
  reduces but does not guarantee identical output across providers or runs; the
  judge cache is what makes a rerun byte-identical when it is present.
- The rate is over verified claims only; a judge that paraphrases instead of
  quoting lowers the denominator instead of lowering the score.
- Retrieval arms are judged against the top 3 passages the answer path supplied,
  not the 12 the reranker selected.
- The citation proxy is lexical and language-biased, as described above.
- The `raw` arm has no citation or faithfulness value.
- The answer adjudication is a single reviewer; it is not two-reviewer
  agreement.

## Files

- `packages/benchmark/runs/generation-metrics/generation-metrics.json` - raw
  per-answer results (claims, marker verdicts, judge verdicts) and aggregates.
- `packages/benchmark/runs/generation-metrics/judge-cache/` - local cached judge
  responses (not committed; regenerated by running the judge).
- `packages/benchmark/src/evaluation/{claims,citation-completeness,judge,generation-metrics}.ts`
- `packages/benchmark/src/cli/generation.ts`
- `packages/benchmark/tests/evaluation/{claims,citation-completeness,judge,judge-cache,generation-metrics}.test.ts`
