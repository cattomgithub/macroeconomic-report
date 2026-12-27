CREATE TABLE project (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  dataset TEXT NOT NULL CHECK (dataset IN ('live', 'replay'))
) STRICT;

CREATE TABLE sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  usage TEXT NOT NULL
) STRICT;

-- A blank start means the historical start of this definition is unknown.
CREATE TABLE indicators (
  id TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  family TEXT NOT NULL,
  economy TEXT NOT NULL,
  dimension TEXT NOT NULL,
  name TEXT NOT NULL,
  basis TEXT NOT NULL,
  unit TEXT NOT NULL,
  frequency TEXT NOT NULL,
  change TEXT NOT NULL,
  adjustment TEXT NOT NULL,
  annualized INTEGER NOT NULL CHECK (annualized IN (0, 1)),
  source_id TEXT NOT NULL REFERENCES sources(id),
  level TEXT NOT NULL CHECK (level IN ('S','A','B')),
  PRIMARY KEY (id, valid_from)
) STRICT;

-- A calendar entry may exist before any release. Different vintages of one
-- family/period share the event, and keep their own schedule and source.
CREATE TABLE events (
  family TEXT NOT NULL,
  period TEXT NOT NULL,
  PRIMARY KEY (family, period)
) STRICT;

CREATE TABLE releases (
  id INTEGER PRIMARY KEY,
  family TEXT NOT NULL,
  period TEXT NOT NULL,
  vintage TEXT NOT NULL,
  source_id TEXT NOT NULL REFERENCES sources(id),
  url TEXT NOT NULL CHECK (url LIKE 'https://%'),
  locator TEXT NOT NULL CHECK (length(trim(locator)) > 0),
  zone TEXT NOT NULL,
  planned_at TEXT,
  released_at TEXT,
  first_seen_at TEXT,
  known_at TEXT NOT NULL,
  time_basis TEXT NOT NULL,
  CHECK (known_at >= released_at AND known_at >= first_seen_at),
  FOREIGN KEY (family, period) REFERENCES events(family, period),
  UNIQUE (family, period, vintage)
) STRICT;

CREATE TABLE observations (
  id INTEGER PRIMARY KEY,
  release_id INTEGER NOT NULL REFERENCES releases(id),
  indicator_id TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  period TEXT NOT NULL,
  value REAL NOT NULL,
  previous REAL,
  before REAL,
  FOREIGN KEY (indicator_id, valid_from) REFERENCES indicators(id, valid_from),
  UNIQUE (release_id, indicator_id, period)
) STRICT;
CREATE INDEX observation_history ON observations(indicator_id, period, release_id);

CREATE TABLE forecasts (
  family TEXT NOT NULL,
  period TEXT NOT NULL,
  planned_at TEXT NOT NULL,
  indicator_id TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  source_id TEXT NOT NULL REFERENCES sources(id),
  series TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('vendor', 'survey')),
  captured_at TEXT NOT NULL CHECK (captured_at < planned_at),
  survey_cutoff TEXT CHECK (survey_cutoff <= captured_at),
  value REAL NOT NULL,
  details TEXT NOT NULL CHECK (json_valid(details)),
  CHECK (kind <> 'survey' OR survey_cutoff IS NOT NULL),
  FOREIGN KEY (family, period) REFERENCES events(family, period),
  FOREIGN KEY (indicator_id, valid_from) REFERENCES indicators(id, valid_from),
  PRIMARY KEY (indicator_id, period, source_id, series, captured_at)
) STRICT;
