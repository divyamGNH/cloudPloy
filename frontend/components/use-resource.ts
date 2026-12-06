"use client";

import { useCallback, useEffect, useState } from "react";
import { request } from "@/lib/api";

export function useResource<T>(path: string, refreshInterval?: number) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ key: string; path: string; data?: T; error?: unknown }>();
  const key = `${path}:${revision}`;

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function load() {
      try {
        const data = await request<T>(path, { signal: controller.signal });
        if (!controller.signal.aborted) setState({ key, path, data });
      } catch (error) {
        if (!controller.signal.aborted) setState((previous) => ({
          key, path, error, data: previous?.path === path ? previous.data : undefined,
        }));
      } finally {
        schedule();
      }
    }

    function schedule() {
      if (!refreshInterval || controller.signal.aborted) return;
      timer = setTimeout(() => {
        if (document.hidden) schedule();
        else void load();
      }, refreshInterval);
    }

    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [key, path, refreshInterval]);

  const reload = useCallback(() => setRevision((value) => value + 1), []);
  return { data: state?.path === path ? state.data : undefined, error: state?.key === key ? state.error : undefined, loading: state?.key !== key, reload };
}
