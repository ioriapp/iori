import { useRef, useState, type ReactNode } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Keyboard,
  Minus,
  Plus,
  RotateCw,
  X,
} from "lucide-react";
import { normalizeBrowserPreviewUrl } from "@iori/protocol";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import { useUiTranslation } from "../components/use-ui-translation.ts";
import {
  copyPreviewPrompt,
  usePreviewShares,
} from "./BrowserPreviewShareBar.tsx";
import {
  compactPreviewAddress,
  stepPreviewZoom,
} from "./browser-preview-helpers.ts";
import {
  viewportWidths,
  type BrowserPreviewStrings,
  type BrowserPreviewViewportMode,
  type SendPreview,
} from "./types.ts";

export type BrowserPreviewToolbarProps = {
  strings: BrowserPreviewStrings;
  tabId: string;
  onShare: (trigger: HTMLButtonElement | null) => void;
  mobile: boolean;
  disabled: boolean;
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  mode: BrowserPreviewViewportMode;
  onMode: (mode: BrowserPreviewViewportMode) => void;
  zoom: number;
  onZoom: (zoom: number) => void;
  send: SendPreview;
  onKeyboard: () => void;
  onCopy: (address?: string) => void;
  onPaste: () => void;
  onClear: () => void;
  onClose: () => void;
};

export function BrowserPreviewToolbar({
  strings: s,
  tabId,
  onShare,
  mobile,
  disabled,
  url,
  loading,
  canGoBack,
  canGoForward,
  mode,
  onMode,
  zoom,
  onZoom,
  send,
  onKeyboard,
  onCopy,
  onPaste,
  onClear,
  onClose,
}: BrowserPreviewToolbarProps) {
  const t = useUiTranslation();
  const shares = usePreviewShares();
  const share = shares?.shares.find((item) => item.tabId === tabId);
  const more = useRef<HTMLButtonElement>(null);
  const openingShare = useRef(false);
  const [draft, setDraft] = useState<string>();
  const address = normalizeBrowserPreviewUrl(draft ?? url);
  const invalid = draft !== undefined && !address.ok;
  const button = (
    label: string,
    icon: ReactNode,
    action: () => void,
    inactive = false,
  ) => (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      aria-label={label}
      title={label}
      disabled={disabled || inactive}
      onClick={action}
    >
      {icon}
    </Button>
  );
  const reload = loading
    ? button(s.stop, <X />, () => send({ type: "stop" }))
    : button(s.reload, <RotateCw />, () => send({ type: "reload" }));
  const widths = (
    <DropdownMenuRadioGroup
      value={mode}
      onValueChange={(value) => onMode(value as BrowserPreviewViewportMode)}
    >
      {(["auto", "desktop", "mobile"] as const).map((value) => (
        <DropdownMenuRadioItem
          className={mobile ? "min-h-touch" : undefined}
          key={value}
          value={value}
          disabled={disabled}
        >
          {s[value]}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
  const smaller = stepPreviewZoom(zoom, false);
  const larger = stepPreviewZoom(zoom, true);
  const zoomItems = (
    <>
      <DropdownMenuItem onSelect={() => onZoom(smaller)}>
        {s.zoomOut}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => onZoom(larger)}>
        {s.zoomIn}
      </DropdownMenuItem>
      <DropdownMenuItem disabled={zoom === 1} onSelect={() => onZoom(1)}>
        {s.fit}
      </DropdownMenuItem>
    </>
  );
  return (
    <div className="@container shrink-0 border-b bg-background">
      <div className="flex min-w-0 flex-wrap items-center gap-0.5 px-1 py-1">
        {button(
          s.back,
          <ChevronLeft />,
          () => send({ type: "goBack" }),
          !canGoBack,
        )}
        {!mobile && (
          <>
            {button(
              s.forward,
              <ChevronRight />,
              () => send({ type: "goForward" }),
              !canGoForward,
            )}
            {reload}
          </>
        )}
        <form
          className="min-w-0 flex-1 basis-28"
          onSubmit={(e) => {
            e.preventDefault();
            if (!address.ok || disabled) return;
            send({ type: "navigate", url: address.url });
            e.currentTarget.querySelector("input")?.blur();
          }}
        >
          <Input
            type="text"
            className={mobile ? "min-h-touch" : "h-7 text-xs"}
            aria-label="URL"
            disabled={disabled}
            spellCheck={false}
            inputMode="url"
            autoCorrect="off"
            autoCapitalize="none"
            aria-invalid={invalid}
            value={draft ?? compactPreviewAddress(url)}
            onFocus={(e) => {
              setDraft(url);
              const input = e.currentTarget;
              queueMicrotask(() => input.select());
            }}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => setDraft(undefined)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && !e.nativeEvent.isComposing)
                e.currentTarget.blur();
            }}
          />
        </form>
        <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-0.5">
          {mobile ? (
            <>
              {reload}
              {button(s.keyboard, <Keyboard />, onKeyboard)}
            </>
          ) : (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" disabled={disabled}>
                    {mode === "auto" ? s.auto : viewportWidths[mode] + "px"}
                    <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">{widths}</DropdownMenuContent>
              </DropdownMenu>
              <div className="hidden @lg:flex">
                {button(s.zoomOut, <Minus />, () => onZoom(smaller))}
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" disabled={disabled}>
                    {Math.round(zoom * 100)}%
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {zoomItems}
                </DropdownMenuContent>
              </DropdownMenu>
              <div className="hidden @lg:flex">
                {button(s.zoomIn, <Plus />, () => onZoom(larger))}
              </div>
            </>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                ref={more}
                aria-label={s.more}
              >
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              onCloseAutoFocus={(event) => {
                if (!openingShare.current) return;
                event.preventDefault();
                openingShare.current = false;
                onShare(more.current);
              }}
              className={mobile ? "[&_[role=menuitem]]:min-h-touch" : undefined}
            >
              {share ? (
                <>
                  <DropdownMenuItem
                    disabled={shares?.stops[share.shareId] === "pending"}
                    onSelect={() =>
                      void shares?.stop(share.hostKey, share.shareId)
                    }
                  >
                    {t(
                      shares?.stops[share.shareId] === "pending"
                        ? "Stopping"
                        : "Stop sharing",
                    )}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void copyPreviewPrompt(t)}>
                    {t("Copy prompt")}
                  </DropdownMenuItem>
                </>
              ) : (
                <DropdownMenuItem
                  disabled={disabled}
                  onSelect={() => {
                    openingShare.current = true;
                  }}
                >
                  {t("Share with Agent…")}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              {mobile && (
                <>
                  <DropdownMenuItem
                    disabled={disabled || !canGoForward}
                    onSelect={() => send({ type: "goForward" })}
                  >
                    {s.forward}
                  </DropdownMenuItem>
                  {widths}
                  <DropdownMenuItem
                    disabled={disabled || zoom === 1}
                    onSelect={() => onZoom(1)}
                  >
                    {s.reset} · {Math.round(zoom * 100)}%
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuItem
                disabled={disabled}
                onSelect={() => onCopy(url)}
              >
                {s.copyAddress}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={disabled} onSelect={() => onCopy()}>
                {s.copySelection}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={disabled} onSelect={onPaste}>
                {s.paste}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={disabled} onSelect={onClear}>
                {s.clearTree}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onClose}>
                {s.closeTab}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {invalid && (
        <p className="px-2 pb-1 text-xs text-status-failed-text" role="alert">
          {s.invalid}
        </p>
      )}
    </div>
  );
}
