-- Preserve exact sample dates and the local observation version compared in
-- memory. A missing vendor date is a gap, never a price or a returned sample.
-- Legacy receipts stay untouched: their interior dates may be unknowable.
CREATE TABLE commercial_check_days (
  receipt_id INTEGER NOT NULL,
  metric TEXT NOT NULL,
  day TEXT NOT NULL CHECK (coalesce(date(day, '+0 days') = day, 0)),
  comparison TEXT CHECK (comparison IN ('equal','different','missing_local','missing_vendor')),
  reference_id INTEGER REFERENCES observations(id),
  same_at_two_decimals INTEGER CHECK (same_at_two_decimals IS NULL OR
    (comparison IS 'different' AND same_at_two_decimals IN (0,1))),
  PRIMARY KEY (receipt_id,metric,day),
  FOREIGN KEY (receipt_id,metric) REFERENCES commercial_checks(receipt_id,metric),
  CHECK ((comparison IS NULL OR comparison = 'missing_local') = (reference_id IS NULL))
) STRICT;
CREATE INDEX commercial_days_by_date ON commercial_check_days(day,metric,receipt_id);

CREATE TRIGGER commercial_check_days_no_update BEFORE UPDATE ON commercial_check_days
BEGIN SELECT RAISE(ABORT, 'immutable_commercial_day'); END;
CREATE TRIGGER commercial_check_days_no_delete BEFORE DELETE ON commercial_check_days
BEGIN SELECT RAISE(ABORT, 'immutable_commercial_day'); END;
