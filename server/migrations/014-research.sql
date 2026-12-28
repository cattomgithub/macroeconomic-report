-- One frozen source packet per input version. A model call is charged before
-- spawning, so a crash or uncertain exit cannot reset the trial budget.
CREATE TABLE research_packets (
  job_key TEXT PRIMARY KEY REFERENCES research_queue(job_key),
  frozen_at INTEGER NOT NULL,
  packet TEXT NOT NULL CHECK(json_valid(packet))
) STRICT;

CREATE TABLE research_calls (
  id INTEGER PRIMARY KEY,
  job_key TEXT NOT NULL REFERENCES research_packets(job_key),
  attempt INTEGER NOT NULL,
  round INTEGER NOT NULL CHECK(round > 0),
  role TEXT NOT NULL CHECK(role IN ('writer','reviewer')),
  model TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  FOREIGN KEY(job_key,attempt) REFERENCES job_attempts(job_key,attempt)
) STRICT;
CREATE INDEX calls_by_edition ON research_calls(job_key,id);

CREATE TABLE research_results (
  call_id INTEGER PRIMARY KEY REFERENCES research_calls(id),
  finished_at INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('written','approved','revise','blocked','invalid','error')),
  code TEXT,
  output TEXT CHECK(output IS NULL OR json_valid(output))
) STRICT;

CREATE TRIGGER packet_no_update BEFORE UPDATE ON research_packets BEGIN SELECT RAISE(ABORT,'immutable_packet'); END;
CREATE TRIGGER packet_no_delete BEFORE DELETE ON research_packets BEGIN SELECT RAISE(ABORT,'immutable_packet'); END;
CREATE TRIGGER call_no_update BEFORE UPDATE ON research_calls BEGIN SELECT RAISE(ABORT,'immutable_call'); END;
CREATE TRIGGER call_no_delete BEFORE DELETE ON research_calls BEGIN SELECT RAISE(ABORT,'immutable_call'); END;
CREATE TRIGGER result_no_update BEFORE UPDATE ON research_results BEGIN SELECT RAISE(ABORT,'immutable_result'); END;
CREATE TRIGGER result_no_delete BEFORE DELETE ON research_results BEGIN SELECT RAISE(ABORT,'immutable_result'); END;
