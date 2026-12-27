-- SQLite cannot widen a UNIQUE constraint in place. The migration runner
-- executes the copies, swaps and restoration of all guards atomically.
-- Keep observation IDs identical so archived citations and formula inputs survive.
CREATE TABLE observations_next (
  id INTEGER PRIMARY KEY,
  release_id INTEGER NOT NULL REFERENCES releases(id),
  indicator_id TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  period TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT '' CHECK (scope = trim(scope)),
  value REAL NOT NULL,
  previous REAL,
  before REAL,
  FOREIGN KEY (indicator_id, valid_from) REFERENCES indicators(id, valid_from),
  UNIQUE (release_id, indicator_id, period, scope)
) STRICT;

INSERT INTO observations_next (id,release_id,indicator_id,valid_from,period,value,previous,before)
  SELECT id,release_id,indicator_id,valid_from,period,value,previous,before FROM observations;

CREATE TABLE citations_next (
  draft_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  observation_id INTEGER NOT NULL REFERENCES observations_next(id),
  FOREIGN KEY (draft_id, position) REFERENCES parts(draft_id, position),
  PRIMARY KEY (draft_id, position, observation_id)
) STRICT;

INSERT INTO citations_next (draft_id,position,observation_id)
  SELECT draft_id,position,observation_id FROM citations;

DROP TABLE citations;
DROP TABLE observations;
ALTER TABLE observations_next RENAME TO observations;
ALTER TABLE citations_next RENAME TO citations;
CREATE INDEX observation_history ON observations(indicator_id,period,scope,release_id);

CREATE TRIGGER enforce_cutoff BEFORE INSERT ON citations
WHEN EXISTS (
  SELECT 1 FROM observations o JOIN releases r ON r.id = o.release_id
  JOIN drafts d ON d.id = NEW.draft_id
  WHERE o.id = NEW.observation_id AND r.known_at > d.cutoff
)
BEGIN
  SELECT RAISE(ABORT, 'future_evidence');
END;

CREATE TRIGGER observations_no_update BEFORE UPDATE ON observations
BEGIN SELECT RAISE(ABORT, 'immutable_observations'); END;
CREATE TRIGGER observations_no_delete BEFORE DELETE ON observations
BEGIN SELECT RAISE(ABORT, 'immutable_observations'); END;
CREATE TRIGGER citations_no_update BEFORE UPDATE ON citations
BEGIN SELECT RAISE(ABORT, 'immutable_citations'); END;
CREATE TRIGGER citations_no_delete BEFORE DELETE ON citations
BEGIN SELECT RAISE(ABORT, 'immutable_citations'); END;
CREATE TRIGGER freeze_citations BEFORE INSERT ON citations
WHEN EXISTS (SELECT 1 FROM reviews WHERE draft_id = NEW.draft_id)
BEGIN SELECT RAISE(ABORT, 'reviewed_draft'); END;
