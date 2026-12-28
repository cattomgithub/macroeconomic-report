-- UTC epoch milliseconds for the collector clock, Beijing dates for daily backups.
-- A single owner may advance the cursor. Its random token never leaves SQLite.
CREATE TABLE resident_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  profile TEXT NOT NULL CHECK (profile IN ('core','public','offline')),
  owner TEXT,
  started_at INTEGER NOT NULL,
  heartbeat_at INTEGER NOT NULL,
  stopped_at INTEGER,
  starts INTEGER NOT NULL DEFAULT 1,
  through_at INTEGER NOT NULL,
  gap_from INTEGER,
  gap_to INTEGER,
  backup_day TEXT,
  backup_at INTEGER,
  backup_error_at INTEGER,
  backup_count INTEGER,
  last_error TEXT,
  CHECK ((owner IS NULL) = (stopped_at IS NOT NULL))
) STRICT;

-- Schedule intent and the cursor commit together. Existing jobs, attempts and
-- collection_runs remain the only record of execution and publication results.
CREATE TABLE resident_tasks (
  job_key TEXT PRIMARY KEY,
  feed TEXT NOT NULL,
  target TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  retired TEXT CHECK (retired IN ('superseded','expired','disabled'))
) STRICT;
CREATE INDEX resident_due ON resident_tasks(due_at) WHERE retired IS NULL;
CREATE INDEX resident_series ON resident_tasks(feed,target,due_at);

CREATE TABLE resident_pauses (
  provider TEXT PRIMARY KEY,
  paused_at INTEGER NOT NULL
) STRICT;
