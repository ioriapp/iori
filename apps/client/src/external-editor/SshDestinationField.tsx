import { useEffect, useId, useState } from "react";
import { FieldRow } from "../components/page-layout.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "../components/ui/popover.tsx";
import { native } from "../native.ts";
import { ErrorMessage, type Translate } from "../settings/shared.tsx";
import {
  normalizeInstallerSshDestination,
  validateSshDestination,
} from "./ssh-destination.ts";
import type { ExternalEditor } from "./types.ts";

export function ExtensionHint({
  editor,
  t,
}: {
  editor?: ExternalEditor;
  t: Translate;
}) {
  if (!editor?.sshExtensionName) return null;
  return (
    <p className="text-xs text-muted-foreground">
      {t("{editor} requires the {extension} extension.")
        .replace("{editor}", editor.name)
        .replace("{extension}", editor.sshExtensionName)}
    </p>
  );
}

export function SshDestinationField({
  value,
  onChange,
  installerDestination,
  disabled,
  clearable,
  t,
}: {
  value: string;
  onChange: (value: string) => void;
  installerDestination?: string;
  disabled?: boolean;
  clearable?: boolean;
  t: Translate;
}) {
  const id = useId();
  const [candidates, setCandidates] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<number>(-1);
  useEffect(() => {
    let active = true;
    void native.sshCandidates().then(
      (names) => {
        if (active)
          setCandidates(
            names.flatMap(
              (name) => normalizeInstallerSshDestination(name) ?? [],
            ),
          );
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);
  const label = t("SSH destination (this device only)");
  const result = validateSshDestination(value);
  const invalid = result === "password" || result === "invalid";
  const filter = value.trim().toLowerCase();
  const matches = [
    ...new Set([
      ...(installerDestination ? [installerDestination] : []),
      ...candidates,
    ]),
  ].filter((name) => name.toLowerCase().includes(filter));
  const shown =
    open &&
    !!matches.length &&
    !matches.some((name) => name.toLowerCase() === filter);
  const select = (name: string) => {
    onChange(name);
    setOpen(false);
    setSelected(-1);
  };
  const optionId = (index: number) => `${id}-option-${index}`;
  return (
    <FieldRow stacked label={<label htmlFor={id}>{label}</label>}>
      <div className="flex items-center gap-2">
        <Popover open={shown} onOpenChange={setOpen}>
          <PopoverAnchor asChild>
            <Input
              id={id}
              role="combobox"
              autoComplete="off"
              spellCheck={false}
              value={value}
              disabled={disabled}
              aria-autocomplete="list"
              aria-expanded={shown}
              aria-controls={shown ? id + "-list" : undefined}
              aria-activedescendant={
                shown && selected >= 0 ? optionId(selected) : undefined
              }
              aria-invalid={invalid}
              aria-describedby={id + "-hint"}
              onFocus={() => {
                setSelected(-1);
                setOpen(true);
              }}
              onBlur={() => setOpen(false)}
              onChange={(event) => {
                onChange(event.target.value);
                setSelected(-1);
                setOpen(true);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (shown && event.key === "Enter" && matches[selected]) {
                  event.preventDefault();
                  event.stopPropagation();
                  select(matches[selected]);
                } else if (
                  matches.length &&
                  (event.key === "ArrowDown" || event.key === "ArrowUp")
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                  const index =
                    event.key === "ArrowDown"
                      ? (selected + 1) % matches.length
                      : selected <= 0
                        ? matches.length - 1
                        : selected - 1;
                  setOpen(true);
                  setSelected(index);
                  document
                    .getElementById(optionId(index))
                    ?.scrollIntoView({ block: "nearest" });
                } else if (event.key === "Enter") setOpen(false);
              }}
            />
          </PopoverAnchor>
          <PopoverContent
            role="listbox"
            aria-label={label}
            id={id + "-list"}
            className="max-h-[min(14.5rem,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) gap-0 p-1"
            align="start"
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
            onInteractOutside={(event) => {
              if (event.target === document.getElementById(id))
                event.preventDefault();
            }}
            onEscapeKeyDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (!event.isComposing) setOpen(false);
            }}
          >
            {matches.map((name, index) => (
              <div
                role="option"
                aria-selected={index === selected}
                key={name}
                id={optionId(index)}
                className="cursor-default rounded-md px-2 py-1.5 [overflow-wrap:anywhere] aria-selected:bg-accent aria-selected:text-accent-foreground"
                onPointerMove={() => setSelected(index)}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => select(name)}
              >
                {name}
              </div>
            ))}
          </PopoverContent>
        </Popover>
        {clearable && (
          <Button
            variant="outline"
            disabled={disabled || !value}
            onClick={() => select("")}
          >
            {t("Clear")}
          </Button>
        )}
      </div>
      <div
        className="grid gap-1 text-xs text-muted-foreground empty:hidden"
        id={id + "-hint"}
      >
        {invalid ? (
          <ErrorMessage
            message={
              result === "password"
                ? t("Enter the destination without a password.")
                : t(
                    "Enter an alias from ~/.ssh/config, user@host, or user@host:port.",
                  )
            }
          />
        ) : result === "empty" ? (
          t("Enter an alias from ~/.ssh/config, user@host, or user@host:port.")
        ) : (
          result.recommendAlias &&
          t(
            "For IPv6 or a nonstandard port, we recommend an alias from ~/.ssh/config.",
          )
        )}
        {installerDestination && value === installerDestination && (
          <span>{t("This destination was used to install iori Host.")}</span>
        )}
      </div>
    </FieldRow>
  );
}
