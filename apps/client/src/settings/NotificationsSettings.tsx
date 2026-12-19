import type { ReactNode } from "react";
import { SettingsSection as Section } from "../components/page-layout.tsx";
import { Button } from "../components/ui/button.tsx";
import { Switch } from "../components/ui/switch.tsx";
import { native } from "../native.ts";
import { UnifiedPushSettings } from "../UnifiedPushSettings.tsx";
import type { UnifiedPushSettingsState } from "../unified-push.ts";
import {
  ErrorMessage,
  SwitchRow,
  type Preferences,
  type Translate,
} from "./shared.tsx";

const choices = [
  [
    "waiting",
    "notifyWaiting",
    "Attention notifications",
    "notifications-waiting",
  ],
  [
    "done",
    "notifyDone",
    "Completion and failure notifications",
    "notifications-done",
  ],
  [
    "repeatedOutput",
    "notifyRepeatedOutput",
    "Notify about repeated output (Experimental)",
    "notifications-repeated-output",
    native.isProductWeb
      ? "Notify this browser when a CLI keeps repeating the same output. Work won’t be interrupted automatically."
      : "Notify this device when a CLI keeps repeating the same output. Work won’t be interrupted automatically.",
  ],
] as const;
type Choice = (typeof choices)[number];

export function NotificationChoices({
  t,
  control,
  preferenceError,
}: {
  t: Translate;
  control: (
    key: Choice[0],
    preference: Choice[1],
  ) => {
    checked: boolean;
    disabled?: boolean;
    onCheckedChange: (checked: boolean) => void;
  };
  preferenceError?: (field: string) => ReactNode;
}) {
  return choices.map(([key, preference, label, action, description]) => (
    <SwitchRow
      key={key}
      label={t(label)}
      description={description && t(description)}
      error={preferenceError?.(preference)}
    >
      <Switch
        aria-label={t(label)}
        data-iori-action={action}
        {...control(key, preference)}
      />
    </SwitchRow>
  ));
}

export function NotificationsSettings({
  preferences,
  mobile,
  unifiedPush,
  notificationError,
  notificationPermissionGranted,
  onPreferencesChange,
  onClearPreferenceField,
  onNotificationPermission,
  preferenceError,
  t,
}: {
  preferences: Preferences;
  mobile: boolean;
  unifiedPush?: UnifiedPushSettingsState;
  notificationError?: boolean;
  notificationPermissionGranted: boolean;
  onPreferencesChange: (change: Partial<Preferences>) => void;
  onClearPreferenceField: () => void;
  onNotificationPermission: () => void;
  preferenceError: (field: string) => ReactNode;
  t: Translate;
}) {
  return (
    <>
      <Section>
        <NotificationChoices
          t={t}
          preferenceError={preferenceError}
          control={(_, key) => ({
            checked: preferences[key],
            onCheckedChange: (checked) => {
              onPreferencesChange({ [key]: checked });
              if (checked) onNotificationPermission();
            },
          })}
        />
      </Section>
      {mobile && unifiedPush && (
        <UnifiedPushSettings
          push={{
            ...unifiedPush,
            choose: (mode, distributor) => {
              onClearPreferenceField();
              unifiedPush.choose(mode, distributor);
            },
          }}
          t={t}
          onNotificationPermission={onNotificationPermission}
        />
      )}
      {notificationError && (
        <div className="mt-4">
          <ErrorMessage
            message={t("Could not set up notifications. Try again.")}
          />
        </div>
      )}
      {mobile && !notificationPermissionGranted && (
        <Button
          variant="outline"
          size="sm"
          className="mt-4"
          data-iori-action="notifications-permission"
          onClick={onNotificationPermission}
        >
          {t("Allow OS notifications")}
        </Button>
      )}
    </>
  );
}
