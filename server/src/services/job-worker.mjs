import { register } from "tsx/esm/api";
// 工作线程单独注册 TypeScript 加载器。
register();
await import("./job-worker.ts");
