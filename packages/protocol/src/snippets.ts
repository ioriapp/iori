import * as v from "valibot";
import {
  emptyParams,
  hasMethod,
  hostResult,
  integer,
  method,
  paramsOf,
  type Params,
  type Results,
  type ResultSchemas,
} from "./primitives.ts";

const id = v.pipe(v.string(), v.trim(), v.nonEmpty());
const definition = v.object({
  name: v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(200)),
  body: v.pipe(
    v.string(),
    v.maxLength(65536),
    v.check((text) => text.trim().length > 0),
  ),
  /** true（既定）のとき本文中の {{名前}} をプレースホルダーとして扱う。false なら原文のまま。 */
  placeholders: v.optional(v.boolean()),
});

export type SnippetDefinition = v.InferOutput<typeof definition>;
export type Snippet = SnippetDefinition & {
  id: string;
  version: number;
  updatedAt: number;
};
export type SnippetSaveResult =
  | { snippet: Snippet }
  | { conflict: "changed"; current: Snippet }
  | { conflict: "deleted" };

export const snippetMethods = {
  "snippet.list": method(emptyParams, hostResult<{ snippets: Snippet[] }>()),
  "snippet.save": method(
    v.object({
      id: v.optional(id),
      baseVersion: v.optional(integer(1)),
      definition,
    }),
    hostResult<SnippetSaveResult>(),
  ),
  "snippet.delete": method(v.object({ id }), hostResult<{ id: string }>()),
};

export type SnippetMethod = keyof typeof snippetMethods;
export type SnippetParams = Params<typeof snippetMethods>;
export type SnippetResults = Results<typeof snippetMethods>;
export function isSnippetMethod(value: unknown): value is SnippetMethod {
  return hasMethod(snippetMethods, value);
}
export function parseSnippetParams<M extends SnippetMethod>(
  key: M,
  value: unknown,
): SnippetParams[M] {
  return paramsOf<SnippetParams, M>(snippetMethods, key, value);
}
export const snippetResultSchemas: ResultSchemas<SnippetResults> =
  snippetMethods;

const placeholder = /(?<!\$)\{\{([\p{L}\p{N}_-]+)\}\}/gu;

export function isValidSnippetPlaceholderName(name: string): boolean {
  return /^[\p{L}\p{N}_-]+$/u.test(name);
}

export function extractSnippetPlaceholders(
  body: string,
  placeholders?: boolean,
): string[] {
  if (placeholders === false) return [];
  const names = new Set<string>();
  for (const match of body.matchAll(placeholder)) names.add(match[1]!);
  return [...names];
}

export function renderSnippetBody(
  body: string,
  values: Record<string, string>,
  placeholders?: boolean,
): string {
  if (placeholders === false) return body;
  return body.replace(placeholder, (match, name: string) =>
    Object.hasOwn(values, name) ? values[name]! : match,
  );
}
