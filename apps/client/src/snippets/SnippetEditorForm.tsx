import {
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from "react";
import { ArrowLeft } from "lucide-react";
import {
  extractSnippetPlaceholders,
  isValidSnippetPlaceholderName,
  type Snippet,
  type SnippetSaveResult,
} from "@iori/protocol";
import { UnsavedChangesDialog } from "../components/UnsavedChangesDialog.tsx";
import { Badge } from "../components/ui/badge.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../components/ui/collapsible.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogBody,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "../components/ui/dialog.tsx";
import { Input } from "../components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.tsx";
import { Switch } from "../components/ui/switch.tsx";
import { Textarea } from "../components/ui/textarea.tsx";
import { connection } from "../connection.ts";
import type { SnippetEntry, SnippetHost } from "./snippets-model.ts";

type Conflict = Extract<SnippetSaveResult, { conflict: string }>;
type Translate = (key: string) => string;

export function SnippetEditorForm({
  hosts,
  initialHost,
  entry,
  draft,
  requestClose,
  onClose,
  onBack,
  t,
}: {
  hosts: SnippetHost[];
  initialHost: string;
  entry?: SnippetEntry;
  draft?: string;
  requestClose: Ref<() => void>;
  onClose: () => void;
  onBack: (saved?: SnippetEntry) => void;
  t: Translate;
}) {
  const [hostKey, setHostKey] = useState(initialHost);
  const [original, setOriginal] = useState(entry?.snippet);
  const [name, setName] = useState(original?.name ?? "");
  const [body, setBody] = useState(original?.body ?? draft ?? "");
  const [placeholders, setPlaceholders] = useState(
    original?.placeholders ?? true,
  );
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string>();
  const [nameError, setNameError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [leave, setLeave] = useState<"back" | "close">();
  const [conflict, setConflict] = useState<Conflict>();
  const nameInput = useRef<HTMLInputElement>(null);
  const bodyInput = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const focusNameOnClose = useRef(false);
  const title = original ? t("Edit") : t("New snippet…").replace(/…$/u, "");
  const host = hosts.find((item) => item.hostKey === hostKey);
  const connected = hosts.filter((item) => item.connected);
  const dirty =
    name !== (original?.name ?? "") ||
    body !== (original?.body ?? "") ||
    placeholders !== (original?.placeholders ?? true);
  const names = extractSnippetPlaceholders(body, placeholders);
  const exit = (to: "back" | "close") => (to === "back" ? onBack() : onClose());
  function requestExit(to: "back" | "close") {
    if (saving) return;
    if (dirty) setLeave(to);
    else exit(to);
  }
  useImperativeHandle(requestClose, () => () => requestExit("close"));

  function selectName() {
    nameInput.current?.focus();
    nameInput.current?.select();
  }
  useLayoutEffect(() => {
    if (nameError) selectName();
  }, [nameError]);
  useLayoutEffect(() => {
    const caret = pendingCaret.current;
    if (caret === null) return;
    pendingCaret.current = null;
    bodyInput.current?.focus();
    bodyInput.current?.setSelectionRange(caret, caret);
  }, [adding]);

  function reload(current: Snippet) {
    setOriginal(current);
    setName(current.name);
    setBody(current.body);
    setPlaceholders(current.placeholders ?? true);
    setConflict(undefined);
    setError(undefined);
    setAdding(false);
  }
  async function save(base: Snippet | undefined, closeAfter = false) {
    if (saving || !host?.connected) return;
    setLeave(undefined);
    setConflict(undefined);
    setError(undefined);
    setNameError(undefined);
    if (!name.trim()) {
      setNameError(t("Enter a name."));
      nameInput.current?.focus();
      return;
    }
    if (!body.trim()) {
      setError(t("{field} is required").replace("{field}", t("Body")));
      bodyInput.current?.focus();
      return;
    }
    setSaving(true);
    const response = await connection
      .saveSnippet(hostKey, {
        ...(base ? { id: base.id, baseVersion: base.version } : {}),
        definition: { name: name.trim(), body, placeholders },
      })
      .catch(() => undefined);
    setSaving(false);
    if (!response?.ok) {
      if (response?.error.code === "already_exists")
        setNameError(t("An item with this name already exists."));
      else setError(t("Could not save."));
    } else if ("conflict" in response.result) setConflict(response.result);
    else if (closeAfter) onClose();
    else onBack({ hostKey, snippet: response.result.snippet });
  }
  function saveOnEnter(
    event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) {
    if (
      event.key !== "Enter" ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229 ||
      (event.currentTarget === bodyInput.current &&
        !event.ctrlKey &&
        !event.metaKey)
    )
      return;
    event.preventDefault();
    if (dirty) void save(original);
  }
  function insertPlaceholder(value: string) {
    const input = bodyInput.current;
    if (!input || !isValidSnippetPlaceholderName(value)) return;
    const placeholder = "{{" + value + "}}";
    pendingCaret.current = input.selectionStart + placeholder.length;
    setBody(
      input.value.slice(0, input.selectionStart) +
        placeholder +
        input.value.slice(input.selectionEnd),
    );
    setAdding(false);
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle aria-label={title} className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("Back")}
            disabled={saving}
            onClick={() => requestExit("back")}
          >
            <ArrowLeft />
          </Button>
          <span className="min-w-0 flex-1">{title}</span>
        </DialogTitle>
      </DialogHeader>
      {error && (
        <p className="text-status-failed-text" role="alert">
          {error}
        </p>
      )}
      <DialogBody className="grid-cols-1 content-start">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <span>{t("Host")}</span>
          {!original && (connected.length > 1 || !host?.connected) ? (
            <Select
              value={hostKey}
              disabled={saving}
              onValueChange={(key) => {
                setHostKey(key);
                setNameError(undefined);
              }}
            >
              <SelectTrigger aria-label={t("Host")} className="min-w-0">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {hosts
                  .filter((item) => item.connected || item.hostKey === hostKey)
                  .map((item) => (
                    <SelectItem
                      key={item.hostKey}
                      value={item.hostKey}
                      disabled={!item.connected}
                    >
                      {item.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          ) : (
            <span className="min-w-0 wrap-anywhere">{host?.name}</span>
          )}
          {!host?.connected && (
            <span className="text-muted-foreground">{t("Disconnected")}</span>
          )}
        </div>
        <div className="grid min-w-0 gap-1">
          <label className="grid min-w-0 gap-1">
            {t("Name")}
            <Input
              ref={nameInput}
              autoFocus
              autoComplete="off"
              className="mobile:h-11"
              disabled={saving}
              value={name}
              aria-invalid={!!nameError}
              onKeyDown={saveOnEnter}
              onChange={(event) => {
                setName(event.target.value);
                setNameError(undefined);
              }}
            />
          </label>
          {nameError && (
            <p className="text-xs text-status-failed-text" role="alert">
              {nameError}
            </p>
          )}
        </div>
        <div className="grid min-w-0 gap-2">
          <label className="grid min-w-0 gap-1">
            {t("Body")}
            <Textarea
              ref={bodyInput}
              className="h-36 field-sizing-fixed resize-none overflow-y-auto font-mono whitespace-pre-wrap wrap-anywhere"
              value={body}
              disabled={saving}
              onKeyDown={saveOnEnter}
              onChange={(event) => setBody(event.target.value)}
            />
          </label>
          <Collapsible
            open={adding}
            onOpenChange={setAdding}
            className="grid min-w-0 gap-2"
          >
            <CollapsibleTrigger asChild>
              <Button
                variant="outline"
                className="justify-self-start"
                disabled={saving}
              >
                {t("Insert placeholder…")}
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent inert={!adding}>
              <PlaceholderPicker
                names={extractSnippetPlaceholders(body)}
                disabled={saving}
                onInsert={insertPlaceholder}
                t={t}
              />
            </CollapsibleContent>
          </Collapsible>
        </div>
        <div className="grid min-w-0 gap-1">
          <label className="flex items-center justify-between gap-2">
            {t("Placeholders")}
            <Switch
              checked={placeholders}
              disabled={saving}
              onCheckedChange={setPlaceholders}
            />
          </label>
          <p className="text-xs text-muted-foreground">
            {t("Replace {{name}} in the body with values entered on insert.")}
          </p>
          {!!names.length && (
            <div className="flex flex-wrap gap-1">
              {names.map((value) => (
                <Badge
                  key={value}
                  variant="outline"
                  className="h-auto max-w-full whitespace-normal wrap-anywhere"
                >
                  {value}
                </Badge>
              ))}
            </div>
          )}
        </div>
        <p className="border-t border-border pt-3 text-xs text-muted-foreground">
          {t(
            "Shared with other devices connected to this Host. Don't save passwords, API keys, or tokens.",
          )}
        </p>
      </DialogBody>
      <DialogFooter>
        <Button
          pending={saving}
          disabled={!dirty || !host?.connected}
          onClick={() => void save(original)}
        >
          {t("Save")}
        </Button>
      </DialogFooter>
      <UnsavedChangesDialog
        open={!!leave}
        t={t}
        onCancel={() => setLeave(undefined)}
        onDiscard={() => leave && exit(leave)}
        onSave={() => {
          if (!host?.connected) {
            setLeave(undefined);
            setError(t("Disconnected"));
            return;
          }
          void save(original, leave === "close");
        }}
      />
      {conflict && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setConflict(undefined);
          }}
        >
          <DialogContent
            className="sm:max-w-xl"
            onCloseAutoFocus={(event) => {
              if (!focusNameOnClose.current) return;
              event.preventDefault();
              focusNameOnClose.current = false;
              selectName();
            }}
            {...(conflict.conflict === "deleted"
              ? { "aria-describedby": undefined }
              : {})}
          >
            <DialogHeader>
              <DialogTitle>
                {t(
                  conflict.conflict === "changed"
                    ? "This snippet has changed."
                    : "This snippet was deleted.",
                )}
              </DialogTitle>
              {conflict.conflict === "changed" && (
                <DialogDescription>
                  {t(
                    "Reloading discards your unsaved changes. Overwriting discards the external changes.",
                  )}
                </DialogDescription>
              )}
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConflict(undefined)}>
                {t("Cancel")}
              </Button>
              {conflict.conflict === "changed" ? (
                <>
                  <Button
                    variant="outline"
                    onClick={() => reload(conflict.current)}
                  >
                    {t("Reload")}
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={!host?.connected}
                    onClick={() => void save(conflict.current)}
                  >
                    {t("Overwrite")}
                  </Button>
                </>
              ) : (
                <Button variant="destructive" onClick={() => onBack()}>
                  {t("Discard changes")}
                </Button>
              )}
              <Button
                disabled={!host?.connected}
                onClick={() => {
                  focusNameOnClose.current = true;
                  setOriginal(undefined);
                  setConflict(undefined);
                }}
              >
                {t("Save as new snippet")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function PlaceholderPicker({
  names,
  disabled,
  onInsert,
  t,
}: {
  names: string[];
  disabled: boolean;
  onInsert: (name: string) => void;
  t: Translate;
}) {
  const [value, setValue] = useState("");
  return (
    <div className="grid min-w-0 gap-1">
      <div className="flex items-center gap-2">
        <Input
          autoFocus
          autoComplete="off"
          aria-label={t("Name")}
          placeholder={t("Name")}
          className="mobile:h-11"
          value={value}
          disabled={disabled}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.nativeEvent.isComposing &&
              event.keyCode !== 229
            ) {
              event.preventDefault();
              onInsert(value);
            }
          }}
        />
        <Button
          variant="outline"
          disabled={disabled || !isValidSnippetPlaceholderName(value)}
          onClick={() => onInsert(value)}
        >
          {t("Insert")}
        </Button>
      </div>
      {!!names.length && (
        <div className="flex flex-wrap gap-1">
          {names.map((name) => (
            <Button
              key={name}
              variant="secondary"
              size="xs"
              className="h-auto min-h-6 max-w-full whitespace-normal wrap-anywhere"
              disabled={disabled}
              onClick={() => onInsert(name)}
            >
              {name}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
