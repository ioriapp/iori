import { ItemButton } from "../components/ui/item-button.tsx";
import { useId } from "react";
import type { FileInfo, FilePropertiesText } from "@iori/protocol";
import { translator } from "../i18n.ts";
import {
  formatBytes,
  formatDate,
  formatDetailedDate,
} from "../reading/format.ts";
import type { ImageSize } from "../reading/ImageViewport.tsx";

export type EditorFileInfo = {
  path: string;
  cursor: { line: number; column: number };
  encoding: FilePropertiesText["encoding"];
  eol: FilePropertiesText["eol"];
  language?: string;
};

export function fileLanguageLabel(language: string) {
  return language === "markdown" ? "Markdown" : language;
}

export function FileInfoBar({
  info,
  cursor,
  encoding,
  eol,
  language,
  dimensions,
  locale,
  onProperties,
}: {
  info: FileInfo;
  cursor?: EditorFileInfo["cursor"];
  encoding?: FilePropertiesText["encoding"];
  eol?: FilePropertiesText["eol"];
  language?: string;
  dimensions?: ImageSize;
  locale: string;
  onProperties: (trigger: HTMLElement) => void;
}) {
  const t = translator(locale);
  const factsId = useId();
  const text = info.kind === "text";
  const position = cursor
    ? t("Ln {line}, Col {column}")
        .replace("{line}", cursor.line.toLocaleString(locale))
        .replace("{column}", cursor.column.toLocaleString(locale))
    : info.lineCount !== undefined
      ? t(info.lineCount === 1 ? "{count} line" : "{count} lines").replace(
          "{count}",
          info.lineCount.toLocaleString(locale),
        )
      : undefined;
  const wide = "hidden @[32rem]:inline [@media(pointer:coarse)]:hidden";
  return (
    <div className="@container min-w-0 shrink-0">
      <ItemButton
        kind="row"
        data-iori-part="file-info-bar"
        aria-label={t("Show properties")}
        title={t("Show properties")}
        className="h-6 w-full items-center overflow-hidden border-t border-border/60 bg-background/80 px-2.5 text-2xs whitespace-nowrap text-muted-foreground tabular-nums focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [@media(hover:hover)]:hover:bg-accent/50 mobile:min-h-10 [@media(pointer:coarse)]:min-h-10"
        aria-describedby={factsId}
        onClick={(event) => onProperties(event.currentTarget)}
      >
        <span
          id={factsId}
          className="flex min-w-0 items-baseline gap-x-3 truncate"
        >
          {text && position && <span className={wide}>{position}</span>}
          {info.kind === "image" && dimensions && (
            <span>
              {dimensions.width} × {dimensions.height}
            </span>
          )}
          {!text && info.mimeType && (
            <span className={wide}>{info.mimeType}</span>
          )}
          {info.sizeBytes !== undefined && (
            <span>{formatBytes(info.sizeBytes, locale)}</span>
          )}
          {info.modifiedAtMs !== undefined && (
            <time
              className="truncate"
              dateTime={new Date(info.modifiedAtMs).toISOString()}
              title={formatDetailedDate(info.modifiedAtMs, locale)}
            >
              {formatDate(info.modifiedAtMs, locale)}
            </time>
          )}
          {text && eol && <span className={wide}>{t(eol)}</span>}
          {text && encoding && <span className={wide}>{encoding}</span>}
          {text && language && (
            <span className={wide}>{fileLanguageLabel(language)}</span>
          )}
        </span>
      </ItemButton>
    </div>
  );
}
