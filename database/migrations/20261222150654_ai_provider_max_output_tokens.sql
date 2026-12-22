-- Per-provider AI max output tokens
--
-- The longest response a provider's model may write, in tokens, including any
-- thinking. Edited in AI Settings beside the other query budgets (migration
-- 139) and, like them, nullable with the range held by the DTO: NULL means "use
-- the built-in default", and an out-of-range value reads as unset. The centrally
-- managed provider takes AI_QUERY_MAX_OUTPUT_TOKENS instead. See
-- backend/src/ai/query/query-budgets.ts.

ALTER TABLE ai_provider_configs
    ADD COLUMN IF NOT EXISTS query_max_output_tokens INTEGER;
