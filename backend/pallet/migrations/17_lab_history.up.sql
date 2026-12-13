ALTER TABLE lab_strain_blocking ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
CREATE TABLE lab_policy_history (
  revision INTEGER PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('global','project','model')),
  target_id INTEGER,
  target_name TEXT NOT NULL,
  old_rule BOOLEAN,
  new_rule BOOLEAN,
  changed_by TEXT NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX fis_outbox_latest_per_pallet ON fis_outbox (pallet_id, id DESC);
CREATE INDEX fis_outbox_unfinished ON fis_outbox (status, available_at) WHERE status <> 'completed';
