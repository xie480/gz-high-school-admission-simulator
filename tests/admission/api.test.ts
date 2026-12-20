import { test, expect } from "vitest";
import { once } from "node:events";
import { app } from "../../server/src/routes/app";
import { open, save, read } from "../../server/src/repositories/store";
import { small, large } from "../../server/src/db/seed";
import { execute, start, detail } from "../../server/src/services/run";

test("实际 HTTP 请求、事务回滚、冻结输入、对照与重置", async () => {
  const db = open(":memory:");
  const server = app(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error("测试端口不可用");
  /** 调用临时 HTTP 服务，断言状态并返回响应。 */
  async function call(path: string, body?: unknown, status = 200) {
    const res = await fetch(
      "http://127.0.0.1:" +
        (addr as import("node:net").AddressInfo).port +
        "/api/" +
        path,
      {
        method: body ? "POST" : "GET",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    expect(res.status).toBe(status);
    return res;
  }
  try {
    await call("demo/seed", {});
    await call("demo/seed", {}, 409);
    await call("demo/city", {}, 400);
    await call("dataset/import", { ...small, schools: [] }, 400);
    expect(await (await call("dataset")).json()).toEqual(small);
    await call("simulations", {}, 201);
    await call("simulations", {}, 201);
    await call("simulations/1/next-batch", { expectedBatch: 1 });
    await call("simulations/1/next-batch", { expectedBatch: 1 }, 409);
    await call("simulations/1/run-all", { expectedBatch: 1 }, 409);
    await call("simulations/1/next-batch", { expectedBatch: 0 }, 400);
    expect(read(db, 1).currentBatch).toBe(2);
    const changed = structuredClone(small);
    changed.students[0].name = "变更";
    await call("dataset/import", changed);
    for (const id of [1, 2]) await call("simulations/" + id + "/run-all", {});
    await call("simulations/1/run-all", {}, 409);
    expect(read(db, 1).records).toEqual(read(db, 2).records);
    expect(read(db, 1).carries).toHaveLength(2);
    expect(read(db, 1).data).toEqual(small);
    expect(detail(db, 1).demo).toBe(true);
    const stats = await (await call("simulations/1/statistics")).json();
    expect(stats.summaries.map((s: { count: number }) => s.count)).toEqual([
      0, 3, 6, 5,
    ]);
    expect(stats.summary).toMatchObject({ total: 14, count: 14, pending: 2 });
    expect(
      await (
        await call("simulations/1/results?school=B&batch=2&middle=X&plan=B2X")
      ).json(),
    ).toHaveLength(2);
    await call(
      "simulations/1/compare",
      { student: "S02", batch: 3, choices: ["A", "B"], score: 800 },
      400,
    );
    await call(
      "simulations/1/compare",
      { student: "S02", batch: 3, choices: ["A", "B"] },
      201,
    );
    const copy = structuredClone(small);
    copy.preferences
      .find((p) => p.student === "S02" && p.batch === 3)!
      .choices.reverse();
    expect(read(db, 3).data).toEqual(copy);
    expect(detail(db, 3).results[1].destination).toBe("晴川高中");
    await call(
      "simulations/1/compare",
      { student: "S01", batch: 3, choices: ["A"] },
      201,
    );
    expect(detail(db, 4).results[0].admission?.batch).toBe(3);
    expect(
      (await (await call("simulations/1/export.csv")).text()).split("\r\n"),
    ).toHaveLength(17);
    await call("demo/reset", {}, 400);
    await call("demo/reset", { confirm: true });
    await call("simulations/1", undefined, 404);
  } finally {
    server.close();
    db.close();
  }
});
test("千人样例可复现，每计划守恒且总人数一致", () => {
  const db = open(":memory:");
  save(db, large());
  const id = execute(db, start(db, "千人"), true);
  const r = detail(db, id);
  expect(r.data).toEqual(large());
  expect(r.summary.count + r.summary.pending).toBe(1000);
  expect(r.statistics.reduce((n, p) => n + p.count, 0)).toBe(r.records.length);
  for (const p of r.statistics)
    expect(p.count + p.remaining + p.outgoing).toBe(p.quota + p.incoming);
  db.close();
});
