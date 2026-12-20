import { Problem, titles } from "../../../shared/model";
import { statistics, tier } from "../domain/admission/engine";
import { small } from "../db/seed";
import { read, type DB } from "../repositories/store";

type RunState = ReturnType<typeof read>;
type Student = RunState["data"]["students"][number];
type Log = RunState["logs"][number];
export function isDemo(run: RunState) {
  return (
    run.data.students.length === small.students.length &&
    JSON.stringify(run.data) === JSON.stringify(small)
  );
}
export type LogView = Log & { rank: number | null; line: number | null };
export type PlanStatistic = ReturnType<typeof statistics>[number];
export type Page = { offset: number; limit: number };
export type ResultFilter = {
  search?: string;
  batch?: string;
  school?: string;
  middle?: string;
  plan?: string;
};
export type PlanFilter = {
  school?: string;
  middle?: string;
  plan?: string;
  batch?: number;
  balance?: "open" | "empty";
};

// 只复用每个库最近一次只读快照。批次推进、更换运行或重置后必须重新读取。
type View = {
  run: RunState;
  result: ReturnType<typeof resultFactory>;
  plans?: PlanStatistic[];
};
const latest = new WeakMap<DB, View>();
export function clearView(db: DB) {
  latest.delete(db);
}
function view(db: DB, id: number) {
  const cached = latest.get(db);
  if (
    cached?.run.id === id &&
    db
      .prepare("SELECT 1 FROM simulation_runs WHERE id=? AND current_batch=?")
      .get(id, cached.run.currentBatch)
  )
    return cached;
  latest.delete(db);
  const run = read(db, id, { includeLogs: false });
  const next: View = { run, result: resultFactory(run) };
  latest.set(db, next);
  return next;
}

/** 用快照内的资料生成展示字段，供完整详情、分页和导出共用。 */
function resultFactory(run: RunState) {
  const records = new Map(run.records.map((a) => [a.student, a]));
  const schools = new Map(run.data.schools.map((s) => [s.id, s.name]));
  const middles = new Map(run.data.middles.map((m) => [m.id, m.name]));
  return (student: Student) => {
    const admission = records.get(student.id);
    return {
      ...student,
      level: tier(student.score, run.data.rules),
      admission,
      middleName: middles.get(student.middle)!,
      destination: admission
        ? schools.get(admission.school)!
        : run.status === "completed"
          ? "未录取"
          : "待录取",
    };
  };
}
export type ResultRow = ReturnType<ReturnType<typeof resultFactory>>;
export function* resultRows(run: RunState) {
  const make = resultFactory(run);
  for (const student of run.data.students) yield make(student);
}

/** 汇总不读取处理日志，分布直接由冻结的考生成绩计算。 */
export function summaries(run: RunState) {
  const distribution = new Map<number, number>();
  for (const student of run.data.students) {
    const level = tier(student.score, run.data.rules) ?? 0;
    distribution.set(level, (distribution.get(level) ?? 0) + 1);
  }
  const total = run.plans.reduce((n, p) => n + p.quota, 0);
  const count = run.records.length;
  const summary = {
    total,
    count,
    pending: run.data.students.length - count,
    rate: total ? count / total : null,
    distribution: [...distribution].sort(([a], [b]) => a - b),
  };
  const batchStats = run.summaries.map((s) => {
    const quota = run.plans.reduce(
      (n, p) => n + (p.batch === s.batch ? p.quota + p.incoming : 0),
      0,
    );
    return { ...s, quota, rate: quota ? s.count / quota : null };
  });
  return { summary, batchStats };
}

/** 校内结转不增加全校计划，完成率始终以各计划初始名额之和为分母。 */
function schoolStatistics(run: RunState) {
  const schools = new Map(
    run.data.schools.map(({ id, name }) => [
      id,
      {
        id,
        name,
        quota: 0,
        count: 0,
        remaining: 0,
        minimum: null as number | null,
      },
    ]),
  );
  for (const p of run.plans) {
    const school = schools.get(p.school)!;
    school.quota += p.quota;
    school.count += p.count;
    school.remaining += p.remaining;
  }
  for (const record of run.records) {
    const school = schools.get(record.school)!;
    school.minimum = Math.min(school.minimum ?? Infinity, record.score);
  }
  return Array.from(schools.values(), (s) => ({
    ...s,
    rate: s.quota ? s.count / s.quota : null,
  }));
}

/** 页面总览省略考生、志愿、录取明细和处理日志。 */
export function overview(db: DB, id: number) {
  const { run } = view(db, id);
  const available: Record<number, string[]> = {};
  const seen = new Set<string>();
  for (const p of run.plans) {
    const key = p.batch + "/" + p.school;
    if (!seen.has(key)) {
      (available[p.batch] ??= []).push(p.school);
      seen.add(key);
    }
  }
  return {
    id: run.id,
    name: run.name,
    status: run.status,
    currentBatch: run.currentBatch,
    createdAt: run.createdAt,
    completedAt: run.completedAt,
    parent: run.parent,
    label: run.label,
    data: {
      rules: run.data.rules,
      schools: run.data.schools,
      middles: run.data.middles,
    },
    available,
    schoolStats: schoolStatistics(run),
    carries: run.carries,
    summaries: run.summaries,
    demo: isDemo(run),
    firstPreference: run.data.preferences[0] && {
      student: run.data.preferences[0].student,
      batch: run.data.preferences[0].batch,
    },
    ...summaries(run),
  };
}
export type RunOverview = ReturnType<typeof overview>;

export function planStatistics(db: DB, id: number) {
  const { run } = view(db, id);
  const { summary, batchStats } = summaries(run);
  return {
    statistics: statistics(run),
    summaries: batchStats,
    summary,
    schoolStats: schoolStatistics(run),
  };
}
export function planPage(
  db: DB,
  id: number,
  page: Page,
  filter: PlanFilter = {},
) {
  const cached = view(db, id);
  const plans = (cached.plans ??= statistics(cached.run));
  const rows = plans.filter(
    (p) =>
      (!filter.school || p.school === filter.school) &&
      (!filter.middle || p.middle === filter.middle) &&
      (!filter.plan || p.id === filter.plan) &&
      (!filter.batch || p.batch === filter.batch) &&
      (!filter.balance ||
        (filter.balance === "open" ? p.remaining > 0 : p.remaining === 0)),
  );
  return {
    items: rows.slice(page.offset, page.offset + page.limit),
    total: rows.length,
    ...page,
  };
}

/** 按冻结顺序过滤并分页，响应只包含当前页。 */
export function resultPage(
  db: DB,
  id: number,
  filter: ResultFilter,
  page: Page,
) {
  const { run, result } = view(db, id);
  const search = filter.search?.toLowerCase();
  const students = run.data.students;
  if (
    !search &&
    !filter.batch &&
    !filter.school &&
    !filter.middle &&
    !filter.plan
  )
    return {
      items: students.slice(page.offset, page.offset + page.limit).map(result),
      total: students.length,
      ...page,
    };
  const items: ResultRow[] = [];
  let total = 0;
  for (const row of students) {
    if (search && !(row.id + row.name).toLowerCase().includes(search)) continue;
    if (filter.middle && row.middle !== filter.middle) continue;
    const item = result(row);
    const a = item.admission;
    if (
      filter.batch &&
      (filter.batch === "未录取" ? !!a : String(a?.batch) !== filter.batch)
    )
      continue;
    if (filter.school && a?.school !== filter.school) continue;
    if (filter.plan && a?.plan !== filter.plan) continue;
    if (total >= page.offset && items.length < page.limit) items.push(item);
    total++;
  }
  return { items, total, ...page };
}

/** 读取单个考生及其志愿，供原因查询和志愿对照使用。 */
export function studentView(db: DB, id: number, studentId: string) {
  const { run, result } = view(db, id);
  const student = run.data.students.find((s) => s.id === studentId);
  if (!student) throw new Problem("考生不存在", 404);
  return {
    result: result(student),
    preferences: run.data.preferences.filter((p) => p.student === studentId),
  };
}
export type StudentView = ReturnType<typeof studentView>;

/** 使用日志索引读取当前页，考核排名仅在需要时查阅快照。 */
export function logPage(
  db: DB,
  id: number,
  filter: { student?: string; batch?: number; schools?: string[] },
  page: Page,
) {
  return db.transaction(() => {
    if (!db.prepare("SELECT 1 FROM simulation_runs WHERE id=?").get(id))
      throw new Problem("运行不存在", 404);
    const conditions = ["run_id=?"];
    const params: (number | string)[] = [id];
    if (filter.student) {
      conditions.push("student_id=?");
      params.push(filter.student);
    }
    if (filter.batch) {
      conditions.push("batch_number=?");
      params.push(filter.batch);
    }
    if (filter.schools?.length) {
      conditions.push(
        "school_id IN (" + filter.schools.map(() => "?").join(",") + ")",
      );
      params.push(...filter.schools);
    }
    const where = conditions.join(" AND ");
    const total = (
      db
        .prepare("SELECT COUNT(*) n FROM processing_logs WHERE " + where)
        .get(...params) as { n: number }
    ).n;
    const rows = db
      .prepare(
        "SELECT body FROM processing_logs WHERE " +
          where +
          " ORDER BY sequence LIMIT ? OFFSET ?",
      )
      .pluck()
      .all(...params, page.limit, page.offset)
      .map((body) => JSON.parse(body as string) as Log);
    const ranks = new Map<string, number>();
    if (rows.some((l) => l.batch === 1)) {
      for (const q of view(db, id).run.data.qualifications)
        ranks.set(q.school + "/" + q.student, q.rank);
    }
    const getLine = db.prepare(
      "SELECT json_extract(body,'$.line') line FROM run_plan_states WHERE run_id=? AND plan_id=?",
    );
    const lines = new Map<string, number | null>();
    const items: LogView[] = rows.map((l) => {
      if (l.plan && !lines.has(l.plan))
        lines.set(
          l.plan,
          (getLine.get(id, l.plan) as { line: number | null } | undefined)
            ?.line ?? null,
        );
      return {
        ...l,
        rank:
          l.batch === 1
            ? (ranks.get(l.school + "/" + l.student) ?? null)
            : null,
        line: l.plan ? (lines.get(l.plan) ?? null) : null,
      };
    });
    return { items, total, ...page };
  })();
}

const csvHead = [
  "考号",
  "姓名",
  "初中",
  "总分",
  "同分序号",
  "去向",
  "批次",
  "类别",
  "计划",
  "志愿序号",
  "说明",
];
function csvLine(row: unknown[]) {
  return row
    .map(
      (v) =>
        '"' +
        String(v ?? "")
          .replace(/^([\s\u0000]*[=+@-]|[\t\r\n])/, "'$&")
          .replaceAll('"', '""') +
        '"',
    )
    .join(",");
}
/** 先顺序汇总日志，再分块输出，避免逐人扫描全部日志。 */
export function* csvChunks(
  db: DB,
  run: RunState,
  throughSequence = Number.MAX_SAFE_INTEGER,
) {
  const reasons = new Map<string, string>();
  const rows = db
    .prepare(
      "SELECT body FROM processing_logs WHERE run_id=? AND sequence<=? ORDER BY sequence",
    )
    .pluck()
    .iterate(run.id, throughSequence);
  for (const body of rows) {
    const log = JSON.parse(body as string) as Log;
    const part = log.school + " " + log.reason;
    const previous = reasons.get(log.student);
    reasons.set(log.student, previous ? previous + "；" + part : part);
  }
  let chunk = "\uFEFF" + csvLine(csvHead);
  let count = 0;
  for (const student of resultRows(run)) {
    const a = student.admission;
    chunk +=
      "\r\n" +
      csvLine([
        student.id,
        student.name,
        student.middleName,
        student.score,
        student.tie,
        student.destination,
        a?.batch,
        a && titles[a.batch],
        a?.plan,
        a?.choice,
        reasons.get(student.id) || "无已处理志愿",
      ]);
    if (++count === 1000) {
      yield chunk;
      chunk = "";
      count = 0;
    }
  }
  if (chunk) yield chunk;
}
