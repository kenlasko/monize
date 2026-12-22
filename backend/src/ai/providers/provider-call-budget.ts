/**
 * How long one Ollama call may run before its own abort fires. CPU-only
 * inference of a long prompt takes minutes, so the provider waits this long
 * (`ollama.provider.ts`).
 */
export const OLLAMA_CALL_TIMEOUT_MS = 20 * 60 * 1000;

/**
 * The slowest single provider call any caller can start: the largest of the
 * providers' own aborts (Ollama's; Anthropic aborts a plain stream at two
 * minutes, and it and OpenAI abort a long-output request at this value).
 *
 * A job lease guarding a provider call must outlast it, or the call runs on
 * after the lease expired and a second holder starts the same work beside it
 * (A26-L13, INV-CRON-001). A lease TTL is derived from this, never chosen on
 * its own.
 */
export const PROVIDER_CALL_BUDGET_MS = OLLAMA_CALL_TIMEOUT_MS;

/**
 * The longest answer waited for on the SDKs' own terms: ten minutes per
 * attempt, retried twice. A larger output budget can need more than one attempt
 * allows, and the retries would then outlast `PROVIDER_CALL_BUDGET_MS`, so such
 * a request runs under a single abort at that value instead.
 */
const MAX_SHORT_OUTPUT_TOKENS = 4_096;

/**
 * SDK request options for an answer that may be long: one attempt may use the
 * whole call budget, and the abort holds any retry, and the stream itself,
 * inside it. Undefined for an ordinary answer, which keeps the SDK's timeout.
 */
export function longOutputOptions(
  maxTokens: number | undefined,
): { timeout: number; signal: AbortSignal } | undefined {
  if (!maxTokens || maxTokens <= MAX_SHORT_OUTPUT_TOKENS) return undefined;
  return {
    timeout: PROVIDER_CALL_BUDGET_MS,
    signal: AbortSignal.timeout(PROVIDER_CALL_BUDGET_MS),
  };
}
