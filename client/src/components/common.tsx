import { useState, type ReactNode } from "react";
import type { Data } from "../../../shared/model";
import type { PlanStatistic, RunOverview } from "../api";
import { queryPath, useRemote } from "../api/remote";
/** 统一空值、分页和窄屏表格滚动，输入为列标题及渲染后的行。 */
export function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return <PagedTable head={head} items={rows} renderRow={(row) => row} />;
}
export function Pagination({
  offset,
  limit,
  total,
  change,
}: {
  offset: number;
  limit: number;
  total: number;
  change: (offset: number) => void;
}) {
  const pages = Math.ceil(total / limit);
  if (pages <= 1) return null;
  return (
    <div className="bar end">
      <button
        disabled={!offset}
        onClick={() => change(Math.max(0, offset - limit))}
      >
        上一页
      </button>
      {Math.floor(offset / limit) + 1} / {pages} · 共 {total} 条
      <button
        disabled={offset + limit >= total}
        onClick={() => change(offset + limit)}
      >
        下一页
      </button>
    </div>
  );
}
/** 只为当前页构造表格单元格。 */
export function PagedTable<T>({
  head,
  items,
  renderRow,
}: {
  head: string[];
  items: T[];
  renderRow: (item: T) => ReactNode[];
}) {
  const [index, set] = useState(0);
  const size = 25;
  const pages = Math.ceil(items.length / size);
  const page = Math.max(0, Math.min(index, pages - 1));
  return (
    <>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.slice(page * size, (page + 1) * size).map((item, i) => (
              <tr key={i}>
                {renderRow(item).map((v, j) => (
                  <td key={j}>{v ?? "无"}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!items.length && <p className="empty">无</p>}
      </div>
      <Pagination
        offset={page * size}
        limit={size}
        total={items.length}
        change={(offset) => set(Math.floor(offset / size))}
      />
    </>
  );
}
/** 将比例转换成百分数，零计划时不计算。 */
export function percent(rate: number | null) {
  return rate === null ? "无" : (rate * 100).toFixed(1) + "%";
}
/** 展示当前数据或快照参数。 */
export function Rules({
  rules: r,
  hideYear = false,
}: {
  rules: Data["rules"];
  hideYear?: boolean;
}) {
  return (
    <div className="rules">
      {!hideYear && <span>{r.year} 年度</span>}
      <span>
        最低控制线 L <b>{r.L}</b>
      </span>
      <span>
        第一梯度线 G1 <b>{r.G1}</b>
      </span>
      <span>
        梯度间隔 Δ <b>{r.delta}</b>
      </span>
    </div>
  );
}
/** 使用快照内名称展示计划统计和结转来源。 */
export function Plans({ r }: { r: RunOverview }) {
  const [offset, setOffset] = useState(0);
  const empty = { school: "", middle: "", batch: "", plan: "", balance: "" };
  const [filter, setFilter] = useState(empty);
  function change(patch: Partial<typeof empty>) {
    setOffset(0);
    setFilter((previous) => ({ ...previous, ...patch }));
  }
  const { value, error } = useRemote<{ items: PlanStatistic[]; total: number }>(
    queryPath("simulations/" + r.id + "/plans/page", {
      ...filter,
      offset,
      limit: 25,
    }),
  );
  const schools = new Map(r.data.schools.map((s) => [s.id, s.name]));
  const middles = new Map(r.data.middles.map((m) => [m.id, m.name]));
  return (
    <>
      <h2>计划余额与录取统计</h2>
      <div className="filters">
        <input
          aria-label="筛选计划编号"
          placeholder="输入完整计划编号"
          value={filter.plan}
          onChange={(e) => change({ plan: e.target.value.trim() })}
        />
        <select
          aria-label="计划批次"
          value={filter.batch}
          onChange={(e) =>
            change({
              batch: e.target.value,
              middle: e.target.value === "2" ? filter.middle : "",
            })
          }
        >
          <option value="">全部批次</option>
          {[1, 2, 3, 4].map((n) => (
            <option key={n} value={n}>
              第 {n} 批
            </option>
          ))}
        </select>
        <select
          aria-label="计划高中"
          value={filter.school}
          onChange={(e) => change({ school: e.target.value })}
        >
          <option value="">全部高中</option>
          {r.data.schools.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          aria-label="计划生源初中"
          value={filter.middle}
          onChange={(e) =>
            change({
              middle: e.target.value,
              batch: e.target.value ? "2" : filter.batch,
            })
          }
        >
          <option value="">全部初中</option>
          {r.data.middles.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <select
          aria-label="计划余额"
          value={filter.balance}
          onChange={(e) => change({ balance: e.target.value })}
        >
          <option value="">全部余额</option>
          <option value="open">有余额</option>
          <option value="empty">余额为零</option>
        </select>
        <button onClick={() => change(empty)}>清除筛选</button>
        <small>共 {value?.total ?? "…"} 条</small>
      </div>
      {error ? (
        <p role="alert" className="alert">
          {error}
        </p>
      ) : !value ? (
        <p>正在加载计划统计…</p>
      ) : (
        <>
          <Table
            head={[
              "计划",
              "批次",
              "高中",
              "生源初中",
              "初始",
              "转入",
              "转出",
              "录取",
              "余额",
              "完成率",
              "最低分",
              "末位考生 · 分数 / 志愿 / 同分序号",
            ]}
            rows={value.items.map((p) => [
              p.id,
              p.batch,
              schools.get(p.school),
              p.middle ? middles.get(p.middle) : undefined,
              p.quota,
              p.incoming,
              p.outgoing,
              p.count,
              <strong>{p.remaining}</strong>,
              percent(p.rate),
              p.minimum,
              p.last &&
                [
                  p.last.student,
                  p.last.score,
                  "第" + p.last.choice + "志愿",
                  p.last.tie,
                ].join(" / "),
            ])}
          />
          <Pagination
            offset={offset}
            limit={25}
            total={value.total}
            change={setOffset}
          />
        </>
      )}
      <h2>结转流水</h2>
      <PagedTable
        head={[
          "顺序",
          "高中",
          "来源批次",
          "来源计划及余量",
          "目标批次",
          "目标计划",
          "转入名额",
        ]}
        items={r.carries}
        renderRow={(c) => [
          c.sequence,
          schools.get(c.school),
          c.batch,
          c.sources.map((s) => s.id + " × " + s.amount).join("、"),
          3,
          c.target,
          c.amount,
        ]}
      />
    </>
  );
}
