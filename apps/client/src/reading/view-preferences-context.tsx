import { createContext, useContext, useMemo, type ReactNode } from "react";
import {
  DEFAULT_READING_VIEW_PREFERENCES,
  type ReadingViewPreferences,
} from "./view-preferences.ts";

type Update = (patch: Partial<ReadingViewPreferences>) => void;

const ReadingViewPreferencesContext = createContext<{
  preferences: ReadingViewPreferences;
  update: Update;
}>({
  preferences: DEFAULT_READING_VIEW_PREFERENCES,
  update: () => {},
});

export function ReadingViewPreferencesProvider({
  value,
  onChange,
  children,
}: {
  value: ReadingViewPreferences;
  onChange: Update;
  children: ReactNode;
}) {
  const context = useMemo(
    () => ({ preferences: value, update: onChange }),
    [value, onChange],
  );
  return (
    <ReadingViewPreferencesContext.Provider value={context}>
      {children}
    </ReadingViewPreferencesContext.Provider>
  );
}

export const useReadingViewPreferences = () =>
  useContext(ReadingViewPreferencesContext);
