import express, { type ErrorRequestHandler } from "express";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import { Problem } from "../../../shared/model";
import { small, large } from "../db/seed";
import {
  dataset,
  datasetSummary,
  describeDataset,
  list,
  lastLogSequence,
  read,
  save,
  type DB,
} from "../repositories/store";
import { compare, detail, execute, start, startCity } from "../services/run";
import { activeJob, assertIdle, getJob, startJob } from "../services/jobs";
import {
  clearView,
  csvChunks,
  logPage,
  overview,
  planPage,
  planStatistics,
  resultPage,
  resultRows,
  studentView,
} from "../services/views";

/** 拒绝重复参数和越界分页，避免无界响应。 */
function text(value: unknown, max = 200): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > max)
    throw new Problem("查询参数不合法");
  return value || undefined;
}
function number(value: unknown, fallback: number, max: number, min = 0) {
  const raw = text(value);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n < min || n > max)
    throw new Problem("分页参数不合法");
  return n;
}
function page(query: Record<string, unknown>) {
  return {
    offset: number(query.offset, 0, 2147483647),
    limit: number(query.limit, 25, 100, 1),
  };
}
function identifier(value: unknown) {
  const id = text(value);
  if (id && !/^[a-zA-Z0-9_-]+$/.test(id)) throw new Problem("编号不合法");
  return id;
}
/** 构造单机 API。整包编辑保证计划和关联资料同时生效。 */
export function app(db: DB) {
  const server = express();
  server.use("/api/dataset/import", express.json({ limit: "64mb" }));
  server.use(express.json({ limit: "10mb" }));
  const api = express.Router();
  server.use("/api", api);
  api.use((req, _res, next) => {
    if (req.method === "POST") {
      assertIdle(db);
      clearView(db);
    }
    next();
  });
  api.get("/health", (_req, res) => res.json({ ok: true }));
  api.get("/jobs/active", (_req, res) => res.json(activeJob(db)));
  api.get("/jobs/:jobId", (req, res) => {
    const id = Number(req.params.jobId);
    if (!Number.isSafeInteger(id) || id < 1)
      throw new Problem("任务编号不合法");
    res.json(getJob(db, id));
  });
  api.get("/dataset", (_req, res) => res.json(dataset(db)));
  api.get("/dataset/summary", (_req, res) => res.json(datasetSummary(db)));
  api.get("/dataset/export", (_req, res) =>
    res.attachment("dataset.json").json(dataset(db)),
  );
  api.post("/dataset/import", (req, res) => {
    const data = save(db, req.body);
    res.json(req.query.summary === "1" ? describeDataset(data) : data);
  });
  api.post("/demo/seed", (_req, res) => {
    if (dataset(db)) throw new Problem("已有基础资料，请使用重置或导入", 409);
    res.json(save(db, small));
  });
  api.post("/demo/reset", (req, res) => {
    if (req.body?.confirm !== true) throw new Problem("重置需要明确确认");
    res.json(save(db, small, true));
  });
  api.get("/demo/large", (_req, res) => res.json(large()));
  api.post("/demo/city", (req, res) => {
    if (req.body?.confirm !== true) throw new Problem("请确认创建 15 万人快照");
    res.status(201).json({ id: startCity(db) });
  });
  api.get("/simulations", (_req, res) => res.json(list(db)));
  api.post("/simulations", (req, res) => {
    const name = req.body?.name ?? "常规投档";
    if (typeof name !== "string" || !name.trim())
      throw new Problem("请填写运行名称");
    res.status(201).json({ id: start(db, name.trim()) });
  });
  const base = "/simulations/:id";
  api.param("id", (req, _res, next, value) => {
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
      throw new Problem("运行编号不合法");
    next();
  });
  api.get(base, (req, res) => res.json(detail(db, +req.params.id)));
  api.post(base + "/jobs", (req, res) =>
    res.status(202).json(startJob(db, +req.params.id, req.body)),
  );
  api.get(base + "/overview", (req, res) =>
    res.json(overview(db, +req.params.id)),
  );
  api.get(base + "/plans/page", (req, res) => {
    const balance = text(req.query.balance);
    if (balance !== undefined && balance !== "open" && balance !== "empty")
      throw new Problem("余额筛选条件不合法");
    res.json(
      planPage(db, +req.params.id, page(req.query), {
        batch: number(req.query.batch, 0, 4, 1) || undefined,
        school: identifier(req.query.school),
        middle: identifier(req.query.middle),
        plan: identifier(req.query.plan),
        balance,
      }),
    );
  });
  api.get(base + "/results/page", (req, res) => {
    const batch = text(req.query.batch);
    if (batch && batch !== "未录取" && !/^[1-4]$/.test(batch))
      throw new Problem("批次不合法");
    res.json(
      resultPage(
        db,
        +req.params.id,
        {
          search: text(req.query.search),
          batch,
          school: identifier(req.query.school),
          middle: identifier(req.query.middle),
          plan: identifier(req.query.plan),
        },
        page(req.query),
      ),
    );
  });
  api.get(base + "/students/:student", (req, res) =>
    res.json(studentView(db, +req.params.id, identifier(req.params.student)!)),
  );
  api.get(base + "/logs/page", (req, res) => {
    const batch = number(req.query.batch, 0, 4, 1);
    const schools = text(req.query.schools, 1200)
      ?.split(",")
      .map((s) => identifier(s)!);
    if (schools && (schools.length > 6 || schools.some((s) => !s)))
      throw new Problem("学校列表不合法");
    res.json(
      logPage(
        db,
        +req.params.id,
        {
          student: identifier(req.query.student),
          batch: batch || undefined,
          schools,
        },
        page(req.query),
      ),
    );
  });
  for (const path of ["next-batch", "run-all"]) {
    api.post(base + "/" + path, (req, res) => {
      const expected = req.body?.expectedBatch;
      if (
        expected !== undefined &&
        (!Number.isInteger(expected) || expected < 1 || expected > 4)
      )
        throw new Problem("预期批次不合法");
      res.json({
        id: execute(db, +req.params.id, path === "run-all", expected),
      });
    });
  }
  api.post(base + "/compare", (req, res) =>
    res.status(201).json({ id: compare(db, +req.params.id, req.body) }),
  );
  api.get(base + "/results", (req, res) => {
    const q = req.query;
    const r = read(db, +req.params.id, { includeLogs: false });
    res.json(
      Array.from(resultRows(r)).filter(
        (s) =>
          (!q.student || s.id === q.student) &&
          (!q.middle || s.middle === q.middle) &&
          (!q.batch || String(s.admission?.batch) === q.batch) &&
          (!q.school || s.admission?.school === q.school) &&
          (!q.plan || s.admission?.plan === q.plan),
      ),
    );
  });
  api.get(base + "/statistics", (req, res) => {
    res.json(planStatistics(db, +req.params.id));
  });
  api.get(base + "/logs", (req, res) => {
    const { logs, carries } = read(db, +req.params.id);
    res.json({ logs, carries });
  });
  api.get(base + "/export.csv", (req, res, next) => {
    const { run, throughSequence } = db.transaction(() => ({
      run: read(db, +req.params.id, { includeLogs: false }),
      throughSequence: lastLogSequence(db, +req.params.id),
    }))();
    const stream = Readable.from(csvChunks(db, run, throughSequence));
    res.attachment("run-" + req.params.id + ".csv");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    stream.on("error", (error) => {
      if (res.headersSent) res.destroy(error);
      else next(error);
    });
    res.on("close", () => stream.destroy());
    stream.pipe(res);
  });
  api.use(() => {
    throw new Problem("接口不存在", 404);
  });
  server.use(express.static(resolve(process.env.DEMO_DIST || "dist")));
  /** 将请求错误转换为中文响应，未知异常保留服务端调用栈。 */
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    const status =
      err instanceof Problem
        ? err.status
        : err.type === "entity.too.large"
          ? 413
          : err.type === "entity.parse.failed"
            ? 400
            : 500;
    if (status === 500) console.error(err);
    res.status(status).json({
      error: {
        code: "HTTP_" + status,
        message:
          err instanceof Problem
            ? err.message
            : status === 413
              ? "请求体超过大小限制"
              : status === 400
                ? "JSON 格式错误"
                : "服务器错误，请查看终端",
      },
    });
  };
  server.use(errors);
  return server;
}
