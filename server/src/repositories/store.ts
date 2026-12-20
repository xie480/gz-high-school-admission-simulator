import Database from "better-sqlite3";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { Problem, parse, type Data } from "../../../shared/model";
import { initial, type State } from "../domain/admission/engine";
export type DB = Database.Database;
export type Meta = {
  id: number;
  name: string;
  status: "ready" | "completed" | "in_progress";
  currentBatch: number;
  createdAt: string;
  completedAt: string | null;
  parent: number | null;
  label: string | null;
};
const columns =
  "id,name,status,current_batch currentBatch,created_at createdAt,completed_at completedAt,comparison_group_id parent,comparison_label label";
const tables = {
  plans: "run_plan_states",
  records: "admission_records",
  logs: "processing_logs",
  carries: "carryover_logs",
} as const;
/** 初始化文件或内存库，重复调用保留已有数据。 */
export function open(
  path = process.env.DB_PATH || "data/admission-demo.sqlite",
) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  try {
    // 后台线程写入时，页面查询可以继续读取已提交的数据。
    if (!db.memory) {
      const mode = db.prepare("PRAGMA journal_mode=WAL").pluck().get();
      if (mode !== "wal")
        throw Error("无法启用 SQLite WAL，请检查数据库文件权限");
    }
    // 大批量写入日志时保留更多索引页，减少随机读写。
    db.exec("PRAGMA cache_size=-65536");
    db.exec(readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8"));
    prepareLogIndexes(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
/** 为旧库补齐日志查询字段，保留原有流水及顺序。 */
export function prepareLogIndexes(db: DB) {
  const columns = new Set(
    (
      db.prepare("PRAGMA table_info(processing_logs)").all() as {
        name: string;
      }[]
    ).map((c) => c.name),
  );
  const fields = [
    ["student_id", "TEXT", "$.student"],
    ["batch_number", "INTEGER", "$.batch"],
    ["school_id", "TEXT", "$.school"],
  ];
  const missing = fields.filter(([name]) => !columns.has(name));
  if (missing.length)
    db.transaction(() => {
      for (const [name, type] of missing)
        db.exec("ALTER TABLE processing_logs ADD COLUMN " + name + " " + type);
      const assignments = missing.map(
        ([name, , path]) => name + "=json_extract(body,'" + path + "')",
      );
      db.exec("UPDATE processing_logs SET " + assignments.join(","));
    })();
  db.exec(`
    CREATE INDEX IF NOT EXISTS processing_logs_by_student
      ON processing_logs(run_id,student_id,sequence);
    CREATE INDEX IF NOT EXISTS processing_logs_by_batch_school
      ON processing_logs(run_id,batch_number,school_id,sequence);
  `);
}
/** 返回当前数据。空库以 null 表示。 */
export function dataset(db: DB): Data | null {
  const row = db.prepare("SELECT body FROM dataset").pluck().get() as
    string | undefined;
  return row ? JSON.parse(row) : null;
}
/** 总览只需要参数和数量，编辑页面按需读取完整资料。 */
export function datasetSummary(db: DB) {
  const data = dataset(db);
  return data ? describeDataset(data) : null;
}
export function describeDataset(data: Data) {
  return {
    rules: data.rules,
    students: data.students.length,
    schools: data.schools.length,
    middles: data.middles.length,
    plans: data.plans.length,
  };
}
/** 在事务内整包校验并替换基础数据；重置时同时清除历史。 */
export function save(db: DB, value: unknown, reset = false) {
  return db.transaction(() => {
    const data = parse(value);
    if (reset) db.prepare("DELETE FROM simulation_runs").run();
    db.prepare(
      "INSERT INTO dataset VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
    ).run(JSON.stringify(data));
    return data;
  })();
}
/** 读取按新到旧排列的运行摘要。 */
export function list(db: DB) {
  return db
    .prepare("SELECT " + columns + " FROM simulation_runs ORDER BY id DESC")
    .all() as Meta[];
}
/** 已持久化日志的末尾序号，供下一批续写。 */
export function lastLogSequence(db: DB, id: number) {
  return (
    db
      .prepare(
        "SELECT COALESCE(MAX(sequence),0) n FROM processing_logs WHERE run_id=?",
      )
      .get(id) as { n: number }
  ).n;
}
/** 批次之间只检查进度，冻结的输入无需重复解析。 */
export function progress(db: DB, id: number) {
  const row = db
    .prepare(
      "SELECT status,current_batch currentBatch FROM simulation_runs WHERE id=?",
    )
    .get(id) as Pick<Meta, "status" | "currentBatch"> | undefined;
  if (!row) throw new Problem("运行不存在", 404);
  return row;
}
function samePlan(a: State["plans"][number], b: State["plans"][number]) {
  return (
    a.id === b.id &&
    a.school === b.school &&
    a.batch === b.batch &&
    a.quota === b.quota &&
    a.line === b.line &&
    a.middle === b.middle &&
    a.remaining === b.remaining &&
    a.incoming === b.incoming &&
    a.outgoing === b.outgoing &&
    a.count === b.count
  );
}
/** 通过固定表名映射写入运行结果，流水只追加本批新增部分。 */
export function write(db: DB, id: number, state: State, previous?: State) {
  for (const group of Object.keys(tables) as (keyof typeof tables)[]) {
    if (group === "plans") {
      const sameOrder =
        previous &&
        previous.plans.length === state.plans.length &&
        state.plans.every((p, i) => p.id === previous.plans[i].id);
      if (sameOrder && previous) {
        const update = db.prepare(
          "UPDATE run_plan_states SET body=? WHERE run_id=? AND plan_id=?",
        );
        for (let i = 0; i < state.plans.length; i++) {
          const plan = state.plans[i];
          if (!samePlan(plan, previous.plans[i]))
            update.run(JSON.stringify(plan), id, plan.id);
        }
      } else {
        db.prepare("DELETE FROM run_plan_states WHERE run_id=?").run(id);
        const insert = db.prepare(
          "INSERT INTO run_plan_states(run_id,body) VALUES(?,?)",
        );
        for (const plan of state.plans) insert.run(id, JSON.stringify(plan));
      }
      continue;
    }
    const offset = previous?.[group].length ?? 0;
    if (group === "logs") {
      const insert = db.prepare(
        "INSERT INTO processing_logs(run_id,body,student_id,batch_number,school_id) VALUES(?,?,?,?,?)",
      );
      for (const row of state.logs.slice(offset))
        insert.run(id, JSON.stringify(row), row.student, row.batch, row.school);
      continue;
    }
    const stmt = db.prepare(
      "INSERT INTO " + tables[group] + "(run_id,body) VALUES(?,?)",
    );
    for (const row of state[group].slice(offset))
      stmt.run(id, JSON.stringify(row));
  }
  const next = state.summaries.length + 1;
  const status =
    next === 5 ? "completed" : next === 1 ? "ready" : "in_progress";
  db.prepare(
    "UPDATE simulation_runs SET status=?,current_batch=?,summaries=?,completed_at=CASE WHEN ?=5 THEN CURRENT_TIMESTAMP END WHERE id=?",
  ).run(status, next, JSON.stringify(state.summaries), next, id);
}
/** 保存只读输入与初始余额，返回新的运行编号。 */
export function create(
  db: DB,
  d: Data,
  name: string,
  parent: number | null = null,
  label: string | null = null,
) {
  return db.transaction(() => {
    const id = Number(
      db
        .prepare(
          "INSERT INTO simulation_runs(name,status,current_batch,input_snapshot_json,comparison_group_id,comparison_label) VALUES(?,'ready',1,?,?,?)",
        )
        .run(name, JSON.stringify(d), parent, label).lastInsertRowid,
    );
    write(db, id, initial(d));
    return id;
  })();
}
/** 读取运行元数据和冻结的输入，不读取流水。 */
export function snapshot(db: DB, id: number) {
  const row = db
    .prepare(
      "SELECT " +
        columns +
        ",input_snapshot_json input,summaries FROM simulation_runs WHERE id=?",
    )
    .get(id) as Meta & { input: string; summaries: string };
  if (!row) throw new Problem("运行不存在", 404);
  const { input, summaries, ...meta } = row;
  return {
    ...meta,
    data: JSON.parse(input) as Data,
    summaries: JSON.parse(summaries) as State["summaries"],
  };
}
/** 加载历史快照与有序明细，按需跳过处理日志。 */
export function read(
  db: DB,
  id: number,
  options: { includeLogs?: boolean } = {},
) {
  // 后台线程可能在多个查询之间提交下一批，读取时固定同一份快照。
  return db.transaction(() => {
    const run = snapshot(db, id);
    const state: State = {
      plans: [],
      records: [],
      logs: [],
      carries: [],
      summaries: run.summaries,
    };
    for (const group of Object.keys(tables) as (keyof typeof tables)[]) {
      if (group === "logs" && options.includeLogs === false) continue;
      state[group] = db
        .prepare(
          "SELECT body FROM " +
            tables[group] +
            " WHERE run_id=? ORDER BY rowid",
        )
        .pluck()
        .all(id)
        .map((body) => JSON.parse(body as string));
    }
    return { ...run, ...state };
  })();
}
