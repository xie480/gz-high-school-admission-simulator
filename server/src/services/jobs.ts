import { resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { Problem } from "../../../shared/model";
import { progress, type DB } from "../repositories/store";

export type JobAction = "next-batch" | "run-all" | "compare";
export type Job = {
  id: number;
  sourceId: number;
  action: JobAction;
  state: "running" | "completed" | "failed";
  completedBatch: number;
  resultId: number | null;
  error?: string;
};
export type JobRequest =
  | { action: "next-batch" | "run-all"; expectedBatch: number }
  | { action: "compare"; change: unknown };
export type WorkerMessage =
  | { type: "batch"; batch: number }
  | { type: "completed"; resultId: number }
  | { type: "failed"; error: string };

type Queue = { active?: Job; jobs: Map<number, Job> };
const queues = new WeakMap<DB, Queue>();
// 服务重启后旧页面的任务编号不会与新任务重复。
let sequence = Date.now();
function queue(db: DB): Queue {
  let value = queues.get(db);
  if (!value) {
    value = { jobs: new Map() };
    queues.set(db, value);
  }
  return value;
}
export function activeJob(db: DB) {
  const job = queues.get(db)?.active;
  return job?.state === "running" ? job : null;
}
export function assertIdle(db: DB) {
  if (queues.get(db)?.active)
    throw new Problem("后台投档正在运行，请完成后再修改数据", 409);
}
export function getJob(db: DB, id: number) {
  const job = queues.get(db)?.jobs.get(id);
  if (!job) throw new Problem("后台任务不存在", 404);
  return job;
}
/** 每个数据库同时只执行一个后台写入任务。 */
export function startJob(db: DB, sourceId: number, input: unknown): Job {
  assertIdle(db);
  if (db.memory || !db.name)
    throw new Problem("后台投档需要文件形式的 SQLite 数据库");
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Problem("后台任务参数不合法");
  const body = input as Record<string, unknown>;
  const action = body.action;
  if (action !== "next-batch" && action !== "run-all" && action !== "compare")
    throw new Problem("后台任务类型不合法");
  const current = progress(db, sourceId);
  let request: JobRequest;
  if (action === "compare") {
    if (current.status !== "completed")
      throw new Problem("请先完成四批投档", 409);
    if (!body.change || typeof body.change !== "object")
      throw new Problem("请提交调整后的志愿");
    request = { action, change: body.change };
  } else {
    const expectedBatch = body.expectedBatch;
    if (
      !Number.isInteger(expectedBatch) ||
      Number(expectedBatch) < 1 ||
      Number(expectedBatch) > 4
    )
      throw new Problem("预期批次不合法");
    if (current.status === "completed") throw new Problem("该运行已完成", 409);
    if (current.currentBatch !== expectedBatch)
      throw new Problem("运行进度已改变，请刷新后再操作", 409);
    request = { action, expectedBatch: Number(expectedBatch) };
  }
  const job: Job = {
    id: ++sequence,
    sourceId,
    action,
    state: "running",
    completedBatch: action === "compare" ? 0 : current.currentBatch - 1,
    resultId: null,
  };
  const worker = new Worker(new URL("./job-worker.mjs", import.meta.url), {
    execArgv: [],
    workerData: { path: resolve(db.name), sourceId, request },
  });
  const q = queue(db);
  q.active = job;
  q.jobs.set(job.id, job);
  while (q.jobs.size > 20) q.jobs.delete(q.jobs.keys().next().value!);
  const fail = (message: string) => {
    if (job.state !== "running") return;
    job.state = "failed";
    job.error = message;
  };
  worker.on("message", (message: WorkerMessage) => {
    if (message.type === "batch") job.completedBatch = message.batch;
    else if (message.type === "completed") {
      job.state = "completed";
      job.resultId = message.resultId;
      if (q.active === job) q.active = undefined;
    } else if (message.type === "failed") {
      fail(message.error);
      if (q.active === job) q.active = undefined;
    }
  });
  worker.on("error", (error) => fail(error.message));
  worker.on("exit", (code) => {
    if (job.state === "running") fail("后台投档线程提前退出，代码 " + code);
    if (q.active === job) q.active = undefined;
  });
  return job;
}
