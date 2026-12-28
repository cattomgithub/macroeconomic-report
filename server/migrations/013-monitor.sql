-- Only releases committed by a timed collector enter the live inbox. No
-- trigger on releases: restoring, importing or backfilling cannot send news.
CREATE TABLE monitor_inputs (
  release_id INTEGER PRIMARY KEY REFERENCES releases(id),
  job_key TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  FOREIGN KEY(job_key,attempt) REFERENCES collection_runs(job_key,attempt)
) STRICT;

CREATE TABLE monitor_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  started_at TEXT NOT NULL,
  through_at TEXT NOT NULL,
  last_failure TEXT,
  CHECK (through_at >= started_at)
) STRICT;

CREATE TABLE monitor_rules (
  effective_at TEXT PRIMARY KEY,
  rules TEXT NOT NULL CHECK (json_valid(rules))
) STRICT;

-- The task's provider, cooldown, pause, retries and lease are owned by
-- resident_tasks. A fresh calendar version can supersede an unclaimed check.
CREATE TABLE calendar_checks (
  calendar_id INTEGER NOT NULL REFERENCES calendar_versions(id),
  job_key TEXT NOT NULL REFERENCES resident_tasks(job_key),
  created_at TEXT NOT NULL,
  dedicated INTEGER NOT NULL CHECK (dedicated IN (0,1)),
  PRIMARY KEY(calendar_id,job_key)
) STRICT;

CREATE TABLE monitor_decisions (
  release_id INTEGER PRIMARY KEY REFERENCES releases(id),
  checked_at TEXT NOT NULL,
  level TEXT CHECK (level IN ('S','A','B')),
  outcome TEXT NOT NULL CHECK (outcome IN ('rejected','recorded','flash')),
  reason TEXT NOT NULL,
  signals TEXT NOT NULL CHECK (json_valid(signals)),
  CHECK ((level IS NULL) = (outcome = 'rejected'))
) STRICT;

-- Additional reports are links on the same timeline. They cannot create a
-- verified statistic or overwrite a prior announcement.
CREATE TABLE incident_evidence (
  id INTEGER PRIMARY KEY,
  family TEXT NOT NULL,
  period TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('lead','original')),
  url TEXT NOT NULL CHECK (url LIKE 'https://%'),
  observed_at TEXT NOT NULL,
  FOREIGN KEY(family,period) REFERENCES events(family,period),
  UNIQUE(family,period,kind,url)
) STRICT;
CREATE UNIQUE INDEX incident_original ON incident_evidence(url) WHERE kind='original';

CREATE TABLE bulletin_runs (
  provider TEXT NOT NULL,
  started_at TEXT NOT NULL,
  checked_at TEXT NOT NULL CHECK(checked_at >= started_at),
  through_at TEXT NOT NULL,
  next_at TEXT NOT NULL CHECK(next_at > checked_at),
  error_code TEXT,
  gap_before TEXT,
  verified INTEGER NOT NULL,
  pending INTEGER NOT NULL,
  PRIMARY KEY(provider,started_at)
) STRICT;

-- Remember explicitly excluded dated documents as well as positive hits.
CREATE TABLE bulletin_exclusions (
  url TEXT PRIMARY KEY,
  checked_at TEXT NOT NULL
) STRICT;

-- Freeze the exact evidence that the reader saw. The report job and flash
-- are committed together. Later corrections get new input versions.
CREATE TABLE event_flashes (
  family TEXT NOT NULL,
  period TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  release_id INTEGER UNIQUE REFERENCES monitor_decisions(release_id),
  incident_id INTEGER UNIQUE REFERENCES incident_evidence(id),
  level TEXT NOT NULL CHECK (level IN ('S','A')),
  released_at TEXT,
  first_seen_at TEXT,
  verified_at TEXT NOT NULL,
  published_at TEXT NOT NULL CHECK (published_at >= verified_at),
  job_key TEXT NOT NULL UNIQUE REFERENCES research_queue(job_key),
  content TEXT NOT NULL CHECK (json_valid(content)),
  PRIMARY KEY(family,period,version),
  FOREIGN KEY(family,period) REFERENCES events(family,period),
  CHECK ((release_id IS NULL) <> (incident_id IS NULL)),
  CHECK (verified_at >= released_at AND verified_at >= first_seen_at)
) STRICT;
CREATE INDEX flash_publications ON event_flashes(published_at DESC);
CREATE TRIGGER flash_assignment BEFORE INSERT ON event_flashes
WHEN NOT EXISTS (SELECT 1 FROM research_queue q JOIN reports r ON r.id=q.report_id
  WHERE q.job_key=NEW.job_key AND q.revision=NEW.version AND q.level=NEW.level
    AND q.cutoff=NEW.verified_at AND r.event_family=NEW.family AND r.period=NEW.period)
  OR (NEW.release_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM monitor_decisions m JOIN releases r ON r.id=m.release_id
    WHERE m.release_id=NEW.release_id AND m.outcome='flash' AND m.checked_at=NEW.verified_at
      AND r.family=NEW.family AND r.period=NEW.period AND r.known_at<=NEW.verified_at))
  OR (NEW.incident_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM incident_evidence s WHERE s.id=NEW.incident_id AND s.kind='original'
      AND s.family=NEW.family AND s.period=NEW.period AND s.observed_at<=NEW.verified_at))
BEGIN SELECT RAISE(ABORT, 'invalid_flash_assignment'); END;

CREATE TRIGGER flashes_no_update BEFORE UPDATE ON event_flashes
BEGIN SELECT RAISE(ABORT, 'immutable_flash'); END;
CREATE TRIGGER flashes_no_delete BEFORE DELETE ON event_flashes
BEGIN SELECT RAISE(ABORT, 'immutable_flash'); END;
CREATE TRIGGER decisions_no_update BEFORE UPDATE ON monitor_decisions
BEGIN SELECT RAISE(ABORT, 'immutable_decision'); END;
CREATE TRIGGER decisions_no_delete BEFORE DELETE ON monitor_decisions
BEGIN SELECT RAISE(ABORT, 'immutable_decision'); END;
CREATE TRIGGER incidents_no_update BEFORE UPDATE ON incident_evidence
BEGIN SELECT RAISE(ABORT, 'immutable_incident'); END;
CREATE TRIGGER incidents_no_delete BEFORE DELETE ON incident_evidence
BEGIN SELECT RAISE(ABORT, 'immutable_incident'); END;
CREATE TRIGGER rules_no_update BEFORE UPDATE ON monitor_rules
BEGIN SELECT RAISE(ABORT, 'immutable_rules'); END;
CREATE TRIGGER rules_no_delete BEFORE DELETE ON monitor_rules
BEGIN SELECT RAISE(ABORT, 'immutable_rules'); END;
