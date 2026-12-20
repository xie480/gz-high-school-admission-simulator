import { test, expect } from "vitest";
import { once } from "node:events";
import { mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app } from "../../server/src/routes/app";
import { small } from "../../server/src/db/seed";
import {
  lastLogSequence,
  open,
  read,
  save,
} from "../../server/src/repositories/store";
import { simulate } from "../../server/src/domain/admission/engine";
import { execute, start } from "../../server/src/services/run";
import { csvChunks } from "../../server/src/services/views";
import type { Job } from "../../server/src/services/jobs";

test("后台推进后导出仍对应捕获时的批次", () => {
  const db = open(":memory:");
  try {
    save(db, small);
    const id = start(db, "导出");
    execute(db, id, false, 1);
    const { run, sequence } = db.transaction(() => ({
      run: read(db, id, { includeLogs: false }),
      sequence: lastLogSequence(db, id),
    }))();
    const original = [...csvChunks(db, run, sequence)].join("");
    execute(db, id, true, 2);
    expect([...csvChunks(db, run, sequence)].join("")).toBe(original);
  } finally {
    db.close();
  }
});

test("后台投档可查询进度，支持续跑和志愿对照", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gz-jobs-"));
  const file = join(dir, "jobs.sqlite");
  const db = open(file);
  expect(db.prepare("PRAGMA journal_mode").pluck().get()).toBe("wal");
  save(db, small);
  const id = start(db, "后台测试");
  const server = app(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("端口不可用");
  const base = "http://127.0.0.1:" + address.port + "/api/";
  async function call(path: string, body?: unknown) {
    return fetch(
      base + path,
      body === undefined
        ? {}
        : {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          },
    );
  }
  async function waitJob(job: Job) {
    for (let i = 0; i < 600; i++) {
      const response = await call("jobs/" + job.id);
      const current = (await response.json()) as Job;
      if (current.state !== "running") return current;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw Error("后台任务超时");
  }
  async function launch(request: unknown) {
    const response = await call("simulations/" + id + "/jobs", request);
    expect(response.status).toBe(202);
    return response.json() as Promise<Job>;
  }
  try {
    const first = await launch({ action: "next-batch", expectedBatch: 1 });
    expect(first.state).toBe("running");
    expect((await call("health")).status).toBe(200);
    expect((await call("simulations/" + id + "/overview")).status).toBe(200);
    expect((await call("demo/reset", { confirm: true })).status).toBe(409);
    const firstResult = await waitJob(first);
    expect(firstResult, firstResult.error).toMatchObject({
      state: "completed",
      resultId: id,
      completedBatch: 1,
    });
    const rest = await launch({ action: "run-all", expectedBatch: 2 });
    expect(await waitJob(rest)).toMatchObject({
      state: "completed",
      resultId: id,
      completedBatch: 4,
    });
    const stored = read(db, id);
    const expected = simulate(small);
    for (const key of [
      "plans",
      "records",
      "logs",
      "carries",
      "summaries",
    ] as const)
      expect(stored[key]).toEqual(expected[key]);
    const change = { student: "S02", batch: 3, choices: ["A", "B"] };
    const comparison = await launch({ action: "compare", change });
    const result = await waitJob(comparison);
    expect(result.state).toBe("completed");
    expect(result.resultId).not.toBe(id);
    expect(read(db, result.resultId!).status).toBe("completed");
    const invalid = await launch({
      action: "compare",
      change: { ...change, score: 900 },
    });
    expect(await waitJob(invalid)).toMatchObject({ state: "failed" });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    unlinkSync(file);
    rmdirSync(dir);
  }
}, 30000);

test("后台写入失败回滚当前批次并保留已完成批次", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gz-job-failure-"));
  const file = join(dir, "jobs.sqlite");
  const db = open(file);
  save(db, small);
  const id = start(db, "失败测试");
  db.exec(`
    CREATE TRIGGER fail_job BEFORE INSERT ON processing_logs
      WHEN NEW.batch_number=2 BEGIN SELECT RAISE(ABORT, '日志写入失败'); END;
  `);
  const server = app(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("端口不可用");
  const base = "http://127.0.0.1:" + address.port + "/api/";
  try {
    const response = await fetch(base + "simulations/" + id + "/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "run-all", expectedBatch: 1 }),
    });
    expect(response.status).toBe(202);
    const job = (await response.json()) as Job;
    let result = job;
    for (let i = 0; i < 600 && result.state === "running"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      result = (await (await fetch(base + "jobs/" + job.id)).json()) as Job;
    }
    expect(result, result.error).toMatchObject({
      state: "failed",
      completedBatch: 1,
    });
    expect(result.error).toMatch(/日志写入失败/);
    const stored = read(db, id);
    expect(stored.currentBatch).toBe(2);
    expect(stored.logs.every((log) => log.batch === 1)).toBe(true);
    expect(stored.summaries).toHaveLength(1);
    db.exec("DROP TRIGGER fail_job");
    const retry = await fetch(base + "simulations/" + id + "/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "run-all", expectedBatch: 2 }),
    });
    expect(retry.status).toBe(202);
    const resumed = (await retry.json()) as Job;
    result = resumed;
    for (let i = 0; i < 600 && result.state === "running"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      result = (await (await fetch(base + "jobs/" + resumed.id)).json()) as Job;
    }
    expect(result).toMatchObject({ state: "completed", completedBatch: 4 });
    expect(read(db, id).records).toEqual(simulate(small).records);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    unlinkSync(file);
    rmdirSync(dir);
  }
}, 30000);
