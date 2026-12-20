import { useMemo, useState } from "react";
import { batches, titles, type Data } from "../../../shared/model";
import type { LogView, RunOverview } from "../api";
import { queryPath, useRemote } from "../api/remote";
import { Pagination, Table } from "./common";

type Props = {
  run: RunOverview;
  student?: string;
  batch?: number;
  schools?: string[];
  preferences?: Data["preferences"];
};
/** 日志按服务端分页加载，筛选变化时回到第一页。 */
export function RemoteLogs(props: Props) {
  const key = [
    props.run.id,
    props.student,
    props.batch,
    props.schools?.join(","),
  ].join("/");
  return <LogList key={key} {...props} />;
}
function LogList({ run, student, batch, schools, preferences }: Props) {
  const [offset, setOffset] = useState(0);
  const path = queryPath("simulations/" + run.id + "/logs/page", {
    student,
    batch,
    schools: schools?.join(","),
    offset,
    limit: 25,
  });
  const { value, error } = useRemote<{ items: LogView[]; total: number }>(path);
  const names = useMemo(
    () => new Map(run.data.schools.map((s) => [s.id, s.name])),
    [run.data.schools],
  );
  return (
    <>
      {student && preferences && (
        <div className="choices">
          {batches.map((b) => (
            <div key={b}>
              <b>
                {b} · {titles[b]}
              </b>
              <p>
                {preferences
                  .find((p) => p.batch === b)
                  ?.choices.map((id) => names.get(id))
                  .join(" → ") || "未填报"}
              </p>
            </div>
          ))}
        </div>
      )}
      {error ? (
        <p role="alert" className="alert">
          {error}
        </p>
      ) : !value ? (
        <p>正在加载日志…</p>
      ) : (
        <>
          <Table
            head={[
              "顺序",
              "考号",
              "批次",
              "梯度",
              "志愿",
              "高中",
              "计划",
              "分数",
              "控制线",
              "考核排名",
              "处理原因",
              "余额变化",
            ]}
            rows={value.items.map((l) => [
              l.sequence,
              l.student,
              l.batch,
              l.batch === 1 ? "—" : l.tier,
              l.choice,
              names.get(l.school),
              l.plan,
              l.score,
              l.line ?? run.data.rules.L,
              l.batch === 1 ? l.rank : "—",
              <strong>{l.reason}</strong>,
              l.plan ? l.before + " → " + l.after : null,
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
    </>
  );
}
