import { useCallback, useEffect, useRef, useState } from "react";
import type { CliModels, CliSummary } from "@iori/protocol";
import { connection } from "../connection.ts";

export type ModelCatalog = CliModels & { requestFailed?: boolean };

export function useCliModels(
  hostKey: string,
  clis: CliSummary[],
  active: boolean,
) {
  const [catalogs, setCatalogs] = useState<Record<string, ModelCatalog>>({});
  const [loadingModels, setLoadingModels] = useState<Record<string, boolean>>(
    {},
  );
  const modelRequests = useRef(new Map<string, Promise<void>>());

  const loadModels = useCallback(
    (id: string) => {
      const pending = modelRequests.current.get(id);
      if (pending) return pending;
      setLoadingModels((current) => ({ ...current, [id]: true }));
      const request = (async () => {
        try {
          const result = await connection.requestHost(hostKey, "cli.models", {
            cliId: id,
          });
          if (!result?.ok) throw new Error();
          setCatalogs((current) => ({
            ...current,
            [id]: result.result,
          }));
        } catch {
          setCatalogs((current) => ({
            ...current,
            [id]: {
              models: current[id]?.models ?? [],
              ...(current[id]?.serviceTiers
                ? { serviceTiers: current[id]?.serviceTiers }
                : {}),
              ...(current[id]?.options ? { options: current[id].options } : {}),
              permissions: current[id]?.permissions ?? [],
              requestFailed: true,
            },
          }));
        } finally {
          modelRequests.current.delete(id);
          setLoadingModels((current) => ({ ...current, [id]: false }));
        }
      })();
      modelRequests.current.set(id, request);
      return request;
    },
    [hostKey],
  );

  const cliIds = clis
    .map((cli) => cli.id)
    .sort()
    .join("\0");

  useEffect(() => {
    setCatalogs((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([id]) =>
          clis.some((cli) => cli.id === id),
        ),
      ),
    );
    if (active) for (const cli of clis) void loadModels(cli.id);
  }, [active, cliIds, loadModels]);

  return { catalogs, loadingModels, loadModels };
}
