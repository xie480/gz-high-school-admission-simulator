<h1 align="center">Simplified Guangzhou Public High School Admission Simulator</h1>

<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>

A standalone classroom demo. All applicants, schools, and scores are fictional examples and do not represent policy for any actual year. The system does not connect to registration platforms or external data services.

## Run Locally

Verified on Windows x64, Node.js 22.13.1, and npm 10.9.2. Run commands from the project root. If PowerShell blocks npm.ps1, use the npm.cmd commands below.

```powershell
npm.cmd install
npm.cmd run db:init
npm.cmd run db:seed
npm.cmd run dev
```

Open the [development page](http://127.0.0.1:5173). Express uses 127.0.0.1:3000 and Vite proxies /api. The first installation requires internet access to fetch dependencies; subsequent runs can be offline. The service creates tables at startup; with an empty database, click “载入初始数据” (Load initial data) on the home page. If dependencies and data already exist, only the last command is needed.

During local installation the better-sqlite3 11.10.0 prebuilt binary download timed out, and there was no working Visual Studio C++ build environment. If you encounter the same problem, use the mirror configuration verified in this session and reinstall in the current PowerShell session.

```powershell
$env:npm_config_better_sqlite3_binary_host_mirror='https://npmmirror.com/mirrors/better-sqlite3'
npm.cmd install --prefer-offline --no-audit --no-fund
```

### Testing and Production Preview

```powershell
npm.cmd test
npm.cmd run build
npm.cmd start
```

The build checks TypeScript, then builds React. Express serves both the page and API for preview: [local preview](http://127.0.0.1:3000) and [health check](http://127.0.0.1:3000/api/health). Development and preview use the same backend port by default; press Ctrl+C in the terminal running the service before switching. Alternatively, set distinct PORT and DB_PATH values for preview in another terminal.

| Environment variable | Default behavior |
| --- | --- |
| DB_PATH | data/admission-demo.sqlite; initialization, seed, and service must use the same path |
| PORT | 3000; the development proxy points to this port |
| DEMO_DIST | Project dist directory; build and preview must match. This verification used D:/Codex/admission/dist |
| DEMO_CACHE | Vite's default cache; this verification used D:/Codex/admission/vite |

## Classroom Demonstration

Before the demo, see the [database ER diagram, fields, and constraints](docs/数据库设计.md). The following steps start with the 16-applicant sample.

1. On Overview, verify 16 applicants, 2 middle schools, 4 high schools, and 8 plans. Open “投档模拟” (Admission simulation), name the run, and create a snapshot.
2. Run batch 1. S07 ranks first in the assessment but scores 749, below the 750 cutoff; S08 is not eligible. B1's one seat transfers to B3, increasing its remaining capacity from 3 to 4.
3. Run batch 2. S04 is admitted by A2X, and S05 and S06 by B2X. S07 cannot use middle school Y's remaining seats. B2Y's last seat transfers to B3, increasing its remaining capacity to 5.
4. Click “完整运行” (Full run) to finish all batches. The four batches admit 0, 3, 6, and 5 applicants respectively. Open “录取结果” (Admission results), filter by school, middle school, plan, and batch, and search S02 or S16 to view the reason. Under “计划统计与结转” (Plan statistics and transfers), verify 14 admitted, 2 not admitted, zero remaining seats, and two transfers. CSV exports all applicants from the current snapshot, including rejected applicants and processing explanations.
5. In “滑档对照” (Preference comparison), select “S01 · 第四批录取” and submit its prefilled preferences. Change S01's batch-3 preference from B to A; the result changes from batch-4 Nanyu to batch-3 Qingchuan. Then select “S02 · 高分滑档”; change S02's batch-3 preferences from B, A to A, B, changing the result from no admission to Qingchuan. Both comparisons restart from the original snapshot; reopen either record from Overview.
6. In “基础数据” (Base data), edit an applicant name, click “应用到草稿” (Apply to draft), then “保存全部” (Save all). Reopen the completed run: its name still comes from the old snapshot. Create a new snapshot to see the revised name.

[Small dataset and IDs](data/demo-seed.json) · [Manual expectations before implementation](tests/fixtures/人工预期.md) · [Rule tests](tests/admission/core.test.ts) · [Boundary and rollback tests](tests/admission/boundary.test.ts) · [HTTP and 1,000-applicant verification](tests/admission/api.test.ts) · [Pagination, export, and migration tests](tests/admission/views.test.ts)

### 150,000-Applicant Demonstration

1. In Admission simulation, click “新建 15 万人演示快照” (Create a 150,000-person demo snapshot). Confirmation creates a separate run; existing base data and historical runs remain unchanged. Every confirmation creates a new snapshot, and a fully completed run uses about 500 MB on disk. Reopen an existing run for repeated demonstrations.
2. Click Full run, then View results. The generator uses fixed seed 20261212 and includes 150 high schools, 500 middle schools, 150,000 fictional applicants, and 37,725 plans. The parameters are fixed to year 2026, L = 600, G1 = 720, gap = 40. The demo snapshot does not read customized parameters from the editor.
3. In “高中汇总” (High school summary), search 海棠高中150校 (Haitang High School 150); verify 1,000 total seats, 706 admissions, and 294 remaining. Under Plan statistics and transfers, select 海棠高中75校 and 青云初中500校; only H74M499 should remain. Filtering by middle school switches to batch 2. A zero balance can also result from transferred-out seats; consult the transfer-out column.
4. Open “录取名单” (Admission list), search K150000, and view the reason. CSV exports every applicant. Partial/full runs and preference comparisons execute in a background worker thread. The page shows processed batches; browsing is available while tasks run. Ordinary admission can resume from its committed batches after interruption; failed preference comparisons must be submitted again.

## Manage Data

- Export saved JSON from Base data as a format example. Use fictional data only. IDs accept only letters, digits, hyphens, and underscores; update related records when IDs change. Enter the batch-2 total in the high school table and each middle school allocation in the plan table. Preferences use high school IDs, listed in order and comma-separated, one row per applicant per batch. Delete the row when there are no preferences.
- Select parameters, middle schools, high schools, applicants, plans, eligibility, and preferences in order. Make cross-table edits on the same page, then save together after validation passes. JSON import and generation of 1,000 applicants replace the draft first and write to the database only on save. Refresh discards the draft; saving current data preserves history.
- “生成千人数据” (Generate 1,000 applicants) uses fixed seed 20261212 to create 10 middle schools, 8 high schools, and 1,000 applicants. Save the data, then create a separate run snapshot. Named cases appear only in full runs of the original small dataset and their corresponding comparisons. Import data/demo-seed.json to recover the small sample without losing history.
- Overview, admission results, plan statistics, and processing logs for large datasets load on demand; detailed views support pagination. CSV exports in chunks. Preference comparisons can be queried by applicant ID and batch.
- Startup automatically adds log query fields and creates indices for older databases. Initial startup may be slow with extensive logs; stop the service and back up the SQLite file before upgrading.
- The file database uses SQLite WAL, making committed results readable during background writes. Before backup, stop the service and close all database connections. Only one background task runs per database at a time.
- Submit background jobs through `POST /api/simulations/:id/jobs` and query progress through `GET /api/jobs/:jobId`. Existing synchronous APIs remain available.
- db:init can be rerun. db:seed does not overwrite existing data. **npm.cmd run db:reset-demo immediately clears base data and all run history from the current DB_PATH and restores the small sample.** “重置数据” (Reset data) on the home page requires two confirmations. JSON includes base data only; to preserve history, stop the service and back up the SQLite file.

## Rules and Limitations

- Enter G1 manually, or calculate it from the top 10% of scores under Base data → Parameters. Round the number of applicants upward and use the score at that rank as the cutoff; all applicants tied at that score enter the first tier. If the calculated value is below L, keep the existing parameter. Use G1 = 720 for the small demo. Batches 2–4 compare tier first, then preference order; for the same round and plan, compare score first, then tie-break order. Batch 1 uses eligibility, plan cutoff, and internal school assessment rank. Each applicant can be admitted at most once per run.
- Schools participating in batch 3 with a batch-1 plan reserve 10% of total seats for independent admissions; batch 2 allocates 50%. Both round down; the remainder belongs to batch 3. To demonstrate transfers, one independent-admission seat is allowed when the total plan is below 10. Import, save, snapshot creation, and preference comparison all validate ratios. Old snapshots remain viewable; adjust nonconforming older data in Base data before creating a new run.
- Plan completion uses the starting allocation plus transferred-in seats as denominator. School-wide and global completion use original total allocations as denominator. The lowest score and last-ranked applicant are shown as “None” for plans with no admissions. High school summary covers all batches for that school; within-school transfers do not increase total seats.
- Local single-user SQLite persistence. JSON imports are limited to 64 MB, other JSON requests to 10 MB. Import replaces current base data and does not support incremental merging. Editing larger datasets still requires loading the full base dataset.
- Concurrent collaboration, authentication, real-world policy, supplementary admissions, private schools, and vocational school admissions are not supported. Do not expose the service to the public internet. Other operating systems, Node ABIs, and large-scale concurrency have not been verified.
- Stack: React, Vite, Express, TypeScript, better-sqlite3, and Vitest. The backend starts via tsx. AI assisted with code, tests, and documentation; the Pearl River illustration on the home page was generated by Image2. Original course materials and local process documents remain in the working directory and are not committed by default.
