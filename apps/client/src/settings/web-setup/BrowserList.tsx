import type { WebSetupBrowser } from "../../native.ts";
import type { Translate } from "../shared.tsx";
export function BrowserDates({
  browser,
  dates,
  t,
}: {
  browser: WebSetupBrowser;
  dates: Intl.DateTimeFormat;
  t: Translate;
}) {
  return (
    <>
      {t("Registered at")} {dates.format(browser.createdAt)} · {t("Last used")}{" "}
      {dates.format(browser.lastUsedAt)}
    </>
  );
}
