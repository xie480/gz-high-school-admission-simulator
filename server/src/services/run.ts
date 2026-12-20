import { Problem, parse } from "../../../shared/model";
import { advance, statistics } from "../domain/admission/engine";
import {
  create,
  dataset,
  lastLogSequence,
  progress,
  read,
  snapshot,
  write,
  type DB,
} from "../repositories/store";
import { z } from "zod";
import { isDemo, resultRows, summaries } from "./views";
import { large } from "../db/seed";

/** 大规模演示直接保存独立快照，避免覆盖正在编辑的基础资料。 */
export function startCity(db: DB) {
  return create(db, parse(large("city")), "15 万人模拟 · 500 所初中");
}
/** 新建运行前重新检查基础资料，空库不允许推进。 */
export function start(db: DB, name: string) {
  const d = dataset(db);
  if (!d || !d.students.length || !d.plans.length)
    throw new Problem("请先载入考生和计划");
  return create(db, parse(d), name);
}
/** 每批在独立事务内读取进度、投档及结转，完成后拒绝再次执行。 */
export function execute(
  db: DB,
  id: number,
  all: boolean,
  expectedBatch?: number,
  onBatch?: (batch: number) => void,
) {
  let next: number;
  let cached: ReturnType<typeof read> | undefined;
  do {
    const step = db.transaction(() => {
      const r = cached ?? read(db, id, { includeLogs: false });
      if (cached) {
        const current = progress(db, id);
        if (
          current.currentBatch !== r.currentBatch ||
          current.status !== r.status
        )
          throw new Problem("运行进度已改变，请刷新后再操作", 409);
      }
      if (r.status === "completed") throw new Problem("该运行已完成", 409);
      if (expectedBatch !== undefined && r.currentBatch !== expectedBatch)
        throw new Problem("运行进度已改变，请刷新后再操作", 409);
      const state = advance(
        r.data,
        {
          plans: r.plans,
          records: r.records,
          logs: r.logs,
          carries: r.carries,
          summaries: r.summaries,
        },
        r.currentBatch,
        lastLogSequence(db, id),
      );
      write(db, id, state, r);
      const following = r.currentBatch + 1;
      return {
        following,
        cached:
          all && following <= 4
            ? {
                ...r,
                ...state,
                logs: [],
                currentBatch: following,
                status: "in_progress" as const,
              }
            : undefined,
      };
    })();
    next = step.following;
    cached = step.cached;
    expectedBatch = next;
    onBatch?.(next - 1);
  } while (all && next <= 4);
  return id;
}
const change = z.strictObject({
  student: z.string(),
  batch: z.number().int().min(1).max(4),
  choices: z.array(z.string()).min(1),
});
/** 从完成快照派生新运行，唯一可改字段为指定批次的志愿序列。 */
export function compare(
  db: DB,
  id: number,
  body: unknown,
  onBatch?: (batch: number) => void,
) {
  return db.transaction(() => {
    const r = snapshot(db, id);
    if (r.status !== "completed") throw new Problem("请先完成四批投档", 409);
    const result = change.safeParse(body);
    if (!result.success) throw new Problem("仅允许提交考生、批次和志愿列表");
    const { student, batch, choices } = result.data;
    const pref = r.data.preferences.find(
      (p) => p.student === student && p.batch === batch,
    );
    if (!pref) throw new Problem("原快照无该志愿");
    if (pref.choices.join("/") === choices.join("/"))
      throw new Problem("请先调整志愿");
    pref.choices = choices;
    const label = student + " · 第" + batch + "批";
    return execute(
      db,
      create(db, parse(r.data), "调整后 · " + label, id, label),
      true,
      undefined,
      onBatch,
    );
  })();
}
/** 汇总所有考生去向及分数分布，未完成时标注待投档状态。 */
export function detail(db: DB, id: number) {
  const r = read(db, id);
  return {
    ...r,
    demo: isDemo(r),
    ...summaries(r),
    results: Array.from(resultRows(r)),
    statistics: statistics(r),
  };
}
export type Run = ReturnType<typeof detail>;
