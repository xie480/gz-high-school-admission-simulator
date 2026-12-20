import { useEffect, useState } from "react";
import { Pagination, Plans, Table, percent } from "../components/common";
import { RemoteLogs } from "../components/RemoteLogs";
import type { ResultRow, RunOverview, StudentView } from "../api";
import { queryPath, useRemote } from "../api/remote";
import { batches } from "../../../shared/model";

function useDebounced(value: string) {
  const [settled, set] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => set(value), 250);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}
/** 录取名单和原因按需分页，筛选条件交给服务端处理。 */
export function Results({ r }: { r: RunOverview }) {
  const [tab, set] = useState(0);
  const [student, choose] = useState("");
  const [search, query] = useState("");
  const [filters, change] = useState(["", "", "", ""]);
  const [offset, setOffset] = useState(0);
  const [schoolSearch, setSchoolSearch] = useState("");
  const settledSearch = useDebounced(search);
  const settledPlan = useDebounced(filters[3]);
  const [batch, school, middle] = filters;
  const path = queryPath("simulations/" + r.id + "/results/page", {
    search: settledSearch,
    batch,
    school,
    middle,
    plan: settledPlan,
    offset,
    limit: 25,
  });
  const list = useRemote<{ items: ResultRow[]; total: number }>(
    tab === 0 ? path : null,
  );
  const selected = useRemote<StudentView>(
    student
      ? "simulations/" + r.id + "/students/" + encodeURIComponent(student)
      : null,
  );
  const info = r.summary;
  function resetPage() {
    setOffset(0);
    choose("");
  }
  return (
    <>
      <div className="metrics">
        {[
          ["总计划", info.total],
          ["录取人数", info.count],
          ["尚未录取", info.pending],
          ["计划完成率", percent(info.rate)],
        ].map(([name, n]) => (
          <div key={name}>
            {name}
            <b>{n}</b>
          </div>
        ))}
      </div>
      <div className="bar result-tools">
        <div className="tabs">
          {["录取名单", "计划统计与结转", "投档日志", "高中汇总"].map(
            (t, i) => (
              <button
                key={t}
                className={tab === i ? "active" : ""}
                onClick={() => set(i)}
              >
                {t}
              </button>
            ),
          )}
        </div>
        <a className="push" href={"/api/simulations/" + r.id + "/export.csv"}>
          导出全部 CSV ↓
        </a>
      </div>
      <div className="result-panel" key={tab}>
        {tab === 3 ? (
          <>
            <div className="bar">
              <h2>高中整体录取情况</h2>
              <input
                className="push"
                placeholder="搜索高中编号或名称"
                aria-label="搜索高中编号或名称"
                value={schoolSearch}
                onChange={(e) => setSchoolSearch(e.target.value)}
              />
            </div>
            <p className="note">
              按各校初始总计划计算完成率，校内结转只调整批次余额。最低分取该校所有已录取考生的最低总分。
            </p>
            <Table
              key={schoolSearch}
              head={[
                "高中编号",
                "学校",
                "总计划",
                "录取人数",
                "剩余名额",
                "完成率",
                "全校最低分",
              ]}
              rows={r.schoolStats
                .filter((s) =>
                  (s.id + " " + s.name)
                    .toLowerCase()
                    .includes(schoolSearch.trim().toLowerCase()),
                )
                .map((s) => [
                  s.id,
                  s.name,
                  s.quota,
                  s.count,
                  s.remaining,
                  percent(s.rate),
                  s.minimum,
                ])}
            />
          </>
        ) : tab === 1 ? (
          <>
            <h2>已运行批次</h2>
            <Table
              head={[
                "批次",
                "有效计划",
                "参与投档",
                "录取",
                "本批落选",
                "完成率",
                "结转前余额",
              ]}
              rows={r.batchStats.map((s) => [
                s.batch,
                s.quota,
                s.processed,
                s.count,
                s.processed - s.count,
                percent(s.rate),
                s.balance,
              ])}
            />
            <h2>考生成绩分布</h2>
            <div className="bar">
              {info.distribution.map(([level, n]) => (
                <span className="tag" key={level}>
                  {level ? "第 " + level + " 梯度" : "低于 L"} · {n} 人
                </span>
              ))}
            </div>
            <Plans r={r} />
          </>
        ) : tab === 2 ? (
          <RemoteLogs run={r} />
        ) : (
          <>
            <div className="filters">
              <input
                placeholder="搜索考号或姓名"
                value={search}
                onChange={(e) => {
                  query(e.target.value);
                  resetPage();
                }}
              />
              {[
                batches
                  .map((n) => ({ id: String(n), name: "第 " + n + " 批" }))
                  .concat({ id: "未录取", name: "未录取" }),
                r.data.schools,
                r.data.middles,
              ].map((options, i) => (
                <select
                  key={i}
                  aria-label={["批次", "高中", "初中"][i]}
                  value={filters[i]}
                  onChange={(e) => {
                    change(
                      filters.map((f, j) => (i === j ? e.target.value : f)),
                    );
                    resetPage();
                  }}
                >
                  <option value="">全部{["批次", "高中", "初中"][i]}</option>
                  {options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              ))}
              <input
                aria-label="计划编号"
                placeholder="输入计划编号"
                value={filters[3]}
                onChange={(e) => {
                  change(filters.map((f, i) => (i === 3 ? e.target.value : f)));
                  resetPage();
                }}
              />
              <button
                onClick={() => {
                  query("");
                  change(["", "", "", ""]);
                  resetPage();
                }}
              >
                清除筛选
              </button>
              <small>共 {list.value?.total ?? "…"} 人</small>
            </div>
            {student && (
              <section className="inset">
                <div className="bar">
                  <h2>
                    {student}
                    {selected.value &&
                      " · " +
                        selected.value.result.name +
                        " · " +
                        selected.value.result.score +
                        " 分 → " +
                        selected.value.result.destination}
                  </h2>
                  <button className="push" onClick={() => choose("")}>
                    收起
                  </button>
                </div>
                {selected.error ? (
                  <p role="alert" className="alert">
                    {selected.error}
                  </p>
                ) : selected.value ? (
                  <RemoteLogs
                    run={r}
                    student={student}
                    preferences={selected.value.preferences}
                  />
                ) : (
                  <p>正在加载考生…</p>
                )}
              </section>
            )}
            {list.error ? (
              <p role="alert" className="alert">
                {list.error}
              </p>
            ) : !list.value ? (
              <p>正在加载名单…</p>
            ) : (
              <>
                <Table
                  head={[
                    "考号",
                    "姓名",
                    "初中",
                    "总分",
                    "同分序号",
                    "梯度",
                    "去向",
                    "批次",
                    "计划",
                    "志愿",
                    "操作",
                  ]}
                  rows={list.value.items.map((s) => [
                    s.id,
                    s.name,
                    s.middleName,
                    s.score,
                    s.tie,
                    s.level,
                    <strong>{s.destination}</strong>,
                    s.admission?.batch,
                    s.admission?.plan,
                    s.admission?.choice,
                    <button
                      className="link"
                      onClick={() => {
                        choose(s.id);
                        window.scrollTo(0, 0);
                      }}
                    >
                      查看原因
                    </button>,
                  ])}
                />
                <Pagination
                  offset={offset}
                  limit={25}
                  total={list.value.total}
                  change={setOffset}
                />
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
