import { useCallback, useEffect, useRef, useState } from "react";
import { native, type WebSetupStatus } from "../../native.ts";

export function useWebSetupStatus(enabled: boolean) {
  const [status, setStatus] = useState<WebSetupStatus>();
  const [failed, setFailed] = useState(false);
  const reads = useRef(0);
  const refresh = useCallback(async () => {
    const revision = ++reads.current;
    setFailed(false);
    try {
      const next = await native.webSetupStatus();
      if (revision !== reads.current) return;
      setStatus(next);
      return next;
    } catch {
      if (revision === reads.current) setFailed(true);
    }
  }, []);
  useEffect(() => {
    if (enabled && !native.isProductWeb) void refresh();
    else {
      setStatus(undefined);
      setFailed(false);
    }
    return () => {
      reads.current++;
    };
  }, [enabled, refresh]);
  return { status, failed, refresh };
}
