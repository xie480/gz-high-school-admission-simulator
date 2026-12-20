import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { small } from "../server/src/db/seed";
import { dataset, open, read, save, type DB } from "../server/src/repositories/store";
import { execute, startCity } from "../server/src/services/run";

// 使用独立临时库，避免改变现有资料和运行历史。
const directory = mkdtempSync(join(tmpdir(), "gz-admission-city-"));
const path = join(directory, "verify.sqlite");
let db: DB | undefined;
const started = performance.now();
try {
  db = open(path);
  save(db, small);
  const id = startCity(db);
  const created = performance.now();
  execute(db, id, true, 1);
  const finished = performance.now();
  const run = read(db, id, { includeLogs: false });
  assert.equal(run.status, "completed");
  assert.equal(run.data.students.length, 150000);
  assert.equal(run.data.middles.length, 500);
  assert.equal(run.data.schools.length, 150);
  assert.equal(run.plans.length, 37725);
  assert.equal(run.plans.reduce((n, p) => n + p.quota, 0), 150000);
  assert.equal(run.records.length, 128815);
  assert.deepEqual(run.summaries.map((s) => s.count), [7500, 37367, 30133, 53815]);
  assert.equal(run.carries.length, 61);
  const incoming = run.plans.reduce((n, p) => n + p.incoming, 0);
  const outgoing = run.plans.reduce((n, p) => n + p.outgoing, 0);
  assert.equal(incoming, 133);
  assert.equal(incoming, outgoing);
  for (const p of run.plans)
    assert.equal(p.remaining, p.quota + p.incoming - p.outgoing - p.count);
  const admitted = new Set(run.records.map((r) => r.student));
  assert.equal(admitted.size, run.records.length);
  const unadmitted = run.data.students.filter((s) => !admitted.has(s.id));
  assert.equal(unadmitted.length, 21185);
  assert.ok(unadmitted.every((s) => s.score < run.data.rules.L));
  const logs = db.prepare("SELECT COUNT(*) AS n FROM processing_logs WHERE run_id=?")
    .get(id) as { n: number };
  assert.equal(logs.n, 1387094);
  assert.deepEqual(dataset(db), small);
  console.log(JSON.stringify({
    students: 150000, admitted: admitted.size, unadmitted: unadmitted.length,
    completion: (100 * admitted.size / 150000).toFixed(2) + "%",
    logs: logs.n, carries: run.carries.length,
    snapshotSeconds: ((created - started) / 1000).toFixed(2),
    simulationSeconds: ((finished - created) / 1000).toFixed(2),
  }, null, 2));
} finally {
  db?.close();
  if (existsSync(path)) unlinkSync(path);
  rmdirSync(directory);
}
