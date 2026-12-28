-- A calendar revision changes when to look for an original. It is never a release.
CREATE TABLE calendar_versions (
  id INTEGER PRIMARY KEY,
  family TEXT NOT NULL,
  period TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  observed_at TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('manual','official','wind','window')),
  source TEXT NOT NULL CHECK (source LIKE 'https://%'),
  status TEXT NOT NULL CHECK (status IN ('scheduled','rescheduled','holiday','cancelled')),
  zone TEXT NOT NULL,
  local_date TEXT,
  local_time TEXT,
  planned_at TEXT,
  check_at TEXT,
  FOREIGN KEY (family,period) REFERENCES events(family,period),
  UNIQUE (family,period,version),
  UNIQUE (family,period,observed_at),
  CHECK (local_time IS NULL OR local_date IS NOT NULL),
  CHECK ((planned_at IS NULL) = (local_time IS NULL)),
  CHECK (status <> 'cancelled' OR check_at IS NULL),
  CHECK (planned_at IS NULL OR status = 'cancelled' OR check_at IS planned_at)
) STRICT;
CREATE TRIGGER calendar_no_update BEFORE UPDATE ON calendar_versions
BEGIN SELECT RAISE(ABORT, 'immutable_calendar'); END;
CREATE TRIGGER calendar_no_delete BEFORE DELETE ON calendar_versions
BEGIN SELECT RAISE(ABORT, 'immutable_calendar'); END;
