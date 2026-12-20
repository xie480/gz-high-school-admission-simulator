import { once } from "node:events";
import { test, expect } from "vitest";
import Database from "better-sqlite3";
import { titles } from "../../shared/model";
import { small } from "../../server/src/db/seed";
import {
  advance,
  initial,
  simulate,
  statistics,
} from "../../server/src/domain/admission/engine";
import {
  open,
  prepareLogIndexes,
  read,
  save,
} from "../../server/src/repositories/store";
import { app } from "../../server/src/routes/app";
import { detail, execute, start } from "../../server/src/services/run";
import {
  overview,
  planPage,
  resultPage,
  csvChunks,
} from "../../server/src/services/views";

test("各批读取最新余额，学校汇总不重复统计结转，重置后旧快照失效", () => {
  const db = open(":memory:");
  try {
    save(db, small);
    const id = start(db, "余额");
    const page = { offset: 0, limit: 25 };
    const b3 = () => planPage(db, id, page, { plan: "B3" }).items[0].remaining;
    expect(b3()).toBe(3);
    for (const [batch, balance] of [
      [1, 4],
      [2, 5],
      [3, 0],
      [4, 0],
    ]) {
      execute(db, id, false, batch);
      expect(b3()).toBe(balance);
      const v = overview(db, id);
      for (const school of v.schoolStats) {
        expect(school.quota).toBe(
          small.schools.find((s) => s.id === school.id)!.total,
        );
        expect(school.count + school.remaining).toBe(school.quota);
      }
      expect(v.schoolStats.reduce((n, s) => n + s.count, 0)).toBe(
        v.summary.count,
      );
      expect(resultPage(db, id, { batch: "未录取" }, page).total).toBe(
        v.summary.pending,
      );
      if (batch === 1) {
        expect(() => execute(db, id, false, 1)).toThrow(/进度已改变/);
        expect(b3()).toBe(4);
      }
    }
    expect(
      overview(db, id).schoolStats.find((s) => s.id === "B"),
    ).toMatchObject({
      quota: 7,
      count: 7,
      remaining: 0,
      minimum: 720,
      rate: 1,
    });
    const other = start(db, "独立快照");
    expect(overview(db, other).schoolStats[0]).toMatchObject({
      minimum: null,
      count: 0,
    });
    expect(b3()).toBe(0);
    save(db, small, true);
    expect(b3).toThrow(/运行不存在/);
  } finally {
    db.close();
  }
});
test("导入拒绝非法分数，CSV 对前导空白后的公式字符转义", () => {
  const db = open(":memory:");
  try {
    const d = structuredClone(small);
    d.students[0].score = -1;
    expect(() => save(db, d)).toThrow(/格式错误/);
    save(db, small);
    const r = read(db, start(db, "导出"));
    r.data.students[0].name = "  =1+1";
    expect([...csvChunks(db, r)].join("")).toContain('"\'  =1+1"');
  } finally {
    db.close();
  }
});

test("分批续写日志与内存推演一致，旧状态保持不变", () => {
  const before = initial(small);
  const first = advance(small, before, 1);
  expect(before).toEqual(initial(small));
  expect(first.plans).not.toBe(before.plans);
  const db = open(":memory:");
  try {
    save(db, small);
    const id = start(db, "续写");
    for (let i = 0; i < 4; i++) execute(db, id, false);
    const stored = read(db, id);
    const expected = simulate(small);
    expect(stored.logs).toEqual(expected.logs);
    expect(stored.records).toEqual(expected.records);
    expect(stored.plans).toEqual(expected.plans);
    expect(stored.carries).toEqual(expected.carries);
    expect(statistics(stored)).toEqual(
      stored.plans.map((p) => {
        const rows = stored.records.filter((r) => r.plan === p.id);
        const effective = p.quota + p.incoming;
        return {
          ...p,
          rate: effective ? p.count / effective : null,
          minimum: rows.length ? Math.min(...rows.map((r) => r.score)) : null,
          last: rows.at(-1) ?? null,
        };
      }),
    );
  } finally {
    db.close();
  }
});

test("分页、筛选、单人原因和 CSV 与完整快照一致", async () => {
  const db = open(":memory:");
  save(db, small);
  const id = start(db, "分页");
  execute(db, id, true);
  const full = detail(db, id);
  const server = app(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("端口不可用");
  const base = "http://127.0.0.1:" + address.port + "/api/simulations/" + id;
  try {
    const get = async (path: string) => {
      const response = await fetch(base + path);
      expect(response.status).toBe(200);
      return response.json();
    };
    const overview = await get("/overview");
    expect(overview.data).not.toHaveProperty("students");
    expect(overview).not.toHaveProperty("logs");
    expect(overview.summary).toEqual(full.summary);
    expect(overview).not.toHaveProperty("statistics");
    expect((await get("/plans/page?limit=100")).items).toEqual(full.statistics);
    const plans = await get(
      "/plans/page?school=B&batch=2&middle=X&plan=B2X&balance=empty",
    );
    expect(plans.total).toBe(1);
    expect(plans.items[0]).toMatchObject({ id: "B2X", remaining: 0 });
    expect((await get("/plans/page?balance=open")).total).toBe(0);
    expect(
      (await get("/plans/page?school=B&limit=1&offset=1")).items[0].id,
    ).toBe("B2X");
    expect((await get("/plans/page?school=B&middle=Y&batch=4")).total).toBe(0);
    const p1 = await get("/results/page?limit=10");
    const p2 = await get("/results/page?limit=10&offset=10");
    expect([...p1.items, ...p2.items]).toEqual(full.results);
    expect(
      (
        await get(
          "/results/page?search=S02&batch=" + encodeURIComponent("未录取"),
        )
      ).items[0].id,
    ).toBe("S02");
    expect(
      (await get("/results/page?school=B&batch=2&middle=X&plan=B2X")).total,
    ).toBe(2);
    const student = await get("/students/S07");
    expect(student.result).toEqual(full.results.find((s) => s.id === "S07"));
    expect(student.preferences).toEqual(
      full.data.preferences.filter((p) => p.student === "S07"),
    );
    const logs = await get("/logs/page?student=S07&limit=100");
    expect(
      logs.items.map(
        ({ rank: _rank, line: _line, ...l }: { rank: number; line: number }) =>
          l,
      ),
    ).toEqual(full.logs.filter((l) => l.student === "S07"));
    expect(logs.items.find((l: { batch: number }) => l.batch === 1).rank).toBe(
      1,
    );
    const competition = await get("/logs/page?batch=3&schools=A,B&limit=100");
    expect(competition.total).toBe(
      full.logs.filter((l) => l.batch === 3 && ["A", "B"].includes(l.school))
        .length,
    );
    for (const path of [
      "/results/page?limit=101",
      "/logs/page?batch=9",
      "/results/page?offset=-1",
      "/plans/page?batch=0",
      "/plans/page?balance=unknown",
      "/plans/page?school=A&school=B",
      "/logs/page?batch=0",
    ]) {
      expect((await fetch(base + path)).status).toBe(400);
    }
    expect((await fetch(base + "/students/unknown")).status).toBe(404);
    const expectedCsv =
      "\uFEFF" +
      [
        [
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
        ],
        ...full.results.map((s) => [
          s.id,
          s.name,
          s.middleName,
          s.score,
          s.tie,
          s.destination,
          s.admission?.batch,
          s.admission && titles[s.admission.batch],
          s.admission?.plan,
          s.admission?.choice,
          full.logs
            .filter((l) => l.student === s.id)
            .map((l) => l.school + " " + l.reason)
            .join("；") || "无已处理志愿",
        ]),
      ]
        .map((row) =>
          row
            .map(
              (v) =>
                '"' +
                String(v ?? "")
                  .replace(/^[=+@-]/, "'$&")
                  .replaceAll('"', '""') +
                '"',
            )
            .join(","),
        )
        .join("\r\n");
    const csv = await (await fetch(base + "/export.csv")).arrayBuffer();
    expect(Buffer.from(csv).toString("utf8")).toBe(expectedCsv);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});

test("超过旧请求上限的资料可通过摘要导入", async () => {
  const db = open(":memory:");
  const data = structuredClone(small);
  data.students[0].name = "测".repeat(3_500_000);
  const server = app(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("端口不可用");
  try {
    const response = await fetch(
      "http://127.0.0.1:" + address.port + "/api/dataset/import?summary=1",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
      },
    );
    expect(response.status).toBe(200);
    const summary = await response.json();
    expect(summary.students).toBe(16);
    expect(summary).not.toHaveProperty("name");
    expect(summary).not.toHaveProperty("students.0");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});

test("旧日志库补齐索引字段后保留流水，可重复初始化", () => {
  const db = new Database(":memory:");
  try {
    db.exec(
      "CREATE TABLE processing_logs(run_id INTEGER, body TEXT, sequence INTEGER AS (body ->> '$.sequence'))",
    );
    db.prepare("INSERT INTO processing_logs(run_id,body) VALUES(?,?)").run(
      1,
      JSON.stringify({ student: "S01", batch: 2, school: "A", sequence: 1 }),
    );
    prepareLogIndexes(db);
    prepareLogIndexes(db);
    expect(
      db
        .prepare(
          "SELECT student_id,batch_number,school_id,sequence FROM processing_logs",
        )
        .get(),
    ).toEqual({
      student_id: "S01",
      batch_number: 2,
      school_id: "A",
      sequence: 1,
    });
    const plan = db
      .prepare(
        "EXPLAIN QUERY PLAN SELECT body FROM processing_logs WHERE run_id=? AND student_id=? ORDER BY sequence",
      )
      .all(1, "S01") as { detail: string }[];
    expect(
      plan.some((row) => row.detail.includes("processing_logs_by_student")),
    ).toBe(true);
  } finally {
    db.close();
  }
});
