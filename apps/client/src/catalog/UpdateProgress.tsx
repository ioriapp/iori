import type { MaintenanceStatus } from "@iori/protocol";
import { useEffect, useState } from "react";
import { Button } from "../components/ui/button.tsx";
import { NativeSelect } from "../components/ui/native-fields.tsx";
import {
  HostUpdateCheck,
  HostUpdatesDialog,
} from "../updates/ConnectedHostUpdates.tsx";
import { HostMaintenanceProgress } from "../updates/HostMaintenanceDetails.tsx";
import { inProgress } from "../updates/host-controller.ts";

const host = { publicKey: "first", hostName: "Host 1", addresses: [] };
const second = { publicKey: "second", hostName: "Host 2", addresses: [] };
const stages = [
  "checking",
  "downloading",
  0,
  25,
  75,
  100,
  "installing",
  "restarting",
  "succeeded",
  "failed",
] as const;
const labels = {
  checking: "Checking",
  downloading: "Downloading update",
  installing: "Installing update",
  restarting: "Reconnecting…",
  succeeded: "iori Host updated",
  failed: "Failed",
};

function maintenance(
  stage: (typeof stages)[number],
): MaintenanceStatus | undefined {
  const operation = { kind: "update", operationId: "catalog" } as const;
  if (stage === "checking") return;
  if (typeof stage === "number") {
    return { ...operation, phase: "downloading", received: stage, total: 100 };
  }
  return {
    ...operation,
    phase: stage,
    reason: stage === "failed" ? "verification" : undefined,
  };
}

export function UpdateProgress({ t }: { t: (key: string) => string }) {
  const [trigger, setTrigger] = useState<HTMLButtonElement>();
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const stage = stages[index]!;
  const status = maintenance(stage);
  const finished = stage === "succeeded" || stage === "failed";
  function select(index: number) {
    setPlaying(false);
    setIndex(index);
  }
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => {
      if (stages[index + 1] === "succeeded") setPlaying(false);
      setIndex(index + 1);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [playing, index]);

  const controls = (
    <div className="flex min-w-0 items-center gap-2">
      <NativeSelect
        aria-label={t("Progress")}
        value={index}
        onChange={(event) => select(Number(event.target.value))}
      >
        {stages.map((step, index) => (
          <option key={step} value={index}>
            {typeof step === "number"
              ? `${t(labels.downloading)} ${step}%`
              : t(labels[step])}
          </option>
        ))}
      </NativeSelect>
      <Button
        variant="outline"
        onClick={() => {
          if (finished) setIndex(0);
          setPlaying(!playing);
        }}
      >
        {t(playing ? "Stop" : "Start")}
      </Button>
    </div>
  );
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {controls}
        <Button
          variant="outline"
          onClick={(event) => setTrigger(event.currentTarget)}
        >
          {t("Update iori Host")}
        </Button>
      </div>
      {status ? (
        <HostMaintenanceProgress
          hostKey={host.publicKey}
          status={status}
          pending={inProgress(status)}
          waitingForHost={stage === "restarting"}
          showReconnect={stage === "restarting"}
          onReconnect={() => select(stages.indexOf("succeeded"))}
          t={t}
        />
      ) : (
        <HostUpdateCheck state="checking" t={t} />
      )}
      <HostUpdatesDialog
        open={!!trigger}
        trigger={trigger}
        toolbar={controls}
        items={[
          { host, state: status ? "submitted" : "checking" },
          { host: second, state: "checking" },
        ]}
        operations={status ? { [host.publicKey]: { status } } : {}}
        dismiss={() => setTrigger(undefined)}
        onConfirm={() => {}}
        onOpenTerminal={() => {}}
        onRetry={() => select(0)}
        t={t}
      />
    </>
  );
}
