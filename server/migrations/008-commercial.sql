-- Commercial responses are never stored wholesale. Checks contain only evidence
-- of access. The two authorized local close series use releases/observations.
CREATE TABLE commercial_receipts (
  id INTEGER PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('wind','futu','etfirst','fuyao')),
  action TEXT NOT NULL,
  received_at TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('ok','partial','empty','auth','permission',
    'rate_limited','daily_limited','timeout','unavailable','invalid','failed')),
  calls INTEGER NOT NULL CHECK (calls BETWEEN 0 AND 2),
  fingerprint TEXT NOT NULL CHECK (length(fingerprint) = 64),
  UNIQUE (provider, received_at, action)
) STRICT;
CREATE INDEX commercial_recent ON commercial_receipts(received_at DESC);

CREATE TABLE commercial_checks (
  receipt_id INTEGER NOT NULL REFERENCES commercial_receipts(id),
  metric TEXT NOT NULL,
  symbol TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('daily','snapshot','minute','permission','state','series','settlement')),
  samples INTEGER NOT NULL CHECK (samples >= 0),
  first_day TEXT,
  last_day TEXT,
  quote_time TEXT,
  delay TEXT CHECK (delay IN ('unknown','delayed','realtime')),
  state TEXT,
  note TEXT,
  PRIMARY KEY (receipt_id, metric)
) STRICT;
CREATE INDEX checks_by_metric ON commercial_checks(metric, receipt_id);

-- A topic listing and the article it refers to can have different timestamps.
CREATE TABLE commercial_leads (
  receipt_id INTEGER NOT NULL REFERENCES commercial_receipts(id),
  kind TEXT NOT NULL CHECK (kind IN ('topic','article','flash')),
  item_id TEXT NOT NULL,
  title TEXT NOT NULL,
  origin TEXT,
  listed_at TEXT,
  created_at TEXT,
  modified_at TEXT,
  anomaly_at TEXT,
  trade_date TEXT,
  PRIMARY KEY (receipt_id, kind, item_id)
) STRICT;
CREATE INDEX leads_by_item ON commercial_leads(kind, item_id, receipt_id);

CREATE TABLE index_sessions (
  receipt_id INTEGER NOT NULL REFERENCES commercial_receipts(id),
  day TEXT NOT NULL,
  is_open INTEGER NOT NULL CHECK (is_open IN (0,1)),
  PRIMARY KEY (receipt_id, day)
) STRICT;
CREATE INDEX sessions_by_day ON index_sessions(day,receipt_id);

CREATE TRIGGER commercial_receipts_no_update BEFORE UPDATE ON commercial_receipts
BEGIN SELECT RAISE(ABORT, 'immutable_commercial_receipt'); END;
CREATE TRIGGER commercial_receipts_no_delete BEFORE DELETE ON commercial_receipts
BEGIN SELECT RAISE(ABORT, 'immutable_commercial_receipt'); END;
CREATE TRIGGER commercial_checks_no_update BEFORE UPDATE ON commercial_checks
BEGIN SELECT RAISE(ABORT, 'immutable_commercial_check'); END;
CREATE TRIGGER commercial_checks_no_delete BEFORE DELETE ON commercial_checks
BEGIN SELECT RAISE(ABORT, 'immutable_commercial_check'); END;
CREATE TRIGGER commercial_leads_no_update BEFORE UPDATE ON commercial_leads
BEGIN SELECT RAISE(ABORT, 'immutable_commercial_lead'); END;
CREATE TRIGGER commercial_leads_no_delete BEFORE DELETE ON commercial_leads
BEGIN SELECT RAISE(ABORT, 'immutable_commercial_lead'); END;
CREATE TRIGGER index_sessions_no_update BEFORE UPDATE ON index_sessions
BEGIN SELECT RAISE(ABORT, 'immutable_index_session'); END;
CREATE TRIGGER index_sessions_no_delete BEFORE DELETE ON index_sessions
BEGIN SELECT RAISE(ABORT, 'immutable_index_session'); END;

-- Drafts may be reviewed locally. A report that cites private prices must
-- not become readable through the published report endpoints.
CREATE TRIGGER private_market_citations BEFORE INSERT ON publications
WHEN EXISTS (
  SELECT 1 FROM citations c JOIN observations o ON o.id=c.observation_id
  JOIN releases r ON r.id=o.release_id WHERE c.draft_id=NEW.draft_id AND r.source_id='fuyao'
)
BEGIN SELECT RAISE(ABORT, 'private_market_citations'); END;
