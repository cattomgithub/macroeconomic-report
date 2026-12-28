-- A plan refers to a published, immutable parent, never an unreviewed attempt.
-- Its input revision is independent of the next public version number.
CREATE TABLE report_revisions (
  job_key TEXT PRIMARY KEY REFERENCES research_queue(job_key),
  base_draft INTEGER NOT NULL REFERENCES publications(draft_id),
  mode TEXT NOT NULL CHECK(mode IN ('partial','full')),
  headings TEXT NOT NULL CHECK(json_valid(headings) AND json_array_length(headings)>0),
  inputs TEXT NOT NULL CHECK(json_valid(inputs) AND json_array_length(inputs)>0),
  UNIQUE(base_draft, inputs)
) STRICT;
CREATE INDEX decisions_for_updates ON monitor_decisions(checked_at) WHERE level IS NOT NULL;

CREATE TRIGGER revision_parent BEFORE INSERT ON report_revisions
WHEN NOT EXISTS (
  SELECT 1 FROM published_reports p JOIN research_queue q ON q.report_id=p.id
  WHERE q.job_key=NEW.job_key AND p.draftId=NEW.base_draft AND q.level IS NULL
    AND p.publishedAt<=q.cutoff AND p.cutoff<q.cutoff
    AND NOT EXISTS (SELECT 1 FROM publications n WHERE n.report_id=p.id AND n.version>p.version)
)
BEGIN SELECT RAISE(ABORT,'invalid_revision_parent'); END;

-- The writer or reviewer can escalate a partial plan within the same call
-- budget. Persist the final decision without editing the initial plan.
CREATE TABLE revision_decisions (
  draft_id INTEGER PRIMARY KEY REFERENCES drafts(id),
  mode TEXT NOT NULL CHECK(mode IN ('partial','full')),
  changed INTEGER NOT NULL CHECK(changed IN (0,1) AND (mode='full' OR changed=0))
) STRICT;

CREATE TRIGGER revision_approval BEFORE INSERT ON publications
WHEN EXISTS (SELECT 1 FROM report_revisions u JOIN drafts d ON d.job_key=u.job_key
  WHERE d.id=NEW.draft_id AND (
    NOT EXISTS (SELECT 1 FROM revision_decisions a WHERE a.draft_id=d.id AND (u.mode='partial' OR a.mode='full'))
    OR u.base_draft IS NOT (SELECT draft_id FROM publications WHERE report_id=NEW.report_id ORDER BY version DESC LIMIT 1)
    OR EXISTS (SELECT 1 FROM json_each(u.inputs) i WHERE NOT EXISTS (
      SELECT 1 FROM citations c JOIN parts p USING(draft_id,position)
      WHERE c.draft_id=d.id AND c.observation_id=json_extract(i.value,'$.id') AND p.kind<>'chart'
        AND c.position<(SELECT max(position) FROM parts WHERE draft_id=d.id)))
  ))
BEGIN SELECT RAISE(ABORT,'invalid_revision_publication'); END;

-- A later independently approved passage and its exact public sources are
-- separate from the historical judgement. No retroactive changes to parts.
CREATE TABLE allocation_checks (
  base_draft INTEGER NOT NULL REFERENCES publications(draft_id),
  position INTEGER NOT NULL,
  checked_draft INTEGER NOT NULL REFERENCES publications(draft_id),
  checked_position INTEGER NOT NULL,
  macro_id INTEGER REFERENCES observations(id),
  market_from INTEGER REFERENCES observations(id),
  market_to INTEGER REFERENCES observations(id),
  CHECK (base_draft<>checked_draft AND (macro_id IS NOT NULL OR market_from IS NOT NULL)),
  CHECK ((market_from IS NULL)=(market_to IS NULL) AND market_from IS NOT market_to OR
    (market_from IS NULL AND market_to IS NULL)),
  PRIMARY KEY(base_draft,position,checked_draft),
  FOREIGN KEY(base_draft,position) REFERENCES parts(draft_id,position),
  FOREIGN KEY(checked_draft,checked_position) REFERENCES parts(draft_id,position),
  FOREIGN KEY(checked_draft,checked_position,macro_id) REFERENCES citations(draft_id,position,observation_id),
  FOREIGN KEY(checked_draft,checked_position,market_from) REFERENCES citations(draft_id,position,observation_id),
  FOREIGN KEY(checked_draft,checked_position,market_to) REFERENCES citations(draft_id,position,observation_id)
) STRICT;

CREATE TRIGGER plan_no_update BEFORE UPDATE ON report_revisions BEGIN SELECT RAISE(ABORT,'immutable_plan'); END;
CREATE TRIGGER plan_no_delete BEFORE DELETE ON report_revisions BEGIN SELECT RAISE(ABORT,'immutable_plan'); END;
CREATE TRIGGER decision_no_update BEFORE UPDATE ON revision_decisions BEGIN SELECT RAISE(ABORT,'immutable_revision'); END;
CREATE TRIGGER decision_no_delete BEFORE DELETE ON revision_decisions BEGIN SELECT RAISE(ABORT,'immutable_revision'); END;
CREATE TRIGGER allocation_no_update BEFORE UPDATE ON allocation_checks BEGIN SELECT RAISE(ABORT,'immutable_check'); END;
CREATE TRIGGER allocation_no_delete BEFORE DELETE ON allocation_checks BEGIN SELECT RAISE(ABORT,'immutable_check'); END;
