import { z } from "zod";
const id = z
  .string()
  .regex(/^[a-zA-Z0-9_-]+$/, "编号仅限字母、数字、下划线和短横线");
const name = z.string().trim().min(1);
const integer = z.number().int().nonnegative();
const positive = integer.positive();
const batch = positive.max(4);
export const limits = [0, 1, 3, 6, 6];
export const titles = [
  "",
  "自主招生",
  "名额分配",
  "示范性高中统招",
  "非示范高中统招",
];
export const batches = [1, 2, 3, 4];
export const schema = z.strictObject({
  rules: z.strictObject({
    year: positive,
    L: integer,
    G1: integer,
    delta: positive,
  }),
  schools: z.array(
    z.strictObject({
      id,
      name,
      track: z.union([z.literal(3), z.literal(4)]),
      total: integer,
      second: integer,
    }),
  ),
  middles: z.array(z.strictObject({ id, name })),
  students: z.array(
    z.strictObject({ id, name, middle: id, score: integer, tie: positive }),
  ),
  plans: z.array(
    z.strictObject({
      id,
      school: id,
      batch,
      quota: integer,
      line: integer.optional(),
      middle: id.optional(),
    }),
  ),
  qualifications: z.array(
    z.strictObject({
      id,
      student: id,
      school: id,
      qualified: z.boolean(),
      rank: positive,
    }),
  ),
  preferences: z.array(
    z.strictObject({ student: id, batch, choices: z.array(id).min(1) }),
  ),
});
export type Data = z.infer<typeof schema>;
export type Plan = Data["plans"][number];
export const labels: Record<string, string> = {
  rules: "参数",
  schools: "高中",
  middles: "初中",
  students: "考生",
  plans: "计划",
  qualifications: "资格",
  preferences: "志愿",
  year: "年度",
  L: "最低控制线 L",
  G1: "第一梯度线 G1",
  delta: "梯度间隔",
  id: "编号",
  name: "名称",
  track: "统招批次",
  total: "总计划",
  second: "二批总额",
  middle: "初中",
  school: "高中",
  student: "考生",
  score: "总分",
  tie: "同分序号",
  batch: "批次",
  quota: "名额",
  line: "控制线",
  rank: "考核排名",
  qualified: "有资格",
  choices: "志愿顺序",
};
/** 业务错误保留 HTTP 状态，供路由统一呈现。 */
export class Problem extends Error {
  /** 接收中文原因和响应状态。 */
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
/** 按学校、批次和生源生成唯一投档目标。 */
export function key(school: string, batch: number, middle?: string) {
  return [school, batch, batch === 2 ? middle : ""].join("/");
}
/** 按课程比例拆分第三批学校，尾数留给统招。 */
export function split(total: number, auto: boolean) {
  const first = auto ? Math.floor(total / 10) : 0;
  const second = Math.floor(total / 2);
  return { first, second, third: total - first - second };
}
/** 前 10% 人数向上取整，分界处同分考生全部归入第一梯度。 */
export function firstTierLine(students: Data["students"]) {
  if (!students.length) throw new Problem("请先录入考生");
  const scores = students.map((s) => s.score).sort((a, b) => b - a);
  return scores[Math.ceil(scores.length / 10) - 1];
}
/** 检查结构已知的数据，返回所有关联、唯一性和守恒问题。 */
export function issues(d: Data) {
  const errors: string[] = [];
  const seen = new Set<string>();
  /** 在同一业务范围内检查键唯一性，将冲突追加到错误列表。 */
  function unique(scope: string, value: string) {
    const k = scope + ":" + value;
    if (seen.has(k)) errors.push(scope + "重复：" + value);
    seen.add(k);
  }
  if (d.rules.L > d.rules.G1 || d.rules.delta <= 0)
    errors.push("要求 L ≤ G1 且梯度间隔为正");
  for (const group of [
    "schools",
    "students",
    "middles",
    "plans",
    "qualifications",
  ] as const) {
    for (const r of d[group]) unique(labels[group] + "编号", r.id);
  }
  const students = new Set(d.students.map((s) => s.id));
  const middles = new Set(d.middles.map((m) => m.id));
  const schools = new Map(d.schools.map((s) => [s.id, s]));
  const targets = new Set<string>();
  const schoolBatches = new Set<string>();
  const totals = new Map<
    string,
    { total: number; first: number; second: number }
  >();
  for (const s of d.students) {
    unique("总分和同分序号", s.score + "/" + s.tie);
    if (!middles.has(s.middle)) errors.push(s.id + " 所属初中不存在");
  }
  for (const p of d.plans) {
    const k = key(p.school, p.batch, p.middle);
    unique("计划目标", k);
    targets.add(k);
    schoolBatches.add(p.school + "/" + p.batch);
    const sum = totals.get(p.school) ?? { total: 0, first: 0, second: 0 };
    sum.total += p.quota;
    if (p.batch === 1) sum.first += p.quota;
    if (p.batch === 2) sum.second += p.quota;
    totals.set(p.school, sum);
    if (schools.get(p.school)?.track !== (p.batch === 4 ? 4 : 3))
      errors.push(p.id + " 高中不存在或批次不符");
    if (p.batch === 2 ? !middles.has(p.middle!) : p.middle !== undefined)
      errors.push(p.id + " 只有二批须绑定有效初中");
    if (
      p.quota < 0 ||
      (p.line ?? d.rules.L) < d.rules.L ||
      (p.batch > 2 && p.line !== undefined && p.line !== d.rules.L)
    )
      errors.push(p.id + " 名额或控制线不合法，统招使用 L");
  }
  for (const s of d.schools) {
    const sum = totals.get(s.id) ?? { total: 0, first: 0, second: 0 };
    if (!targets.has(key(s.id, s.track))) errors.push(s.id + " 缺少统招计划");
    if (sum.total !== s.total || sum.second !== s.second)
      errors.push(s.id + " 总计划或二批总额与明细不符");
    if (s.track === 3) {
      const expected = split(s.total, targets.has(key(s.id, 1)));
      // 不足十席的教学样例允许保留一个自招席位，用于演示结转。
      const oneSeat = s.total > 0 && s.total < 10 && sum.first === 1;
      if (sum.first !== expected.first && !oneSeat)
        errors.push(
          s.id + " 自招应按总计划的 10% 分配，应为 " + expected.first + " 人",
        );
      if (sum.second !== expected.second)
        errors.push(
          s.id +
            " 名额分配应按总计划的 50% 分配，应为 " +
            expected.second +
            " 人",
        );
    }
  }
  for (const q of d.qualifications) {
    unique("同校排名", q.school + "/" + q.rank);
    unique("资格", q.school + "/" + q.student);
    if (!students.has(q.student) || !targets.has(key(q.school, 1)))
      errors.push(q.id + " 考生或自招计划不存在");
  }
  for (const p of d.preferences) {
    unique("考生批次", p.student + "/" + p.batch);
    if (!students.has(p.student)) errors.push(p.student + " 考生不存在");
    if (p.choices.length > limits[p.batch])
      errors.push(p.student + " 志愿超限");
    if (new Set(p.choices).size !== p.choices.length)
      errors.push(p.student + " 重复志愿");
    for (const school of p.choices)
      if (!schoolBatches.has(school + "/" + p.batch))
        errors.push(p.student + " 志愿无此批次学校 " + school);
  }
  return errors;
}
/** 校验 JSON 结构和关联，非法输入抛出包含各项原因的业务异常。 */
export function parse(value: unknown): Data {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new Problem(
      result.error.issues
        .map(
          (i) =>
            i.path.map((k) => labels[String(k)] ?? k).join(".") +
            " 格式错误（检查必填项、编号、整数范围及字段）",
        )
        .join("\n"),
    );
  const d = result.data;
  const errors = issues(d);
  if (errors.length) throw new Problem(errors.join("\n"));
  return d;
}
