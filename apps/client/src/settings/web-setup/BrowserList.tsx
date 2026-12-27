import { useEffect, useState } from "react";
import { FieldRow, SettingsSection } from "../../components/page-layout.tsx";
import { Button } from "../../components/ui/button.tsx";
import { native, type WebSetupBrowser } from "../../native.ts";
import { ErrorMessage, type Translate } from "../shared.tsx";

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

export function BrowserList({
  t,
  dates,
  disabled,
  onRevoke,
}: {
  t: Translate;
  dates: Intl.DateTimeFormat;
  disabled: boolean;
  onRevoke: (browser: WebSetupBrowser) => void;
}) {
  const [browsers, setBrowsers] = useState<WebSetupBrowser[]>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    void native.webSetupBrowsersList().then(
      (items) => {
        if (active) {
          setBrowsers(items);
          setFailed(false);
        }
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [revision]);
  return (
    <SettingsSection
      title={t("Registered browsers")}
      actions={
        <Button
          variant="outline"
          size="sm"
          onClick={() => setRevision((value) => value + 1)}
        >
          {t("Reload")}
        </Button>
      }
    >
      {failed && (
        <ErrorMessage
          message={t("Could not load the list of browsers. Retry.")}
        />
      )}
      {!browsers && !failed && <p role="status">{t("Loading")}</p>}
      <div role="list" className="section-rows">
        {browsers?.map((browser) => (
          <FieldRow
            key={browser.id}
            role="listitem"
            label={
              <span className="[overflow-wrap:anywhere]">{browser.name}</span>
            }
            description={<BrowserDates browser={browser} dates={dates} t={t} />}
          >
            <Button
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => onRevoke(browser)}
            >
              {t("Revoke registration")}
            </Button>
          </FieldRow>
        ))}
      </div>
    </SettingsSection>
  );
}
