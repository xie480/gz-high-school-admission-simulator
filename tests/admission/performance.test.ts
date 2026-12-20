import { test, expect } from "vitest";
import { small } from "../../server/src/db/seed";
import { open, read, save } from "../../server/src/repositories/store";
import { execute, start } from "../../server/src/services/run";

test("连续投档与逐批执行一致，只更新变化的计划", () => {
  const db = open(":memory:");
  try {
    save(db, small);
    const continuous = start(db, "连续");
    const separate = start(db, "逐批");
    db.exec(`
      CREATE TABLE plan_writes(action TEXT);
      CREATE TRIGGER plan_updated AFTER UPDATE ON run_plan_states
        BEGIN INSERT INTO plan_writes VALUES('update'); END;
      CREATE TRIGGER plan_deleted AFTER DELETE ON run_plan_states
        BEGIN INSERT INTO plan_writes VALUES('delete'); END;
    `);
    const before = read(db, continuous);
    execute(db, continuous, false, 1);
    const first = read(db, continuous);
    const changed = first.plans.filter(
      (p, i) => JSON.stringify(p) !== JSON.stringify(before.plans[i]),
    ).length;
    expect(
      db
        .prepare("SELECT COUNT(*) FROM plan_writes WHERE action='update'")
        .pluck()
        .get(),
    ).toBe(changed);
    execute(db, continuous, true, 2);
    for (let batch = 1; batch <= 4; batch++)
      execute(db, separate, false, batch);
    const a = read(db, continuous);
    const b = read(db, separate);
    for (const key of [
      "plans",
      "records",
      "logs",
      "carries",
      "summaries",
    ] as const)
      expect(a[key]).toEqual(b[key]);
    expect(
      db
        .prepare("SELECT COUNT(*) FROM plan_writes WHERE action='delete'")
        .pluck()
        .get(),
    ).toBe(0);
  } finally {
    db.close();
  }
});

test("计划更新后写日志失败时回滚当前批次", () => {
  const db = open(":memory:");
  try {
    save(db, small);
    const id = start(db, "回滚");
    execute(db, id, false, 1);
    const before = read(db, id);
    db.exec(`
      CREATE TRIGGER fail_log BEFORE INSERT ON processing_logs
        WHEN NEW.batch_number=2 BEGIN SELECT RAISE(ABORT, '测试回滚'); END;
    `);
    expect(() => execute(db, id, true, 2)).toThrow(/测试回滚/);
    expect(read(db, id)).toEqual(before);
  } finally {
    db.close();
  }
});
