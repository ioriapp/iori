import { Button } from "../components/ui/button.tsx";
import { translator } from "../i18n.ts";
import { extractFileLinks } from "../forge/ci-log.ts";
import type { OpenFile } from "../workspace-panel.tsx";
import { Children, useMemo, type ReactNode } from "react";
import { Streamdown, defaultRehypePlugins, type Components } from "streamdown";
import { native } from "../native.ts";
import { markdownRemarkPlugins } from "../reading/markdown-plugins.ts";

/** A link of an Issue: relative to the Issue's page on the Forge. */
function linkTarget(href: string | undefined, base: string) {
  if (!href) return undefined;
  try {
    const url = new URL(href, base);
    return ["http:", "https:", "mailto:"].includes(url.protocol)
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * An Issue's body or comment, drawn as Files draws Markdown: raw HTML is shown
 * as text and links open only on an explicit click. Images are not fetched;
 * each is a link with its description that opens in the browser.
 */
export function IssueMarkdown({
  text,
  root,
  onOpenFile,
  base,
  locale,
}: {
  text: string;
  root?: string;
  onOpenFile?: (file: OpenFile) => void;
  /** The Issue's page, which relative links and images start from. */
  base: string;
  locale: string;
}) {
  const t = translator(locale);
  const rendered = useMemo(() => {
    const link = (href: string | undefined, children: ReactNode) => {
      const target = linkTarget(href, base);
      const open = () => {
        if (target) void native.openUrl(target);
      };
      return (
        // No href: middle-click and Ctrl+click cannot open a new WebView window.
        <a
          role="link"
          tabIndex={0}
          data-iori-href={target}
          onClick={(event) => {
            event.preventDefault();
            open();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") open();
          }}
        >
          {children}
        </a>
      );
    };
    const references = (children: ReactNode) =>
      Children.map(children, (child) => {
        if (typeof child !== "string") return child;
        const parts: ReactNode[] = [];
        const issues = (value: string) => {
          const url = new URL(base);
          const repo = url.pathname.replace(
            /\/(?:pulls?|issues)\/\d+\/?$/u,
            "",
          );
          return value
            .split(/(?<![\w/])(#[1-9]\d*)\b/gu)
            .map((part, index) =>
              index % 2 ? (
                <span key={index}>
                  {link(repo + "/issues/" + part.slice(1), part)}
                </span>
              ) : (
                part
              ),
            );
        };
        let offset = 0;
        if (root && onOpenFile)
          for (const ref of extractFileLinks(child)) {
            parts.push(issues(child.slice(offset, ref.start)));
            const { path, line, column } = ref;
            const sep = root.includes("\\") ? "\\" : "/";
            parts.push(
              <Button
                variant="link"
                size="xs"
                type="button"
                key={ref.start}
                className="h-auto p-0"
                onClick={() =>
                  onOpenFile({
                    root,
                    path,
                    absolutePath:
                      root.replace(/[\\/]+$/u, "") +
                      sep +
                      path.replaceAll("/", sep),
                    displayPath: path,
                    line,
                    column,
                  })
                }
              >
                {child.slice(ref.start, ref.end)}
              </Button>,
            );
            offset = ref.end;
          }
        parts.push(issues(child.slice(offset)));
        return parts;
      });
    const components = {
      table: ({ children }: { children?: ReactNode }) => (
        <table>{children}</table>
      ),
      p: ({ children }: { children?: ReactNode }) => (
        <p>{references(children)}</p>
      ),
      li: ({ children }: { children?: ReactNode }) => (
        <li>{references(children)}</li>
      ),
      blockquote: ({ children }: { children?: ReactNode }) => (
        <blockquote>{children}</blockquote>
      ),
      a: ({ href, children }: { href?: string; children?: ReactNode }) =>
        link(href, children),
      // Code is one plain surface, as in Files.
      pre: ({ children }: { children?: ReactNode }) => <pre>{children}</pre>,
      code: ({
        className,
        children,
      }: {
        className?: string;
        children?: ReactNode;
      }) => <code className={className}>{children}</code>,
      img: ({ src, alt }: { src?: string | Blob; alt?: string }) =>
        typeof src === "string" ? (
          link(
            src,
            <span data-iori-part="issue-image">
              {t("Image")}
              {alt ? `: ${alt}` : ""}
            </span>,
          )
        ) : (
          <span className="text-muted-foreground">{alt}</span>
        ),
    } as Components;
    const render = (markdown: string) => (
      <Streamdown
        mode="static"
        controls={false}
        parseIncompleteMarkdown={false}
        linkSafety={{ enabled: false }}
        remarkPlugins={markdownRemarkPlugins}
        rehypePlugins={[defaultRehypePlugins.sanitize!]}
        components={components}
      >
        {markdown}
      </Streamdown>
    );
    // Recognize disclosure blocks only. All other HTML still passes through
    // the shared Markdown parser and sanitizer, including the block contents.
    const parts: ReactNode[] = [];
    let offset = 0;
    let fence: string | undefined;
    let block:
      | { start: number; body: number; open: boolean; summary: string }
      | undefined;
    for (const match of text.matchAll(
      /^[ \t]*(?:(\x60{3,}|~{3,})([^\n]*)|<details(\s+open)?\s*>\s*<summary>([^<]*)<\/summary>)|<\/details>/gimu,
    )) {
      const marker = match[1];
      if (marker) {
        if (!fence) fence = marker;
        else if (marker.startsWith(fence) && !match[2]?.trim())
          fence = undefined;
        continue;
      }
      if (fence) continue;
      if (match[4] !== undefined) {
        block = {
          start: match.index,
          body: match.index + match[0].length,
          open: Boolean(match[3]),
          summary: match[4],
        };
        continue;
      }
      if (!block) continue;
      if (offset < block.start)
        parts.push(
          <div key={"before" + offset}>
            {render(text.slice(offset, block.start))}
          </div>,
        );
      parts.push(
        <details className="my-2" key={block.start} open={block.open}>
          <summary className="cursor-pointer font-medium">
            {block.summary}
          </summary>
          {render(text.slice(block.body, match.index).trim())}
        </details>,
      );
      offset = match.index + match[0].length;
      block = undefined;
    }
    return offset ? (
      <>
        {parts}
        {render(text.slice(offset))}
      </>
    ) : (
      render(text)
    );
  }, [text, base, locale, root, onOpenFile]);
  return (
    <div
      className="reading-markdown [&_li:has(>input[type=checkbox])]:list-none [&_code]:[font-variant-ligatures:none] text-sm leading-relaxed wrap-anywhere [&_:is(p,ul,ol,blockquote,table,pre):last-child]:mb-0"
      data-iori-part="issue-markdown"
    >
      {rendered}
    </div>
  );
}
