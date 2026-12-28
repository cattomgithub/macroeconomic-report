-- One draft job per edition or event update. A research revision is the
-- input version, independent of the public version granted after approval.
CREATE TABLE research_queue (
  job_key TEXT PRIMARY KEY REFERENCES jobs(key),
  report_id TEXT NOT NULL REFERENCES reports(id),
  revision INTEGER NOT NULL CHECK (revision > 0),
  level TEXT CHECK (level IN ('S','A')),
  starts_at TEXT,
  cutoff TEXT NOT NULL,
  target_at TEXT NOT NULL CHECK (target_at > cutoff),
  CHECK ((level IS NULL AND starts_at IS NOT NULL AND starts_at < cutoff)
      OR (level IS NOT NULL AND starts_at IS NULL)),
  UNIQUE (report_id, revision)
) STRICT;

CREATE TRIGGER research_no_update BEFORE UPDATE ON research_queue
BEGIN SELECT RAISE(ABORT, 'immutable_research'); END;
CREATE TRIGGER research_no_delete BEFORE DELETE ON research_queue
BEGIN SELECT RAISE(ABORT, 'immutable_research'); END;

CREATE TRIGGER research_claim BEFORE INSERT ON job_attempts
WHEN EXISTS (SELECT 1 FROM research_queue q JOIN research_queue newer
  ON newer.report_id=q.report_id AND newer.revision>q.revision
  WHERE q.job_key=NEW.job_key)
BEGIN SELECT RAISE(ABORT, 'superseded_research'); END;

-- Enforce the worker's assignment even through the lower-level draft API.
CREATE TRIGGER research_assignment BEFORE INSERT ON drafts
WHEN EXISTS (SELECT 1 FROM research_queue q WHERE q.job_key=NEW.job_key
  AND (q.report_id<>NEW.report_id OR q.cutoff<>NEW.cutoff))
BEGIN SELECT RAISE(ABORT, 'wrong_research_assignment'); END;

-- Events can publish immediately after approval. A correction invalidates
-- unpublished analysis of the old input, even if a worker still holds its lease.
CREATE TRIGGER research_publication BEFORE INSERT ON publications
WHEN EXISTS (SELECT 1 FROM drafts d JOIN research_queue q ON q.job_key=d.job_key
  WHERE d.id=NEW.draft_id AND ((q.level IS NULL AND q.target_at>NEW.published_at)
    OR EXISTS (SELECT 1 FROM research_queue newer
      WHERE newer.report_id=q.report_id AND newer.revision>q.revision)))
BEGIN SELECT RAISE(ABORT, 'research_not_publishable'); END;
