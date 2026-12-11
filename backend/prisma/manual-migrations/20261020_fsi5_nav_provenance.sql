-- FSI-5A: record where a NAV session's evidence came from.
--
-- Applied to production with separate authorization on 2026-10-20 (FSI-5B).
--
-- The column defaults to 'forward', which is what every genuine post-freeze advance writes.
-- A historical bootstrap rehearsal writes 'historical_bootstrap' and is excluded from forward
-- counters, returns and promotion statistics by the performance read model, whatever its date.

ALTER TABLE "ForwardShadowNavSnapshot" ADD COLUMN "provenance" TEXT NOT NULL DEFAULT 'forward';

-- Verify:
--   SELECT name FROM pragma_table_info('ForwardShadowNavSnapshot') WHERE name = 'provenance';
-- Rollback (SQLite 3.35+ supports DROP COLUMN):
--   ALTER TABLE "ForwardShadowNavSnapshot" DROP COLUMN "provenance";
