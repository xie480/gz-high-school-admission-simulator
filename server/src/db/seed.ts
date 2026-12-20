import demo from "../../../data/demo-seed.json";
import { parse, split, type Data } from "../../../shared/model";
export const small = parse(demo);
/** 两档样例共用固定种子，同分序号按考号顺序生成。 */
export function large(size: "standard" | "city" = "standard"): Data {
  const city = size === "city";
  const middleCount = city ? 500 : 10;
  const schoolCount = city ? 150 : 8;
  const studentCount = city ? 150000 : 1000;
  let seed = 20261212;
  /** 返回小于 max 的非负整数。 */
  function draw(max: number) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * max);
  }
  const middles = Array.from({ length: middleCount }, (_, i) => ({
    id: "M" + i,
    name: "青云初中" + (i + 1) + "校",
  }));
  const d: Data = {
    rules: { ...small.rules },
    middles,
    schools: [],
    plans: [],
    qualifications: [],
    preferences: [],
    students: [],
  };
  const total = city ? 1000 : 100;
  const { first, second, third } = split(total, true);
  for (let i = 0; i < schoolCount; i++) {
    const school = "H" + i;
    const track = i < schoolCount / 2 ? 3 : 4;
    d.schools.push({
      id: school,
      name: "海棠高中" + (i + 1) + "校",
      track,
      total,
      second: track === 3 ? second : 0,
    });
    if (track === 4)
      d.plans.push({ id: school + "T", school, batch: 4, quota: total });
    else {
      d.plans.push(
        { id: school + "Z", school, batch: 1, quota: first, line: 710 },
        { id: school + "T", school, batch: 3, quota: third },
      );
      for (const m of middles)
        d.plans.push({
          id: school + m.id,
          school,
          batch: 2,
          middle: m.id,
          quota: second / middles.length,
          line: 640,
        });
    }
  }
  const ties = new Map<number, number>();
  const pools = [3, 4].map((track) =>
    d.schools.filter((s) => s.track === track).map((s) => s.id),
  );
  for (let i = 1; i <= studentCount; i++) {
    const student = "K" + i;
    const score = 570 + draw(211);
    const tie = (ties.get(score) ?? 0) + 1;
    ties.set(score, tie);
    d.students.push({
      id: student,
      name: "模拟生" + i,
      score,
      tie,
      middle: "M" + draw(middleCount),
    });
    for (const batch of [1, 2, 3, 4]) {
      if (batch === 1 && draw(4)) continue;
      const pool = [...pools[batch === 4 ? 1 : 0]];
      const choices = Array.from(
        { length: batch === 1 ? 1 : 3 },
        () => pool.splice(draw(pool.length), 1)[0],
      );
      d.preferences.push({ student, batch, choices });
      if (batch === 1)
        d.qualifications.push({
          id: "Q" + i,
          school: choices[0],
          student,
          rank: i,
          qualified: true,
        });
    }
  }
  return d;
}
