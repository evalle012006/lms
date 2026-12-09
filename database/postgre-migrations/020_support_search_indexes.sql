-- 020_support_search_indexes.sql
-- Support page searches ("find the client", "find by branch + slot") scan whole tables: name searches use ILIKE '%text%'
-- (no btree index can help) and slot / loan-row lookups have no matching composite index.
-- Run off-hours: CREATE INDEX locks writes on the table while it builds. For zero lock, run each statement
-- on its own with CONCURRENTLY (cannot be used inside a transaction block).
-- Safe to re-run (IF NOT EXISTS). Nothing changes in the data.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- name search (client + loans.fullName), used by Support > search and the case page
CREATE INDEX IF NOT EXISTS ix_client__fullName_trgm ON client USING gin ("fullName" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_loans__fullName_trgm  ON loans  USING gin ("fullName" gin_trgm_ops);

-- case page: branch + slot (+ newest first)
CREATE INDEX IF NOT EXISTS ix_loans__branchId_slotNo ON loans ("branchId", "slotNo");
CREATE INDEX IF NOT EXISTS ix_loans__branchId_dateGranted ON loans ("branchId", "dateGranted" DESC);

-- a loan's collection rows, newest first (editor Cash collections tab, case page day picker)
CREATE INDEX IF NOT EXISTS ix_cashCollections__loanId_dateAdded ON "cashCollections" ("loanId", "dateAdded" DESC);
CREATE INDEX IF NOT EXISTS ix_cashCollections__prevLoanId ON "cashCollections" ("prevLoanId") WHERE "prevLoanId" IS NOT NULL;
