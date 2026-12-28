import { useEffect, useRef, useState } from "react";
import { FlowDialog } from "../../components/flow/FlowDialog.tsx";
import { Failure, Status } from "../../components/flow/Notice.tsx";
import { SshPrompt } from "../../host-setup/SshPrompt.tsx";
import type {
  SshFailure,
  SshPrompt as Prompt,
} from "../../host-setup/ssh-events.ts";
import { failureMessage, shellArgument } from "../../host-setup/ssh-errors.ts";
import { native, type WebSetupRemoteEnv } from "../../native.ts";
import { randomUuid } from "../../random-uuid.ts";
import type { Translate } from "../shared.tsx";
import { CopyValue } from "./Fields.tsx";

type Attempt = {
  session: string;
  destination: string;
  prompt?: Prompt;
  failure?: SshFailure;
};

function disconnect(session: string) {
  void native.webSetupSshDisconnect(session).catch(() => {});
}

// The settings page owns the connections. Opening the page or switching
// between saved targets never initiates a connection.
export function useWebSsh(t: Translate) {
  const [attempt, setAttempt] = useState<Attempt>();
  const retry = useRef<((again: boolean) => void) | undefined>(undefined);
  const connecting = useRef<string | undefined>(undefined);
  const sessions = useRef(new Set<string>());
  const [, setLost] = useState<string>();
  const listener = useRef<Promise<() => void> | undefined>(undefined);
  function cancel() {
    retry.current?.(false);
    const id = connecting.current;
    connecting.current = undefined;
    if (id) void native.sshCancel(id).catch(() => {});
    setAttempt(undefined);
  }
  function release(session?: string) {
    if (session && sessions.current.delete(session)) disconnect(session);
  }
  useEffect(
    () => () => {
      cancel();
      for (const session of sessions.current) release(session);
      void listener.current?.then(
        (stop) => stop(),
        () => {},
      );
      listener.current = undefined;
    },
    [],
  );

  async function connect(
    destination: string,
  ): Promise<WebSetupRemoteEnv | undefined> {
    const session = randomUuid();
    connecting.current = session;
    setAttempt({ session, destination });
    try {
      listener.current ??= native.onSshSetup(({ session: id, value }) => {
        if (value.type === "closed" && sessions.current.has(id)) {
          release(id);
          setLost(id);
          return;
        }
        if (id !== connecting.current) return;
        if (value.type === "prompt") {
          setAttempt((current) =>
            current?.session === id
              ? { ...current, prompt: value.prompt }
              : current,
          );
        } else if (value.type === "promptClosed") {
          setAttempt((current) =>
            current?.prompt?.id === value.id
              ? { ...current, prompt: undefined }
              : current,
          );
        }
      });
      try {
        await listener.current;
      } catch (cause) {
        listener.current = undefined;
        throw cause;
      }
      if (connecting.current !== session) return;
      const next = await native.webSetupSshConnect(destination, session);
      if (connecting.current !== session) {
        disconnect(session);
        return;
      }
      sessions.current.add(session);
      setAttempt(undefined);
      return next;
    } catch (cause) {
      if (connecting.current !== session) return;
      const failure: SshFailure =
        typeof cause === "object" && cause && "kind" in cause
          ? (cause as SshFailure)
          : { kind: "probe", detail: "" };
      if (failure.kind === "cancelled" || failure.kind === "declined") {
        setAttempt(undefined);
        return;
      }
      connecting.current = undefined;
      // Resume the original caller with the new session, including when the
      // connection was requested by an action on a saved target.
      const again = await new Promise<boolean>((resolve) => {
        retry.current = resolve;
        setAttempt({ session, destination, failure });
      });
      retry.current = undefined;
      if (again) return connect(destination);
    } finally {
      if (connecting.current === session) connecting.current = undefined;
    }
  }

  const { failure, prompt, destination = "" } = attempt ?? {};
  const dialog = attempt && (
    <FlowDialog
      kind="setup"
      t={t}
      title={t("SSH destination")}
      description={destination}
      panel={
        failure ? (
          <Failure>
            <p>
              {failure.kind === "clientMissing"
                ? t(
                    "OpenSSH Client was not found. Install OpenSSH Client and try again.",
                  )
                : failureMessage(failure, destination, t)}
            </p>
            {failure.kind === "hostKeyChanged" && failure.address && (
              <CopyValue
                value={`ssh-keygen -R ${shellArgument(failure.address)}`}
                label="Copy command"
                t={t}
              />
            )}
          </Failure>
        ) : prompt ? (
          <SshPrompt
            key={prompt.id}
            prompt={prompt.host ? prompt : { ...prompt, host: destination }}
            t={t}
            onAnswer={(answer) =>
              void native.sshAnswer(prompt.id, answer).catch(cancel)
            }
            onCancel={cancel}
          />
        ) : (
          <Status>{t("Connecting")}</Status>
        )
      }
      footer={{
        primary: failure ? t("Retry") : null,
        onPrimary: () => retry.current?.(true),
        cancel: t(failure ? "Close" : "Cancel"),
        onCancel: cancel,
      }}
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    />
  );
  return {
    dialog,
    connect,
    release,
    active: (session: string) => sessions.current.has(session),
  };
}
