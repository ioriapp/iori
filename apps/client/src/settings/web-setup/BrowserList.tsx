import { useEffect, useState } from "react";
import { FieldRow, SettingsSection } from "../../components/page-layout.tsx";
import { Button } from "../../components/ui/button.tsx";
import { native, type WebSetupBrowser } from "../../native.ts";
import { remoteAction, type Remote } from "./actions.ts";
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
  remote,
  revision,
  t,
  dates,
  disabled,
  onRevoke,
}: {
  t: Translate;
  dates: Intl.DateTimeFormat;
  disabled: boolean;
  remote?: Remote;
  revision: number;
  onRevoke: (browser: WebSetupBrowser) => void;
}) {
  const [browsers, setBrowsers] = useState<WebSetupBrowser[]>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    void (
      remote
        ? remoteAction<{ browsers: WebSetupBrowser[] }>(
            remote,
            "browsers_list",
          ).then((result) => result.browsers)
        : native.webSetupBrowsersList()
    ).then(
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
  }, [revision, reload, remote?.id, remote?.session]);
  return (
    <SettingsSection
      title={t("Registered browsers")}
      actions={
        <Button
          variant="outline"
          disabled={disabled}
          onClick={() => setReload((value) => value + 1)}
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
            label={<span className="wrap-anywhere">{browser.name}</span>}
            description={<BrowserDates browser={browser} dates={dates} t={t} />}
          >
            <Button
              variant="outline"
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
