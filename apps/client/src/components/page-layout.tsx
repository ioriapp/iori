import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ComponentProps, KeyboardEvent, ReactNode } from "react";
import type { ResultByMethod } from "@iori/protocol";
import type { HostResponse } from "../connection.ts";
import { AlertCircle, RotateCcw } from "lucide-react";
import { cn } from "cn";
import { AsyncState } from "./AsyncState.tsx";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";

// Only successful reads live for the lifetime of the settings dialog. Editor
// drafts, credentials and pending actions stay in their target's form.
type SettingsData = Pick<
  ResultByMethod,
  | "github.accounts"
  | "forge.sites"
  | "workspace.commands.get"
  | "workspace.files.get"
  | "repository.git.settings"
  | "browserPreview.status"
> & {
  sshDestination: { value: string | null };
  "terminal.list": Pick<
    ResultByMethod["terminal.list"],
    "shells" | "defaultShell"
  >;
};
const Snapshots = createContext<Map<string, Partial<SettingsData>> | undefined>(
  undefined,
);

export function SettingsSnapshots({ children }: { children: ReactNode }) {
  const [cache] = useState(() => new Map<string, Partial<SettingsData>>());
  return <Snapshots.Provider value={cache}>{children}</Snapshots.Provider>;
}

export function useSettingsSnapshot<M extends keyof SettingsData>(
  method: M,
  hostKey: string | undefined,
  current: SettingsData[M] | undefined,
  path?: string,
) {
  const cache = useContext(Snapshots);
  const key = JSON.stringify([hostKey, path]);
  useLayoutEffect(() => {
    if (!cache || !hostKey || !current) return;
    const entry = cache.get(key) ?? {};
    entry[method] = current;
    cache.set(key, entry);
  }, [cache, key, hostKey, method, current]);
  return current ?? cache?.get(key)?.[method];
}

export function useSettingsRead<M extends keyof SettingsData>(
  method: M,
  hostKey: string,
  request: () => Promise<HostResponse<SettingsData[M]>>,
  path?: string,
) {
  const [result, setResult] = useState<{
    request: typeof request;
    data?: SettingsData[M];
    failed: boolean;
  }>();
  const active = result?.request === request ? result : undefined;
  const data = useSettingsSnapshot(method, hostKey, active?.data, path);
  const generation = useRef(0);
  const apply = useCallback(
    (value: SettingsData[M]) => {
      // A live change or a completed save supersedes earlier reads.
      generation.current++;
      setResult({ request, data: value, failed: false });
    },
    [request],
  );
  const load = useCallback(async () => {
    const revision = ++generation.current;
    const response = await request().catch(() => undefined);
    if (revision !== generation.current) return;
    if (response?.ok) apply(response.result);
    else
      setResult((previous) => ({
        request,
        data: previous?.request === request ? previous.data : undefined,
        failed: true,
      }));
  }, [request, apply]);
  useLayoutEffect(
    () => () => {
      generation.current++;
    },
    [request],
  );
  useEffect(() => {
    void load();
  }, [load]);
  return { data, failed: !!active?.failed, load, apply };
}

// The one page heading for Settings and the Teams pages. FlatPageHeader
// (SectionLayout.tsx) adds the bottom rule that the Teams detail pages use.
export function PageHeader({
  title,
  description,
  actions,
  back,
  bordered = false,
  className,
  ...props
}: Omit<ComponentProps<"header">, "title"> & {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: ReactNode;
  bordered?: boolean;
}) {
  return (
    <header
      className={cn(
        "flex min-w-0 flex-col gap-2 pb-4",
        bordered && "border-b border-border",
        className,
      )}
      {...props}
    >
      {back && <div className="min-w-0">{back}</div>}
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <h1
            title={typeof title === "string" ? title : undefined}
            onPointerEnter={(event) => {
              event.currentTarget.title = event.currentTarget.textContent ?? "";
            }}
            className="truncate font-heading text-lg font-semibold tracking-tight text-foreground"
          >
            {title}
          </h1>
          {description && (
            <p className="mt-1 text-xs text-muted-foreground">{description}</p>
          )}
        </div>
        {actions && (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            {actions}
          </div>
        )}
      </div>
    </header>
  );
}

export function PageBody({
  className = "",
  width = "settings",
  ...props
}: ComponentProps<"div"> & {
  width?: "settings" | "editor" | "full";
}) {
  return (
    <div
      className={cn(
        "page-body mx-auto w-full min-w-0",
        width === "settings" && "max-w-170",
        width === "editor" && "max-w-240",
        width === "full" && "max-w-none",
        "[&_[data-slot=toggle-group-item][data-state=on]]:border-primary/55 [&_[data-slot=toggle-group-item][data-state=on]]:bg-primary/18 [&_[data-slot=toggle-group-item][data-state=on]]:font-semibold",
        "[&_button[aria-pressed=true]]:border-primary/55 [&_button[aria-pressed=true]]:bg-primary/18 [&_button[aria-pressed=true]]:font-semibold",
        className,
      )}
      {...props}
    />
  );
}

export function saveOnEnter(
  event: KeyboardEvent<HTMLElement>,
  onSave?: () => void,
) {
  if (
    !onSave ||
    event.defaultPrevented ||
    event.key !== "Enter" ||
    event.nativeEvent.isComposing ||
    !event.currentTarget.contains(event.target as Node)
  )
    return;
  const target = event.target;
  if (
    (target instanceof HTMLInputElement && target.type !== "checkbox") ||
    (target instanceof HTMLTextAreaElement && event.ctrlKey)
  ) {
    event.preventDefault();
    onSave();
  }
}

// A chapter owns its separator. The first section never adds a second one,
// even when it renders a heading or arrives after a conditional section.
export function SettingsChapter({
  title,
  children,
  ...props
}: Omit<ComponentProps<"section">, "title" | "className"> & {
  title?: ReactNode;
}) {
  return (
    <section
      {...props}
      className="mt-7 min-w-0 border-t border-border pt-7 first:mt-0 first:border-t-0 first:pt-0"
    >
      {title && (
        <h2 className="mb-4 scroll-mt-4 font-heading text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
          {title}
        </h2>
      )}
      <div className="[&>.settings-section:first-child>.section-body]:border-t-0">
        {children}
      </div>
    </section>
  );
}

export function SettingsSection({
  status,
  bodyClassName,
  framed = false,
  belowTabs = false,
  flush = false,
  title,
  actions,
  description,
  children,
  className = "",
  onSave,
  onKeyDown,
  ...props
}: Omit<ComponentProps<"section">, "title"> & {
  title?: ReactNode;
  status?: ReactNode;
  bodyClassName?: string;
  framed?: boolean;
  belowTabs?: boolean;
  flush?: boolean;
  actions?: ReactNode;
  description?: ReactNode;
  onSave?: () => void;
}) {
  return (
    <section
      className={cn(
        "settings-section flex min-w-0 flex-col",
        !flush && "layout-section [&+.layout-section]:mt-7",
        className,
      )}
      {...props}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        saveOnEnter(event, onSave);
      }}
    >
      {(title || description || actions || status) && (
        <div className="section-heading flex min-w-0 flex-wrap items-start justify-between gap-2 pb-3">
          <div className="min-w-0 flex-1">
            {title && (
              <h2 className="m-0 font-heading text-sm font-semibold text-foreground">
                {title}
              </h2>
            )}
            {description && (
              <p className="page-description mt-0.5 mb-0 text-xs leading-relaxed font-normal text-muted-foreground">
                {description}
              </p>
            )}
          </div>
          {(actions || status) && (
            <div className="page-actions flex shrink-0 flex-wrap items-center justify-end gap-2">
              {status}
              {actions}
            </div>
          )}
        </div>
      )}
      <div
        className={cn(
          "section-body flex min-w-0 flex-col divide-y divide-border-subtle border-border",
          framed ? "rounded-md border" : "border-t",
          !flush &&
            "[&>*]:m-0 [&>*]:min-w-0 [&>*:not([data-slot=collapsible]):not(.section-rows):not([data-section-flush])]:py-3",
          "[&_.section-rows]:divide-y [&_.section-rows]:divide-border-subtle [&_.section-rows]:py-0 [&_.section-rows>*]:py-3",
          "[&_code]:font-mono [&_code]:[font-variant-ligatures:none]",
          belowTabs && "mobile:border-t-0",
          bodyClassName,
        )}
      >
        {children}
      </div>
    </section>
  );
}

export function FieldRow({
  label,
  description,
  error,
  children,
  className = "",
  stacked = false,
  hideLabel = false,
  ...props
}: ComponentProps<"div"> & {
  label?: ReactNode;
  description?: ReactNode;
  error?: ReactNode;
  stacked?: boolean;
  hideLabel?: boolean;
}) {
  return (
    <div
      className={cn(
        "field-row min-w-0",
        stacked
          ? "field-stacked flex flex-col items-stretch gap-2"
          : "flex flex-wrap items-center justify-between gap-x-4 gap-y-2",
        "[&.field-code_input]:font-mono [&.field-code_input]:[font-variant-ligatures:none] [&.field-code_textarea]:font-mono [&.field-code_textarea]:[font-variant-ligatures:none]",
        className,
      )}
      {...props}
    >
      {label !== undefined || description !== undefined ? (
        <>
          {(!hideLabel || description) && (
            <div
              className={cn(
                "field-copy min-w-0 max-w-full text-sm font-medium text-foreground",
                !stacked && "flex-1 max-md:has-[>p]:basis-full",
                "[&>:first-child]:wrap-break-word [&>:first-child]:[word-break:auto-phrase]",
              )}
            >
              <span className={hideLabel ? "sr-only" : undefined}>{label}</span>
              {description && (
                <p className="page-description mt-0.5 mb-0 text-xs leading-relaxed font-normal text-muted-foreground [word-break:auto-phrase]">
                  {description}
                </p>
              )}
            </div>
          )}
          <div
            className={cn(
              "field-control flex min-w-0 max-w-full items-center gap-2 empty:hidden",
              stacked
                ? "w-full flex-col items-stretch [&_input]:w-full [&_input]:min-w-0 [&_textarea]:min-h-[calc(3lh+1rem)] [&_textarea]:w-full [&_textarea]:min-w-0"
                : "ml-auto shrink-0 justify-end",
            )}
          >
            {children}
          </div>
          {error}
        </>
      ) : (
        <>
          {children}
          {error}
        </>
      )}
    </div>
  );
}

export function SaveResult({
  message,
  error,
  state,
  inline = false,
}: {
  message?: ReactNode;
  error?: boolean;
  state?: string;
  inline?: boolean;
}) {
  if (!message) return null;
  return (
    <div
      className={cn(
        inline ? "page-save-result" : "section-save-result",
        "min-w-0 text-xs leading-relaxed wrap-anywhere",
        error ? "text-status-failed-text" : "text-status-running-text",
      )}
      role={error ? "alert" : "status"}
      data-iori-state={message && !error ? state : undefined}
    >
      {message}
    </div>
  );
}

export function SectionSave({
  t,
  message,
  error,
  state,
  busy,
  action,
  onSave,
  disabled,
  dirty,
  onDiscard,
  discardAction,
  buttonClassName,
  className,
  saveLabel,
  discardLabel,
  start,
  children,
}: {
  t: (key: string) => string;
  message?: ReactNode;
  error?: boolean;
  state?: string;
  busy?: boolean;
  action?: string;
  disabled?: boolean;
  dirty?: boolean;
  onDiscard?: () => void;
  discardAction?: string;
  buttonClassName?: string;
  className?: string;
  saveLabel?: string;
  discardLabel?: string;
  start?: ReactNode;
  onSave: () => void;
  children?: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  // Saving with Enter from a field can leave the result below the fold.
  useEffect(() => {
    if (message) row.current?.scrollIntoView({ block: "nearest" });
  }, [message]);
  const saveDisabled = Boolean(disabled) || (dirty !== undefined && !dirty);
  return (
    <div
      className={cn(
        "section-save flex flex-wrap items-center justify-between gap-2 pt-3",
        className,
      )}
      ref={row}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        {message ? (
          <SaveResult message={message} error={error} state={state} />
        ) : dirty ? (
          <Badge variant="waiting">{t("Unsaved changes")}</Badge>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
        {start}
        {dirty && onDiscard && (
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            data-iori-action={discardAction}
            onClick={onDiscard}
          >
            {discardLabel ?? t("Discard changes")}
          </Button>
        )}
        <Button
          type="button"
          pending={busy}
          disabled={saveDisabled}
          className={buttonClassName}
          data-iori-action={action}
          onClick={onSave}
        >
          {saveLabel ?? t("Save")}
        </Button>
        {children}
      </div>
    </div>
  );
}

// The compact loading line occupies the first row of the list.
export function SettingsLoading({ rows = 1 }: { rows?: number }) {
  return (
    <div data-settings-loading="" data-section-flush="">
      <AsyncState
        compact
        mode="loading"
        skeletonRows={rows - 1}
        emptyTitle=""
        errorTitle=""
        className={cn("border-y-0 px-0", rows === 1 && "py-2")}
      >
        {null}
      </AsyncState>
    </div>
  );
}

export function LoadRecovery({
  message,
  retryLabel,
  onRetry,
}: {
  message: string;
  retryLabel: string;
  onRetry: () => void;
}) {
  return (
    <div
      className="settings-recovery flex flex-wrap items-center justify-between gap-3 rounded-md border border-status-failed-border bg-status-failed-bg/35 px-4 py-3 text-xs text-status-failed-text"
      role="alert"
    >
      <div className="flex min-w-0 items-center gap-2">
        <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
        <p className="m-0 text-foreground wrap-anywhere">{message}</p>
      </div>
      <Button variant="outline" onClick={onRetry}>
        <RotateCcw className="size-3.5" aria-hidden="true" />
        {retryLabel}
      </Button>
    </div>
  );
}

// The Teams editor places its own controls and row spacing inside each section.
export function FlatPageHeader({
  bordered = true,
  ...props
}: ComponentProps<typeof PageHeader>) {
  return <PageHeader bordered={bordered} {...props} />;
}
export function FlatSection(props: ComponentProps<typeof SettingsSection>) {
  return <SettingsSection flush {...props} />;
}
export function FlatSettingRow({
  label,
  htmlFor,
  error,
  className,
  ...props
}: ComponentProps<typeof FieldRow> & { htmlFor?: string }) {
  return (
    <FieldRow
      {...props}
      className={cn("py-3", className)}
      label={htmlFor ? <label htmlFor={htmlFor}>{label}</label> : label}
      error={
        error && (
          <p
            role="alert"
            data-iori-state="error"
            className="w-full text-xs text-status-failed-text"
          >
            {error}
          </p>
        )
      }
    />
  );
}
export function FlatSectionSave({
  children,
  className,
  ...props
}: ComponentProps<typeof SectionSave>) {
  return (
    <SectionSave
      {...props}
      start={children}
      className={cn("border-t border-border", className)}
    />
  );
}
