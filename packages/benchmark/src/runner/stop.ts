/**
 * Why a benchmark run stopped before finishing its selection.
 *
 * The pending questions stay unanswered, so the run can be resumed once the
 * cause is resolved. A stop is never a failure: it is a checkpoint.
 */
export type RunStopReason = "requests_per_day" | "tokens_per_day" | "groq_keys_exhausted";
