import { useState } from "react";
import { Input } from "../components/ui/input.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Failure,
  P,
  Original,
  SshOriginal,
  Status,
  Text,
} from "../components/flow/Notice.tsx";
import type { SshPrompt as Prompt } from "./ssh-events.ts";
import { sshPromptText } from "./ssh-errors.ts";

export function SshPrompt({
  prompt,
  t,
  onAnswer,
  onCancel,
}: {
  prompt: Prompt;
  t: (key: string) => string;
  onAnswer: (answer: string) => void;
  onCancel?: (answer: string | null) => void;
}) {
  const value = prompt;
  const [answer, setAnswer] = useState("");
  const hostKey = value.kind === "hostKeyNew";
  const notification = value.kind === "notification";
  const { label, passwordError, firstConnection, host } = sshPromptText(
    prompt,
    t,
  );
  return (
    <div className="grid content-start gap-3" data-iori-state="ssh-prompt">
      {passwordError && (
        <Failure>
          <P>{passwordError}</P>
        </Failure>
      )}
      <form
        className="grid gap-2.5 rounded-md border border-border bg-card p-3"
        onSubmit={(event) => {
          event.preventDefault();
          const value = hostKey ? "yes" : answer;
          setAnswer("");
          onAnswer(value);
        }}
      >
        {hostKey ? (
          <>
            <Text names={[host]}>{firstConnection}</Text>
            {value.fingerprint && (
              <code className="font-mono text-xs [font-variant-ligatures:none] [overflow-wrap:anywhere]">
                {value.fingerprint}
              </code>
            )}
            <SshOriginal t={t}>{prompt.text}</SshOriginal>
          </>
        ) : notification ? (
          <>
            <Status>{t("Touch your security key.")}</Status>
            <SshOriginal t={t}>{prompt.text}</SshOriginal>
          </>
        ) : (
          <>
            {value.kind === "other" || value.kind === "hostKeyChanged" ? (
              <Original>{prompt.text}</Original>
            ) : null}
            <label className="grid min-w-0 gap-2 text-sm">
              <span className="font-medium text-foreground [overflow-wrap:anywhere]">
                {label}
              </span>
              <Input
                type="password"
                autoComplete="off"
                value={answer}
                onChange={(event) => setAnswer(event.target.value)}
                data-iori-field="ssh-answer"
              />
            </label>
          </>
        )}
        {!notification && (
          <div className="flex flex-wrap justify-end gap-2">
            {onCancel && (
              <Button
                type="button"
                variant="outline"
                size="lg"
                onClick={() => {
                  setAnswer("");
                  onCancel(null);
                }}
                data-iori-action="ssh-cancel"
              >
                {t("Do not connect")}
              </Button>
            )}
            <Button type="submit" size="lg" data-iori-action="ssh-answer">
              {t(hostKey ? "Connect" : "Send")}
            </Button>
          </div>
        )}
      </form>
    </div>
  );
}
