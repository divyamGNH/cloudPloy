"use client";

import { useCallback, useEffect, useState } from "react";
import { request } from "@/lib/api";

export function useResource<T>(path: string) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ key: string; path: string; data?: T; error?: unknown }>();
  const key = `${path}:${revision}`;

  useEffect(() => {
    const controller = new AbortController();
    request<T>(path, { signal: controller.signal }).then(
      (data) => { if (!controller.signal.aborted) setState({ key, path, data }); },
      (error: unknown) => {
        if (!controller.signal.aborted) setState((previous) => ({
          key, path, error, data: previous?.path === path ? previous.data : undefined,
        }));
      },
    );
    return () => controller.abort();
  }, [key, path]);

  const reload = useCallback(() => setRevision((value) => value + 1), []);
  return { data: state?.path === path ? state.data : undefined, error: state?.key === key ? state.error : undefined, loading: state?.key !== key, reload };
}
