CREATE TABLE collection_runs (
  job_key TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  feed TEXT NOT NULL,
  target TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok', 'partial', 'failed', 'pending')),
  inserted INTEGER NOT NULL CHECK (inserted >= 0),
  unchanged INTEGER NOT NULL CHECK (unchanged >= 0),
  PRIMARY KEY (job_key, attempt),
  FOREIGN KEY (job_key, attempt) REFERENCES job_attempts(job_key, attempt)
) STRICT;

CREATE TABLE quality_issues (
  id INTEGER PRIMARY KEY,
  job_key TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  period TEXT NOT NULL,
  indicator_id TEXT,
  code TEXT NOT NULL,
  detected_at TEXT NOT NULL,
  FOREIGN KEY (job_key, attempt) REFERENCES collection_runs(job_key, attempt)
) STRICT;
CREATE INDEX recent_collection ON collection_runs(completed_at DESC);
CREATE INDEX issue_by_run ON quality_issues(job_key, attempt);
CREATE INDEX missing_by_period ON quality_issues(indicator_id, period, detected_at) WHERE code = 'missing_observation';

-- Only successfully aligned calculations are archived. Evidence stores version IDs,
-- not copies of vendor data. Readers recompute from the requested as-of snapshot.
CREATE TABLE derived_values (
  id INTEGER PRIMARY KEY,
  metric TEXT NOT NULL,
  period TEXT NOT NULL,
  formula TEXT NOT NULL,
  window INTEGER NOT NULL CHECK (window > 0),
  unit TEXT NOT NULL,
  value REAL NOT NULL,
  inputs TEXT NOT NULL CHECK (json_valid(inputs)),
  known_at TEXT NOT NULL,
  UNIQUE(metric, period, formula, window, inputs)
) STRICT;
