-- Supplemental historical acceptance passes can have two earlier reviews
-- in a separate replay file. Never import external reviews into a live DB.
CREATE TABLE replay_prior_reviews (
  job_key TEXT PRIMARY KEY REFERENCES research_packets(job_key),
  prior TEXT NOT NULL CHECK(json_valid(prior) AND json_array_length(prior)=2)
) STRICT;
CREATE TRIGGER prior_replay_only BEFORE INSERT ON replay_prior_reviews
WHEN (SELECT dataset FROM project WHERE id=1) IS NOT 'replay'
BEGIN SELECT RAISE(ABORT,'replay_database_required'); END;
CREATE TRIGGER prior_no_update BEFORE UPDATE ON replay_prior_reviews BEGIN SELECT RAISE(ABORT,'immutable_review'); END;
CREATE TRIGGER prior_no_delete BEFORE DELETE ON replay_prior_reviews BEGIN SELECT RAISE(ABORT,'immutable_review'); END;

-- This is a distinct reading channel. A reservation is not an approval,
-- cannot consume a version number and cannot enter published_reports.
CREATE VIEW reserved_reports AS
SELECT r.id,r.kind,r.period,r.event_family AS eventFamily,d.id AS draftId,d.title,d.author,d.changes,
       d.cutoff,v.reviewer,v.verdict,v.reviewed_at AS reviewedAt,v.findings,q.job_key AS jobKey,
       CASE WHEN q.level IS NULL THEN max(q.target_at,v.reviewed_at) ELSE v.reviewed_at END AS availableAt
FROM research_queue q JOIN reports r ON r.id=q.report_id JOIN drafts d ON d.job_key=q.job_key
JOIN reviews v ON v.draft_id=d.id
LEFT JOIN replay_prior_reviews old ON old.job_key=q.job_key
WHERE v.verdict IN ('revise','blocked') AND json_valid(v.findings)
  AND (SELECT count(DISTINCT c.round) FROM research_calls c JOIN research_results x ON x.call_id=c.id
       WHERE c.job_key=q.job_key AND c.role='reviewer' AND x.outcome IN ('revise','blocked'))
    + coalesce(json_array_length(old.prior),0)=3
  AND EXISTS (SELECT 1 FROM research_calls c JOIN research_results x ON x.call_id=c.id
      WHERE c.job_key=q.job_key AND c.role='reviewer' AND x.outcome=v.verdict
        AND json_extract(x.output,'$.findings')=v.findings AND c.id=(
          SELECT max(last.id) FROM research_calls last WHERE last.job_key=q.job_key))
  AND NOT EXISTS (SELECT 1 FROM citations c JOIN observations o ON o.id=c.observation_id
     JOIN releases s ON s.id=o.release_id WHERE c.draft_id=d.id AND s.source_id='fuyao');
