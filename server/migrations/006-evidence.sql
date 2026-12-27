-- A calendar can be retrieved without any forecast. Preserve that distinction
-- and keep missing/contradictory readings out of the numeric forecast table.
CREATE TABLE forecast_receipts (
  family TEXT NOT NULL,
  period TEXT NOT NULL,
  indicator_id TEXT NOT NULL,
  source_id TEXT NOT NULL REFERENCES sources(id),
  series TEXT NOT NULL,
  planned_at TEXT NOT NULL,
  captured_at TEXT NOT NULL CHECK (captured_at < planned_at),
  status TEXT NOT NULL CHECK (status IN ('observed','empty','conflict','unverified')),
  previous REAL,
  FOREIGN KEY (family, period) REFERENCES events(family, period),
  PRIMARY KEY (indicator_id, period, source_id, series, captured_at)
) STRICT;
CREATE INDEX receipts_by_event ON forecast_receipts(family, period, captured_at);
CREATE TRIGGER receipts_no_update BEFORE UPDATE ON forecast_receipts
BEGIN SELECT RAISE(ABORT, 'immutable_receipt'); END;
CREATE TRIGGER receipts_no_delete BEFORE DELETE ON forecast_receipts
BEGIN SELECT RAISE(ABORT, 'immutable_receipt'); END;

-- Independent notices and corroborating material are not official releases.
CREATE TABLE release_evidence (
  family TEXT NOT NULL,
  period TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('notice','cross_check')),
  source TEXT NOT NULL CHECK (source LIKE 'https://%'),
  observed_at TEXT NOT NULL,
  details TEXT NOT NULL CHECK (json_valid(details)),
  PRIMARY KEY (family,period,source,observed_at)
) STRICT;
CREATE INDEX recent_receipts ON forecasts(family, period, captured_at);
