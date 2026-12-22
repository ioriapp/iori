import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { renderSnippetBody, type Snippet } from "@iori/protocol";
import { Button } from "../components/ui/button.tsx";
import {
  DialogBody,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "../components/ui/dialog.tsx";
import { Input } from "../components/ui/input.tsx";

export function SnippetValues({
  snippet,
  names,
  error,
  onInsert,
  onBack,
  onCancel,
  t,
}: {
  snippet: Snippet;
  names: string[];
  error?: string;
  onInsert: (text: string) => void;
  onBack: () => void;
  onCancel: () => void;
  t: (key: string) => string;
}) {
  const [values, setValues] = useState(new Map<string, string>());
  const text = renderSnippetBody(
    snippet.body,
    Object.fromEntries(
      names.map((name) => {
        const value = values.get(name);
        return [name, value?.trim() ? value : ""];
      }),
    ),
    snippet.placeholders,
  );
  return (
    <>
      <DialogHeader>
        <DialogTitle
          aria-label={snippet.name}
          className="flex min-w-0 items-start gap-2"
        >
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("Back")}
            onClick={onBack}
          >
            <ArrowLeft />
          </Button>
          <span className="max-h-[25dvh] overflow-y-auto py-1 [overflow-wrap:anywhere]">
            {snippet.name}
          </span>
        </DialogTitle>
      </DialogHeader>
      <form
        className="contents"
        onSubmit={(event) => {
          event.preventDefault();
          onInsert(text);
        }}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            (event.nativeEvent.isComposing || event.keyCode === 229)
          )
            event.preventDefault();
        }}
      >
        <DialogBody className="grid-cols-1 content-start">
          {names.map((name, index) => (
            <label
              key={name}
              className="grid min-w-0 gap-1 [overflow-wrap:anywhere]"
            >
              {name}
              <Input
                autoComplete="off"
                autoFocus={index === 0}
                className="mobile:h-11"
                value={values.get(name) ?? ""}
                onChange={(event) =>
                  setValues(new Map(values).set(name, event.target.value))
                }
              />
            </label>
          ))}
          <pre className="m-0 min-w-0 border-t border-border pt-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
            {text}
          </pre>
        </DialogBody>
        {error && (
          <p role="alert" className="text-status-failed-text">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t("Cancel")}
          </Button>
          <Button type="submit">{t("Insert")}</Button>
        </DialogFooter>
      </form>
    </>
  );
}
