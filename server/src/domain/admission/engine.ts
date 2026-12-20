import { batches, key, type Data } from "../../../../shared/model";
/** 返回从 1 开始的梯度，低于全市线时返回 null。 */
export function tier(score: number, r: Data["rules"]) {
  return score < r.L
    ? null
    : score >= r.G1
      ? 1
      : 1 + Math.ceil((r.G1 - score) / r.delta);
}
type Entry = {
  student: string;
  school: string;
  batch: number;
  choice: number;
  score: number;
  tie: number;
  plan: string;
  order: number;
};
type Log = Omit<Entry, "order" | "plan"> & {
  plan?: string;
  sequence: number;
  tier: number | null;
  reason: string;
  before: number | null;
  after: number | null;
};
type Carry = {
  batch: number;
  school: string;
  target: string;
  amount: number;
  sources: { id: string; amount: number }[];
  sequence: number;
};
export type State = ReturnType<typeof initial>;
/** 复制基础计划，准备独立的运行余额与流水。 */
export function initial(d: Data) {
  return {
    plans: d.plans.map((p) => ({
      ...p,
      remaining: p.quota,
      incoming: 0,
      outgoing: 0,
      count: 0,
    })),
    records: [] as Entry[],
    logs: [] as Log[],
    carries: [] as Carry[],
    summaries: [] as {
      batch: number;
      processed: number;
      count: number;
      pending: number;
      balance: number;
    }[],
  };
}
/** 仅在一二批结束时调用。合并同校子计划，一次增加统招余额。 */
function transfer(state: State, batch: number) {
  const bySchool = new Map<string, typeof state.plans>();
  for (const p of state.plans) {
    if (p.batch !== batch || !p.remaining) continue;
    const group = bySchool.get(p.school) ?? [];
    group.push(p);
    bySchool.set(p.school, group);
  }
  for (const target of state.plans.filter((p) => p.batch === 3)) {
    const sources = [];
    let amount = 0;
    for (const p of bySchool.get(target.school) ?? []) {
      sources.push({ id: p.id, amount: p.remaining });
      amount += p.remaining;
      p.outgoing = p.remaining;
      p.remaining = 0;
    }
    if (!amount) continue;
    target.incoming += amount;
    target.remaining += amount;
    state.carries.push({
      batch,
      school: target.school,
      target: target.id,
      amount,
      sources,
      sequence: state.carries.length + 1,
    });
  }
}
/** 对已校验快照执行一个批次，返回新状态，保留原状态供事务回滚。 */
export function advance(
  d: Data,
  previous: State,
  batch: number,
  logOffset = 0,
) {
  // 只有计划余额会原地修改。已有流水保持只读，各批共享其记录对象。
  const state: State = {
    plans: previous.plans.map((p) => ({ ...p })),
    records: previous.records.slice(),
    logs: previous.logs.slice(),
    carries: previous.carries.slice(),
    summaries: previous.summaries.slice(),
  };
  const students = new Map(d.students.map((s) => [s.id, s]));
  const plans = new Map(
    state.plans.map((p) => [key(p.school, p.batch, p.middle), p]),
  );
  const ranks = new Map(
    d.qualifications
      .filter((q) => q.qualified)
      .map((q) => [q.school + "/" + q.student, q.rank]),
  );
  const admitted = new Map(state.records.map((r) => [r.student, r.batch]));
  const prefs = d.preferences.filter((p) => p.batch === batch);
  const processed = prefs.filter((p) => !admitted.has(p.student)).length;
  const queue = prefs.flatMap((p) => {
    const { score, tie, middle } = students.get(p.student)!;
    return p.choices.map((school, i) => ({
      student: p.student,
      school,
      score,
      tie,
      batch,
      choice: i + 1,
      tier: tier(score, d.rules),
      target: key(school, batch, middle),
      targetOrder: 0,
      rank: ranks.get(school + "/" + p.student),
    }));
  });
  if (batch !== 1) {
    // 先按原有排序规则为目标编号，避免排序时反复比较字符串。
    const targets = [...new Set(queue.map((item) => item.target))].sort(
      (a, b) => a.localeCompare(b),
    );
    const order = new Map<string, number>();
    let rank = 0;
    for (let i = 0; i < targets.length; i++) {
      if (i && targets[i - 1].localeCompare(targets[i]) !== 0) rank++;
      order.set(targets[i], rank);
    }
    for (const item of queue) item.targetOrder = order.get(item.target)!;
  }
  // 先全局排梯度和志愿，再分计划。无资格、低于线的志愿仍记入解释日志。
  queue.sort((a, b) =>
    batch === 1
      ? a.school.localeCompare(b.school) ||
        (a.rank ?? Infinity) - (b.rank ?? Infinity) ||
        a.student.localeCompare(b.student)
      : (a.tier ?? Infinity) - (b.tier ?? Infinity) ||
        a.choice - b.choice ||
        a.targetOrder - b.targetOrder ||
        b.score - a.score ||
        a.tie - b.tie ||
        a.student.localeCompare(b.student),
  );
  for (const {
    target,
    targetOrder: _targetOrder,
    rank,
    tier,
    ...item
  } of queue) {
    const p = plans.get(target);
    const before = p?.remaining ?? null;
    const prior = admitted.get(item.student);
    let reason: string;
    if (prior) reason = prior === batch ? "本批已录取" : "前批已录取";
    else if (!p) reason = "无对应计划";
    else if (batch === 1 && !rank) reason = "资格不符";
    else if (item.score < (p.line ?? d.rules.L)) reason = "未达控制线";
    else if (!p.remaining) reason = "计划已满";
    else {
      reason = "录取";
      p.remaining--;
      p.count++;
      admitted.set(item.student, batch);
      state.records.push({
        ...item,
        plan: p.id,
        order: state.records.length + 1,
      });
    }
    state.logs.push({
      ...item,
      tier,
      reason,
      plan: p?.id,
      sequence: logOffset + state.logs.length + 1,
      before,
      after: p?.remaining ?? null,
    });
  }
  const balance = state.plans
    .filter((p) => p.batch === batch)
    .reduce((n, p) => n + p.remaining, 0);
  state.summaries.push({
    batch,
    processed,
    count: state.records.length - previous.records.length,
    pending: d.students.length - admitted.size,
    balance,
  });
  if (batch <= 2) transfer(state, batch);
  return state;
}
/** 完整推演供规则测试和独立复核。 */
export function simulate(d: Data) {
  return batches.reduce((s, b) => advance(d, s, b), initial(d));
}
/** 按实际录取顺序取末位，独立计算最低分与有效计划完成率。 */
export function statistics(state: State) {
  const byPlan = new Map<string, { minimum: number; last: Entry }>();
  for (const record of state.records) {
    const current = byPlan.get(record.plan);
    if (current) {
      current.minimum = Math.min(current.minimum, record.score);
      current.last = record;
    } else {
      byPlan.set(record.plan, { minimum: record.score, last: record });
    }
  }
  return state.plans.map((p) => {
    const rows = byPlan.get(p.id);
    const effective = p.quota + p.incoming;
    return {
      ...p,
      rate: effective ? p.count / effective : null,
      minimum: rows?.minimum ?? null,
      last: rows?.last ?? null,
    };
  });
}
