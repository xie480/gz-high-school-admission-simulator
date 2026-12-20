import { useEffect, useMemo, useState } from "react";
import { titles } from "../../../shared/model";
import type { RunOverview, StudentView } from "../api";
import { useRemote } from "../api/remote";
import { RemoteLogs } from "../components/RemoteLogs";

/** 按考号加载志愿和日志，支持从基准快照重新模拟。 */
export function Compare({
  r,
  after,
  disabled,
  submit,
}: {
  r: RunOverview;
  after?: RunOverview;
  disabled?: boolean;
  submit: (value: unknown) => void;
}) {
  const label = after?.label?.match(/^([a-zA-Z0-9_-]+) · 第([1-4])批$/);
  const initial = label
    ? { student: label[1], batch: Number(label[2]) }
    : r.demo
      ? { student: "S02", batch: 3 }
      : r.firstPreference;
  const [student, choose] = useState(initial?.student ?? "");
  const [typed, type] = useState(initial?.student ?? "");
  const [batch, setBatch] = useState(initial?.batch ?? 1);
  const [value, input] = useState("");
  const source = useRemote<StudentView>(
    student ? "simulations/" + r.id + "/students/" + student : null,
  );
  const matchesAfter =
    !!after && label?.[1] === student && Number(label?.[2]) === batch;
  const changed = useRemote<StudentView>(
    matchesAfter ? "simulations/" + after!.id + "/students/" + student : null,
  );
  const pref = source.value?.preferences.find((p) => p.batch === batch);
  useEffect(() => {
    if (source.value?.preferences.length && !pref)
      setBatch(source.value.preferences[0].batch);
  }, [source.value, pref]);
  useEffect(() => {
    if (!pref) return;
    const revised = matchesAfter
      ? changed.value?.preferences.find((p) => p.batch === batch)
      : undefined;
    const example =
      r.demo && batch === 3 && student === "S02"
        ? "A,B"
        : r.demo && batch === 3 && student === "S01"
          ? "A"
          : pref.choices.join(",");
    input(revised?.choices.join(",") ?? example);
  }, [pref, batch, student, matchesAfter, changed.value, r.demo]);
  const schools = useMemo(() => {
    const allowed = new Set(r.available[batch] ?? []);
    return r.data.schools.filter((s) => allowed.has(s.id));
  }, [r.available, r.data.schools, batch]);
  function select(id: string, b: number) {
    choose(id);
    type(id);
    setBatch(b);
  }
  return (
    <>
      {r.demo && (
        <div className="bar">
          <button
            className={student === "S01" && batch === 3 ? "active" : ""}
            onClick={() => select("S01", 3)}
          >
            S01 · 第四批录取
          </button>
          <button
            className={student === "S02" && batch === 3 ? "active" : ""}
            onClick={() => select("S02", 3)}
          >
            S02 · 高分滑档
          </button>
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          select(typed.trim(), 1);
        }}
      >
        <label>
          考号
          <input
            required
            pattern="[a-zA-Z0-9_-]+"
            value={typed}
            onChange={(e) => type(e.target.value)}
          />
        </label>
        <button>载入考生</button>
      </form>
      {source.error ? (
        <p role="alert" className="alert">
          {source.error}
        </p>
      ) : !source.value ? (
        <p>{student ? "正在加载考生…" : "请选择考生。"}</p>
      ) : (
        <>
          <label>
            批次
            <select
              value={batch}
              onChange={(e) => setBatch(Number(e.target.value))}
            >
              {source.value.preferences.map((p) => (
                <option key={p.batch} value={p.batch}>
                  第 {p.batch} 批 · {titles[p.batch]}
                </option>
              ))}
            </select>
          </label>
          {!pref ? (
            <p>该批次没有志愿。</p>
          ) : (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submit({
                    student,
                    batch,
                    choices: value.trim().split(/[,，\s]+/),
                  });
                }}
              >
                <label>
                  新志愿（高中编号，逗号分隔）
                  <input
                    required
                    value={value}
                    onChange={(e) => input(e.target.value)}
                  />
                </label>
                <button className="primary" disabled={disabled}>
                  调整志愿并重跑
                </button>
                <small>
                  可选学校　{schools.map((s) => s.id + " " + s.name).join("　")}
                </small>
              </form>
              {r.demo &&
                student === "S02" &&
                batch === 3 &&
                pref.choices.join() === "B,A" && (
                  <p className="note">
                    S02 与 S03 同在第二梯度。S03 以 690
                    分第一志愿拿到晴川唯一统招名额，718 分的 S02
                    第一志愿星澜已满，轮到第二志愿时晴川也已满。
                  </p>
                )}
              <div className="pair">
                <section>
                  <h2>调整前 #{r.id}</h2>
                  <p>
                    {student} · {source.value.result.score} 分 · 第 {batch} 批　
                    {pref.choices.join(" → ")}
                  </p>
                  <h3>{source.value.result.destination}</h3>
                  <RemoteLogs run={r} student={student} />
                </section>
                <section>
                  <h2>调整后 {matchesAfter && "#" + after!.id}</h2>
                  {matchesAfter && after && changed.value ? (
                    <>
                      <p>
                        {student} · {changed.value.result.score} 分 · 第 {batch}{" "}
                        批　
                        {changed.value.preferences
                          .find((p) => p.batch === batch)
                          ?.choices.join(" → ")}
                      </p>
                      <h3>{changed.value.result.destination}</h3>
                      <RemoteLogs run={after} student={student} />
                    </>
                  ) : (
                    <p>{changed.error || "等待重跑"}</p>
                  )}
                </section>
              </div>
              <h2>原运行 · 同批竞争顺序</h2>
              <RemoteLogs run={r} batch={batch} schools={pref.choices} />
            </>
          )}
        </>
      )}
    </>
  );
}
