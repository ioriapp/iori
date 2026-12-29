import { ItemButton } from "../components/ui/item-button.tsx";
import {
  type RefObject,
  useImperativeHandle,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ArrowLeft, ArrowDown, ArrowUp, History } from "lucide-react";
import {
  definitionOrder,
  summarizeRecords,
  type CandidateSummary,
  type RecordsData,
  type RecordsFilter,
} from "@iori/protocol";
import { cn } from "cn";
import { connection } from "../connection.ts";
import { AsyncState, type AsyncViewMode } from "../components/AsyncState.tsx";
import { FlatPageHeader } from "../components/SectionLayout.tsx";
import { Input } from "../components/ui/input.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.tsx";
import type { OpenTeamTerminal } from "./TaskHistory.tsx";
import {
  boardTranslator,
  compactNumber,
  elapsedTime,
  recordMeasurement,
} from "./board-i18n.ts";
import { CliIcon, useRecordedModelLabel } from "./context.tsx";
import {
  ComparisonChart,
  type ComparisonAxis,
} from "./records/ComparisonChart.tsx";
import { RecordDetail } from "./records/RecordDetail.tsx";
import { useWebBackDepth } from "../hooks/use-web-back.ts";
import {
  firstAcceptance,
  reconcileSelection,
  recordsLayout,
  recordsResult,
  type RecordsSelection,
} from "./records/comparison.ts";

function Filter({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-2 text-xs text-muted-foreground mobile:grow mobile:flex-col mobile:items-start mobile:gap-1">
      <span className="shrink-0">{label}</span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger
          aria-label={label}
          className="w-auto min-w-22 max-w-full text-xs mobile:w-full mobile:min-w-0"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(([id, text]) => (
            <SelectItem key={id} value={id}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

type RecordsPreferences = {
  filter: RecordsFilter;
  axis: ComparisonAxis;
  custom: boolean;
  startDate: string;
  endDate: string;
};

function readPreferences(host: string): RecordsPreferences {
  const defaults: RecordsPreferences = {
    filter: { days: 30 },
    axis: "time",
    custom: false,
    startDate: "",
    endDate: "",
  };
  try {
    return {
      ...defaults,
      ...JSON.parse(localStorage.getItem(`iori-records-${host}`) ?? "{}"),
    };
  } catch {
    return defaults;
  }
}

export type RecordsSnapshot = {
  host: string;
  filter: string;
  data: RecordsData;
};

export function Records(props: Parameters<typeof HostRecords>[0]) {
  return <HostRecords key={props.host} {...props} />;
}

function HostRecords({
  mobileBack,
  closeRecord,
  snapshot,
  onLoaded,
  host,
  active,
  t: translate,
  language,
  onOpenTerminal,
  registerBack,
}: {
  mobileBack?: RefObject<HTMLButtonElement | null>;
  closeRecord: RefObject<(() => void) | undefined>;
  snapshot?: RecordsSnapshot;
  onLoaded: (snapshot: RecordsSnapshot) => void;
  host: string;
  active: boolean;
  t: (key: string) => string;
  language: string;
  onOpenTerminal: OpenTeamTerminal;
  registerBack?: (back: () => boolean) => void;
}) {
  const t = boardTranslator(translate, language);
  const recordedModelLabel = useRecordedModelLabel();
  const candidateLabel = ({ candidate }: CandidateSummary) =>
    [candidate.cliName ?? candidate.cli, recordedModelLabel(candidate)]
      .filter(Boolean)
      .join(" · ");
  const [preferences, setPreferences] = useState(() => readPreferences(host));
  const { axis, custom, startDate, endDate, filter: savedFilter } = preferences;
  const filter = useMemo<RecordsFilter>(
    () => ({
      ...savedFilter,
      ...(custom
        ? {
            days: undefined,
            startAt: startDate
              ? new Date(`${startDate}T00:00:00`).getTime()
              : undefined,
            endAt: endDate
              ? new Date(`${endDate}T23:59:59.999`).getTime()
              : undefined,
          }
        : {}),
    }),
    [savedFilter, custom, startDate, endDate],
  );

  useEffect(() => {
    try {
      localStorage.setItem(`iori-records-${host}`, JSON.stringify(preferences));
    } catch {
      // Filtering still works for this session when local storage is unavailable.
    }
  }, [host, preferences]);

  // A page change unmounts Records. Restore only the same Host and query.
  const query = JSON.stringify(filter);
  const [result, setResult] = useState(() =>
    recordsResult(
      query,
      undefined,
      snapshot?.host === host && snapshot.filter === query
        ? snapshot.data
        : undefined,
    ),
  );
  const currentResult =
    result.query === query ? result : recordsResult(query, result);
  if (currentResult !== result) setResult(currentResult);
  const { data, failed, teams } = currentResult;
  const [retry, setRetry] = useState(0);
  const [selection, setSelection] = useState<RecordsSelection>();
  const root = useRef<HTMLElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [layout, setLayout] =
    useState<ReturnType<typeof recordsLayout>>("table");
  const split = layout === "split";
  const cards = layout === "cards";

  useLayoutEffect(() => {
    const element = root.current!;
    const measure = (width: number) => {
      if (width) setLayout(recordsLayout(width));
    };
    measure(element.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) =>
      measure(entry!.contentRect.width),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!active) return;
    let current = true;
    const fail = () => {
      if (current)
        setResult((previous) => recordsResult(query, previous, "failed"));
    };
    void connection
      .requestHost(host, "teams.records", filter)
      .then((result) => {
        if (!current) return;
        if (result?.ok) {
          const savedTeam = result.result.teams.find(
            (team) => team.id === filter.teamId,
          );
          if (filter.teamId && !savedTeam) {
            setPreferences((value) => ({
              ...value,
              filter: {
                ...value.filter,
                teamId: undefined,
                version: undefined,
              },
            }));
          } else if (
            filter.version !== undefined &&
            !savedTeam?.versions.includes(filter.version)
          ) {
            setPreferences((value) => ({
              ...value,
              filter: { ...value.filter, version: undefined },
            }));
          } else {
            setResult(recordsResult(query, undefined, result.result));
            onLoaded({
              host,
              filter: query,
              data: result.result,
            });
          }
        } else fail();
      })
      .catch(fail);
    return () => {
      current = false;
    };
  }, [host, filter, query, active, retry, onLoaded]);

  const [sort, setSort] = useState<{ column: number; descending: boolean }>({
    column: 0,
    descending: false,
  });

  const records = summarizeRecords(data?.tasks ?? []);
  const definedRoles = definitionOrder(data?.roleNames ?? [], language);
  const compareRoles = (a: string | undefined, b: string | undefined) =>
    definedRoles(a ?? "", b ?? "");
  const roles = [...new Set(records.map((row) => row.role))].sort(compareRoles);
  const defaultRows = [...records].sort(
    (a, b) =>
      compareRoles(a.role, b.role) ||
      candidateLabel(a).localeCompare(candidateLabel(b), language) ||
      a.key.localeCompare(b.key),
  );
  const numbers = new Map<string, number>();
  for (const role of roles) {
    defaultRows
      .filter((row) => row.role === role)
      .forEach((row, index) => numbers.set(row.key, index + 1));
  }
  const rows = [...defaultRows].sort((a, b) => {
    const roleOrder = compareRoles(a.role, b.role);
    if (roleOrder) return roleOrder;
    const value = (row: typeof a) =>
      [
        candidateLabel(row),
        row.tasks,
        row.agents,
        row.decided ? row.firstAccepted / row.decided : undefined,
        row.revisions / row.agents,
        row.rejected,
        row.time,
        row.input,
        row.output,
        row.cacheHit,
      ][sort.column];
    const x = value(a),
      y = value(b);
    if (x === undefined) return y === undefined ? 0 : 1;
    if (y === undefined) return -1;
    const order =
      typeof x === "string" && typeof y === "string"
        ? x.localeCompare(y, language)
        : Number(x) - Number(y);
    return sort.descending ? -order : order;
  });

  const measured = (value: string | undefined, count: number, total: number) =>
    recordMeasurement(value, count, total, language, "measurement");
  const currentSelection = reconcileSelection(
    selection,
    rows.map((row) => row.key),
    split,
  );
  if (selection !== currentSelection) setSelection(currentSelection);
  const selected = rows.find((row) => row.key === currentSelection?.key);
  const detailOpen = !!currentSelection?.detailOpen;
  const selectCandidate = (key: string, trigger: HTMLElement | null) => {
    if (split && selected?.key === key) return;
    if (!split) returnFocus.current = trigger;
    setSelection({ key, detailOpen: !split });
  };
  const closeDetail = () =>
    setSelection(
      (previous) => previous && { key: previous.key, detailOpen: false },
    );

  const back = useRef<HTMLButtonElement>(null);
  useImperativeHandle(
    closeRecord,
    () => (detailOpen ? closeDetail : undefined),
    [detailOpen],
  );
  useLayoutEffect(() => {
    if (detailOpen)
      (mobileBack ?? back).current?.focus({ preventScroll: true });
  }, [detailOpen, mobileBack]);

  // The comparison remains laid out underneath the standalone detail, including
  // its scroll containers. Returning focus must not scroll the row into view.
  useLayoutEffect(() => {
    if (detailOpen || !returnFocus.current) return;
    returnFocus.current.focus({ preventScroll: true });
    returnFocus.current = null;
  }, [detailOpen]);

  useWebBackDepth(
    active && detailOpen ? (currentSelection?.expanded ? 2 : 1) : 0,
  );
  useEffect(() => {
    if (!active || !registerBack) return;
    registerBack(() => {
      if ((split || detailOpen) && currentSelection?.expanded) {
        setSelection({ ...currentSelection, expanded: undefined });
        return true;
      }
      if (!detailOpen) return false;
      closeDetail();
      return true;
    });
    return () => registerBack(() => false);
  }, [active, registerBack, currentSelection, detailOpen, split]);

  const team = teams.find((entry) => entry.id === filter.teamId);
  const columns = [
    "Tasks",
    "Agents",
    "First acceptance",
    "Revisions",
    "Rejected",
    "record.time",
    "Input",
    "Output",
    "Cache hit",
  ];

  const change = (next: RecordsFilter) => {
    setPreferences((value) => ({
      ...value,
      filter: {
        days: next.days,
        teamId: next.teamId,
        version: next.version,
        difficulty: next.difficulty,
      },
    }));
  };

  const hasFilters =
    custom || Object.values(filter).some((value) => value !== undefined);

  const clearFilters = () => {
    setPreferences((value) => ({
      ...value,
      filter: {},
      custom: false,
      startDate: "",
      endDate: "",
    }));
  };

  const viewMode: AsyncViewMode =
    data === undefined
      ? failed
        ? "error"
        : "loading"
      : rows.length === 0
        ? "empty"
        : "ready";

  return (
    <section
      ref={root}
      className="relative flex h-full min-h-0 w-full overflow-hidden bg-background text-foreground"
      data-iori-view="records"
    >
      <div
        data-iori-records-main
        inert={detailOpen}
        className={cn(
          "min-w-0 flex-1 overflow-auto px-4 pt-5 pb-8 desktop:px-6 short-landscape:pt-2 [scrollbar-gutter:stable]",
          detailOpen && "invisible",
        )}
      >
        <div className="flex w-full min-w-0 flex-col gap-5 short-landscape:gap-2">
          <FlatPageHeader title="Records" className="mobile:sr-only" />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-border pb-4 mobile:grid mobile:grid-cols-2 mobile:gap-2 mobile:short-landscape:grid-cols-4 short-landscape:pb-2">
            <div
              className={cn(
                "flex min-w-0 flex-wrap items-center gap-2",
                custom &&
                  "mobile:col-span-full mobile:short-landscape:flex-nowrap mobile:short-landscape:items-start",
              )}
            >
              <Filter
                label={t("Period")}
                value={custom ? "custom" : String(filter.days ?? "all")}
                options={[
                  ...(["7", "30", "90", "all"] as const).map(
                    (value): [string, string] => [
                      value,
                      t(value === "all" ? "All time" : `${value} days`),
                    ],
                  ),
                  ["custom", t("Choose dates")],
                ]}
                onChange={(value) => {
                  setPreferences((previous) => ({
                    ...previous,
                    custom: value === "custom",
                    filter: {
                      ...previous.filter,
                      days:
                        value === "all" || value === "custom"
                          ? undefined
                          : (Number(value) as 7 | 30 | 90),
                    },
                  }));
                }}
              />
              {custom && (
                <div className="flex min-w-0 flex-wrap items-center gap-2 mobile:w-full mobile:items-start mobile:short-landscape:flex-1">
                  <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground mobile:min-w-0 mobile:flex-1 mobile:flex-col mobile:items-start mobile:gap-1">
                    <span>{t("Start date (optional)")}</span>
                    <Input
                      type="date"
                      className="h-8 w-auto min-w-0 text-xs scheme-light dark:scheme-dark mobile:min-h-10 mobile:w-full"
                      value={startDate}
                      onChange={(event) =>
                        setPreferences((value) => ({
                          ...value,
                          startDate: event.target.value,
                          endDate:
                            value.endDate && event.target.value > value.endDate
                              ? ""
                              : value.endDate,
                        }))
                      }
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground mobile:min-w-0 mobile:flex-1 mobile:flex-col mobile:items-start mobile:gap-1">
                    <span>{t("End date (optional)")}</span>
                    <Input
                      type="date"
                      className="h-8 w-auto min-w-0 text-xs scheme-light dark:scheme-dark mobile:min-h-10 mobile:w-full"
                      value={endDate}
                      min={startDate || undefined}
                      onChange={(event) =>
                        setPreferences((value) => ({
                          ...value,
                          endDate: event.target.validity.valid
                            ? event.target.value
                            : "",
                        }))
                      }
                    />
                  </label>
                  <p className="basis-full text-2xs text-muted-foreground wrap-anywhere">
                    {t("Dates use this device’s time zone ({zone}).").replace(
                      "{zone}",
                      Intl.DateTimeFormat().resolvedOptions().timeZone,
                    )}
                  </p>
                </div>
              )}
            </div>
            <Filter
              label="Team"
              value={filter.teamId ?? "all"}
              options={[
                ["all", t("All")],
                ...teams.flatMap((entry) =>
                  entry.name
                    ? [[entry.id, entry.name] as [string, string]]
                    : [],
                ),
              ]}
              onChange={(value) =>
                change({
                  ...filter,
                  teamId: value === "all" ? undefined : value,
                  version: undefined,
                })
              }
            />
            {filter.teamId && (
              <Filter
                label={t("Version")}
                value={String(filter.version ?? "all")}
                options={[
                  ["all", t("All")],
                  ...(team?.versions ?? []).map(
                    (version) =>
                      [String(version), String(version)] as [string, string],
                  ),
                ]}
                onChange={(value) =>
                  change({
                    ...filter,
                    version: value === "all" ? undefined : Number(value),
                  })
                }
              />
            )}
            <Filter
              label={t("Difficulty")}
              value={filter.difficulty ?? "all"}
              options={[
                ["all", t("All")],
                ["high", t("High")],
                ["medium", t("Medium")],
                ["low", t("Low")],
              ]}
              onChange={(value) =>
                change({
                  ...filter,
                  difficulty:
                    value === "all"
                      ? undefined
                      : (value as "high" | "medium" | "low"),
                })
              }
            />
            <Filter
              label={t("X axis")}
              value={axis}
              options={[
                ["time", t("record.time")],
                ["tokens", t("Tokens")],
              ]}
              onChange={(value) =>
                setPreferences((previous) => ({
                  ...previous,
                  axis: value as ComparisonAxis,
                }))
              }
            />
            {cards && (
              <div className="flex min-w-0 items-end gap-1 mobile:col-span-full">
                <Filter
                  label={t("Sort")}
                  value={String(sort.column)}
                  options={["Candidate", ...columns].map((column, index) => [
                    String(index),
                    t(column),
                  ])}
                  onChange={(value) =>
                    setSort({ column: Number(value), descending: false })
                  }
                />
                <Button
                  variant="ghost"
                  size="icon"
                  className="mobile:w-10"
                  aria-label={t(
                    sort.descending ? "Sort ascending" : "Sort descending",
                  )}
                  onClick={() =>
                    setSort({ ...sort, descending: !sort.descending })
                  }
                >
                  {sort.descending ? <ArrowDown /> : <ArrowUp />}
                </Button>
              </div>
            )}
          </div>

          {failed && data !== undefined && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-status-failed-border bg-status-failed-bg/35 px-3.5 py-2.5 text-xs text-foreground"
            >
              <p>{t("Could not load records. Retry.")}</p>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRetry((value) => value + 1)}
              >
                {t("Retry")}
              </Button>
            </div>
          )}

          <AsyncState
            mode={viewMode}
            className={
              viewMode === "empty"
                ? "short-landscape:flex-row short-landscape:flex-wrap short-landscape:gap-2 short-landscape:py-2"
                : undefined
            }
            t={t}
            emptyIcon={<History className="size-4" aria-hidden="true" />}
            emptyTitle={
              hasFilters
                ? t("No matching records")
                : t("Delegating work in a team will leave records here.")
            }
            emptyActionLabel={hasFilters ? t("Clear filters") : undefined}
            onEmptyAction={hasFilters ? clearFilters : undefined}
            errorTitle={t("Could not load records. Retry.")}
            onRetry={() => setRetry((value) => value + 1)}
          >
            <div className="flex flex-col gap-8">
              {roles.map((role) => (
                <section className="min-w-0" key={role ?? ""}>
                  {role && (
                    <h2 className="mb-2 font-heading text-sm font-semibold text-foreground">
                      {role}
                    </h2>
                  )}
                  <ComparisonChart
                    rows={defaultRows.filter((row) => row.role === role)}
                    numbers={numbers}
                    axis={axis}
                    selectedKey={selected?.key}
                    onSelect={selectCandidate}
                    t={t}
                  />
                  <div className="min-w-0 overflow-x-auto">
                    <div
                      className={
                        cards
                          ? "flex flex-col divide-y divide-border-subtle border-y border-border"
                          : "grid grid-cols-[minmax(9rem,2fr)_repeat(9,minmax(max-content,1fr))] gap-x-2"
                      }
                      role="table"
                      aria-label={role ?? "Records"}
                    >
                      {!cards && (
                        <div
                          className="col-span-full grid grid-cols-subgrid items-center border-b border-border pb-2.5 text-2xs font-medium text-muted-foreground"
                          role="row"
                        >
                          {["Candidate", ...columns].map((column, index) => (
                            <div
                              key={column}
                              role="columnheader"
                              className={cn(
                                "min-w-0 wrap-anywhere",
                                index === 0 &&
                                  "sticky left-0 z-1 bg-background",
                                index > 0 && "text-right whitespace-nowrap",
                              )}
                              aria-sort={
                                sort.column === index
                                  ? sort.descending
                                    ? "descending"
                                    : "ascending"
                                  : undefined
                              }
                            >
                              <ItemButton
                                kind="row"
                                className={cn(
                                  "w-full items-center gap-0.5 rounded-xs hover:text-foreground",
                                  index > 0 &&
                                    "justify-end text-right whitespace-nowrap",
                                )}
                                aria-label={`${t(column)}: ${t(sort.column === index && !sort.descending ? "Sort descending" : "Sort ascending")}`}
                                onClick={() =>
                                  setSort({
                                    column: index,
                                    descending:
                                      sort.column === index
                                        ? !sort.descending
                                        : false,
                                  })
                                }
                              >
                                <span className="relative min-w-0">
                                  {t(column)}
                                  <span
                                    className={cn(
                                      "absolute top-1/2 inline-flex w-3 -translate-y-1/2",
                                      index > 0 ? "-left-3.5" : "-right-3.5",
                                    )}
                                    aria-hidden="true"
                                  >
                                    {sort.column === index &&
                                      (sort.descending ? (
                                        <ArrowDown className="size-3" />
                                      ) : (
                                        <ArrowUp className="size-3" />
                                      ))}
                                  </span>
                                </span>
                              </ItemButton>
                            </div>
                          ))}
                        </div>
                      )}
                      {rows
                        .filter((row) => row.role === role)
                        .map((row) => {
                          const values = [
                            String(row.tasks),
                            String(row.agents),
                            firstAcceptance(row),
                            (row.revisions / row.agents).toFixed(1),
                            String(row.rejected),
                            row.time === undefined
                              ? undefined
                              : elapsedTime(row.time),
                            measured(
                              row.input === undefined
                                ? undefined
                                : compactNumber(row.input),
                              row.measuredTokens,
                              row.agents,
                            ),
                            measured(
                              row.output === undefined
                                ? undefined
                                : compactNumber(row.output),
                              row.measuredTokens,
                              row.agents,
                            ),
                            measured(
                              row.cacheHit === undefined
                                ? undefined
                                : `${Math.round(row.cacheHit * 100)}%`,
                              row.measuredCache,
                              row.agents,
                            ),
                          ];
                          const isSelected = selected?.key === row.key;
                          return (
                            <div
                              role="row"
                              className={cn(
                                "group/record grid w-full cursor-pointer py-3 text-left text-xs tabular-nums transition-colors",
                                cards
                                  ? "grid-cols-1 gap-1.5 px-1"
                                  : "col-span-full grid-cols-subgrid items-center border-b border-border-subtle",
                                isSelected
                                  ? "bg-primary/14 dark:bg-primary/22"
                                  : "hover:bg-accent/40",
                              )}
                              key={row.key}
                              data-iori-record-candidate={row.candidate.cli}
                              aria-selected={isSelected}
                              onClick={(event) =>
                                selectCandidate(
                                  row.key,
                                  event.currentTarget.querySelector("button"),
                                )
                              }
                            >
                              <span
                                className={cn(
                                  "flex min-w-0 flex-col gap-1",
                                  !cards && [
                                    "sticky left-0 z-1 self-stretch justify-center bg-background before:absolute before:inset-0 before:-z-1 before:transition-colors",
                                    isSelected
                                      ? "before:bg-primary/14 dark:before:bg-primary/22"
                                      : "group-hover/record:before:bg-accent/40",
                                  ],
                                )}
                                role="cell"
                              >
                                <ItemButton
                                  kind="row"
                                  className="flex-col gap-1 rounded-xs"
                                >
                                  <strong className="inline-flex items-center gap-2 text-xs font-medium text-foreground wrap-anywhere">
                                    <span className="w-[2ch] shrink-0 text-right whitespace-nowrap tabular-nums text-muted-foreground">
                                      {numbers.get(row.key)}
                                    </span>
                                    <span className="shrink-0">
                                      <CliIcon
                                        name={row.candidate.cli}
                                        size={14}
                                      />
                                    </span>
                                    <span>
                                      {row.candidate.cliName ??
                                        row.candidate.cli}
                                    </span>
                                  </strong>
                                  <span className="pl-7 text-2xs text-muted-foreground wrap-anywhere">
                                    {recordedModelLabel(row.candidate)}
                                  </span>
                                </ItemButton>
                              </span>
                              {values.map((value, index) => (
                                <span
                                  className={
                                    cards
                                      ? "flex min-w-0 justify-between gap-3 text-xs"
                                      : "min-w-0 text-right text-2xs whitespace-nowrap"
                                  }
                                  role="cell"
                                  key={columns[index]}
                                >
                                  {cards && (
                                    <span className="text-muted-foreground">
                                      {t(columns[index]!)}
                                    </span>
                                  )}
                                  {value !== undefined && (
                                    <span
                                      className={cn(
                                        index === 2 && "relative inline-block",
                                      )}
                                    >
                                      {value}
                                      {!cards && index === 2 && (
                                        <span
                                          className="absolute top-[calc(100%+0.25rem)] right-0 h-1 w-full max-w-18 overflow-hidden rounded-sm bg-muted"
                                          aria-hidden="true"
                                        >
                                          <span
                                            className="block h-full bg-foreground/55"
                                            style={{
                                              width: `${(row.firstAccepted / row.decided) * 100}%`,
                                            }}
                                          />
                                        </span>
                                      )}
                                    </span>
                                  )}
                                </span>
                              ))}
                            </div>
                          );
                        })}
                    </div>
                  </div>
                </section>
              ))}
            </div>
          </AsyncState>
        </div>
      </div>
      {(split || detailOpen) && (
        <div
          className={
            split
              ? "w-1/3 min-w-85 max-w-92 shrink-0 border-l border-border"
              : "absolute inset-0 flex flex-col bg-background"
          }
        >
          {!split && !mobileBack && (
            <div className="flex h-9 shrink-0 items-center border-b border-border px-6 pointer-coarse:min-h-11">
              <Button
                ref={back}
                type="button"
                variant="outline"
                aria-label={`${t("Back")} · ${t("Records")}`}
                onClick={closeDetail}
              >
                <ArrowLeft className="size-4" aria-hidden="true" />
                {t("Records")}
              </Button>
            </div>
          )}
          {selected && currentSelection && (
            <RecordDetail
              key={selected.key}
              axis={axis}
              split={split}
              host={host}
              selected={selected}
              tasks={data?.tasks ?? []}
              expanded={currentSelection.expanded}
              onExpandedChange={(expanded) =>
                setSelection({ ...currentSelection, expanded })
              }
              onOpenTerminal={onOpenTerminal}
              t={t}
              language={language}
            />
          )}
        </div>
      )}
    </section>
  );
}
