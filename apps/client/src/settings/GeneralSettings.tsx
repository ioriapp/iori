import { ExternalEditorGeneralSettings } from "../external-editor/ExternalEditorGeneralSettings.tsx";
import type { ReactNode } from "react";
import { SettingsSection as Section } from "../components/page-layout.tsx";
import { Switch } from "../components/ui/switch.tsx";
import { UpdateSettings } from "../updates/UpdateSettings.tsx";
import { SwitchRow, type Preferences, type Translate } from "./shared.tsx";

export function GeneralSettings({
  canCloseToExit,
  preferences,
  onPreferencesChange,
  preferenceError,
  t,
}: {
  canCloseToExit: boolean;
  preferences: Preferences;
  onPreferencesChange: (change: Partial<Preferences>) => void;
  preferenceError: (field: string) => ReactNode;
  t: Translate;
}) {
  return (
    <>
      {canCloseToExit && (
        <Section>
          <SwitchRow
            label={t("Exit when the main window closes")}
            description={t(
              "When this is off, iori keeps running in the notification area.",
            )}
            error={preferenceError("closeToExit")}
          >
            <Switch
              checked={preferences.closeToExit}
              onCheckedChange={(closeToExit) =>
                onPreferencesChange({ closeToExit })
              }
              aria-label={t("Exit when the main window closes")}
              data-iori-action="general-close-to-exit"
            />
          </SwitchRow>
        </Section>
      )}
      <ExternalEditorGeneralSettings
        defaultEditorId={preferences.externalEditor}
        onDefaultEditorChange={(externalEditor) =>
          onPreferencesChange({ externalEditor })
        }
        preferenceError={preferenceError}
        t={t}
      />
      <UpdateSettings
        t={t}
        receiveDevelopmentVersions={
          preferences.receiveDevelopmentVersions ?? false
        }
        onDevelopmentVersionsChange={(receiveDevelopmentVersions) =>
          onPreferencesChange({ receiveDevelopmentVersions })
        }
        preferenceError={preferenceError("receiveDevelopmentVersions")}
      />
    </>
  );
}
