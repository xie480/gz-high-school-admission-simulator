import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import {
  BookOpen,
  LayoutGrid,
  Database,
  PlayCircle,
  ChartColumn,
  GitCompare,
  History,
  Layers,
  ArrowRight,
  ChevronRight,
  RotateCcw,
  ShieldCheck,
  School,
  GraduationCap,
  Users,
  Landmark,
} from "lucide-react";
import {
  api,
  ApiError,
  type Job,
  type JobRequest,
  type RunOverview,
  type DatasetSummary,
  type Meta,
  type Task,
} from "./api";
import { Rules, Table, Plans } from "./components/common";
import { Editor } from "./pages/Editor";
import { Results } from "./pages/Results";
import { Compare } from "./pages/Compare";
import { batches, titles, type Data } from "../../shared/model";
import "./styles/app.css";
import "./styles/controls.css";
const pages = ["投档总览", "基础数据", "投档模拟", "录取结果", "滑档对照"];
const icons = [LayoutGrid, Database, PlayCircle, ChartColumn, GitCompare];
const path = "simulations/";
/** 将下一批编号转换为课堂可读的进度。 */
function status(m: Meta) {
  return m.status === "completed"
    ? "已完成"
    : m.status === "ready"
      ? "待运行"
      : "已完成 " + (m.currentBatch - 1) + " 批";
}
/** 以当前快照和基础资料为独立数据源，统一处理请求、错误及导航。 */
function App() {
  const [page, setPage] = useState(0);
  const [data, setData] = useState<DatasetSummary | null>(null);
  const [editorData, setEditorData] = useState<Data | null | undefined>();
  const [runs, setRuns] = useState<Meta[]>([]);
  const [r, current] = useState<RunOverview>();
  const [parent, origin] = useState<RunOverview>();
  const [name, title] = useState("");
  const [dirty, mark] = useState(false);
  const [busy, loading] = useState(false);
  const [error, warn] = useState("");
  const [notice, tell] = useState("");
  const [job, setJob] = useState<Job | null>(null);
  /** 执行一次页面操作，显示服务端返回的错误且保留原页面。 */
  const task: Task = async (fn) => {
    loading(true);
    warn("");
    tell("");
    try {
      await fn();
    } catch (e) {
      warn(String(e instanceof Error ? e.message : e));
    } finally {
      loading(false);
    }
  };
  /** 读取历史与对应基准运行，默认选中最新快照。 */
  async function refresh(id?: number) {
    const [d, all] = await Promise.all([
      api<DatasetSummary | null>("dataset/summary"),
      api<Meta[]>("simulations"),
    ]);
    const selected = id ?? all[0]?.id;
    const run = selected
      ? await api<RunOverview>(path + selected + "/overview")
      : undefined;
    const source = run?.parent
      ? await api<RunOverview>(path + run.parent + "/overview")
      : undefined;
    setData(d);
    setRuns(all);
    current(run);
    origin(source);
  }
  useEffect(() => {
    task(async () => {
      const active = await api<Job | null>("jobs/active");
      setJob(active);
      await refresh(active?.sourceId);
    });
  }, []);
  useEffect(() => {
    if (job?.id === undefined) return;
    const id = job.id;
    let active = true;
    let timer: number;
    async function poll() {
      try {
        const latest = await api<Job>("jobs/" + id);
        if (!active) return;
        if (latest.state === "running") {
          setJob(latest);
          timer = window.setTimeout(poll, 750);
          return;
        }
        await refresh(latest.resultId ?? latest.sourceId);
        if (!active) return;
        if (latest.state === "failed") warn(latest.error || "后台投档失败");
        setJob(null);
      } catch (error) {
        if (!active) return;
        if (error instanceof ApiError && error.status === 404) {
          setJob(null);
          warn("后台任务已失联，请刷新查看已保存批次后重试。");
        } else {
          timer = window.setTimeout(poll, 1500);
        }
      }
    }
    timer = window.setTimeout(poll, 500);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [job?.id]);
  useEffect(() => {
    if (page !== 1) return;
    let active = true;
    api<Data | null>("dataset").then(
      (value) => {
        if (active) setEditorData(value);
      },
      (error) => {
        if (active) warn(String(error.message ?? error));
      },
    );
    return () => {
      active = false;
    };
  }, [page]);
  /** 离开草稿需显式确认。 */
  function go(n: number) {
    if (n === page) return;
    if (dirty && !confirm("离开将丢弃尚未保存的草稿，继续吗？")) return;
    mark(false);
    if (n === 1) setEditorData(undefined);
    warn("");
    tell("");
    setPage(n);
    window.scrollTo(0, 0);
  }
  /** 操作完成后重新读取持久化快照，不在前端推算余额。 */
  function run(url: string, body: unknown = {}, to = 2) {
    task(async () => {
      const result = await api<{ id: number }>(url, body);
      await refresh(result.id);
      go(to);
    });
  }
  /** 后台任务提交后立即返回，页面继续响应并轮询进度。 */
  function runJob(id: number, request: JobRequest) {
    task(async () => {
      const started = await api<Job>(path + id + "/jobs", request);
      setJob(started);
    });
  }
  const picker = (
    <select
      aria-label="历史快照"
      value={r?.id ?? ""}
      onChange={(e) => {
        const id = Number(e.target.value);
        task(() => refresh(id));
      }}
    >
      {runs.map((m) => (
        <option key={m.id} value={m.id}>
          #{m.id}　{m.name} · {status(m)}
        </option>
      ))}
    </select>
  );
  const create = (
    <div className="bar">
      <input
        placeholder="运行名称（可选）"
        value={name}
        onChange={(e) => title(e.target.value)}
      />
      <button
        className="primary"
        disabled={!data}
        onClick={() => run("simulations", { name: name.trim() || "常规投档" })}
      >
        新建快照
      </button>
    </div>
  );
  const metrics = [
    ["考生人数", data?.students],
    ["生源初中", data?.middles],
    ["招生高中", data?.schools],
    ["招生计划", data?.plans],
    ["运行快照", runs.length],
  ];
  return (
    <>
      <header>
        <div className="wrap">
          <div className="brand">
            <BookOpen size={32} />
            <div>
              广州中考<small>公办高中录取模拟系统</small>
            </div>
          </div>
          <nav>
            {pages.map((p, i) => {
              const Icon = icons[i];
              return (
                <button
                  key={p}
                  aria-current={i === page ? "page" : undefined}
                  disabled={busy}
                  onClick={() => go(i)}
                >
                  <Icon size={17} />
                  {p}
                </button>
              );
            })}
          </nav>
        </div>
      </header>
      <main className="wrap">
        {busy && <div className="busy" role="status" aria-label="正在加载" />}
        {error && (
          <div role="alert" className="alert">
            <button onClick={() => warn("")}>关闭</button>
            {error}
          </div>
        )}
        {notice && <p className="note">{notice}</p>}
        {job && (
          <p className="note" role="status">
            后台投档中，
            {job.completedBatch
              ? "已处理至第 " + job.completedBatch + " 批"
              : "正在准备"}
            。你可以继续浏览页面。
          </p>
        )}
        <fieldset key={page} disabled={busy} aria-busy={busy}>
          {page === 0 ? (
            <>
              <div className="hero">
                {data && <small>{data.rules.year} 招生年度</small>}
                <h1>投档总览</h1>
                <div className="bar">
                  {data ? (
                    <button className="primary" onClick={() => go(2)}>
                      开始模拟 <ArrowRight size={17} />
                    </button>
                  ) : (
                    <button
                      className="primary"
                      onClick={() =>
                        task(async () => {
                          await api("demo/seed", {});
                          await refresh();
                        })
                      }
                    >
                      载入初始数据
                    </button>
                  )}
                  <button onClick={() => go(1)}>管理数据</button>
                </div>
              </div>
              <div className="metrics">
                {metrics.map(([k, v], i) => {
                  const Icon = [Users, School, Landmark, Layers, History][i];
                  return (
                    <div key={k}>
                      <Icon size={20} />
                      {k}
                      <b>{v ?? 0}</b>
                    </div>
                  );
                })}
              </div>
              <section>
                <div className="bar">
                  <h2>
                    <Layers />
                    投档流程
                  </h2>
                  <span className="tag push">
                    <ShieldCheck size={16} />
                    {data ? "数据已校验" : "未载入数据"}
                  </span>
                </div>
                {data && <Rules rules={data.rules} hideYear />}
                <div className="steps">
                  {batches.map((b, i) => {
                    const Icon = [GraduationCap, Users, Landmark, School][i];
                    return (
                      <div key={b}>
                        <Icon className="stage-icon" />
                        <div>
                          <small>第 {b} 批</small>
                          <b>{titles[b]}</b>
                        </div>
                        {i < batches.length - 1 && (
                          <ChevronRight className="connector" size={18} />
                        )}
                      </div>
                    );
                  })}
                </div>
                <details>
                  <summary>投档与名额分配规则</summary>
                  <p>
                    自招须有资格并达到控制线，按校内考核排名录取。二批仅竞争所属初中名额。二至四批按梯度、志愿序号、总分降序、同分序号升序处理。等于线可进，录取后退出。前两批余额只转入本校第三批。
                  </p>
                  <p>
                    第三批学校如设置自招，默认按总额 10% 向下取整，名额分配按
                    50% 向下取整，余数归统招。第四批独立招生。
                  </p>
                </details>
              </section>
              <section>
                <div className="bar">
                  <h2>
                    <History />
                    运行历史
                  </h2>
                  {data && (
                    <button
                      className="push danger link"
                      onClick={() => {
                        if (
                          confirm(
                            "恢复 16 人初始数据？将删除当前基础资料和全部运行历史。",
                          ) &&
                          confirm("此操作无法撤销，确认重置？")
                        )
                          task(async () => {
                            await api("demo/reset", { confirm: true });
                            await refresh();
                          });
                      }}
                    >
                      <RotateCcw size={15} /> 重置数据
                    </button>
                  )}
                </div>
                {runs.length ? (
                  <Table
                    head={[
                      "编号",
                      "运行名称",
                      "创建时间",
                      "进度",
                      "基准快照",
                      "操作",
                    ]}
                    rows={runs.map((m) => [
                      "#" + m.id,
                      m.name,
                      new Date(m.createdAt + "Z").toLocaleString("zh-CN"),
                      <strong>{status(m)}</strong>,
                      m.parent && "#" + m.parent,
                      <button
                        className="link"
                        onClick={() =>
                          task(async () => {
                            await refresh(m.id);
                            go(m.parent ? 4 : m.status === "completed" ? 3 : 2);
                          })
                        }
                      >
                        打开 →
                      </button>,
                    ])}
                  />
                ) : (
                  <p className="empty">暂无运行记录</p>
                )}
              </section>
            </>
          ) : (
            <>
              <div className="bar heading">
                <h1>{pages[page]}</h1>
                {page >= 2 && runs.length > 0 && picker}
              </div>
              {page === 1 ? (
                <section>
                  {editorData === undefined ? (
                    <p>正在加载基础数据…</p>
                  ) : (
                    <Editor
                      data={editorData}
                      dirty={mark}
                      task={task}
                      save={async (d) => {
                        setData(
                          await api<DatasetSummary>(
                            "dataset/import?summary=1",
                            d,
                          ),
                        );
                        setEditorData(d);
                        mark(false);
                        tell("已保存，新建快照后生效。");
                      }}
                    />
                  )}
                </section>
              ) : (
                <>
                  {page === 2 && (
                    <section className="setup">
                      <div>
                        <h2>当前基础数据</h2>
                        {data ? (
                          <Rules rules={data.rules} />
                        ) : (
                          <p>请先在总览载入数据。</p>
                        )}
                      </div>
                      <div>
                        {create}
                        <button
                          onClick={() => {
                            if (
                              confirm(
                                "创建 15 万名虚构考生、500 所初中、150 所高中的独立快照？完整运行约占用 500 MB 磁盘，保留现有资料和历史。",
                              )
                            )
                              run("demo/city", { confirm: true });
                          }}
                        >
                          新建 15 万人演示快照
                        </button>
                      </div>
                    </section>
                  )}
                  {!r ? (
                    <section>
                      <p>暂无运行快照</p>
                      {(!data || page !== 2) && (
                        <button onClick={() => go(data ? 2 : 0)}>
                          {data ? "前往投档模拟" : "返回总览"}
                        </button>
                      )}
                    </section>
                  ) : (
                    <section key={r.id}>
                      {page === 2 && (
                        <h2>
                          快照 #{r.id} · {status(r)} ·{" "}
                          {r.summary.count + r.summary.pending} 名考生
                        </h2>
                      )}
                      <Rules rules={r.data.rules} />
                      {page === 2 ? (
                        <>
                          <div className="bar">
                            {r.status !== "completed" ? (
                              <>
                                <button
                                  className="primary"
                                  disabled={!!job}
                                  onClick={() =>
                                    runJob(r.id, {
                                      action: "next-batch",
                                      expectedBatch: r.currentBatch,
                                    })
                                  }
                                >
                                  运行第 {r.currentBatch} 批 ·{" "}
                                  {titles[r.currentBatch]}
                                </button>
                                <button
                                  disabled={!!job}
                                  onClick={() =>
                                    runJob(r.id, {
                                      action: "run-all",
                                      expectedBatch: r.currentBatch,
                                    })
                                  }
                                >
                                  完整运行
                                </button>
                              </>
                            ) : (
                              <button className="primary" onClick={() => go(4)}>
                                滑档对照
                              </button>
                            )}
                            <button onClick={() => go(3)}>查看结果 →</button>
                          </div>
                          <Table
                            head={[
                              "批次",
                              "处理人数",
                              "本批录取",
                              "尚未录取（全体）",
                              "结转前余额",
                            ]}
                            rows={r.summaries.map((s) => [
                              s.batch + " · " + titles[s.batch],
                              s.processed,
                              s.count,
                              s.pending,
                              s.balance,
                            ])}
                          />
                          <Plans key={r.currentBatch} r={r} />
                        </>
                      ) : page === 3 ? (
                        <Results r={r} />
                      ) : r.status === "completed" ? (
                        <Compare
                          r={parent ?? r}
                          after={parent ? r : undefined}
                          disabled={!!job}
                          submit={(value) =>
                            runJob((parent ?? r).id, {
                              action: "compare",
                              change: value,
                            })
                          }
                        />
                      ) : (
                        <button onClick={() => go(2)}>先完成四批投档 →</button>
                      )}
                    </section>
                  )}
                </>
              )}
            </>
          )}
        </fieldset>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
