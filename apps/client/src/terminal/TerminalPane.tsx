import {
  TerminalStreamController,
  terminalFitScheduler,
} from "./terminal-stream-controller.ts";
import { terminalFontFamily } from "./terminal-font-family.ts";
import {
  localTerminalUrlAt,
  terminalFileAt,
  openFileUri,
  parseFileUri,
  terminalPathLinks,
  tapTerminalLink,
  terminalUrlKind,
  terminalUrlRegex,
} from "./file-links.ts";
import {
  hoveredLink,
  linkClickOpens,
  linkLooksClickable,
  type LinkPress,
  type TerminalLinkOpen,
} from "./link-click.ts";
import {
  EditorMenuItems,
  useExternalEditorActions,
} from "../external-editor/menu-actions.tsx";
import { externalEditorStore } from "../external-editor/store.ts";
import { createReadingTransport } from "../reading/transport.ts";
import { useSeeRepeatedOutput } from "../RepeatedOutput.tsx";
import type { OpenFile } from "../workspace-panel.tsx";
import { pinchedTerminalFontSize } from "./terminal-font-size.ts";
import {
  attachTerminalTouchCoordinates,
  terminalRowAtClientY,
} from "./terminal-touch-coordinates.ts";
import { terminalText, type TerminalText } from "./terminal-text.ts";
import { TerminalTextSheet } from "./TerminalTextSheet.tsx";
import { PendingNotificationsDialog } from "./PendingNotificationsDialog.tsx";
import { sendTerminalImages } from "./terminal-images.ts";
import { clipboardEventContent } from "./terminal-clipboard.ts";
import { createTerminalPaste, type PasteState } from "./terminal-paste.ts";
import { SnippetActions } from "../snippets/use-snippets.ts";
import { pasteData } from "./terminal-paste-data.ts";
import {
  MAX_TERMINAL_SNAPSHOT_LINES,
  buildTerminalSnapshotRestoreSequence,
  type TerminalViewAttributes,
  type TerminalServerMessage,
  type TerminalSummary,
  type TerminalWindowsPty,
} from "@iori/protocol";
import { ClipboardAddon } from "@xterm/addon-clipboard";
import { FitAddon } from "@xterm/addon-fit";
import {
  SearchAddon,
  type ISearchResultChangeEvent,
} from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal, type ITheme } from "@xterm/xterm";
import {
  ANSI_COLOR_KEYS,
  DARK_ANSI_COLORS,
  DEFAULT_EXTENDED_ANSI_COLORS,
  LIGHT_ANSI_COLORS,
} from "./terminal-colors.ts";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type Ref,
} from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ArrowDown, ArrowUp, CaseSensitive, X } from "lucide-react";
import { connection } from "../connection.ts";
import { native } from "../native.ts";
import { randomUuid } from "../random-uuid.ts";
import {
  forwardPort,
  localPortMode,
  parseLocalhostUrl,
} from "../port-forward.ts";
import { useClientWindowForeground } from "../window-presence.ts";
import { focusAfterDockLayout } from "../workspace-panel.tsx";
import {
  MobileInputControls,
  type MobileInputHandle,
} from "./MobileInputControls.tsx";
import { resizeTerminalKeyboard, trackTerminalTouch } from "./mobile-input.ts";
import { useTerminalModifiers } from "./use-terminal-modifiers.ts";
import {
  getVisibleTerminalAccessoryKeys,
  terminalAccessoryEntries,
  type TerminalAccessoryLayout,
} from "./terminal-accessory-layout.ts";
import { installTerminalImeCandidateAnchor } from "./terminal-ime-candidate-anchor.ts";
import { isWindowsTerminalImeEvent } from "./terminal-windows-ime-policy.ts";
import { activateOrcaTerminalUnicodeProvider } from "./terminal-unicode-provider.ts";
import { subscribeToTerminalInputData } from "./terminal-user-input-signal.ts";
import {
  registerTerminalInput,
  type TerminalInputOptions,
} from "./terminal-input.ts";
import { writeTerminal } from "./terminal-write.ts";
import { buildWindowsPtyCompatibilityOptions } from "./windows-pty-compatibility.ts";
import "@xterm/xterm/css/xterm.css";
import "./terminal.css";
import { trimTerminalCopyMargin } from "./terminal-copy.ts";

type Props = {
  /** Stable for this Client's logical Terminal view across PC/Mobile layouts. */
  view: { id: string; lastScreen?: string };
  hostKey: string;
  onBackHandler: (handler: (() => boolean) | undefined) => void;
  child?: boolean;
  onStopChild?: () => void;
  onResume: () => Promise<boolean>;
  onRestartCommand?: () => Promise<boolean>;
  onCloseTerminal: () => void;
  connectionId: string;
  connected: boolean;
  foreground: boolean;
  mobile: boolean;
  /** The mobile header targets only the visible Terminal. */
  searchHandle?: Ref<() => void>;
  claimSizeOnOpen: boolean;
  /** Changes when the user opens this Terminal; it then takes focus. */
  focusNonce?: number;
  onFocusConsumed: (nonce: number) => boolean;
  /** Whether the view is on screen. A hidden retained view neither measures
   * nor claims the size; showing it claims the size like opening it. */
  visible: boolean;
  onOpenFile: (file: OpenFile) => void;
  onOpenBoard?: (conversation: string) => void;
  onOpenBrowserPreview?: (url: string) => void;
  terminal: TerminalSummary;
  windowsPty?: TerminalWindowsPty;
  onClosed: (terminalId: string) => void;
  onOpenClaimConsumed: (terminalId: string) => void;
  /** The key band; it comes from this device's Client settings. */
  accessoryLayout: TerminalAccessoryLayout;
  fontSize: number;
  fontFamily: string;
  onFontSize: (size: number, save: boolean) => void;
  rightClick: "menu" | "copyPaste";
  linkOpen: TerminalLinkOpen;
  /** Undefined until this device's Client settings have been read. */
  inputPreferences?: TerminalInputPreferences;
  onInputPreferences: UpdateTerminalInputPreferences;
  t: (key: string) => string;
};

export type SearchAction = "next" | "previous" | "incremental";

export type TerminalInputPreferences = {
  desktopWidth: boolean;
  terminals?: Record<
    string,
    Record<
      string,
      {
        live?: boolean;
        draft?: string;
        conversation?: string;
        handoffNote?: string;
      }
    >
  >;
};
export type UpdateTerminalInputPreferences = (
  update: (current: TerminalInputPreferences) => TerminalInputPreferences,
) => void;
type ContextPosition = {
  side: "top" | "bottom";
  file?: OpenFile;
  left: number;
  top: number;
  bufferRow: number;
  previewUrl?: string;
};
type TerminalDimensions = { cols: number; rows: number };
type TerminalViewRgb = [number, number, number];

// xterm dispatches this on its screen element for a finger tap.
const XTERM_TAP_EVENT = "-xterm-gesturetap";

function hexRgb(value: string): TerminalViewRgb {
  return [1, 3, 5].map((index) =>
    Number.parseInt(value.slice(index, index + 2), 16),
  ) as TerminalViewRgb;
}

function viewAttributes(
  theme: ITheme,
  colorSchemeMode: "dark" | "light",
): TerminalViewAttributes {
  const ansi = ANSI_COLOR_KEYS.map((key) => hexRgb(theme[key] ?? "#000000"));
  const extended = theme.extendedAnsi ?? DEFAULT_EXTENDED_ANSI_COLORS;
  ansi.push(...extended.map((color) => hexRgb(color)));
  return {
    foreground: hexRgb(theme.foreground ?? "#e8e8ec"),
    background: hexRgb(theme.background ?? "#17181d"),
    cursor: hexRgb(theme.cursor ?? "#8786e8"),
    ansi,
    colorSchemeMode,
    cursorStyle: "block",
    cursorBlink: true,
  };
}

function desktopDimensions(summary: TerminalSummary): TerminalDimensions {
  return summary.lastDesktopSize ?? { cols: summary.cols, rows: summary.rows };
}

function colorHex(value: string, fallback: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d");
  if (!context) return fallback;
  context.fillStyle = fallback;
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
  return `#${[red, green, blue]
    .map((channel) => channel.toString(16).padStart(2, "0"))
    .join("")}`;
}

export function terminalTheme(element: HTMLElement) {
  const css = getComputedStyle(element);
  const value = (name: string, fallback: string) =>
    css.getPropertyValue(name).trim() || fallback;
  const background = colorHex(value("--background", "#17181d"), "#17181d");
  const foreground = colorHex(value("--foreground", "#e8e8ec"), "#e8e8ec");
  const [red, green, blue] = [1, 3, 5].map((index) =>
    Number.parseInt(background.slice(index, index + 2), 16),
  );
  const isDark = red * 0.299 + green * 0.587 + blue * 0.114 < 128;
  const colors = isDark ? DARK_ANSI_COLORS : LIGHT_ANSI_COLORS;
  const theme: ITheme = {
    background,
    foreground,
    cursor: colorHex(value("--primary", "#8786e8"), "#8786e8"),
    selectionBackground: colorHex(value("--primary", "#8786e8"), "#8786e8"),
    // The scrollbar thumb uses the colors of the app's scroll areas.
    scrollbarSliderBackground: colorHex(
      value("--border", "#3a3b44"),
      "#3a3b44",
    ),
    scrollbarSliderHoverBackground: `${colorHex(value("--muted-foreground", "#9a9aa6"), "#9a9aa6")}99`,
    scrollbarSliderActiveBackground: `${colorHex(value("--muted-foreground", "#9a9aa6"), "#9a9aa6")}cc`,
    ...colors,
    extendedAnsi: DEFAULT_EXTENDED_ANSI_COLORS,
  };
  return {
    viewAttributes: viewAttributes(theme, isDark ? "dark" : "light"),
    theme,
  };
}

export async function copySelection(
  terminal: Terminal | undefined,
  t: (key: string) => string,
  report: (message: string) => void,
) {
  if (!terminal?.hasSelection()) return;
  try {
    await native.clipboardWrite(
      trimTerminalCopyMargin(
        terminal.getSelection(),
        terminal.getSelectionPosition()?.start.x,
      ),
    );
    terminal.clearSelection();
  } catch {
    report(t("Could not copy terminal selection."));
  }
}

export function TerminalPane({
  view,
  connectionId,
  connected,
  foreground,
  mobile,
  searchHandle,
  claimSizeOnOpen,
  focusNonce,
  onFocusConsumed,
  visible,
  hostKey,
  onBackHandler,
  child,
  onStopChild,
  onResume,
  onRestartCommand,
  onCloseTerminal,
  onOpenFile,
  onOpenBoard,
  onOpenBrowserPreview,
  terminal: summary,
  windowsPty,
  onClosed,
  onOpenClaimConsumed,
  accessoryLayout,
  fontSize,
  fontFamily,
  onFontSize,
  rightClick,
  linkOpen,
  inputPreferences,
  onInputPreferences,
  t,
}: Props) {
  const openPreviewRef = useRef(onOpenBrowserPreview);
  openPreviewRef.current = onOpenBrowserPreview;
  const openFileRef = useRef(onOpenFile);
  openFileRef.current = onOpenFile;
  const ignoredOscLinkRef = useRef<ReturnType<typeof hoveredLink>>(undefined);
  const refreshFontRef = useRef<(() => void) | undefined>(undefined);
  const fontSizeRef = useRef(fontSize);
  fontSizeRef.current = fontSize;
  const onFontSizeRef = useRef(onFontSize);
  onFontSizeRef.current = onFontSize;
  const pinchGestureRef = useRef(false);
  const [readingHistory, setReadingHistory] = useState(false);
  // The pressed action while it waits for the Host.
  const [resumingOn, setResumingOn] = useState<
    "retry" | "skip" | "resume" | "command"
  >();
  const resuming = resumingOn !== undefined;
  const [resumeError, setResumeError] = useState(false);
  const isRunCommandRef = useRef(Boolean(summary.runCommand));
  isRunCommandRef.current = Boolean(summary.runCommand);
  const windowForeground = useClientWindowForeground();
  useSeeRepeatedOutput(hostKey, summary.id, visible && windowForeground);
  const pasteTargetRef = useRef({ hostKey, connectionId, summary });
  pasteTargetRef.current = { hostKey, connectionId, summary };
  const displayRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLElement>(null);
  const linkOpenRef = useRef(linkOpen);
  linkOpenRef.current = linkOpen;
  const linkPressRef = useRef<LinkPress | undefined>(undefined);
  const mountRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | undefined>(undefined);
  const fitRef = useRef<FitAddon | undefined>(undefined);
  const paneResizingRef = useRef(false);
  const searchRef = useRef<SearchAddon | undefined>(undefined);
  const searchFieldRef = useRef<HTMLInputElement>(null);
  const focusAfterMenu = useRef<"search" | "snippets" | "editor" | null>(null);
  const trackingSearch = useRef(false);
  const composingInput = useRef<EventTarget | null>(null);
  const claimSizeOnOpenRef = useRef(claimSizeOnOpen);
  const onOpenClaimConsumedRef = useRef(onOpenClaimConsumed);
  // Callbacks are read through refs so a parent's re-render never reopens the
  // stream (the stream effect depends on the message handler).
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const receiving = !mobile || foreground;
  const receivingRef = useRef(receiving);
  receivingRef.current = receiving;
  claimSizeOnOpenRef.current = claimSizeOnOpen;
  onOpenClaimConsumedRef.current = onOpenClaimConsumed;
  const viewAttributesRef = useRef<TerminalViewAttributes | undefined>(
    undefined,
  );
  const connectedRef = useRef(connected);
  const pendingDroppedPathsRef = useRef<
    Array<{ text: string; options?: TerminalInputOptions }>
  >([]);
  if (!connected) pendingDroppedPathsRef.current = [];
  const readOnly =
    summary.teamPreviousParent ||
    summary.state === "exited" ||
    summary.state === "error";
  const allowedInputRef = useRef(!readOnly);
  const localDimensionsRef = useRef({ cols: 80, rows: 24 });
  const desktopDimensionsRef = useRef(desktopDimensions(summary));
  const applyingHostSizeRef = useRef(false);
  const mobileRef = useRef(mobile);
  const desktopWidthRef = useRef(false);
  const fullHistoryRef = useRef(!mobile);
  const fullHistoryLoadedRef = useRef(!mobile);
  const hasSnapshotRef = useRef(false);
  const pendingHistorySearchRef = useRef<SearchAction>(undefined);
  const terminalEndedRef = useRef(false);
  const searchTextRef = useRef("");
  const searchCaseSensitiveRef = useRef(false);
  const tRef = useRef(t);
  const fullHistoryReloadRef = useRef<() => void>(() => undefined);
  // Whether the Host kept scrollback that the last snapshot left out, and
  // whether a snapshot is being restored (its reset and writes scroll too).
  const historyTruncatedRef = useRef(false);
  const restoringRef = useRef(false);
  const [mounted, setMounted] = useState(false);
  const [terminalEnded, setTerminalEnded] = useState(false);
  const [transportError, setTransportError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [showLocalPortNotice, setShowLocalPortNotice] = useState(false);
  const mobileInputRef = useRef<MobileInputHandle>(null);
  const imagePicker = useRef<HTMLInputElement>(null);
  const [pasteState, setPasteState] = useState<PasteState>({});

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searchResult, setSearchResult] = useState<ISearchResultChangeEvent>();
  const openSearch = useCallback(() => {
    setSearchOpen(true);
    searchFieldRef.current?.focus({ preventScroll: true });
    fullHistoryReloadRef.current();
  }, []);
  useImperativeHandle(searchHandle, () => openSearch, [openSearch]);
  const resetSearchResults = useCallback(() => {
    pendingHistorySearchRef.current = undefined;
    trackingSearch.current = false;
    searchRef.current?.clearDecorations();
    setSearchResult(undefined);
  }, []);
  const closeSearch = useCallback(() => {
    resetSearchResults();
    setSearchOpen(false);
    if (!mobileRef.current) terminalRef.current?.focus();
  }, [resetSearchResults]);
  const [contextMenu, setContextMenu] = useState<ContextPosition>();
  const fileAt = useRef<
    ((x: number, y: number) => ReturnType<typeof terminalFileAt>) | undefined
  >(undefined);
  const pressedFile = useRef<
    | {
        x: number;
        y: number;
        result: ReturnType<typeof terminalFileAt>;
      }
    | undefined
  >(undefined);
  const editorActions = useExternalEditorActions(hostKey, t);
  const contextFile = contextMenu?.file;
  const openInEditor = contextFile
    ? editorActions(
        contextFile.absolutePath,
        contextFile.kind === "directory" ? "folder" : "file",
        contextFile.kind === "directory"
          ? undefined
          : { line: contextFile.line, column: contextFile.column },
      )
    : [];
  const [selectedText, setSelectedText] = useState<TerminalText>();
  const savedInput = inputPreferences?.terminals?.[hostKey]?.[summary.id];
  const liveInput = savedInput?.live ?? !summary.cli;
  const liveInputRef = useRef(liveInput);
  liveInputRef.current = liveInput;
  const [inputExpanded, setInputExpanded] = useState(false);
  // One back handler per View: the sheet on top closes first.
  const back = useRef(onBackHandler);
  back.current = onBackHandler;
  useEffect(() => {
    back.current(
      selectedText
        ? () => {
            setSelectedText(undefined);
            return true;
          }
        : inputExpanded
          ? () => {
              setInputExpanded(false);
              return true;
            }
          : searchOpen
            ? () => {
                closeSearch();
                return true;
              }
            : undefined,
    );
  }, [selectedText, inputExpanded, searchOpen, closeSearch]);
  useEffect(() => () => back.current(undefined), []);
  const [desktopWidth, setDesktopWidth] = useState(false);
  // The shown size, including sizes applied from the Host, for the view's marks.
  const [cols, setCols] = useState(summary.cols);
  const [rows, setRows] = useState(summary.rows);
  const [desktopHostDimensions, setDesktopHostDimensions] = useState(
    desktopDimensions(summary),
  );
  const [desktopScale, setDesktopScale] = useState(1);
  const [batchText, setLocalBatchText] = useState(savedInput?.draft ?? "");
  const batchTextRef = useRef(batchText);
  const edited = useRef(false);
  const submitResultRef = useRef<boolean | undefined>(undefined);
  const pendingBatchesRef = useRef(
    new Map<string, { text: string; written: boolean }>(),
  );
  const updateInput = (change: { live?: boolean; draft?: string }) => {
    onInputPreferences((current) => {
      const next = { ...current.terminals?.[hostKey]?.[summary.id], ...change };
      if (summary.teamConversation && !summary.teamChild)
        next.conversation = summary.teamConversation;
      if (!next.draft) delete next.draft;
      return {
        ...current,
        terminals: {
          ...current.terminals,
          [hostKey]: {
            ...current.terminals?.[hostKey],
            [summary.id]: next,
          },
        },
      };
    });
  };
  const updateInputRef = useRef(updateInput);
  updateInputRef.current = updateInput;
  const draftSaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const savedBatchText = useCallback(
    () =>
      [
        ...Array.from(
          pendingBatchesRef.current.values(),
          (batch) => batch.text,
        ),
        batchTextRef.current,
      ]
        .filter(Boolean)
        .join("\n"),
    [],
  );
  const flushBatchText = useCallback(() => {
    if (draftSaveTimer.current === undefined) return;
    clearTimeout(draftSaveTimer.current);
    draftSaveTimer.current = undefined;
    updateInputRef.current({ draft: savedBatchText() });
  }, [savedBatchText]);
  const setBatchText = useCallback(
    (draft: string) => {
      edited.current = true;
      batchTextRef.current = draft;
      setLocalBatchText(draft);
      clearTimeout(draftSaveTimer.current);
      draftSaveTimer.current = setTimeout(flushBatchText, 400);
    },
    [flushBatchText],
  );
  const confirmBatch = useCallback(
    (id: string) => {
      if (!pendingBatchesRef.current.delete(id)) return;
      setBatchText(batchTextRef.current);
      flushBatchText();
    },
    [flushBatchText, setBatchText],
  );
  const restorePendingBatches = useCallback(() => {
    if (!pendingBatchesRef.current.size) return;
    const draft = savedBatchText();
    pendingBatchesRef.current.clear();
    setBatchText(draft);
    flushBatchText();
  }, [flushBatchText, savedBatchText, setBatchText]);
  useEffect(() => {
    window.addEventListener("pagehide", flushBatchText);
    return () => {
      window.removeEventListener("pagehide", flushBatchText);
      flushBatchText();
    };
  }, [flushBatchText]);
  useEffect(() => {
    if (!foreground || !visible) flushBatchText();
  }, [foreground, visible, flushBatchText]);
  const [settingsReady, setSettingsReady] = useState(false);

  connectedRef.current = connected;
  allowedInputRef.current = !readOnly;
  mobileRef.current = mobile;
  desktopWidthRef.current = desktopWidth;
  tRef.current = t;

  useEffect(() => {
    const dimensions = desktopDimensions(summary);
    desktopDimensionsRef.current = dimensions;
    setDesktopHostDimensions(dimensions);
  }, [
    summary.cols,
    summary.lastDesktopSize.cols,
    summary.lastDesktopSize.rows,
    summary.rows,
  ]);

  const stream = useMemo(
    () =>
      new TerminalStreamController(
        view.id,
        (allowStopped) =>
          receivingRef.current &&
          connectedRef.current &&
          (allowStopped || allowedInputRef.current),
        () =>
          mobileRef.current && desktopWidthRef.current
            ? desktopDimensionsRef.current
            : localDimensionsRef.current,
        (reason) => {
          const copy = {
            input:
              "Input could not be sent. Check the connection before continuing.",
            display: "Could not display this terminal. Reopen it to continue.",
            listen: "Could not listen for terminal updates.",
            open: "Could not open the terminal. Try again.",
            reopen: "Could not open the terminal. Try again.",
          };
          setTransportError(copy[reason]);
        },
      ),
    [view.id],
  );
  const {
    id: streamId,
    opened: streamOpened,
    ready: streamReady,
  } = useSyncExternalStore(stream.subscribe, stream.snapshot);
  const sendMessage = stream.send;
  const compositionPending = useRef(false);
  useEffect(() => {
    if (streamReady && compositionPending.current)
      sendMessage({ kind: "terminal.composition", active: true });
  }, [streamReady, streamId, sendMessage]);

  const focusTerminal = useCallback(
    (forceClaim = false) => {
      const terminal = terminalRef.current;
      const size = stream.dimensions;
      if (
        terminal &&
        (terminal.cols !== size.cols || terminal.rows !== size.rows)
      ) {
        applyingHostSizeRef.current = true;
        terminal.resize(size.cols, size.rows);
        applyingHostSizeRef.current = false;
      }
      if (forceClaim || !stream.ownsSize) {
        sendMessage({
          kind: "terminal.focus",
          cols: size.cols,
          rows: size.rows,
        });
      }
    },
    [sendMessage, stream],
  );

  const fitNow = useCallback(() => {
    // Divider motion changes the pane's box, not the terminal grid. Fit once
    // on release so neither xterm nor the CLI reflows through intermediate sizes.
    if (paneResizingRef.current) return false;
    // A hidden view has no size of its own; measuring it would shrink the
    // shared PTY to a few columns.
    if (!visibleRef.current || !receivingRef.current) return false;
    const terminal = terminalRef.current;
    const fit = fitRef.current;
    const display = displayRef.current;
    if (
      !terminal ||
      !fit ||
      !display ||
      display.clientWidth === 0 ||
      display.clientHeight === 0
    )
      return false;
    const { opened, ready } = stream.snapshot();
    const desktopWidth = mobileRef.current && desktopWidthRef.current;
    try {
      // xterm remeasures its cells on resize. Settle the first fit locally
      // before using the resulting cell metrics for the Host's opening grid.
      if (!opened && !hasSnapshotRef.current && !desktopWidth) fit.fit();
      const proposed = fit.proposeDimensions();
      if (!proposed) return false;
      localDimensionsRef.current = proposed;
      // A passive fit must leave the current owner's grid intact.
      if (opened && (!ready || !stream.canResize)) return true;
      if (desktopWidth) {
        const size = desktopDimensionsRef.current;
        applyingHostSizeRef.current = true;
        terminal.resize(size.cols, size.rows);
        applyingHostSizeRef.current = false;
      } else {
        // xterm shifts the viewport when rows are added or removed below it.
        // Keep the same top line while reading history across a bar resize.
        const buffer = terminal.buffer.active;
        const top =
          terminal.cols === proposed.cols &&
          terminal.rows !== proposed.rows &&
          buffer.viewportY < buffer.baseY
            ? terminal.registerMarker(
                buffer.viewportY - buffer.baseY - buffer.cursorY,
              )
            : undefined;
        terminal.resize(proposed.cols, proposed.rows);
        if (top && !top.isDisposed) {
          terminal.scrollToLine(top.line);
          top.dispose();
        }
        // A local change can match the restored grid. Claim it here even
        // when xterm has no resize event to emit.
        if (opened && !stream.ownsSize && !applyingHostSizeRef.current)
          stream.send({ kind: "terminal.resize", ...proposed });
      }
      return true;
    } catch {
      // The next measurable layout notification will retry this fit.
      return false;
    }
  }, [stream]);

  const fitSchedule = useMemo(
    () =>
      terminalFitScheduler(
        fitNow,
        () => visibleRef.current && receivingRef.current,
      ),
    [fitNow],
  );
  const fitTerminal = fitSchedule.request;
  useEffect(() => {
    if (!visible || !receiving) fitSchedule.flush();
  }, [visible, receiving, fitSchedule]);

  const sendInput = useCallback(
    (data: string | Promise<string>, origin?: "scroll") => {
      if (!data || !stream.acceptsInput) return false;
      focusTerminal();
      if (mobileRef.current && origin !== "scroll")
        terminalRef.current?.scrollToBottom();
      stream.input(data, origin);
      return true;
    },
    [focusTerminal, stream],
  );

  const paste = useMemo(
    () =>
      createTerminalPaste(
        () => {
          const target = pasteTargetRef.current;
          const terminal = terminalRef.current;
          if (
            !terminal ||
            !visibleRef.current ||
            hostKey !== target.hostKey ||
            summary.id !== target.summary.id
          )
            return;
          const { id, ready } = stream.snapshot();
          const readOnly = terminalEndedRef.current || !allowedInputRef.current;
          return {
            readOnly,
            draft:
              mobileRef.current && !liveInputRef.current
                ? (text: string) => mobileInputRef.current?.paste(text)
                : undefined,
            input:
              !readOnly && id && ready && stream.acceptsInput
                ? {
                    id,
                    bracketed: terminal.modes.bracketedPasteMode,
                    send: sendInput,
                    upload: (files: File[]) =>
                      sendTerminalImages(target, files),
                  }
                : undefined,
          };
        },
        native.clipboardContent,
        (state) => {
          setPasteState(state);
          if (!native.isWebRuntime)
            setActionError(state.error ? tRef.current(state.error) : undefined);
        },
      ),
    [hostKey, summary.id, sendInput, stream],
  );
  const pasteClipboard = () => paste.start();
  const pickerTarget = useRef<typeof paste>(undefined);
  function chooseImages() {
    if (pasteState.busy) return;
    pickerTarget.current = paste;
    imagePicker.current?.click();
  }

  const { modifiers, sendKey, attachInput, modifyInput } = useTerminalModifiers(
    mobile,
    sendInput,
  );

  const snippetActions = useContext(SnippetActions);
  const registerSnippetTarget = snippetActions?.register;
  const snippetsDisabled =
    !settingsReady ||
    readOnly ||
    terminalEnded ||
    (!(mobile && !liveInput) && (!connected || !streamOpened || !streamReady));
  const pasteExternal = useCallback(
    (text: string) => {
      // Without bracketed paste, raw CR/LF execute lines in shells.
      return sendInput(
        terminalRef.current?.modes.bracketedPasteMode
          ? pasteData(text, true)
          : text.replace(/\r\n|\r|\n/g, " "),
      );
    },
    [sendInput],
  );
  useLayoutEffect(() => {
    if (!visible || snippetsDisabled || !registerSnippetTarget) return;
    const draft = () => mobileRef.current && !liveInputRef.current;
    return registerSnippetTarget({
      hostKey,
      terminalId: summary.id,
      draft: () => (draft() ? batchTextRef.current : undefined),
      insert(text) {
        if (
          !visibleRef.current ||
          !allowedInputRef.current ||
          terminalEndedRef.current ||
          !terminalRef.current
        )
          return false;
        if (draft())
          return mobileInputRef.current?.insertSnippet(text) ?? false;
        const { opened, ready } = stream.snapshot();
        return (
          connectedRef.current &&
          opened &&
          ready &&
          (!text || pasteExternal(text))
        );
      },
      focus() {
        if (!visibleRef.current) return;
        if (draft()) mobileInputRef.current?.focusDraft();
        else terminalRef.current?.focus();
      },
    });
  }, [
    visible,
    snippetsDisabled,
    registerSnippetTarget,
    hostKey,
    summary.id,
    stream,
    pasteExternal,
  ]);

  useEffect(
    () =>
      registerTerminalInput(summary.id, (text, options) => {
        if (
          options?.paste &&
          mobileRef.current &&
          !liveInputRef.current &&
          mobileInputRef.current
        ) {
          mobileInputRef.current.paste(text);
          return true;
        }
        if (!connectedRef.current || !allowedInputRef.current) return false;
        if (
          visibleRef.current &&
          stream.snapshot().opened &&
          stream.snapshot().ready
        )
          return options?.paste ? pasteExternal(text) : sendInput(text);
        pendingDroppedPathsRef.current.push({ text, options });
        return true;
      }),
    [summary.id, sendInput, pasteExternal],
  );

  useEffect(() => {
    if (!visible || !connected || !streamOpened || !streamReady) return;
    const pending = pendingDroppedPathsRef.current;
    pendingDroppedPathsRef.current = [];
    for (const item of pending) {
      if (item.options?.paste) pasteExternal(item.text);
      else sendInput(item.text);
    }
  }, [visible, connected, streamOpened, streamReady, sendInput, pasteExternal]);

  const runSearch = useCallback((action: SearchAction) => {
    const query = searchTextRef.current;
    if (!query) return;
    const addon = searchRef.current;
    if (!addon) return;
    trackingSearch.current = true;
    searchTerminal(addon, query, action, searchCaseSensitiveRef.current);
  }, []);

  const applyServerMessage = useCallback(
    async (message: TerminalServerMessage, id: string) => {
      const terminal = terminalRef.current;
      if (!terminal) return;
      if (message.kind === "terminal.snapshot") {
        submitResultRef.current = message.submitResult === true;
        // Older Hosts have no submit result. The write and initial snapshot
        // can complete in either order, so wait for both before clearing.
        if (!submitResultRef.current)
          for (const [id, batch] of pendingBatchesRef.current)
            if (batch.written) confirmBatch(id);
        const desktopSize = desktopDimensions(message.terminal);
        desktopDimensionsRef.current = desktopSize;
        setDesktopHostDimensions(desktopSize);
        terminalEndedRef.current = false;
        setTerminalEnded(false);
        historyTruncatedRef.current =
          message.snapshot.scrollbackTruncated === true;
        const activeBuffer = terminal.buffer.active;
        const viewport =
          hasSnapshotRef.current && activeBuffer.viewportY < activeBuffer.baseY
            ? activeBuffer.viewportY
            : undefined;
        const viewportText =
          viewport === undefined
            ? undefined
            : activeBuffer.getLine(viewport)?.translateToString();
        const selection = terminal.getSelectionPosition();
        const selectionText = terminal.getSelection();
        const selectionLine = selection
          ? activeBuffer.getLine(selection.start.y)?.translateToString()
          : undefined;
        restoringRef.current = true;
        try {
          terminal.reset();
          applyingHostSizeRef.current = true;
          terminal.resize(message.snapshot.cols, message.snapshot.rows);
          applyingHostSizeRef.current = false;
          await writeTerminal(
            terminal,
            buildTerminalSnapshotRestoreSequence(message.snapshot),
          );
          if (
            mobileRef.current &&
            (fullHistoryRef.current || !historyTruncatedRef.current)
          )
            fullHistoryLoadedRef.current = true;
          const buffer = terminal.buffer.active;
          const findLine = (text: string | undefined, previous: number) => {
            if (text === undefined) return undefined;
            let found: number | undefined;
            for (let row = 0; row < buffer.length; row++) {
              if (buffer.getLine(row)?.translateToString() !== text) continue;
              if (
                found === undefined ||
                Math.abs(row - previous) < Math.abs(found - previous)
              )
                found = row;
            }
            return found;
          };
          if (selection) {
            const row = findLine(selectionLine, selection.start.y);
            if (row !== undefined)
              terminal.select(
                selection.start.x,
                row,
                (selection.end.y - selection.start.y) * terminal.cols +
                  selection.end.x -
                  selection.start.x,
              );
            if (terminal.getSelection() !== selectionText)
              terminal.clearSelection();
          }
          if (viewport !== undefined) {
            const row = findLine(viewportText, viewport);
            if (row === undefined) terminal.scrollToBottom();
            else terminal.scrollToLine(row);
          }
          hasSnapshotRef.current = true;
        } finally {
          restoringRef.current = false;
        }
        if (stream.snapshot().id !== id) return;
        setTransportError(undefined);
        setActionError(undefined);
        if (pendingHistorySearchRef.current !== undefined) {
          const action = pendingHistorySearchRef.current;
          pendingHistorySearchRef.current = undefined;
          runSearch(action);
        }
        return;
      }
      if (message.kind === "terminal.output") {
        await writeTerminal(terminal, message.data);
        return;
      }
      if (message.kind === "terminal.submitted") {
        if (!pendingBatchesRef.current.has(message.id)) return;
        if (message.success) {
          confirmBatch(message.id);
        } else {
          restorePendingBatches();
          setTransportError(
            "Input could not be sent. Check the connection before continuing.",
          );
        }
        return;
      }
      if (message.kind === "terminal.size") {
        const desktopSize = message.lastDesktopSize;
        desktopDimensionsRef.current = desktopSize;
        setDesktopHostDimensions(desktopSize);
        applyingHostSizeRef.current = true;
        terminal.resize(message.cols, message.rows);
        applyingHostSizeRef.current = false;
        return;
      }
      if (message.kind === "terminal.exit") {
        restorePendingBatches();
        terminalEndedRef.current = true;
        setTerminalEnded(true);
        if (
          message.code === 0 &&
          !summary.teamConversation &&
          !isRunCommandRef.current
        )
          onClosedRef.current(summary.id);
        return;
      }
      restorePendingBatches();
      terminalEndedRef.current = true;
      setTerminalEnded(true);
      setTransportError(
        "Could not display this terminal. Reopen it to continue.",
      );
    },
    [
      stream,
      confirmBatch,
      runSearch,
      restorePendingBatches,
      summary.id,
      summary.teamConversation,
    ],
  );

  // A hidden retained view keeps no stream (see the stream effect). Showing it
  // is opening it: it measures again and its new stream takes the shared size.
  useEffect(() => {
    if (
      visible &&
      windowForeground &&
      streamOpened &&
      summary.cliStatus?.state === "done"
    )
      sendMessage({ kind: "terminal.seen" });
  }, [
    visible,
    streamOpened,
    summary.cliStatus?.state,
    summary.cliStatus?.since,
    windowForeground,
    sendMessage,
  ]);

  const wasVisibleRef = useRef(visible);
  const claimOnShowRef = useRef(false);
  useEffect(() => {
    const wasVisible = wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!visible || wasVisible) return;
    claimOnShowRef.current = true;
    // An offline tab receives no new frame to repaint the retained canvas.
    const terminal = terminalRef.current;
    if (!connectedRef.current && terminal)
      terminal.refresh(0, terminal.rows - 1);
    fitTerminal();
  }, [visible, fitTerminal]);

  const reloadFullHistory = useCallback(() => {
    if (
      !mobileRef.current ||
      fullHistoryRef.current ||
      !historyTruncatedRef.current ||
      !connectedRef.current
    )
      return;
    const terminal = terminalRef.current;
    if (!terminal) return;
    fullHistoryRef.current = true;
    fullHistoryLoadedRef.current = false;
    stream.reopen();
  }, [stream]);
  fullHistoryReloadRef.current = reloadFullHistory;

  // xterm measures W in open(). Load that face as soon as the device
  // settings arrive, leaving Japanese and symbol fallback glyphs off this path.
  const preferredDesktopWidth = inputPreferences?.desktopWidth;
  useEffect(() => {
    if (preferredDesktopWidth === undefined || settingsReady) return;
    let active = true;
    const ready = () => {
      if (!active) return;
      desktopWidthRef.current = preferredDesktopWidth;
      setDesktopWidth(preferredDesktopWidth);
      setSettingsReady(true);
    };
    const font = `${fontSize}px ${terminalFontFamily(fontFamily)}`;
    // A missing face uses the next available font in the configured stack.
    void document.fonts.load(font, "W").then(ready, ready);
    return () => {
      active = false;
    };
  }, [preferredDesktopWidth, settingsReady, fontSize, fontFamily]);

  // A handoff can mount the replacement before the old pane's final save.
  // Never overwrite new edits or restore text after it has been submitted.
  useEffect(() => {
    if (edited.current || !savedInput?.draft) return;
    batchTextRef.current = savedInput.draft;
    setLocalBatchText(savedInput.draft);
  }, [savedInput?.draft]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !settingsReady) return;
    const transport = createReadingTransport(hostKey);
    const cwd = () => pasteTargetRef.current.summary.cwd;
    const openFile = (file: OpenFile) => openFileRef.current(file);
    const openUri = (uri: string) => openFileUri(uri, transport, cwd, openFile);
    const canPortForward = native.canPortForward();
    const openLink = (uri: string) => {
      const state = connection.getSnapshot();
      const host =
        state.observedHosts[hostKey] ??
        state.initial?.hosts.find((item) => item.publicKey === hostKey) ??
        (state.host?.publicKey === hostKey ? state.host : undefined);
      const mode = localPortMode({
        canPortForward,
        host,
        localHostKey: state.localHostKey,
      });
      const kind = terminalUrlKind(uri, mode === "notice");
      if (!kind) return;
      if (kind === "local") {
        if (openPreviewRef.current) openPreviewRef.current(uri);
        else setShowLocalPortNotice(true);
        return;
      }
      const parsed =
        mode === "direct" || mode === "forward" ? parseLocalhostUrl(uri) : null;
      if (mode === "forward" && parsed) {
        void forwardPort(hostKey, parsed.port).then(
          (forwarded) =>
            native
              .openUrl(parsed.rewrite(forwarded.localPort))
              .catch(() =>
                setActionError(tRef.current("Could not open this link.")),
              ),
          () =>
            setActionError(
              tRef.current(
                "Could not forward the port. Check the connection and try again.",
              ),
            ),
        );
        return;
      }
      void native
        .openUrl(parsed?.directUrl ?? uri)
        .catch(() => setActionError(tRef.current("Could not open this link.")));
    };
    const opensLink = (event: MouseEvent) =>
      linkClickOpens(event, {
        mode: linkOpenRef.current,
        selected: terminal.hasSelection(),
        press: linkPressRef.current,
      });
    const activateLink = (event: MouseEvent, uri: string) => {
      if (!opensLink(event)) return;
      if (parseFileUri(uri)) void openUri(uri);
      else openLink(uri);
    };
    // xterm draws a hovered link's underline and hand cursor first and makes
    // its decorations settable right after the hover callback returns, all
    // before the next frame. Ctrl, focus and the selection change them later.
    let ctrlHeld = false;
    const showLinkClickable = (ctrlKey = ctrlHeld) => {
      ctrlHeld = ctrlKey;
      const link = hoveredLink(terminal);
      const decorations = link?.decorations;
      if (!decorations) return;
      const clickable =
        link !== ignoredOscLinkRef.current &&
        linkLooksClickable(linkOpenRef.current, ctrlKey, {
          focused: !!paneRef.current?.contains(document.activeElement),
          selected: terminal.hasSelection(),
        });
      decorations.underline = clickable;
      decorations.pointerCursor = clickable;
    };
    const hoverLink = (event: MouseEvent) =>
      queueMicrotask(() => {
        ignoredOscLinkRef.current = undefined;
        showLinkClickable(event.ctrlKey);
      });
    const hoverOscLink = (event: MouseEvent, uri: string) => {
      // xterm exposes all OSC protocols when file links are enabled.
      const allowed =
        terminalUrlKind(uri, !canPortForward) || parseFileUri(uri);
      queueMicrotask(() => {
        ignoredOscLinkRef.current = allowed ? undefined : hoveredLink(terminal);
        showLinkClickable(event.ctrlKey);
      });
    };
    const initialTheme = terminalTheme(mount);
    const terminal = new Terminal({
      linkHandler: {
        activate: activateLink,
        hover: hoverOscLink,
        allowNonHttpProtocols: true,
      },
      allowProposedApi: true,
      vtExtensions: { kittyKeyboard: true },
      convertEol: false,
      cursorBlink: true,
      cursorStyle: "block",
      fontFamily: terminalFontFamily(fontFamily),
      fontSize,
      lineHeight: 1.25,
      scrollback: MAX_TERMINAL_SNAPSHOT_LINES,
      theme: initialTheme.theme,
      minimumContrastRatio: 4.5,
      allowTransparency: false,
      ...buildWindowsPtyCompatibilityOptions(windowsPty),
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    const unicode = new Unicode11Addon();
    const links = new WebLinksAddon(activateLink, {
      urlRegex: terminalUrlRegex,
      hover: hoverLink,
    });
    terminal.loadAddon(fit);
    terminal.loadAddon(search);
    const searchResults = search.onDidChangeResults((result) => {
      if (trackingSearch.current) setSearchResult(result);
    });
    terminal.loadAddon(unicode);
    terminal.loadAddon(links);
    const pathLinks = terminalPathLinks(terminal, transport, cwd, openFile, {
      opens: opensLink,
      hover: hoverLink,
      onLocalPort: canPortForward ? undefined : openLink,
    });
    fileAt.current = (x, y) =>
      terminalFileAt(terminal, x, y, pathLinks, transport, cwd);
    terminal.registerLinkProvider({
      provideLinks: (y, callback) => {
        void pathLinks(y).then(callback);
      },
    });
    terminal.loadAddon(
      new ClipboardAddon(undefined, {
        // Read queries are consumed below; never expose the native clipboard.
        readText: () => "",
        writeText: (_selection, text) =>
          native.clipboardWrite(text).catch(() => {
            setActionError(tRef.current("Could not copy terminal selection."));
          }),
      }),
    );
    // xterm dispatches OSC handlers newest first. The shared size owner
    // follows explicit input (including mouse reports) across Clients. Keep
    // accepting its copy even if focus moves before the CLI output arrives.
    const clipboardPolicy = terminal.parser.registerOscHandler(
      52,
      (data) =>
        data.split(";")[1] === "?" || restoringRef.current || !stream.ownsSize,
    );
    terminal.open(mount);
    // Native copy shortcuts (such as Ctrl+Insert) reach xterm's DOM listener
    // instead of copySelection. Capture on the mount before xterm writes it.
    const onNativeCopy = terminalCopyHandler(terminal);
    mount.addEventListener("copy", onNativeCopy, true);
    const detachTouchCoordinates = attachTerminalTouchCoordinates(terminal);
    // Keep xterm's DOM renderer if WebGL 2 is unavailable or the context is lost.
    let webgl: WebglAddon | undefined;
    const disposeWebgl = () => {
      const addon = webgl;
      webgl = undefined;
      try {
        addon?.dispose();
      } catch {
        // xterm registers the addon before activation, which may fail partway.
      }
    };
    try {
      webgl = new WebglAddon();
      webgl.onContextLoss(disposeWebgl);
      terminal.loadAddon(webgl);
    } catch {
      disposeWebgl();
    }
    refreshFontRef.current = () => {
      webgl?.clearTextureAtlas();
      terminal.refresh(0, terminal.rows - 1);
    };
    activateOrcaTerminalUnicodeProvider(terminal as never);
    const imeHandler = installTerminalImeCandidateAnchor(terminal);
    terminalRef.current = terminal;
    viewAttributesRef.current = initialTheme.viewAttributes;
    const syncTheme = () => {
      const nextTheme = terminalTheme(mount);
      terminal.options.theme = nextTheme.theme;
      const previousAttributes = viewAttributesRef.current;
      viewAttributesRef.current = nextTheme.viewAttributes;
      if (
        previousAttributes &&
        JSON.stringify(previousAttributes) ===
          JSON.stringify(nextTheme.viewAttributes)
      )
        return;
      sendMessage(
        {
          kind: "terminal.theme",
          viewAttributes: nextTheme.viewAttributes,
        },
        true,
      );
    };
    const themeObserver = new MutationObserver(syncTheme);
    let themeAncestor: Element | null = mount;
    while (themeAncestor) {
      themeObserver.observe(themeAncestor, {
        attributes: true,
        attributeFilter: ["class", "style", "data-theme"],
      });
      if (themeAncestor === document.documentElement) break;
      themeAncestor = themeAncestor.parentElement;
    }
    fitRef.current = fit;
    searchRef.current = search;
    setMounted(true);

    let compositionActive = false;
    const isWindows = navigator.userAgent.includes("Windows");
    terminal.attachCustomKeyEventHandler((event) => {
      // Radix dismisses menus during document capture. Focus may still be on
      // xterm while the menu animates, so do not send its consumed Esc to PTY.
      if (event.defaultPrevented) return false;
      if (event.type !== "keydown") return true;
      if (isWindowsTerminalImeEvent(event, isWindows, compositionActive)) {
        return false;
      }
      if (event.isComposing || event.keyCode === 229) return true;
      const modifier = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (modifier && event.shiftKey && !event.altKey && key === "k") {
        return false;
      }
      if (modifier && event.shiftKey && key === "f") {
        event.preventDefault();
        openSearch();
        return false;
      }
      if (modifier && event.shiftKey && key === "c") {
        event.preventDefault();
        void copySelection(terminal, tRef.current, setActionError);
        return false;
      }
      if (modifier && key === "c" && terminal.hasSelection()) {
        // On plain HTTP let the browser dispatch copy to onNativeCopy.
        // Returning false keeps the shortcut out of the PTY.
        if (native.isWebRuntime && !navigator.clipboard?.writeText)
          return false;
        event.preventDefault();
        void copySelection(terminal, tRef.current, setActionError);
        return false;
      }
      if (modifier && key === "v") {
        // Let the browser supply clipboardData via paste on Ctrl/Cmd+V without
        // requesting programmatic clipboard access. Ctrl/Cmd+Shift+V drops
        // images (or omits paste) in browsers, so read via Clipboard API.
        if (native.isWebRuntime && !event.shiftKey) return false;
        event.preventDefault();
        pasteClipboard();
        return false;
      }
      return true;
    });
    let compositionTimer: ReturnType<typeof setTimeout> | undefined;
    const finishComposition = () => {
      clearTimeout(compositionTimer);
      compositionTimer = undefined;
      compositionPending.current = false;
      sendMessage({ kind: "terminal.composition", active: false });
    };
    const onCompositionStart = () => {
      clearTimeout(compositionTimer);
      compositionTimer = undefined;
      compositionActive = true;
      compositionPending.current = true;
      sendMessage({ kind: "terminal.composition", active: true });
    };
    const onCompositionEnd = () => {
      compositionActive = false;
      // xterm may emit the commit asynchronously. Cancellation emits no data.
      clearTimeout(compositionTimer);
      compositionTimer = setTimeout(finishComposition, 100);
    };
    terminal.element?.addEventListener("compositionstart", onCompositionStart);
    terminal.element?.addEventListener("compositionend", onCompositionEnd);
    const onData = subscribeToTerminalInputData(
      terminal,
      (data, wasUserInput, origin) => {
        if (!wasUserInput || !connectedRef.current) return;
        // Both frames use the same ordered stream, including deferred writes.
        if (
          sendInput(modifyInput(data), origin) &&
          !origin &&
          compositionTimer !== undefined
        )
          finishComposition();
      },
    );
    const onResize = terminal.onResize(({ cols, rows }) => {
      setCols(cols);
      setRows(rows);
      if (applyingHostSizeRef.current) return;
      localDimensionsRef.current = { cols, rows };
      if (stream.snapshot().opened && stream.ownsSize) {
        sendMessage({ kind: "terminal.resize", cols, rows });
      }
    });
    const textarea = terminal.textarea;
    if (textarea) textarea.dataset.ioriField = "terminal-input";
    const onFocus = () => {
      if (stream.snapshot().opened) focusTerminal();
    };
    textarea?.addEventListener("focus", onFocus);
    // xterm turns a finger's touch into its own gesture events and cancels the
    // mouse events a tap would make, so nothing focuses the terminal. A tap
    // (not a swipe or a long press) focuses it and opens the OS keyboard.
    const screenElement =
      terminal.element?.querySelector<HTMLElement>(".xterm-screen");
    const onTap = (event: Event) => {
      const opened = tapTerminalLink(
        terminal,
        event,
        pathLinks,
        openLink,
        openUri,
        !canPortForward,
      );
      if (typeof opened === "boolean") {
        if (!opened) focusFromTap();
      } else
        void opened.then((opened) => {
          if (!opened) focusFromTap();
        });
    };
    const focusFromTap = () => {
      if (mobileRef.current && !liveInputRef.current) {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        focusTerminal();
        return;
      }
      if (terminal.options.disableStdin) return;
      // Keep an active IME composition intact. Native showSoftInput also
      // reopens the keyboard after Back without a blur/focus cycle.
      terminal.focus();
      focusTerminal();
      // The touch was cancelled, so the WebView does not open the keyboard itself.
      if (!native.isWebRuntime)
        void native.showKeyboard().catch(() => undefined);
    };
    screenElement?.addEventListener(XTERM_TAP_EVENT, onTap);
    // The rest of the history loads when the user scrolls to the top of a
    // shortened one, not on the scrolls a restore itself causes.
    const onScroll = terminal.onScroll((viewportY) => {
      setReadingHistory(viewportY < terminal.buffer.active.baseY);
      if (
        viewportY === 0 &&
        terminal.buffer.active.baseY > 0 &&
        !restoringRef.current &&
        mobileRef.current &&
        !fullHistoryRef.current &&
        historyTruncatedRef.current
      )
        fullHistoryReloadRef.current();
    });
    // Coalesce sidebar transitions and window resizing in the same fit path.
    // Divider release already supplies an explicit end gesture; do not delay it twice.
    const resizeObserver = new ResizeObserver(() => {
      void fitTerminal();
      const display = displayRef.current;
      const container = mountRef.current;
      if (mobileRef.current && desktopWidthRef.current) {
        const width = container?.offsetWidth ?? 0;
        const viewportWidth = display?.clientWidth ?? 0;
        if (width && viewportWidth)
          setDesktopScale(Math.min(1, viewportWidth / width));
      }
    });
    let restorePaneFocus = false;
    let sidebarResizing = false;
    const beginPaneResize = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(".dv-sash, .workspace-resize-handle")
      ) {
        fitSchedule.cancelTimer();
        paneResizingRef.current = true;
        sidebarResizing = Boolean(target.closest(".sidebar-resize-handle"));
        restorePaneFocus = Boolean(
          terminal.element?.contains(document.activeElement),
        );
      }
    };
    const finishPaneResize = () => {
      if (!paneResizingRef.current) return;
      paneResizingRef.current = false;
      void fitTerminal(!sidebarResizing);
      if (restorePaneFocus) {
        restorePaneFocus = false;
        terminal.focus();
      }
    };
    // Capture the start before Dockview's pointer handler changes geometry.
    // Release outside the divider too; cancellation/focus loss ends the gesture.
    document.addEventListener("pointerdown", beginPaneResize, true);
    document.addEventListener("pointerup", finishPaneResize);
    document.addEventListener("pointercancel", finishPaneResize);
    document.addEventListener("contextmenu", finishPaneResize);
    window.addEventListener("blur", finishPaneResize);
    const onLinkModifier = (event: KeyboardEvent) => {
      if (event.key === "Control") showLinkClickable(event.ctrlKey);
    };
    const onLinkPointer = (event: MouseEvent) =>
      showLinkClickable(event.ctrlKey);
    const onLinkFocus = () => showLinkClickable();
    const pane = paneRef.current;
    window.addEventListener("keydown", onLinkModifier, true);
    window.addEventListener("keyup", onLinkModifier, true);
    mount.addEventListener("mousemove", onLinkPointer);
    pane?.addEventListener("focusin", onLinkFocus);
    pane?.addEventListener("focusout", onLinkFocus);
    const onLinkSelection = terminal.onSelectionChange(onLinkFocus);
    if (displayRef.current) resizeObserver.observe(displayRef.current);
    resizeObserver.observe(mount);
    fitTerminal();

    return () => {
      refreshFontRef.current = undefined;
      setMounted(false);
      fitSchedule.close();
      resizeObserver.disconnect();
      document.removeEventListener("pointerdown", beginPaneResize, true);
      document.removeEventListener("pointerup", finishPaneResize);
      document.removeEventListener("pointercancel", finishPaneResize);
      document.removeEventListener("contextmenu", finishPaneResize);
      window.removeEventListener("blur", finishPaneResize);
      window.removeEventListener("keydown", onLinkModifier, true);
      window.removeEventListener("keyup", onLinkModifier, true);
      mount.removeEventListener("mousemove", onLinkPointer);
      pane?.removeEventListener("focusin", onLinkFocus);
      pane?.removeEventListener("focusout", onLinkFocus);
      onLinkSelection.dispose();
      searchResults.dispose();
      themeObserver.disconnect();
      onScroll.dispose();
      clipboardPolicy.dispose();
      onData.dispose();
      clearTimeout(compositionTimer);
      compositionPending.current = false;
      onResize.dispose();
      terminal.attachCustomKeyEventHandler(() => true);
      textarea?.removeEventListener("focus", onFocus);
      screenElement?.removeEventListener(XTERM_TAP_EVENT, onTap);
      terminal.element?.removeEventListener(
        "compositionstart",
        onCompositionStart,
      );
      terminal.element?.removeEventListener("compositionend", onCompositionEnd);
      if (imeHandler && terminal.element) {
        terminal.element.removeEventListener("compositionstart", imeHandler);
        terminal.element.removeEventListener("compositionupdate", imeHandler);
      }
      mount.removeEventListener("copy", onNativeCopy, true);
      detachTouchCoordinates();
      // A layout switch can unmount xterm. Keep only the visible text in
      // memory for this Host and Terminal, never replay output as input.
      if (hasSnapshotRef.current) {
        const buffer = terminal.buffer.active;
        view.lastScreen = Array.from(
          { length: terminal.rows },
          (_, i) =>
            buffer.getLine(buffer.viewportY + i)?.translateToString(true) ?? "",
        )
          .join("\n")
          .trimEnd();
      }
      terminal.dispose();
      fileAt.current = undefined;
      terminalRef.current = undefined;
      ignoredOscLinkRef.current = undefined;
      fitRef.current = undefined;
      searchRef.current = undefined;
    };
    // Host PTY compatibility must be present when xterm is constructed. The
    // workspace keys this pane by backend/build, so a Host metadata change
    // unmounts it and the stream opens again from the Host snapshot.
  }, [settingsReady]);

  useEffect(() => {
    terminalRef.current?.textarea?.setAttribute(
      "aria-label",
      t("Terminal input"),
    );
  }, [t, settingsReady]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    terminal.options.fontSize = fontSize;
    const family = terminalFontFamily(fontFamily);
    terminal.options.fontFamily = family;
    fitTerminal();
    let active = true;
    // Rebuild fallback glyphs and measure again once the selected fonts load.
    void document.fonts.load(`${fontSize}px ${family}`, "Mあ\uf418").then(
      () => {
        if (!active) return;
        refreshFontRef.current?.();
        fitTerminal();
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [fontSize, fontFamily, fitTerminal, settingsReady]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal || !mounted) return;
    terminal.options.disableStdin =
      !connected || (mobile && !liveInput) || readOnly;
    fitTerminal();
  }, [
    connected,
    liveInput,
    mobile,
    desktopWidth,
    mounted,
    streamOpened,
    // The snapshot restores both the Host grid and its owner. Fit again once
    // that owner is known; a passive view still cannot claim another's size.
    streamReady,
    readOnly,
    fitTerminal,
  ]);

  useEffect(() => {
    if (!mobile || !visible) return;
    // Back/Gboard can dismiss the keyboard without blurring the DOM input.
    // The browser can resize just its visual viewport or the whole window.
    const viewport = native.isWebRuntime ? window.visualViewport : null;
    let keyboard: ReturnType<typeof resizeTerminalKeyboard>;
    const onResize = () => {
      const active = document.activeElement;
      const input =
        active instanceof HTMLElement &&
        (active === terminalRef.current?.textarea ||
          active === searchFieldRef.current ||
          mobileInputRef.current?.isDraft(active))
          ? active
          : null;
      keyboard = resizeTerminalKeyboard(keyboard, {
        width: window.innerWidth,
        height: Math.round(
          Math.min(window.innerHeight, viewport?.height ?? window.innerHeight),
        ),
        orientation: window.screen.orientation?.angle,
        scale: viewport?.scale ?? 1,
        focused: !!input,
        composing: composingInput.current === input,
        web: native.isWebRuntime,
      });
      if (keyboard?.blur) input?.blur();
    };
    onResize();
    window.addEventListener("resize", onResize);
    viewport?.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      viewport?.removeEventListener("resize", onResize);
    };
  }, [mobile, visible]);

  // The user opened this Terminal: keys go to it, as in VS Code.
  useEffect(() => {
    if (focusNonce === undefined || !mounted || !visible) return;
    const panel =
      mountRef.current?.closest<HTMLElement>("[data-iori-workspace-panel]") ??
      mountRef.current;
    if (!panel) return;
    return focusAfterDockLayout(panel, (takeFocus) => {
      if (onFocusConsumed(focusNonce) && takeFocus)
        terminalRef.current?.focus();
    });
  }, [focusNonce, mounted, visible, onFocusConsumed]);

  const claimOnOpen = useCallback(() => {
    const claim = claimSizeOnOpenRef.current || claimOnShowRef.current;
    claimOnShowRef.current = false;
    if (claimSizeOnOpenRef.current) {
      claimSizeOnOpenRef.current = false;
      onOpenClaimConsumedRef.current(summary.id);
    }
    return claim;
  }, [summary.id]);

  // A new stream consumes its claim on attachment. Selecting the same visible
  // Terminal again needs only a focus on its current stream after fit.
  useEffect(() => {
    if (
      !claimSizeOnOpen ||
      !visible ||
      !connected ||
      !receiving ||
      !streamOpened ||
      !streamReady
    )
      return;
    let active = true;
    void fitTerminal().then((fitted) => {
      if (
        active &&
        fitted &&
        stream.snapshot().id === streamId &&
        claimOnOpen()
      )
        focusTerminal(true);
    });
    return () => {
      active = false;
    };
  }, [
    claimSizeOnOpen,
    claimOnOpen,
    connected,
    receiving,
    stream,
    streamId,
    streamOpened,
    streamReady,
    visible,
    fitTerminal,
    focusTerminal,
  ]);

  useEffect(() => {
    // Only a view on screen streams: hidden tabs would otherwise keep receiving
    // every Terminal's output and slow the shown one and the Host.
    const restore = () => {
      restorePendingBatches();
      submitResultRef.current = undefined;
    };
    if (
      !mounted ||
      !connected ||
      !connectionId ||
      !settingsReady ||
      !visible ||
      !receiving
    ) {
      restore();
      return;
    }
    const stop = stream.attach({
      connectionId,
      mobile,
      terminalId: summary.id,
      fullHistory: () => fullHistoryRef.current,
      measure: async (id) => {
        const shown = () =>
          visibleRef.current &&
          receivingRef.current &&
          stream.snapshot().id === id;
        const fitted = shown() && (await fitTerminal());
        return {
          fitted: fitted && shown(),
          attributes:
            viewAttributesRef.current ??
            terminalTheme(mountRef.current!).viewAttributes,
        };
      },
      apply: applyServerMessage,
      claimOnOpen,
      ended: () => {
        restore();
        return connectedRef.current && !terminalEndedRef.current;
      },
    });
    return () => {
      restore();
      stop();
    };
  }, [
    stream,
    applyServerMessage,
    claimOnOpen,
    connectionId,
    connected,
    mounted,
    mobile,
    fitTerminal,
    settingsReady,
    summary.id,
    visible,
    receiving,
    restorePendingBatches,
  ]);

  useEffect(() => {
    paste.flush();
  }, [
    paste,
    hostKey,
    summary.id,
    summary.state,
    visible,
    receiving,
    connected,
    connectionId,
    mounted,
    streamId,
    streamOpened,
    streamReady,
    terminalEnded,
  ]);

  const prevRunCommandStateRef = useRef(summary.runCommand?.state);
  useEffect(() => {
    const previous = prevRunCommandStateRef.current;
    prevRunCommandStateRef.current = summary.runCommand?.state;
    if (
      previous === "exited" &&
      summary.runCommand?.state === "running" &&
      visible &&
      connected &&
      mounted
    ) {
      terminalEndedRef.current = false;
      setTerminalEnded(false);
      stream.reopen();
    }
  }, [summary.runCommand?.state, visible, connected, mounted, stream]);

  useEffect(() => {
    const display = displayRef.current;
    if (!mobile || !display) return;
    let pinch: { distance: number; size: number; current: number } | undefined;
    let finger: ReturnType<typeof trackTerminalTouch> | undefined;
    const distance = (touches: TouchList) =>
      Math.hypot(
        touches[0]!.clientX - touches[1]!.clientX,
        touches[0]!.clientY - touches[1]!.clientY,
      );
    const finish = () => {
      if (!pinch) return;
      if (pinch.current !== pinch.size)
        onFontSizeRef.current(pinch.current, true);
      pinch = undefined;
    };
    const touch = (event: TouchEvent) => {
      if (event.type === "touchstart" && event.touches.length === 1) {
        pinchGestureRef.current = false;
        finger = undefined;
      }
      const point = event.touches[0] ?? event.changedTouches[0];
      if (point && event.touches.length < 2 && !pinchGestureRef.current)
        finger = trackTerminalTouch(finger, point);
      if (event.touches.length >= 2) {
        pinchGestureRef.current = true;
        setContextMenu(undefined);
        if (!pinch) {
          pinch = {
            distance: distance(event.touches),
            size: fontSizeRef.current,
            current: fontSizeRef.current,
          };
        } else {
          const next = pinchedTerminalFontSize(
            pinch.size,
            distance(event.touches) / pinch.distance,
          );
          if (next !== pinch.current) {
            pinch.current = next;
            onFontSizeRef.current(next, false);
          }
        }
      } else finish();
      if (pinchGestureRef.current) event.preventDefault();
    };
    // Let xterm finish handling touchend and scrolling. It dispatches a tap
    // synchronously even for a swipe that ended near its start.
    const suppressGesture = (event: Event) => {
      if (
        !pinchGestureRef.current &&
        !(event.type === XTERM_TAP_EVENT && finger?.swiped)
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const touches = [
      "touchstart",
      "touchmove",
      "touchend",
      "touchcancel",
    ] as const;
    const gestures = [
      "-xterm-gesturestart",
      "-xterm-gesturechange",
      XTERM_TAP_EVENT,
      "-xterm-gesturecontextmenu",
    ];
    for (const type of touches)
      display.addEventListener(type, touch, { capture: true, passive: false });
    for (const type of gestures)
      display.addEventListener(type, suppressGesture, true);
    return () => {
      finish();
      for (const type of touches)
        display.removeEventListener(type, touch, true);
      for (const type of gestures)
        display.removeEventListener(type, suppressGesture, true);
      pinchGestureRef.current = false;
    };
  }, [mobile]);

  const visibleKeys = useMemo(
    () => getVisibleTerminalAccessoryKeys(accessoryLayout),
    [accessoryLayout],
  );
  const swipeKeys = useMemo(() => {
    const keys = new Map(
      terminalAccessoryEntries(accessoryLayout).map(({ key }) => [key.id, key]),
    );
    return new Map(
      Object.entries(accessoryLayout.swipeUp).flatMap(([source, target]) => {
        const key = target ? keys.get(target) : undefined;
        return key ? [[source, key] as const] : [];
      }),
    );
  }, [accessoryLayout]);

  const openContextMenu = useCallback(
    (clientX: number, clientY: number) => {
      const host = displayRef.current;
      if (!host) return;
      const rect = host.getBoundingClientRect();
      const pressed = pressedFile.current;
      pressedFile.current = undefined;
      const menu: ContextPosition = {
        // Give late file actions the larger side of the viewport. Radix may
        // otherwise constrain a growing menu to its initial placement.
        side: !mobile && clientY > window.innerHeight / 2 ? "top" : "bottom",
        previewUrl:
          terminalRef.current &&
          openPreviewRef.current &&
          native.canPortForward()
            ? localTerminalUrlAt(terminalRef.current, clientX, clientY)
            : undefined,
        bufferRow:
          mobile && terminalRef.current
            ? terminalRowAtClientY(terminalRef.current, clientY)
            : 0,
        left: Math.max(8, Math.min(clientX - rect.left, rect.width - 190)),
        top: mobile
          ? Math.max(8, Math.min(clientY - rect.top, rect.height - 150))
          : clientY - rect.top,
      };
      setContextMenu(menu);
      // Copy/paste is available immediately. Append only to the original menu.
      if (
        !mobile &&
        !menu.previewUrl &&
        externalEditorStore.getSnapshot().enabled
      ) {
        const result =
          pressed && pressed.x === clientX && pressed.y === clientY
            ? pressed.result
            : fileAt.current?.(clientX, clientY);
        void result?.then((file) => {
          if (file)
            setContextMenu((current) =>
              current === menu ? { ...menu, file } : current,
            );
        });
      }
    },
    [mobile],
  );
  useEffect(() => {
    const display = displayRef.current;
    if (!mobile || !display) return;
    const onLongPress = (event: Event) => {
      if (pinchGestureRef.current) return;
      // xterm cancels native touch/contextmenu and emits this non-bubbling
      // gesture on release. Its coordinates are page pixels; the row lookup
      // applies the shrunk view's scale from the screen's own rectangle.
      const gesture = event as Event & { pageX: number; pageY: number };
      event.preventDefault();
      event.stopPropagation();
      openContextMenu(
        gesture.pageX - window.scrollX,
        gesture.pageY - window.scrollY,
      );
    };
    display.addEventListener("-xterm-gesturecontextmenu", onLongPress, true);
    return () =>
      display.removeEventListener(
        "-xterm-gesturecontextmenu",
        onLongPress,
        true,
      );
  }, [mobile, openContextMenu]);

  const search = (action: SearchAction) => {
    if (
      !searchTextRef.current ||
      composingInput.current === searchFieldRef.current
    )
      return;
    if (
      mobile &&
      connected &&
      !fullHistoryLoadedRef.current &&
      historyTruncatedRef.current
    ) {
      pendingHistorySearchRef.current = action;
      reloadFullHistory();
      return;
    }
    runSearch(action);
  };
  const updateSearchText = (input: HTMLInputElement) => {
    const text = input.value;
    setSearchText(text);
    // Only confirmed input can start a search, including after history loads.
    if (composingInput.current === input || text === searchTextRef.current)
      return;
    searchTextRef.current = text;
    if (text) search("incremental");
    else {
      resetSearchResults();
      terminalRef.current?.clearSelection();
    }
  };

  const setInputMode = (live: boolean) => {
    updateInput({ live });
  };
  const setWidthMode = (desktop: boolean) => {
    desktopWidthRef.current = desktop;
    setDesktopWidth(desktop);
    onInputPreferences((current) => ({ ...current, desktopWidth: desktop }));
    requestAnimationFrame(() => {
      applyingHostSizeRef.current = true;
      void fitTerminal(true);
      applyingHostSizeRef.current = false;
      const dimensions = desktop
        ? desktopDimensionsRef.current
        : localDimensionsRef.current;
      const terminal = terminalRef.current;
      if (
        terminal &&
        (terminal.cols !== dimensions.cols || terminal.rows !== dimensions.rows)
      ) {
        applyingHostSizeRef.current = true;
        terminal.resize(dimensions.cols, dimensions.rows);
        applyingHostSizeRef.current = false;
      }
      sendMessage({
        kind: "terminal.resize",
        cols: dimensions.cols,
        rows: dimensions.rows,
      });
    });
  };
  const resolveSetup = (action: "retry" | "skip") => {
    setResumingOn(action);
    setActionError(undefined);
    void connection
      .requestHost(hostKey, "terminal.setup", {
        terminalId: summary.id,
        action,
      })
      .then((result) => {
        if (!result?.ok)
          setActionError(
            t(
              !result
                ? "Could not connect to the Host."
                : action === "retry"
                  ? "Could not rerun the setup command."
                  : "Could not start the CLI or team. Check its settings and try again.",
            ),
          );
      })
      .catch(() => setActionError(t("Could not connect to the Host.")))
      .finally(() => setResumingOn(undefined));
  };
  const disabledInput = !connected || readOnly;
  const openSnippets = snippetActions
    ? () => snippetActions.open(hostKey, summary.id)
    : undefined;
  const imagesDisabled = disabledInput || !settingsReady || !!pasteState.busy;
  const pasteNotice =
    native.isWebRuntime &&
    (pasteState.error ? (
      <div
        role="status"
        data-iori-state="terminal-paste-error"
        className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border-subtle bg-muted/40 px-3 py-1.5 text-xs text-foreground"
      >
        <span className="min-w-0 flex-1 basis-max">{t(pasteState.error)}</span>
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="outline"
            size={mobile ? "default" : "xs"}
            onMouseDown={(event) => event.preventDefault()}
            onClick={chooseImages}
            disabled={imagesDisabled}
          >
            {t("Choose an image")}
          </Button>
          <Button
            variant="ghost"
            size={mobile ? "default" : "xs"}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setPasteState({})}
          >
            {t("Close")}
          </Button>
        </div>
      </div>
    ) : (
      pasteState.busy === "sending" && <SendingImage t={t} />
    ));
  const screenWidthClass = mobile && desktopWidth ? "is-desktop-width" : "";
  const scaleStyle = {
    "--terminal-scale": String(desktopScale),
    "--terminal-desktop-cols": String(desktopHostDimensions.cols),
    "--terminal-desktop-rows": String(desktopHostDimensions.rows),
  } as CSSProperties;

  // Runs before xterm and the width claim see the press.
  const pressLink = (event: MouseEvent) => {
    const terminal = terminalRef.current;
    const link = terminal && hoveredLink(terminal);
    const press = {
      focused: !!paneRef.current?.contains(document.activeElement),
      selected: !!terminal?.hasSelection(),
      clicks: event.detail,
    };
    linkPressRef.current = press;
    if (
      !terminal ||
      terminal.modes.mouseTrackingMode === "none" ||
      !link ||
      link === ignoredOscLinkRef.current ||
      !linkClickOpens(event, {
        mode: linkOpenRef.current,
        selected: press.selected,
        press,
      })
    )
      return;
    // A click that opens the link does not reach a CLI reading the mouse.
    // While this option is on, xterm reports the mouse only with Alt held.
    terminal.options.mouseEventsRequireAlt = true;
    const release = new AbortController();
    const restore = () => {
      terminal.options.mouseEventsRequireAlt = false;
      release.abort();
    };
    window.addEventListener("mouseup", restore, { signal: release.signal });
    window.addEventListener("blur", restore, { signal: release.signal });
  };

  return (
    <section
      ref={paneRef}
      onCompositionStartCapture={(event) => {
        composingInput.current = event.target;
      }}
      onCompositionEndCapture={() => {
        composingInput.current = null;
      }}
      onBlurCapture={() => {
        composingInput.current = null;
      }}
      onPasteCapture={(event) => {
        const draft = mobileInputRef.current?.isDraft(event.target);
        if (
          !draft &&
          !(
            event.target instanceof Node &&
            mountRef.current?.contains(event.target)
          )
        )
          return;
        const text = event.clipboardData.getData("text/plain");
        if (!native.isWebRuntime && (!mobile || readOnly || text)) return;
        // Let the browser edit text in the draft, keeping native undo and
        // selection. Image-only pastes must never replace selected text.
        if (draft && text && pasteState.busy !== "reading") {
          if (pasteState.error) setPasteState({});
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const files = Array.from(event.clipboardData.files);
        if (!text && !files.length) {
          for (const item of event.clipboardData.items) {
            const file = item.getAsFile();
            if (file) files.push(file);
          }
        }
        paste.start(clipboardEventContent(text, files));
      }}
      className="terminal-workspace @container/terminal flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground"
      data-iori-view="terminal"
      data-iori-terminal-id={summary.id}
      data-iori-host-key={hostKey}
      data-iori-displayed={visible ? "true" : "false"}
      data-iori-state={summary.state}
      data-iori-cols={cols}
      data-iori-rows={rows}
      data-iori-stream-id={streamId}
      data-iori-stream-state={
        !connected
          ? "disconnected"
          : terminalEnded
            ? "ended"
            : streamOpened && streamReady
              ? "ready"
              : streamOpened
                ? "restoring"
                : "opening"
      }
    >
      {!summary.setup &&
        !summary.runCommand &&
        summary.state === "error" &&
        typeof summary.exitCode === "number" && (
          <div
            className="shrink-0 border-b border-border-subtle px-3 py-1.5 text-xs text-status-failed-text"
            data-iori-state="terminal-exit"
          >
            {t("Exited with code")} {summary.exitCode}
          </div>
        )}

      {summary.setup?.state === "failed" && (
        <div
          className="flex shrink-0 flex-wrap items-center gap-2 border-b border-status-failed-border bg-status-failed-bg/35 px-3 py-1.5 text-sm text-foreground"
          role="alert"
          data-iori-state="setup-failed"
        >
          <span className="min-w-0 flex-1 basis-max">
            {summary.setup.exitCode === undefined
              ? t("Setup command was interrupted")
              : t("Setup command failed (exit {code})").replace(
                  "{code}",
                  String(summary.setup.exitCode),
                )}
          </span>
          {!child && (
            <div className="ml-auto flex flex-wrap justify-end gap-2">
              <Button
                variant="outline"
                disabled={!connected || resuming}
                pending={resumingOn === "retry"}
                data-iori-action="setup-retry"
                onClick={() => resolveSetup("retry")}
              >
                {t("Run again")}
              </Button>
              <Button
                variant="outline"
                disabled={!connected || resuming}
                pending={resumingOn === "skip"}
                data-iori-action="setup-skip"
                onClick={() => resolveSetup("skip")}
              >
                {t("Start anyway")}
              </Button>
            </div>
          )}
        </div>
      )}
      {showLocalPortNotice && (
        <div
          className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border-subtle bg-muted/40 px-3 py-1.5 text-xs text-foreground"
          data-iori-state="terminal-local-port"
          role="status"
        >
          <span className="min-w-0 flex-1">
            {native.isProductWeb
              ? t(
                  "The browser can't forward ports from the Host. Open this link in iori Client on your PC.",
                )
              : t("Open this link in iori Client on your PC.")}
          </span>
          <Button
            variant="ghost"
            size={mobile ? "default" : "xs"}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setShowLocalPortNotice(false)}
          >
            {t("Close")}
          </Button>
        </div>
      )}
      {actionError && (
        <p
          className="m-0 shrink-0 border-b border-status-failed-border bg-status-failed-bg/35 px-3 py-1.5 text-xs text-status-failed-text"
          role="alert"
        >
          {actionError}
        </p>
      )}
      {transportError && (
        <p
          className="m-0 flex shrink-0 flex-wrap items-center gap-2 border-b border-status-failed-border bg-status-failed-bg/35 px-3 py-1.5 text-xs text-status-failed-text"
          role="alert"
        >
          {summary.teamPreviousParent
            ? t("Could not load the previous session’s screen.")
            : t(transportError)}
          <Button
            variant="outline"
            size="xs"
            data-iori-action="terminal-reopen"
            onClick={() => {
              setTransportError(undefined);
              terminalEndedRef.current = false;
              setTerminalEnded(false);
              stream.reopen();
            }}
          >
            {t("Retry")}
          </Button>
        </p>
      )}
      {summary.restartPending && (
        <div
          className="m-0 shrink-0 border-b border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
          data-iori-state="restart-pending"
        >
          {t(
            "The previous shell ended when the Host restarted. A new shell will start when this terminal is opened.",
          )}
        </div>
      )}

      {child && readOnly && (
        <div
          data-iori-state="child-read-only"
          className="flex shrink-0 flex-wrap gap-2 border-b border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
        >
          {t("Read-only")}
        </div>
      )}
      {searchOpen && (
        <TerminalSearch
          mobile={mobile}
          t={t}
          searchFieldRef={searchFieldRef}
          searchText={searchText}
          updateSearchText={updateSearchText}
          searchCaseSensitive={searchCaseSensitive}
          searchResult={searchResult}
          search={search}
          closeSearch={closeSearch}
          onToggleCase={() => {
            resetSearchResults();
            searchCaseSensitiveRef.current = !searchCaseSensitive;
            setSearchCaseSensitive(!searchCaseSensitive);
            search("incremental");
          }}
        />
      )}

      <div className="relative flex min-h-0 min-w-0 flex-1">
        <div
          className={cn(
            "terminal-display relative flex min-h-0 min-w-0 flex-1 overflow-auto bg-background text-foreground",
            mobile
              ? "[touch-action:pan-x_pan-y]"
              : "[touch-action:pan-x_pan-y_pinch-zoom]",
            screenWidthClass,
          )}
          ref={displayRef}
          data-iori-part="terminal-viewport"
          data-iori-mobile={mobile ? "true" : undefined}
          onClick={() => setContextMenu(undefined)}
          onPointerDownCapture={(event) => {
            pressedFile.current = undefined;
            if (
              mobile ||
              event.button !== 2 ||
              !externalEditorStore.getSnapshot().enabled
            )
              return;
            if (
              !event.ctrlKey &&
              (rightClick === "copyPaste" ||
                (!event.shiftKey &&
                  terminalRef.current?.modes.mouseTrackingMode !== "none"))
            )
              return;
            const { clientX: x, clientY: y } = event;
            pressedFile.current = { x, y, result: fileAt.current?.(x, y) };
          }}
          onMouseDownCapture={(event) => {
            if (event.button === 0) pressLink(event.nativeEvent);
            if (!mobile && event.button === 0) focusTerminal();
            if (event.button === 2 && event.ctrlKey) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
          onMouseUpCapture={(event) => {
            if (event.button === 2 && event.ctrlKey) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
          onContextMenuCapture={(event) => {
            event.preventDefault();
            if (pinchGestureRef.current) {
              event.stopPropagation();
              return;
            }
            const terminal = terminalRef.current;
            if (!mobile && !event.ctrlKey) {
              if (
                terminal &&
                terminal.modes.mouseTrackingMode !== "none" &&
                !event.shiftKey
              )
                return;
              if (rightClick === "copyPaste") {
                event.stopPropagation();
                if (terminal?.hasSelection()) {
                  void copySelection(terminal, t, setActionError);
                } else {
                  pasteClipboard();
                }
                return;
              }
            }
            event.stopPropagation();
            openContextMenu(event.clientX, event.clientY);
          }}
        >
          <div
            className={`terminal-fit ${screenWidthClass}`}
            ref={mountRef}
            style={scaleStyle}
            data-iori-part="terminal-screen"
          />
          {(!connected || view.lastScreen) &&
            !hasSnapshotRef.current &&
            !connection.isRevoked(hostKey) && (
              <div className="absolute inset-0 overflow-auto bg-background px-3 py-2">
                {view.lastScreen ? (
                  <pre
                    className="m-0 font-(family-name:--screen-font) text-(length:--screen-size)"
                    style={
                      {
                        "--screen-size": `${fontSize}px`,
                        "--screen-font": terminalFontFamily(fontFamily),
                      } as CSSProperties
                    }
                  >
                    {view.lastScreen}
                  </pre>
                ) : (
                  <p
                    role="status"
                    className="text-center text-sm text-muted-foreground"
                  >
                    {t("Disconnected")}
                  </p>
                )}
              </div>
            )}
          {mobile && readingHistory && (
            <Button
              // eslint-disable-next-line shadcn/no-restyle -- This control floats above the terminal output.
              className="absolute right-3 bottom-3 z-(--z-sticky) px-3 shadow-md"
              variant="secondary"
              data-iori-action="terminal-jump-latest"
              onClick={() => terminalRef.current?.scrollToBottom()}
            >
              {t("Jump to latest")}
            </Button>
          )}
          {!mounted && !transportError && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center text-xs text-muted-foreground">
              {t("Loading terminal")}
            </div>
          )}
          <DropdownMenu
            open={Boolean(contextMenu)}
            onOpenChange={(open) => {
              if (!open) setContextMenu(undefined);
            }}
          >
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="pointer-events-none absolute top-0 left-0 z-(--z-sticky) size-px min-h-px min-w-px p-0 opacity-0"
                tabIndex={-1}
                style={
                  contextMenu
                    ? { left: contextMenu.left, top: contextMenu.top }
                    : undefined
                }
                aria-label={t("Terminal actions")}
                data-iori-action="terminal-context-menu"
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              className="max-h-(--radix-dropdown-menu-content-available-height) min-w-36 overflow-y-auto"
              side={contextMenu?.side}
              align="start"
              onCloseAutoFocus={(event) => {
                const destination = focusAfterMenu.current;
                if (!destination) return;
                focusAfterMenu.current = null;
                event.preventDefault();
                // The menu traps focus until it closes, including during its exit animation.
                if (destination === "editor") {
                  if (!externalEditorStore.getSnapshot().dialog)
                    terminalRef.current?.focus();
                } else if (destination === "snippets") openSnippets?.();
                else searchFieldRef.current?.focus({ preventScroll: true });
              }}
            >
              {contextMenu?.previewUrl && onOpenBrowserPreview && (
                <DropdownMenuItem
                  data-iori-action="terminal-open-browser-preview"
                  onSelect={() => {
                    if (contextMenu.previewUrl)
                      onOpenBrowserPreview(contextMenu.previewUrl);
                    setContextMenu(undefined);
                  }}
                >
                  {t("Open in Web Preview")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                disabled={!terminalRef.current?.hasSelection()}
                onSelect={() => {
                  setContextMenu(undefined);
                  void copySelection(terminalRef.current, t, setActionError);
                }}
                data-iori-action="terminal-copy"
              >
                {t("Copy")}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={disabledInput || !!pasteState.busy}
                onSelect={() => {
                  setContextMenu(undefined);
                  pasteClipboard();
                }}
                data-iori-action="terminal-paste-menu"
              >
                {t("Paste")}
              </DropdownMenuItem>
              {openSnippets && (
                <DropdownMenuItem
                  disabled={snippetsDisabled}
                  onSelect={() => {
                    focusAfterMenu.current = "snippets";
                    setContextMenu(undefined);
                  }}
                >
                  {t("Snippets")}
                </DropdownMenuItem>
              )}
              {native.isWebRuntime && !mobile && (
                <DropdownMenuItem
                  disabled={imagesDisabled}
                  onSelect={() => {
                    setContextMenu(undefined);
                    chooseImages();
                  }}
                  data-iori-action="terminal-images-menu"
                >
                  {t("Choose an image")}
                </DropdownMenuItem>
              )}
              {onStopChild && (
                <DropdownMenuItem
                  data-iori-action="child-tab-stop"
                  onSelect={onStopChild}
                >
                  {t("Stop child")}
                </DropdownMenuItem>
              )}
              {mobile && (
                <DropdownMenuItem
                  data-iori-action="terminal-select-text"
                  onSelect={() => {
                    const terminal = terminalRef.current;
                    if (terminal && contextMenu) {
                      setSelectedText(
                        terminalText(
                          terminal.buffer.active,
                          terminal.rows,
                          contextMenu.bufferRow,
                        ),
                      );
                    }
                    setContextMenu(undefined);
                  }}
                >
                  {t("Select as text")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onSelect={() => {
                  focusAfterMenu.current = "search";
                  setContextMenu(undefined);
                  openSearch();
                }}
                data-iori-action="terminal-search-open"
              >
                {t("Search")}
              </DropdownMenuItem>
              {contextFile && openInEditor.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="max-w-[min(24rem,80vw)] font-mono wrap-anywhere">
                    {contextFile.absolutePath}
                    {contextFile.line &&
                      `:${contextFile.line}${contextFile.column ? `:${contextFile.column}` : ""}`}
                  </DropdownMenuLabel>
                  <EditorMenuItems
                    actions={openInEditor}
                    showIcons={false}
                    returnFocus={terminalRef.current?.textarea}
                    dropdown
                    onSelect={() => {
                      focusAfterMenu.current = "editor";
                    }}
                  />
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {!summary.teamPreviousParent &&
          !!summary.pendingNotifications?.items.length && (
            <PendingNotificationsDialog
              hostKey={hostKey}
              terminalId={summary.id}
              notifications={summary.pendingNotifications}
              connected={connected}
              onOpenBoard={
                summary.teamConversation && !summary.teamChild && onOpenBoard
                  ? () => onOpenBoard(summary.teamConversation!)
                  : undefined
              }
              t={t}
            />
          )}
      </div>

      {selectedText && (
        <TerminalTextSheet
          text={selectedText}
          onClose={() => setSelectedText(undefined)}
          t={t}
        />
      )}

      {!child && summary.runCommand?.state === "exited" && (
        <div
          className="flex shrink-0 items-center gap-2 border-t border-border bg-background px-3 py-1.5 text-sm text-foreground"
          data-iori-state="command-exited"
          data-iori-exit-code={
            summary.runCommand.exitCode !== undefined
              ? String(summary.runCommand.exitCode)
              : undefined
          }
        >
          <span className="min-w-0 flex-1">
            {summary.runCommand.exitCode === undefined
              ? t("Command stopped")
              : summary.runCommand.exitCode === 0
                ? t("The command has exited (exit code 0)")
                : t("The command failed (exit code {code})").replace(
                    "{code}",
                    String(summary.runCommand.exitCode),
                  )}
          </span>
          {onRestartCommand && (
            <Button
              variant="ghost"
              disabled={!connected || resuming}
              pending={resumingOn === "command"}
              data-iori-action="command-rerun"
              onClick={() => {
                setResumingOn("command");
                setActionError(undefined);
                void onRestartCommand()
                  .then((ok) => {
                    if (!ok) {
                      setActionError(t("Could not rerun the command. Retry."));
                    } else {
                      terminalEndedRef.current = false;
                      setTerminalEnded(false);
                      stream.reopen();
                      focusTerminal();
                    }
                  })
                  .finally(() => setResumingOn(undefined));
              }}
            >
              {t("Rerun")}
            </Button>
          )}
          <Button
            variant="ghost"
            data-iori-action="command-close"
            disabled={!connected}
            onClick={onCloseTerminal}
          >
            {t("Close")}
          </Button>
        </div>
      )}
      {!child && summary.cliResumePending && (
        <div
          className="flex shrink-0 items-center gap-2 border-t border-border bg-background px-3 py-1.5 text-sm text-foreground"
          data-iori-state="cli-resume-pending"
        >
          <span className="min-w-0 flex-1">
            {t(
              summary.cliResumeReason === "exit"
                ? "The CLI has exited"
                : "The CLI was interrupted",
            )}
          </span>
          <Button
            variant="ghost"
            disabled={
              !connected ||
              (!summary.teamConversation && !streamReady) ||
              resuming
            }
            pending={resumingOn === "resume"}
            data-iori-action="cli-resume"
            onClick={() => {
              setResumingOn("resume");
              setResumeError(false);
              void onResume()
                .then((ok) => {
                  setResumeError(!ok);
                  if (ok) {
                    if (summary.teamConversation) stream.reopen();
                    focusTerminal();
                  }
                })
                .finally(() => setResumingOn(undefined));
            }}
          >
            {t("Resume")}
          </Button>
          <Button
            variant="ghost"
            data-iori-action="cli-resume-close"
            disabled={!connected}
            onClick={onCloseTerminal}
          >
            {t("Close")}
          </Button>
        </div>
      )}
      {resumeError && (
        <p
          className="m-0 shrink-0 border-t border-status-failed-border bg-status-failed-bg/35 px-3 py-1.5 text-xs text-status-failed-text"
          role="alert"
        >
          {t("Could not resume the CLI. Retry.")}
        </p>
      )}
      <Input
        ref={imagePicker}
        type="file"
        accept="image/*"
        multiple
        hidden
        data-iori-field="terminal-images"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (files.length && pickerTarget.current === paste)
            paste.start({ images: files });
          pickerTarget.current = undefined;
        }}
      />
      {!(mobile && !liveInput && inputExpanded) && pasteNotice}
      {mobile && !summary.teamPreviousParent && (
        <MobileInputControls
          handle={mobileInputRef}
          visible={visible && !searchOpen}
          expanded={inputExpanded}
          setExpanded={setInputExpanded}
          keys={visibleKeys}
          swipeKeys={swipeKeys}
          modifiers={modifiers}
          attachInput={attachInput}
          showButtonNames={accessoryLayout.showButtonNames}
          isCli={Boolean(summary.cli)}
          live={liveInput}
          desktopWidth={desktopWidth}
          disabled={disabledInput || !settingsReady}
          pasteDisabled={
            !settingsReady || !!pasteState.busy || (liveInput && disabledInput)
          }
          imagesDisabled={imagesDisabled}
          layout={accessoryLayout}
          onOpenSnippets={openSnippets}
          snippetsDisabled={snippetsDisabled}
          onOpenKeyboardSettings={snippetActions?.openKeyboardSettings}
          pasteNotice={pasteNotice}
          batchText={batchText}
          onLive={setInputMode}
          onWidth={setWidthMode}
          onBatchText={setBatchText}
          onBatchBlur={flushBatchText}
          onBatchSend={() => {
            const value = batchTextRef.current;
            if (!value) return false;
            focusTerminal();
            const id = randomUuid();
            const batch = { text: value, written: false };
            pendingBatchesRef.current.set(id, batch);
            const sent = sendMessage(
              { kind: "terminal.submit", data: value, id },
              false,
              false,
              () => {
                if (pendingBatchesRef.current.has(id)) restorePendingBatches();
              },
              () => {
                batch.written = true;
                if (submitResultRef.current === false) confirmBatch(id);
              },
            );
            if (sent) {
              terminalRef.current?.scrollToBottom();
              setBatchText("");
              flushBatchText();
            } else {
              pendingBatchesRef.current.delete(id);
            }
            return sent;
          }}
          onImages={chooseImages}
          onPaste={pasteClipboard}
          onKey={sendKey}
          t={t}
        />
      )}
    </section>
  );
}

// Match TerminalWaiting: quick transfers should not resize the Terminal.
function SendingImage({ t }: { t: (key: string) => string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setShown(true), 150);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    shown && (
      <div
        role="status"
        className="flex shrink-0 items-center gap-2 border-t border-border-subtle px-3 py-1.5 text-xs text-muted-foreground"
      >
        <Spinner aria-hidden="true" className="size-3.5" />
        {t("Sending image")}
      </div>
    )
  );
}

export function terminalCopyHandler(terminal: Terminal) {
  return (event: ClipboardEvent) => {
    if (!terminal.hasSelection() || !event.clipboardData) return;
    event.clipboardData.setData(
      "text/plain",
      trimTerminalCopyMargin(
        terminal.getSelection(),
        terminal.getSelectionPosition()?.start.x,
      ),
    );
    event.preventDefault();
    event.stopImmediatePropagation();
  };
}

export function searchTerminal(
  addon: SearchAddon,
  query: string,
  action: SearchAction,
  caseSensitive: boolean,
) {
  // xterm only reports the result count and active match with decorations.
  const options = {
    caseSensitive,
    incremental: action === "incremental",
    decorations: {
      matchBorder: "var(--muted-foreground)",
      activeMatchBorder: "var(--primary)",
      matchOverviewRuler: "var(--muted-foreground)",
      activeMatchColorOverviewRuler: "var(--primary)",
    },
  };
  if (action === "previous") addon.findPrevious(query, options);
  else addon.findNext(query, options);
}

export function TerminalSearch({
  mobile,
  t,
  searchFieldRef,
  searchText,
  updateSearchText,
  searchCaseSensitive,
  onToggleCase,
  searchResult,
  search,
  closeSearch,
}: {
  mobile: boolean;
  t: (key: string) => string;
  searchFieldRef: Ref<HTMLInputElement>;
  searchText: string;
  updateSearchText: (input: HTMLInputElement) => void;
  searchCaseSensitive: boolean;
  onToggleCase: () => void;
  searchResult?: ISearchResultChangeEvent;
  search: (action: SearchAction) => void;
  closeSearch: () => void;
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 flex-col gap-1 border-b border-border bg-popover px-2 py-1 [&_input]:h-touch-lg",
        !mobile &&
          "@[480px]/terminal:flex-row [@media(pointer:fine)]:@[480px]/terminal:[&_input]:h-7.5",
      )}
      data-iori-panel="terminal-search"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          closeSearch();
        }
      }}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <Input
          ref={searchFieldRef}
          autoFocus
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          className="min-w-0 flex-1 mobile:text-editor"
          aria-label={t("Search terminal output")}
          placeholder={t("Search")}
          data-iori-field="terminal-search"
          value={searchText}
          onChange={(event) => updateSearchText(event.currentTarget)}
          onCompositionEnd={(event) => updateSearchText(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter") {
              event.preventDefault();
              search(event.shiftKey ? "previous" : "next");
            }
          }}
        />
        <Button
          variant={searchCaseSensitive ? "secondary" : "ghost"}
          size="icon"
          data-iori-action="terminal-search-case"
          aria-label={t("Case sensitive")}
          title={t("Case sensitive")}
          aria-pressed={searchCaseSensitive}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onToggleCase}
        >
          <CaseSensitive className="size-4" aria-hidden="true" />
        </Button>
      </div>
      <div className="flex min-w-0 items-center gap-1">
        <span
          role="status"
          data-iori-part="terminal-search-count"
          className="mr-auto h-5 min-w-0 truncate text-xs leading-5 tabular-nums text-muted-foreground @[480px]/terminal:w-20"
        >
          {searchResult &&
            (searchResult.resultCount === 0
              ? t("No matches")
              : searchResult.resultIndex < 0
                ? searchResult.resultCount
                : `${searchResult.resultIndex + 1}/${searchResult.resultCount}`)}
        </span>
        <Button
          variant="ghost"
          size="icon"
          data-iori-action="terminal-search-previous"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => search("previous")}
          aria-label={t("Previous match")}
          title={t("Previous match")}
        >
          <ArrowUp className="size-4" aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          data-iori-action="terminal-search-next"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => search("next")}
          aria-label={t("Next match")}
          title={t("Next match")}
        >
          <ArrowDown className="size-4" aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          data-iori-action="terminal-search-close"
          onClick={closeSearch}
          aria-label={t("Close")}
          title={t("Close")}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
