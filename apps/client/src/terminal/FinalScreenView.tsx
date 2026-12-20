import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import {
  buildTerminalSnapshotRestoreSequence,
  MAX_TERMINAL_SNAPSHOT_BYTES,
  MAX_TERMINAL_SNAPSHOT_LINES,
  type TerminalFinalScreenResult,
} from "@iori/protocol";
import {
  SearchAddon,
  type ISearchResultChangeEvent,
} from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { Terminal } from "@xterm/xterm";
import { AsyncState } from "../components/AsyncState.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "../components/ui/context-menu.tsx";
import { connection } from "../connection.ts";
import { native } from "../native.ts";
import {
  copySelection,
  searchTerminal,
  terminalCopyHandler,
  terminalTheme,
  TerminalSearch,
  type SearchAction,
} from "./TerminalPane.tsx";
import { terminalFontFamily } from "./terminal-font-family.ts";
import { terminalText, type TerminalText } from "./terminal-text.ts";
import { terminalRowAtClientY } from "./terminal-touch-coordinates.ts";
import { TerminalTextSheet } from "./TerminalTextSheet.tsx";
import { activateOrcaTerminalUnicodeProvider } from "./terminal-unicode-provider.ts";
import { writeTerminal } from "./terminal-write.ts";
import { buildWindowsPtyCompatibilityOptions } from "./windows-pty-compatibility.ts";

export type FinalScreenOptions = {
  fontSize: number;
  fontFamily: string;
  mobile: boolean;
  rightClick: "menu" | "copyPaste";
};

type Props = FinalScreenOptions & {
  hostKey: string;
  terminalId: string;
  visible: boolean;
  t: (key: string) => string;
  searchHandle?: Ref<() => void>;
  onBackHandler?: (handler: (() => boolean) | undefined) => void;
  previousParent?: boolean;
  dialog?: boolean;
};

export function FinalScreenView(props: Props) {
  const { hostKey, terminalId, visible, t } = props;
  const [screen, setScreen] = useState<TerminalFinalScreenResult>();
  const [status, setStatus] = useState<"loading" | "error" | "empty">(
    "loading",
  );

  useEffect(() => {
    if (!visible || screen || status !== "loading") return;
    const controller = new AbortController();
    void connection
      .requestHost(
        hostKey,
        "terminal.finalScreen",
        {
          terminalId,
          snapshotMaxLines: MAX_TERMINAL_SNAPSHOT_LINES,
          snapshotMaxBytes: MAX_TERMINAL_SNAPSHOT_BYTES,
        },
        undefined,
        controller.signal,
      )
      .then((response) => {
        if (controller.signal.aborted) return;
        if (response?.ok) setScreen(response.result);
        else
          setStatus(
            response &&
              ["invalid_request", "not_found"].includes(response.error.code)
              ? "empty"
              : "error",
          );
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus("error");
      });
    return () => controller.abort();
  }, [hostKey, terminalId, visible, screen, status]);

  return (
    <AsyncState
      mode={screen ? "ready" : status}
      t={t}
      className="min-h-0 flex-1 overflow-y-auto"
      emptyTitle={t("This session’s final screen is no longer available.")}
      errorTitle={t(
        props.previousParent
          ? "Could not load the previous session’s screen."
          : "Could not load the final screen.",
      )}
      onRetry={() => setStatus("loading")}
    >
      {screen && <Snapshot {...props} screen={screen} />}
    </AsyncState>
  );
}

// A fixed-size snapshot may be wider or taller than its pane. xterm consumes
// touch gestures (including horizontal swipes) before the browser can pan.
function scrollSnapshot(element: HTMLElement, term: Terminal) {
  const viewport = element.parentElement!;
  const pan = (dy: number) => {
    const buffer = term.buffer.active;
    if (dy > 0 && buffer.viewportY < buffer.baseY) return false;
    const top = viewport.scrollTop;
    viewport.scrollTop += dy;
    return top !== viewport.scrollTop;
  };
  const touch = (event: Event) => {
    const { translationX, translationY } = event as Event & {
      translationX: number;
      translationY: number;
    };
    viewport.scrollLeft -= translationX;
    if (pan(-translationY)) event.stopPropagation();
  };
  const wheel = (event: WheelEvent) => {
    if (!event.ctrlKey && pan(event.deltaY)) {
      event.stopPropagation();
      event.preventDefault();
    }
  };
  element.addEventListener("-xterm-gesturechange", touch, true);
  element.addEventListener("wheel", wheel, { capture: true, passive: false });
  return () => {
    element.removeEventListener("-xterm-gesturechange", touch, true);
    element.removeEventListener("wheel", wheel, true);
  };
}

function Snapshot({
  dialog,
  screen,
  hostKey,
  visible,
  t,
  fontSize,
  fontFamily,
  mobile,
  rightClick,
  searchHandle,
  onBackHandler,
}: Props & { screen: TerminalFinalScreenResult }) {
  const mount = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal>(undefined);
  const addon = useRef<SearchAddon>(undefined);
  const field = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sensitive, setSensitive] = useState(false);
  const [result, setResult] = useState<ISearchResultChangeEvent>();
  const [error, setError] = useState("");
  const [selection, setSelection] = useState(false);
  const [text, setText] = useState<TerminalText>();
  const pressY = useRef(0);
  const composing = useRef(false);
  const openSearch = () => {
    setSearchOpen(true);
    field.current?.focus({ preventScroll: true });
  };
  useImperativeHandle(searchHandle, () => openSearch);
  const closeSearch = () => {
    addon.current?.clearDecorations();
    setResult(undefined);
    setSearchOpen(false);
    if (!mobile) terminal.current?.focus();
  };
  useEffect(() => {
    if (!dialog || !searchOpen) return;
    // Radix dismisses the dialog during document capture, before React's handlers.
    const container = mount.current?.closest('[role="dialog"]');
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        !(event.target instanceof Node) ||
        !container?.contains(event.target)
      )
        return;
      event.stopPropagation();
      if (composing.current || event.isComposing || event.keyCode === 229)
        return;
      event.preventDefault();
      closeSearch();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [dialog, searchOpen, mobile]);
  useEffect(() => {
    if (!searchOpen || !onBackHandler) return;
    onBackHandler(() => {
      closeSearch();
      return true;
    });
    return () => onBackHandler(undefined);
  }, [searchOpen, onBackHandler, mobile]);
  const find = (action: SearchAction, value = query, matchCase = sensitive) => {
    if (!addon.current || composing.current) return;
    if (value) {
      searchTerminal(addon.current, value, action, matchCase);
      // SearchAddon scrolls the terminal buffer but not its surrounding pane.
      requestAnimationFrame(() => {
        mount.current
          ?.querySelector(".xterm-find-active-result-decoration")
          ?.scrollIntoView({ block: "nearest", inline: "nearest" });
      });
    } else {
      addon.current.clearDecorations();
      terminal.current?.clearSelection();
      setResult(undefined);
    }
  };
  const copy = () => void copySelection(terminal.current, t, setError);
  useEffect(() => {
    const element = mount.current!;
    const term = new Terminal({
      cols: screen.cols,
      rows: screen.rows,
      disableStdin: true,
      allowProposedApi: true,
      cursorInactiveStyle: "none",
      fontFamily: terminalFontFamily(fontFamily),
      fontSize,
      lineHeight: 1.25,
      scrollback: MAX_TERMINAL_SNAPSHOT_LINES,
      minimumContrastRatio: 4.5,
      theme: terminalTheme(element).theme,
      ...buildWindowsPtyCompatibilityOptions(screen.windowsPty),
    });
    const search = new SearchAddon();
    term.loadAddon(search);
    term.loadAddon(new Unicode11Addon());
    activateOrcaTerminalUnicodeProvider(term);
    term.open(element);
    terminal.current = term;
    addon.current = search;
    const results = search.onDidChangeResults(setResult);
    term.onSelectionChange(() => setSelection(term.hasSelection()));
    const detachScroll = scrollSnapshot(element, term);
    const nativeCopy = terminalCopyHandler(term);
    element.addEventListener("copy", nativeCopy, true);
    term.attachCustomKeyEventHandler(() => false);
    const observer = new MutationObserver(() => {
      term.options.theme = terminalTheme(element).theme;
    });
    for (
      let node: HTMLElement | null = element;
      node;
      node = node.parentElement
    )
      observer.observe(node, {
        attributes: true,
        attributeFilter: ["class", "style", "data-theme"],
      });
    // A saved CLI may have enabled mouse reporting. Restore selection and
    // scrolling locally. There is no next chunk to complete a partial escape.
    const restore = buildTerminalSnapshotRestoreSequence({
      ...screen,
      pendingEscapeTailAnsi: undefined,
    });
    void writeTerminal(
      term,
      restore + "\x1b[?9l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?25l",
    ).then(() => {
      if (terminal.current !== term) return;
      // A snapshot preserves the original grid, including unused rows. Align
      // the last written line with the pane only when the output overflows.
      const buffer = term.buffer.active;
      let end = buffer.length;
      while (end > 0 && !buffer.getLine(end - 1)?.translateToString(true))
        end--;
      const top = Math.max(0, end - term.rows);
      term.scrollToLine(top);
      const viewport = element.parentElement!;
      const blankRows = term.rows - (end - top);
      viewport.scrollTop = Math.max(
        0,
        viewport.scrollHeight -
          viewport.clientHeight -
          blankRows * (term.dimensions?.css.cell.height ?? 0),
      );
    });
    return () => {
      detachScroll();
      observer.disconnect();
      element.removeEventListener("copy", nativeCopy, true);
      results.dispose();
      term.dispose();
      terminal.current = undefined;
      addon.current = undefined;
    };
  }, [screen, fontFamily, fontSize]);

  return (
    <section
      className="terminal-workspace @container/terminal flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground"
      data-iori-view="terminal"
      data-iori-terminal-id={screen.terminalId}
      data-iori-host-key={hostKey}
      data-iori-displayed={visible ? "true" : "false"}
      data-iori-state="final-screen"
      onCompositionStartCapture={() => {
        composing.current = true;
      }}
      onCompositionEndCapture={() => {
        composing.current = false;
      }}
      onBlurCapture={() => {
        composing.current = false;
      }}
      onKeyDownCapture={(event) => {
        if (!(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing)
          return;
        const key = event.key.toLowerCase();
        if (event.shiftKey && key === "f") {
          event.preventDefault();
          openSearch();
        } else if (
          key === "c" &&
          event.target !== field.current &&
          terminal.current?.hasSelection()
        ) {
          if (
            native.isWebRuntime &&
            !navigator.clipboard?.writeText &&
            !event.shiftKey
          )
            return;
          event.preventDefault();
          copy();
        }
      }}
    >
      {(!dialog || screen.truncated) && (
        <div className="flex shrink-0 flex-wrap gap-2 border-b border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
          {!dialog && t("Read-only")}
          {screen.truncated && (
            <span role="status">{t("Some earlier output was omitted.")}</span>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="m-0 text-xs text-status-failed-text">
          {error}
        </p>
      )}
      {searchOpen && (
        <TerminalSearch
          mobile={mobile}
          t={t}
          searchFieldRef={field}
          searchText={query}
          updateSearchText={(input) => {
            setQuery(input.value);
            find("incremental", input.value);
          }}
          searchCaseSensitive={sensitive}
          onToggleCase={() => {
            setSensitive(!sensitive);
            find("incremental", query, !sensitive);
          }}
          searchResult={result}
          search={find}
          closeSearch={closeSearch}
        />
      )}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            className="terminal-display is-desktop-width relative flex min-h-0 min-w-0 flex-1 overflow-auto"
            data-iori-part="terminal-viewport"
            onPointerDownCapture={(event) => {
              pressY.current = event.clientY;
            }}
            onContextMenuCapture={(event) => {
              if (
                !mobile &&
                !event.ctrlKey &&
                rightClick === "copyPaste" &&
                selection
              ) {
                event.preventDefault();
                event.stopPropagation();
                copy();
              }
            }}
          >
            <div
              ref={mount}
              // Reserve xterm's default scrollbar width inside its scroll area.
              className="terminal-fit [&_.xterm-scrollable-element]:pr-[14px]"
              data-iori-part="terminal-screen"
              style={{
                width: "max-content",
                minWidth: "max-content",
                height: "max-content",
              }}
            />
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            field.current?.focus();
          }}
        >
          <ContextMenuItem
            disabled={!selection}
            onSelect={copy}
            data-iori-action="terminal-copy"
          >
            {t("Copy")}
          </ContextMenuItem>
          {mobile && (
            <ContextMenuItem
              onSelect={() => {
                const term = terminal.current!;
                setText(
                  terminalText(
                    term.buffer.active,
                    term.rows,
                    terminalRowAtClientY(term, pressY.current),
                  ),
                );
              }}
            >
              {t("Select as text")}
            </ContextMenuItem>
          )}
          <ContextMenuItem
            onSelect={openSearch}
            data-iori-action="terminal-search-open"
          >
            {t("Search")}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {text && (
        <TerminalTextSheet
          text={text}
          t={t}
          onClose={() => setText(undefined)}
        />
      )}
    </section>
  );
}
