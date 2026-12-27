CREATE TABLE reports (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  kind TEXT NOT NULL CHECK (kind IN ('daily','weekly','monthly','quarterly','event')),
  period TEXT NOT NULL,
  event_family TEXT,
  CHECK ((kind = 'event') = (event_family IS NOT NULL)),
  FOREIGN KEY (event_family, period) REFERENCES events(family, period)
) STRICT;
CREATE UNIQUE INDEX event_report ON reports(event_family, period) WHERE kind = 'event';
CREATE UNIQUE INDEX regular_report ON reports(kind, period) WHERE kind <> 'event';

-- A returned draft never consumes a public version number.
CREATE TABLE drafts (
  id INTEGER PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id),
  job_key TEXT NOT NULL UNIQUE REFERENCES jobs(key),
  cutoff TEXT NOT NULL,
  created_at TEXT NOT NULL CHECK (created_at >= cutoff),
  author TEXT NOT NULL CHECK (length(trim(author)) > 0),
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  changes TEXT NOT NULL,
  UNIQUE (report_id, id)
) STRICT;

CREATE TABLE parts (
  draft_id INTEGER NOT NULL REFERENCES drafts(id),
  position INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('summary','body','chart','allocation')),
  content TEXT NOT NULL CHECK (length(trim(content)) > 0),
  PRIMARY KEY (draft_id, position)
) STRICT;

CREATE TABLE citations (
  draft_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  observation_id INTEGER NOT NULL REFERENCES observations(id),
  FOREIGN KEY (draft_id, position) REFERENCES parts(draft_id, position),
  PRIMARY KEY (draft_id, position, observation_id)
) STRICT;

CREATE TRIGGER enforce_cutoff BEFORE INSERT ON citations
WHEN EXISTS (
  SELECT 1 FROM observations o JOIN releases r ON r.id = o.release_id
  JOIN drafts d ON d.id = NEW.draft_id
  WHERE o.id = NEW.observation_id AND r.known_at > d.cutoff
)
BEGIN
  SELECT RAISE(ABORT, 'future_evidence');
END;

CREATE TABLE reviews (
  draft_id INTEGER PRIMARY KEY REFERENCES drafts(id),
  job_key TEXT NOT NULL UNIQUE REFERENCES jobs(key),
  reviewer TEXT NOT NULL CHECK (length(trim(reviewer)) > 0),
  reviewed_at TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('approved', 'revise', 'blocked')),
  findings TEXT NOT NULL
) STRICT;

CREATE TRIGGER independent_review BEFORE INSERT ON reviews
WHEN EXISTS (
  SELECT 1 FROM drafts WHERE id = NEW.draft_id AND
  (lower(trim(author)) = lower(trim(NEW.reviewer)) OR created_at > NEW.reviewed_at OR job_key = NEW.job_key)
)
BEGIN
  SELECT RAISE(ABORT, 'invalid_review');
END;

-- The only operation that makes content readable. No mutable "current" pointer.
CREATE TABLE publications (
  report_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  draft_id INTEGER NOT NULL UNIQUE REFERENCES reviews(draft_id),
  published_at TEXT NOT NULL,
  PRIMARY KEY (report_id, version),
  FOREIGN KEY (report_id, draft_id) REFERENCES drafts(report_id, id)
) STRICT;

CREATE TRIGGER require_approval BEFORE INSERT ON publications
WHEN NOT EXISTS (
  SELECT 1 FROM reviews WHERE draft_id = NEW.draft_id
    AND verdict = 'approved' AND reviewed_at <= NEW.published_at
)
BEGIN
  SELECT RAISE(ABORT, 'approval_required');
END;

CREATE VIEW published_reports AS
SELECT p.report_id AS id, r.kind, r.period, r.event_family AS eventFamily,
       p.version, p.published_at AS publishedAt, d.title, d.cutoff, d.changes,
       d.author, v.reviewer, v.reviewed_at AS reviewedAt, p.draft_id AS draftId
FROM publications p JOIN reports r ON r.id = p.report_id
JOIN drafts d ON d.id = p.draft_id JOIN reviews v ON v.draft_id = d.id
WHERE v.verdict = 'approved';
