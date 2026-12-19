import { useEffect, useId, useSyncExternalStore } from "react";
import { SettingsSection } from "./components/page-layout.tsx";
import { Button } from "./components/ui/button.tsx";
import { Switch } from "./components/ui/switch.tsx";
import { NotificationChoices } from "./settings/NotificationsSettings.tsx";
import { ErrorMessage, SwitchRow, type Translate } from "./settings/shared.tsx";
import { webPush, type WebPushOperation } from "./web-push.ts";

const instructions = {
  insecure: "Connect over HTTPS to receive push notifications.",
  homeScreen:
    "Choose Add to Home Screen in the Share menu, turn on Open as Web App, then open iori from the Home Screen.",
  unsupported: "This browser doesn’t support push notifications.",
  denied: "Allow notifications for this site in your browser settings.",
  deviceDenied: "Allow notifications for iori in your device settings.",
};

export function WebPushSettings({
  t,
  onSaved,
}: {
  t: Translate;
  onSaved: () => void;
}) {
  const { config, pending, blocked, failed } = useSyncExternalStore(
    webPush.subscribe,
    webPush.getSnapshot,
  );
  const descriptionId = useId();
  const statusId = useId();

  useEffect(() => {
    const check = () => {
      if (document.visibilityState === "visible")
        void webPush.run({ kind: "check" });
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  const save = async (operation: WebPushOperation) => {
    if (await webPush.run(operation)) onSaved();
  };
  const checking =
    pending.includes("check") || (!config && !blocked && !failed);
  const subscribing = pending.includes("subscribe");
  const stopping = pending.includes("unsubscribe");
  const status = checking
    ? "Checking"
    : blocked
      ? instructions[blocked]
      : subscribing
        ? "Setting up notifications"
        : stopping
          ? "Turning off notifications"
          : undefined;
  const label = t("Receive push notifications in this browser");
  const choices = config?.enabled ? config.settings : undefined;
  const failedChoice =
    failed && "checked" in failed
      ? {
          waiting: "notifyWaiting",
          done: "notifyDone",
          repeatedOutput: "notifyRepeatedOutput",
        }[failed.kind]
      : undefined;
  const retry = failed && (
    <div className="flex w-full flex-wrap items-center gap-2">
      <ErrorMessage
        message={t(
          failed.kind === "check"
            ? "Could not check notification settings."
            : failed.kind === "unsubscribe"
              ? "Could not turn off notifications."
              : failed.kind === "subscribe"
                ? "Could not set up notifications."
                : "Could not save notification settings.",
        )}
      />
      <Button size="sm" variant="outline" onClick={() => void save(failed)}>
        {t("Retry")}
      </Button>
    </div>
  );

  return (
    <SettingsSection>
      <SwitchRow
        label={label}
        description={
          <span id={descriptionId}>
            {t(
              "Depending on your browser, notifications go through servers operated by Apple, Google, or other providers. Notification content is encrypted. Notifications may show part of a conversation.",
            )}
          </span>
        }
        error={
          status ? (
            <p
              id={statusId}
              role="status"
              className="m-0 w-full text-xs leading-relaxed text-muted-foreground"
            >
              {t(status)}
            </p>
          ) : (
            !failedChoice && retry
          )
        }
      >
        <Switch
          aria-label={label}
          aria-describedby={
            status ? descriptionId + " " + statusId : descriptionId
          }
          data-iori-action="web-push"
          checked={Boolean(choices)}
          disabled={!config || !!blocked || checking || subscribing || stopping}
          onCheckedChange={(checked) =>
            void save({ kind: checked ? "subscribe" : "unsubscribe" })
          }
        />
      </SwitchRow>
      {choices && (
        <>
          <NotificationChoices
            t={t}
            preferenceError={(field) => field === failedChoice && retry}
            control={(key) => ({
              checked: choices[key],
              disabled: checking || stopping || pending.includes(key),
              onCheckedChange: (checked) => void save({ kind: key, checked }),
            })}
          />
          {!choices.waiting && !choices.done && !choices.repeatedOutput && (
            <p
              role="status"
              className="text-xs leading-relaxed text-muted-foreground"
            >
              {t("Choose which notifications to receive.")}
            </p>
          )}
        </>
      )}
    </SettingsSection>
  );
}
