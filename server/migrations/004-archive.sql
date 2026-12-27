-- History is append-only. Corrections need a new definition, release or draft.
-- This also guards against accidental ad hoc writes in the worker connection.
CREATE TRIGGER sources_no_update BEFORE UPDATE ON sources
BEGIN SELECT RAISE(ABORT, 'immutable_sources'); END;
CREATE TRIGGER sources_no_delete BEFORE DELETE ON sources
BEGIN SELECT RAISE(ABORT, 'immutable_sources'); END;
CREATE TRIGGER indicators_no_update BEFORE UPDATE ON indicators
BEGIN SELECT RAISE(ABORT, 'immutable_indicators'); END;
CREATE TRIGGER indicators_no_delete BEFORE DELETE ON indicators
BEGIN SELECT RAISE(ABORT, 'immutable_indicators'); END;
CREATE TRIGGER releases_no_update BEFORE UPDATE ON releases
BEGIN SELECT RAISE(ABORT, 'immutable_releases'); END;
CREATE TRIGGER releases_no_delete BEFORE DELETE ON releases
BEGIN SELECT RAISE(ABORT, 'immutable_releases'); END;
CREATE TRIGGER observations_no_update BEFORE UPDATE ON observations
BEGIN SELECT RAISE(ABORT, 'immutable_observations'); END;
CREATE TRIGGER observations_no_delete BEFORE DELETE ON observations
BEGIN SELECT RAISE(ABORT, 'immutable_observations'); END;
CREATE TRIGGER forecasts_no_update BEFORE UPDATE ON forecasts
BEGIN SELECT RAISE(ABORT, 'immutable_forecasts'); END;
CREATE TRIGGER forecasts_no_delete BEFORE DELETE ON forecasts
BEGIN SELECT RAISE(ABORT, 'immutable_forecasts'); END;
CREATE TRIGGER reports_no_update BEFORE UPDATE ON reports
BEGIN SELECT RAISE(ABORT, 'immutable_reports'); END;
CREATE TRIGGER reports_no_delete BEFORE DELETE ON reports
BEGIN SELECT RAISE(ABORT, 'immutable_reports'); END;
CREATE TRIGGER drafts_no_update BEFORE UPDATE ON drafts
BEGIN SELECT RAISE(ABORT, 'immutable_drafts'); END;
CREATE TRIGGER drafts_no_delete BEFORE DELETE ON drafts
BEGIN SELECT RAISE(ABORT, 'immutable_drafts'); END;
CREATE TRIGGER parts_no_update BEFORE UPDATE ON parts
BEGIN SELECT RAISE(ABORT, 'immutable_parts'); END;
CREATE TRIGGER parts_no_delete BEFORE DELETE ON parts
BEGIN SELECT RAISE(ABORT, 'immutable_parts'); END;
CREATE TRIGGER citations_no_update BEFORE UPDATE ON citations
BEGIN SELECT RAISE(ABORT, 'immutable_citations'); END;
CREATE TRIGGER citations_no_delete BEFORE DELETE ON citations
BEGIN SELECT RAISE(ABORT, 'immutable_citations'); END;
CREATE TRIGGER reviews_no_update BEFORE UPDATE ON reviews
BEGIN SELECT RAISE(ABORT, 'immutable_reviews'); END;
CREATE TRIGGER reviews_no_delete BEFORE DELETE ON reviews
BEGIN SELECT RAISE(ABORT, 'immutable_reviews'); END;
CREATE TRIGGER publications_no_update BEFORE UPDATE ON publications
BEGIN SELECT RAISE(ABORT, 'immutable_publications'); END;
CREATE TRIGGER publications_no_delete BEFORE DELETE ON publications
BEGIN SELECT RAISE(ABORT, 'immutable_publications'); END;

-- A review freezes the entire set of parts and references.
CREATE TRIGGER freeze_parts BEFORE INSERT ON parts
WHEN EXISTS (SELECT 1 FROM reviews WHERE draft_id = NEW.draft_id)
BEGIN SELECT RAISE(ABORT, 'reviewed_draft'); END;
CREATE TRIGGER freeze_citations BEFORE INSERT ON citations
WHEN EXISTS (SELECT 1 FROM reviews WHERE draft_id = NEW.draft_id)
BEGIN SELECT RAISE(ABORT, 'reviewed_draft'); END;
