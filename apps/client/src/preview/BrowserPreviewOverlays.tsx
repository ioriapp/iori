import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, CornerDownLeft, Delete, X } from "lucide-react";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Spinner } from "../components/ui/spinner.tsx";
import {
  previewErrorMessage,
  previewTextInput,
  type CompositionState,
} from "./browser-preview-helpers.ts";
import type {
  BrowserPreviewStrings,
  PreviewEvent,
  SendPreview,
} from "./types.ts";

type Props = {
  strings: BrowserPreviewStrings;
  send: SendPreview;
  onDismiss: () => void;
};

export function PreviewBlocked({
  strings: s,
  send,
  onDismiss,
  event,
}: Props & { event: PreviewEvent<"blocked"> }) {
  const allow = (scope: "tab" | "worktree") => {
    send({ type: "allowOrigin", origin: event.origin, scope });
    onDismiss();
  };
  return (
    <div
      role="status"
      className="flex shrink-0 flex-wrap items-center gap-1 border-b border-status-waiting-border bg-status-waiting-bg px-2 py-1 text-xs"
    >
      <span className="mr-auto [overflow-wrap:anywhere]">
        {s.blocked(event.origin)}
      </span>
      <div className="flex flex-wrap items-center gap-1">
        {event.canAllow && event.kind !== "forbidden" && (
          <>
            <Button size="sm" variant="outline" onClick={() => allow("tab")}>
              {s.tab}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => allow("worktree")}
            >
              {s.worktree}
            </Button>
          </>
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={s.close}
          onClick={onDismiss}
        >
          <X />
        </Button>
      </div>
    </div>
  );
}

function PageOverlay({
  label,
  children,
  onDismiss,
}: {
  label: string;
  children: ReactNode;
  onDismiss: () => void;
}) {
  return (
    <div
      className="absolute inset-0 flex overflow-auto bg-scrim p-3"
      onClick={(e) => {
        if (e.currentTarget === e.target) onDismiss();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          onDismiss();
        }
      }}
    >
      <div
        role="dialog"
        aria-label={label}
        className="m-auto flex w-full max-w-sm flex-col gap-3 rounded-lg border bg-popover p-4 text-sm text-popover-foreground shadow-lg [overflow-wrap:anywhere]"
      >
        {children}
      </div>
    </div>
  );
}

export function PreviewDialog({
  strings: s,
  send,
  onDismiss,
  event,
}: Props & { event: PreviewEvent<"dialog"> }) {
  const prompt = useRef<HTMLInputElement>(null);
  const alert = event.dialogType === "alert";
  return (
    <PageOverlay label={event.origin} onDismiss={onDismiss}>
      <strong>{event.origin}</strong>
      <p className="whitespace-pre-wrap">{event.message}</p>
      {event.dialogType === "prompt" && (
        <Input
          ref={prompt}
          aria-label={event.message}
          autoFocus
          defaultValue={event.defaultPrompt}
        />
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {!alert && (
          <Button
            autoFocus={event.dialogType !== "prompt"}
            variant="outline"
            onClick={onDismiss}
          >
            {s.cancel}
          </Button>
        )}
        <Button
          autoFocus={alert}
          onClick={() =>
            send({
              type: "dialogResponse",
              dialogId: event.dialogId,
              accept: true,
              promptText: prompt.current?.value,
            })
          }
        >
          OK
        </Button>
      </div>
    </PageOverlay>
  );
}

export function PreviewSelect({
  strings: s,
  send,
  onDismiss,
  event,
}: Props & { event: PreviewEvent<"selectPopup"> }) {
  const selected =
    event.options.find(
      (option) => option.index === event.selectedIndex && !option.disabled,
    ) ?? event.options.find((option) => !option.disabled);
  return (
    <PageOverlay label={s.title} onDismiss={onDismiss}>
      <div
        className="flex flex-col gap-1"
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          e.stopPropagation();
          const choices = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>(
              "button:enabled",
            ),
          );
          const index = choices.findIndex((button) => button === e.target);
          choices[index + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
        }}
      >
        {event.options.map((option) => (
          <Button
            className="h-auto min-h-8 justify-start py-2 text-left text-wrap"
            key={option.index}
            autoFocus={selected === option}
            aria-pressed={option.index === event.selectedIndex}
            disabled={option.disabled}
            variant={
              option.index === event.selectedIndex ? "secondary" : "ghost"
            }
            onClick={() =>
              send({
                type: "chooseSelect",
                selectId: event.selectId,
                selectedIndex: option.index,
              })
            }
          >
            {option.label}
          </Button>
        ))}
      </div>
      <Button autoFocus={!selected} variant="outline" onClick={onDismiss}>
        {s.cancel}
      </Button>
    </PageOverlay>
  );
}

const codes = {
  Enter: 13,
  Backspace: 8,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
};
type ActionKey = keyof typeof codes;

export function PreviewKeyboard({
  strings: s,
  send,
  onDismiss,
  focus,
}: Props & { focus?: PreviewEvent<"focus"> }) {
  const composition = useRef<CompositionState>({ composing: false });
  const input = useRef<HTMLInputElement>(null);
  const password = focus?.inputType === "password";
  function key(key: ActionKey) {
    for (const action of ["down", "up"] as const)
      send({
        type: "key",
        action,
        key,
        code: key,
        keyCode: codes[key],
        text: key === "Enter" && action === "down" ? "\r" : undefined,
      });
  }
  function commit(
    type: "compositionstart" | "compositionend" | "input",
    text: string,
  ) {
    const result = previewTextInput(composition.current, type, text);
    composition.current = result.state;
    if (result.insert) send({ type: "insertText", text: result.insert });
    if (!result.state.composing && input.current) input.current.value = "";
  }
  // 一部のソフトウェアキーボードは keydown にキー名を渡さない。
  useEffect(() => {
    const field = input.current;
    if (!field) return;
    function beforeInput(event: InputEvent) {
      if (
        event.isComposing ||
        composition.current.composing ||
        !event.cancelable
      )
        return;
      if (
        event.inputType === "deleteContentBackward" ||
        event.inputType === "insertLineBreak"
      ) {
        event.preventDefault();
        key(
          event.inputType === "deleteContentBackward" ? "Backspace" : "Enter",
        );
      }
    }
    field.addEventListener("beforeinput", beforeInput);
    return () => field.removeEventListener("beforeinput", beforeInput);
  });
  const control = (name: ActionKey, icon: ReactNode) => (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={name}
      className="min-h-[40px] min-w-[40px]"
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => key(name)}
    >
      {icon}
    </Button>
  );
  return (
    <div className="flex shrink-0 items-center border-t bg-background px-1">
      <Input
        ref={input}
        autoFocus
        type={password ? "password" : "text"}
        aria-label={s.keyboard}
        className="min-h-[40px] flex-1"
        autoComplete={password ? "new-password" : "off"}
        autoCapitalize="none"
        spellCheck={false}
        autoCorrect="off"
        inputMode={
          (focus?.inputMode ||
            { email: "email", number: "decimal", tel: "tel", url: "url" }[
              focus?.inputType ?? ""
            ]) as ComponentProps<"input">["inputMode"]
        }
        enterKeyHint={
          focus?.enterKeyHint as ComponentProps<"input">["enterKeyHint"]
        }
        onCompositionStart={() => commit("compositionstart", "")}
        onCompositionEnd={(e) => commit("compositionend", e.data)}
        onInput={(e) => {
          const event = e.nativeEvent as InputEvent;
          if (event.isComposing) return;
          if (
            !composition.current.composing &&
            event.inputType === "deleteContentBackward"
          )
            key("Backspace");
          else commit("input", e.currentTarget.value);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || composition.current.composing)
            return;
          composition.current = { composing: false };
          if (Object.hasOwn(codes, e.key)) {
            e.preventDefault();
            key(e.key as ActionKey);
          } else if (e.key === "Escape") onDismiss();
        }}
      />
      {control("ArrowLeft", <ArrowLeft />)}
      {control("ArrowRight", <ArrowRight />)}
      {control("Backspace", <Delete />)}
      {control("Enter", <CornerDownLeft />)}
      <Button
        size="icon-sm"
        variant="ghost"
        className="min-h-[40px] min-w-[40px]"
        aria-label={s.close}
        onClick={onDismiss}
      >
        <X />
      </Button>
    </div>
  );
}

export function PreviewNotice({
  children,
  strings: s,
  onDismiss,
}: {
  children: ReactNode;
  strings: BrowserPreviewStrings;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      className="flex shrink-0 items-center justify-between gap-1 border-t bg-background px-2 text-xs"
    >
      {children}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={s.close}
        onClick={onDismiss}
      >
        <X />
      </Button>
    </div>
  );
}

export type PreviewFailure =
  | { kind: "expired"; idle?: boolean }
  | { kind: "refused"; address: string }
  | { kind: "crashed" }
  | { kind: "failed"; code?: string };
export function PreviewRecovery({
  strings: s,
  hostName,
  failure,
  onRetry,
  onOpenTerminal,
}: {
  strings: BrowserPreviewStrings;
  hostName: string;
  failure?: PreviewFailure;
  onRetry: () => void;
  onOpenTerminal: () => void;
}) {
  if (!failure)
    return (
      <div
        role="status"
        className="absolute inset-x-0 top-0 flex items-center justify-center gap-2 bg-background/90 py-2 text-xs"
      >
        <Spinner />
        {s.reconnecting}
      </div>
    );
  const { kind } = failure;
  return (
    <div className="absolute inset-0 flex overflow-auto bg-background p-4">
      <div
        role="alert"
        className="m-auto flex max-w-sm flex-col gap-3 text-sm [overflow-wrap:anywhere]"
      >
        {kind === "refused" ? (
          <>
            <strong>{s.refused(failure.address)}</strong>
            <p>{s.checkServer(hostName)}</p>
          </>
        ) : kind === "expired" ? (
          failure.idle ? (
            s.expired
          ) : (
            s.ended
          )
        ) : (
          previewErrorMessage(s, kind === "failed" ? failure.code : undefined)
        )}
        <div className="flex flex-wrap gap-2">
          <Button onClick={onRetry}>
            {kind === "expired"
              ? s.reopen
              : kind === "crashed"
                ? s.reloadPage
                : s.retry}
          </Button>
          {kind === "refused" && (
            <Button variant="outline" onClick={onOpenTerminal}>
              {s.terminal}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
