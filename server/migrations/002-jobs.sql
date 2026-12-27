CREATE TABLE jobs (
  key TEXT PRIMARY KEY CHECK (length(trim(key)) > 0),
  kind TEXT NOT NULL CHECK (length(trim(kind)) > 0),
  max_attempts INTEGER NOT NULL CHECK (max_attempts > 0),
  created_at INTEGER NOT NULL CHECK (created_at >= 0)
) STRICT;

CREATE TABLE job_attempts (
  job_key TEXT NOT NULL REFERENCES jobs(key),
  attempt INTEGER NOT NULL CHECK (attempt > 0),
  worker TEXT NOT NULL CHECK (length(trim(worker)) > 0),
  token TEXT NOT NULL UNIQUE,
  started_at INTEGER NOT NULL CHECK (started_at >= 0),
  lease_until INTEGER NOT NULL CHECK (lease_until > started_at),
  finished_at INTEGER CHECK (finished_at BETWEEN started_at AND lease_until),
  outcome TEXT NOT NULL DEFAULT 'running',
  error_code TEXT,
  PRIMARY KEY (job_key, attempt),
  CHECK (
    (outcome = 'running' AND finished_at IS NULL AND error_code IS NULL)
    OR (outcome = 'succeeded' AND finished_at IS NOT NULL AND error_code IS NULL)
    OR (outcome IN ('failed', 'retryable') AND finished_at IS NOT NULL AND error_code IS NOT NULL)
  )
) STRICT;

CREATE UNIQUE INDEX job_running ON job_attempts(job_key) WHERE outcome = 'running';

-- Only the most recent attempt determines the current state. Keep tokens private.
CREATE VIEW job_status AS
SELECT j.key, j.kind, j.max_attempts AS maxAttempts, j.created_at AS createdAt,
       coalesce(a.finished_at, a.started_at, j.created_at) AS updatedAt,
       coalesce(a.attempt, 0) AS attempts, a.error_code AS errorCode,
       CASE WHEN a.outcome = 'running' THEN a.lease_until END AS leaseUntil,
       CASE WHEN a.outcome = 'retryable' AND a.attempt >= j.max_attempts THEN 'failed'
            ELSE coalesce(a.outcome, 'queued') END AS state
FROM jobs j
LEFT JOIN job_attempts a ON a.job_key = j.key AND a.attempt = (
  SELECT max(attempt) FROM job_attempts WHERE job_key = j.key
);
