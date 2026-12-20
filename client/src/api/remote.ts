import { useEffect, useState } from "react";
import { api } from "./index";

/** 忽略已切换页面或筛选条件的请求结果。 */
export function useRemote<T>(path: string | null) {
  const [state, set] = useState<{ path: string; value?: T; error?: string }>();
  useEffect(() => {
    if (!path) return;
    let active = true;
    api<T>(path).then(
      (value) => {
        if (active) set({ path, value });
      },
      (error) => {
        if (active) set({ path, error: String(error.message ?? error) });
      },
    );
    return () => {
      active = false;
    };
  }, [path]);
  return state?.path === path ? state : { value: undefined, error: undefined };
}
export function queryPath(
  path: string,
  params: Record<string, string | number | undefined>,
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (value !== undefined && value !== "") query.set(key, String(value));
  return path + (query.size ? "?" + query.toString() : "");
}
