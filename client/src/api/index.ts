export type { Run } from "../../../server/src/services/run";
export type {
  RunOverview,
  ResultRow,
  StudentView,
  LogView,
  Page,
  PlanStatistic,
} from "../../../server/src/services/views";
export type { Meta } from "../../../server/src/repositories/store";
export type { Job, JobRequest } from "../../../server/src/services/jobs";
export type DatasetSummary = NonNullable<
  ReturnType<
    typeof import("../../../server/src/repositories/store").datasetSummary
  >
>;
/** 请求本地服务，非成功响应显示后端给出的原因。 */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(
    "/api/" + path,
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw Error("投档服务未返回数据，请确认后端已启动，再刷新页面。");
  }
  const value = await response.json();
  if (!response.ok) throw new ApiError(value.error.message, response.status);
  return value;
}
export type Task = (fn: () => Promise<void>) => void;
