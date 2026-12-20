import { useMemo, useState } from "react";
import { api, type Task } from "../api";
import { PagedTable, Table } from "../components/common";
import {
  schema,
  issues,
  labels,
  parse,
  split,
  firstTierLine,
  type Data,
} from "../../../shared/model";
const fields = {
  rules: ["year", "L", "G1", "delta"],
  schools: ["id", "name", "track", "total", "second"],
  middles: ["id", "name"],
  students: ["id", "name", "middle", "score", "tie"],
  plans: ["id", "school", "batch", "middle", "quota", "line"],
  qualifications: ["id", "school", "student", "qualified", "rank"],
  preferences: ["student", "batch", "choices"],
};
type Group = keyof typeof fields;
type Row = Record<string, string | number | boolean | string[]>;
const blank: Data = {
  rules: { year: 2026, L: 600, G1: 720, delta: 40 },
  schools: [],
  middles: [],
  plans: [],
  students: [],
  preferences: [],
  qualifications: [],
};
/** 使用下拉框维护关联编号，志愿按输入顺序保存。 */
export function Editor({
  data,
  save,
  task,
  dirty,
}: {
  data: Data | null;
  save: (d: Data) => Promise<void>;
  task: Task;
  dirty: (v: boolean) => void;
}) {
  const [d, set] = useState(data ?? blank);
  const [group, select] = useState<Group>("students");
  const [edit, index] = useState<number | null>(null);
  const [error, warn] = useState("");
  const [search, query] = useState("");
  const rows: Row[] = group === "rules" ? [d.rules] : d[group];
  const errors = useMemo(() => issues(d), [d]);
  const indices = useMemo(() => {
    const matched: number[] = [];
    for (let i = 0; i < rows.length; i++)
      if (!search || Object.values(rows[i]).join(" ").includes(search))
        matched.push(i);
    return matched;
  }, [rows, search]);
  const planTotals = useMemo(() => {
    const totals = new Map<string, number[]>();
    for (const p of d.plans) {
      const counts = totals.get(p.school) ?? [0, 0, 0, 0];
      counts[p.batch - 1] += p.quota;
      totals.set(p.school, counts);
    }
    return totals;
  }, [d.plans]);
  const names = fields[group];
  const references: Record<string, { id: string; name: string }[]> = {
    school: d.schools,
    middle: d.middles,
    student: d.students,
  };
  /** 草稿在页面内保留，可跨表修正关联后一次提交。 */
  function update(next: Data) {
    set(next);
    dirty(true);
    index(null);
    warn("");
  }
  /** 用本地结构校验拦截无效字段和重复编号。 */
  function apply(form: HTMLFormElement) {
    const row: Row = {};
    for (const [k, v] of new FormData(form)) {
      const value = String(v).trim();
      if (!value && ["line", "middle"].includes(k) && group === "plans")
        continue;
      row[k] =
        k === "qualified"
          ? value === "是"
          : k === "choices"
            ? value.split(/[,，\s]+/)
            : ["id", "name", "middle", "school", "student"].includes(k)
              ? value
              : Number(value);
    }
    const validator =
      group === "rules" ? schema.shape.rules : schema.shape[group].element;
    const valid = validator.safeParse(
      group === "rules" ? { ...d.rules, ...row } : row,
    );
    if (!valid.success) {
      warn(
        valid.error.issues
          .map(
            (e) =>
              (labels[String(e.path.at(-1))] || "字段") +
              " 不合法，请检查编号、整数范围与必填项",
          )
          .join("，"),
      );
      return;
    }
    if (row.id && rows.some((r, i) => r.id === row.id && i !== edit)) {
      warn("编号重复");
      return;
    }
    const next = { ...d };
    if (group === "rules") next.rules = valid.data as Data["rules"];
    else {
      const changed = rows.slice();
      changed[edit!] = valid.data as Row;
      Object.assign(next, { [group]: changed });
    }
    update(next);
  }
  /** 导入前给出完整校验信息并保留当前持久化数据。 */
  async function load(file?: File) {
    let input: unknown;
    if (file) {
      const text = await file.text();
      try {
        input = JSON.parse(text);
      } catch {
        throw Error("文件不是有效的 JSON 数据集");
      }
    } else input = await api("demo/large");
    const next = parse(input);
    if (confirm("替换当前草稿？保存全部后生效。")) update(next);
  }
  return (
    <>
      <div className="bar data-actions">
        <label className="button">
          导入 JSON
          <input
            hidden
            type="file"
            accept=".json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) task(() => load(file));
            }}
          />
        </label>
        {data && <a href="/api/dataset/export">导出 JSON</a>}
        <button onClick={() => task(() => load())}>生成千人数据</button>
        <button
          className="primary push"
          disabled={!!errors.length || edit !== null}
          onClick={() => task(() => save(d))}
        >
          保存全部
        </button>
      </div>
      <div className="tabs">
        {(Object.keys(fields) as Group[]).map((k) => (
          <button
            className={k === group ? "active" : ""}
            key={k}
            onClick={() => {
              select(k);
              index(null);
              warn("");
              query("");
            }}
          >
            {labels[k]}
          </button>
        ))}
      </div>
      {errors.length > 0 && <div className="alert">{errors.join("\n")}</div>}
      <div className="bar">
        <h2>
          {labels[group]} · {rows.length}
        </h2>
        {group === "rules" && (
          <button
            className="push"
            disabled={!d.students.length || edit !== null}
            onClick={() =>
              task(async () => {
                const G1 = firstTierLine(d.students);
                if (G1 < d.rules.L)
                  throw Error("前 10% 分界低于最低控制线，请检查成绩与 L。");
                if (
                  confirm(
                    "按考生总数的 10% 向上取整，分界同分者全部进入第一梯度。将草稿 G1 调整为 " +
                      G1 +
                      " 分？",
                  )
                )
                  update({ ...d, rules: { ...d.rules, G1 } });
              })
            }
          >
            按前 10% 计算 G1
          </button>
        )}
        {group !== "rules" && (
          <>
            <input
              placeholder="搜索编号或名称"
              value={search}
              onChange={(e) => query(e.target.value)}
            />
            <button
              className="push"
              onClick={() => {
                index(rows.length);
                warn("");
              }}
            >
              ＋ 新增{labels[group]}
            </button>
          </>
        )}
      </div>
      {group === "plans" && (
        <>
          <p>
            仅第二批绑定初中。控制线留空时使用全市最低控制线。第三批学校名额分配占
            50%，设自招计划时自招占 10%，均向下取整。总计划不足 10
            人的教学样例允许自招 1 人。
          </p>
          <Table
            head={[
              "高中",
              "总计划",
              "一批",
              "二批合计 / 应分配",
              "三批",
              "四批",
              "按比例建议（一 / 二 / 三）",
            ]}
            rows={d.schools.map((s) => {
              const totals = planTotals.get(s.id) ?? [0, 0, 0, 0];
              const parts = split(s.total, totals[0] > 0);
              return [
                s.id + " " + s.name,
                s.total,
                totals[0],
                totals[1] + " / " + s.second,
                totals[2],
                totals[3],
                s.track === 3 ? Object.values(parts).join(" / ") : "—",
              ];
            })}
          />
        </>
      )}
      {group === "preferences" && (
        <p>按优先顺序输入高中编号，以逗号分隔。每批上限依次为 1、3、6、6。</p>
      )}
      {edit !== null && (
        <form
          key={group + edit}
          onSubmit={(e) => {
            e.preventDefault();
            apply(e.currentTarget);
          }}
        >
          {names.map((k) => {
            const v = rows[edit]?.[k];
            const reference = references[k];
            const options =
              k === "qualified"
                ? ["是", "否"]
                : k === "track"
                  ? ["3", "4"]
                  : k === "batch"
                    ? ["1", "2", "3", "4"]
                    : reference && reference.length <= 200
                      ? reference.map((r) => r.id)
                      : undefined;
            const required =
              group !== "plans" || !["middle", "line"].includes(k);
            return (
              <label key={k}>
                {labels[k]}
                {options ? (
                  <select
                    required={required}
                    name={k}
                    defaultValue={
                      typeof v === "boolean"
                        ? v
                          ? "是"
                          : "否"
                        : String(v ?? "")
                    }
                  >
                    <option value="">请选择</option>
                    {options.map((o, i) => (
                      <option key={o} value={o}>
                        {o} {references[k]?.[i]?.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    required={required}
                    name={k}
                    type={
                      [
                        "name",
                        "id",
                        "choices",
                        "student",
                        "school",
                        "middle",
                      ].includes(k)
                        ? "text"
                        : "number"
                    }
                    defaultValue={String(v ?? "")}
                  />
                )}
              </label>
            );
          })}
          <button className="primary">应用到草稿</button>
          <button type="button" onClick={() => index(null)}>
            取消
          </button>
          {error && <div className="alert">{error}</div>}
        </form>
      )}
      <PagedTable
        key={group + search}
        head={[...names.map((k) => labels[k]), "操作"]}
        items={indices}
        renderRow={(i) => {
          const row = rows[i];
          return [
            ...names.map((k) =>
              typeof row[k] === "boolean"
                ? row[k]
                  ? "是"
                  : "否"
                : Array.isArray(row[k])
                  ? row[k].join(" → ")
                  : row[k],
            ),
            <>
              <button
                className="link"
                onClick={() => {
                  index(i);
                  warn("");
                  window.scrollTo(0, 0);
                }}
              >
                编辑
              </button>
              {group !== "rules" && (
                <button
                  className="link danger"
                  onClick={() => {
                    if (confirm("从草稿删除本条记录？")) {
                      const changed = rows.slice();
                      changed.splice(i, 1);
                      const next = { ...d, [group]: changed };
                      update(next);
                    }
                  }}
                >
                  删除
                </button>
              )}
            </>,
          ];
        }}
      />
    </>
  );
}
