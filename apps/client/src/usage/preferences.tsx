import { createContext, useContext, useState } from "react";
import type { UsageWindowSelection } from "@iori/protocol";
export type UsageDisplay = "remaining" | "used";
export const UsagePreferences = createContext<{
  display: UsageDisplay;
  windows: Record<string, UsageWindowSelection>;
  setWindow: (cliId: string, selected?: UsageWindowSelection) => void;
}>({
  display: "used",
  windows: {},
  setWindow: () => {},
});
export const useUsagePreferences = () => useContext(UsagePreferences);

// UsageButtons is keyed by Host. Keep the saved CLI even while its usage
// is unavailable, so an automatic fallback never changes the preference.
export function useMobileUsageCli(hostKey: string) {
  const key = `iori-mobile-usage-cli-${hostKey}`;
  const [cliId, setCliId] = useState(() => {
    try {
      return localStorage.getItem(key) ?? "";
    } catch {
      return "";
    }
  });
  const selectCli = (id: string) => {
    setCliId(id);
    try {
      if (id) localStorage.setItem(key, id);
      else localStorage.removeItem(key);
    } catch {
      // The choice still applies while this view is open.
    }
  };
  return { cliId, selectCli };
}
