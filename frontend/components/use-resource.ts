"use client";

import { useEffect, useState } from "react";
import { request } from "@/lib/api";

export function useResource<T>(path: string) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ key: string; data?: T; error?: unknown }>();
  const key = `${path}:${revision}`;

  useEffect(() => {
    const controller = new AbortController();
    request<T>(path, { signal: controller.signal }).then(
      (data) => { if (!controller.signal.aborted) setState({ key, data }); },
      (error: unknown) => { if (!controller.signal.aborted) setState({ key, error }); },
    );
    return () => controller.abort();
  }, [key, path]);

  return { ...(state?.key === key ? state : undefined), reload: () => setRevision((value) => value + 1) };
}
