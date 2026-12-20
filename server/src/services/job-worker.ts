import { parentPort, workerData } from "node:worker_threads";
import { open, type DB } from "../repositories/store";
import { compare, execute } from "./run";
import type { JobRequest, WorkerMessage } from "./jobs";

const port = parentPort;
if (!port) throw Error("后台线程缺少消息端口");
const send = (message: WorkerMessage) => port.postMessage(message);
const { path, sourceId, request } = workerData as {
  path: string;
  sourceId: number;
  request: JobRequest;
};
let db: DB | undefined;
try {
  db = open(path);
  const onBatch = (batch: number) => send({ type: "batch", batch });
  const resultId =
    request.action === "compare"
      ? compare(db, sourceId, request.change, onBatch)
      : execute(
          db,
          sourceId,
          request.action === "run-all",
          request.expectedBatch,
          onBatch,
        );
  db.close();
  db = undefined;
  send({ type: "completed", resultId });
} catch (error) {
  if (db?.open) db.close();
  send({
    type: "failed",
    error: error instanceof Error ? error.message : String(error),
  });
}
