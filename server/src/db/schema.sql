PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS dataset(id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL CHECK(json_valid(body)));
CREATE TABLE IF NOT EXISTS simulation_runs(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('ready','in_progress','completed','failed')),
 current_batch INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 completed_at TEXT,
 input_snapshot_json TEXT NOT NULL CHECK(json_valid(input_snapshot_json)),
 rules_snapshot_json TEXT GENERATED ALWAYS AS (input_snapshot_json -> '$.rules'),
 comparison_group_id INTEGER REFERENCES simulation_runs(id),
 comparison_label TEXT,
 summaries TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS admission_records(
 run_id INTEGER NOT NULL REFERENCES simulation_runs(id) ON DELETE CASCADE,
 body TEXT NOT NULL,
 student_id TEXT AS (body ->> '$.student'),
 admission_order INTEGER AS (body ->> '$.order'),
 UNIQUE(run_id,student_id), UNIQUE(run_id,admission_order)
);
CREATE TABLE IF NOT EXISTS run_plan_states(
 run_id INTEGER NOT NULL REFERENCES simulation_runs(id) ON DELETE CASCADE,
 body TEXT NOT NULL,
 plan_id TEXT AS (body ->> '$.id'),
 UNIQUE(run_id,plan_id),
 CHECK(body ->> '$.remaining' >= 0)
);
CREATE TABLE IF NOT EXISTS processing_logs(
 run_id INTEGER NOT NULL REFERENCES simulation_runs(id) ON DELETE CASCADE,
 body TEXT NOT NULL, sequence INTEGER AS (body ->> '$.sequence'),
 student_id TEXT NOT NULL, batch_number INTEGER NOT NULL, school_id TEXT NOT NULL,
 UNIQUE(run_id,sequence)
);
CREATE TABLE IF NOT EXISTS carryover_logs(
 run_id INTEGER NOT NULL REFERENCES simulation_runs(id) ON DELETE CASCADE,
 body TEXT NOT NULL, sequence INTEGER AS (body ->> '$.sequence'), UNIQUE(run_id,sequence)
);
CREATE VIEW IF NOT EXISTS current_rules AS SELECT body -> '$.rules' AS body FROM dataset;
CREATE VIEW IF NOT EXISTS schools AS SELECT value AS body FROM dataset,json_each(body,'$.schools');
CREATE VIEW IF NOT EXISTS middle_schools AS SELECT value AS body FROM dataset,json_each(body,'$.middles');
CREATE VIEW IF NOT EXISTS plans AS SELECT value AS body FROM dataset,json_each(body,'$.plans');
CREATE VIEW IF NOT EXISTS students AS SELECT value AS body FROM dataset,json_each(body,'$.students');
CREATE VIEW IF NOT EXISTS autonomous_qualifications AS SELECT value AS body FROM dataset,json_each(body,'$.qualifications');
CREATE VIEW IF NOT EXISTS preferences AS SELECT value AS body FROM dataset,json_each(body,'$.preferences');
