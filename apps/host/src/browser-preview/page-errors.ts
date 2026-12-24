import type { EventEmitter } from "node:events";
import type { BrowserPreviewErrorSummary as Summary } from "@iori/protocol";

export function shortText(text: string) {
  return text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ").slice(0, 256);
}
function address(input?: string) {
  const url = input && URL.parse(input);
  if (url && (url.protocol === "http:" || url.protocol === "https:"))
    return (url.origin + url.pathname).slice(0, 1024);
}
function message(text: string) {
  return shortText(
    text
      .split(/[\r\n]/u, 1)[0]!
      .replace(/https?:\/\/\S+/giu, (match) => address(match) ?? "")
      // Match the first slash in scheme:// URLs or root-relative paths,
      // leaving punctuation in expressions like a/b?x:y alone.
      .replace(/(?<![\w$])(\/[^\s?#]*)(?:[?#][^\s"')\]]*)?/gu, "$1")
      .replace(
        /\b(authorization|cookie|set-cookie|password|token)\s*[:=].*$/iu,
        "[redacted]",
      ),
  );
}

export class ErrorBuffer {
  #entries: Summary[] = [];
  #bytes = 0;
  get entries() {
    return this.#entries.slice();
  }
  add(entry: Summary) {
    this.#entries.push(entry);
    this.#bytes += Buffer.byteLength(JSON.stringify(entry));
    while (this.#entries.length > 50 || this.#bytes > 32 * 1024)
      this.#bytes -= Buffer.byteLength(JSON.stringify(this.#entries.shift()));
  }
  clear() {
    this.#entries = [];
    this.#bytes = 0;
  }
}

type Location = { url?: string; lineNumber?: number; columnNumber?: number };
function source(location?: Location) {
  const url = address(location?.url);
  return url && location?.lineNumber !== undefined
    ? url +
        ":" +
        (location.lineNumber + 1) +
        ":" +
        ((location.columnNumber ?? 0) + 1)
    : url;
}
type ErrorData = Omit<Summary, "id" | "at">;
type RequestInfo = Pick<Summary, "url" | "method"> & {
  loader: string;
  document: boolean;
};

// Keep only the fields needed to associate a later failure with a document.
// Chromium reports the main response before the new document commits.
export class PageErrors extends ErrorBuffer {
  #requests = new Map<string, RequestInfo>();
  #contexts = new Set<number>();
  #nextId = 0;
  #loader = "";
  #response?: { loader: string; data: ErrorData };
  onError?: (entry: Summary) => void;
  #record(data: ErrorData) {
    const entry = { ...data, id: ++this.#nextId, at: Date.now() };
    this.add(entry);
    this.onError?.(entry);
  }
  commit(loader: string) {
    this.clear();
    // document.open() replaces the document in the same JS context.
    if (loader !== this.#loader) this.#contexts.clear();
    this.#loader = loader;
    for (const [id, req] of this.#requests)
      if (req.loader !== loader) this.#requests.delete(id);
    if (this.#response?.loader === loader) this.#record(this.#response.data);
    this.#response = undefined;
  }
  subscribe(events: EventEmitter, main: () => string) {
    events.on("Runtime.executionContextCreated", ({ context }) => {
      if (context.auxData?.frameId === main() && context.auxData.isDefault)
        this.#contexts.add(context.id);
    });
    events.on("Runtime.executionContextDestroyed", ({ executionContextId }) =>
      this.#contexts.delete(executionContextId),
    );
    events.on("Runtime.executionContextsCleared", () => this.#contexts.clear());
    events.on(
      "Runtime.consoleAPICalled",
      ({ type, args, executionContextId, stackTrace }) => {
        if (type !== "error" || !this.#contexts.has(executionContextId)) return;
        const first = args[0];
        this.#record({
          kind: "console_error",
          message:
            typeof first?.value === "string"
              ? message(first.value)
              : "console.error",
          source: source(stackTrace?.callFrames?.[0]),
        });
      },
    );
    events.on("Runtime.exceptionThrown", ({ exceptionDetails: d }) => {
      if (!this.#contexts.has(d.executionContextId)) return;
      this.#record({
        kind: "exception",
        message: message(
          d.exception?.subtype === "error"
            ? (d.exception.description ?? d.text)
            : d.text,
        ),
        source: source(d.url ? d : d.stackTrace?.callFrames?.[0]),
      });
    });
    events.on(
      "Network.requestWillBeSent",
      ({ requestId, frameId, loaderId, type, request }) => {
        if (frameId !== main()) return;
        this.#requests.set(requestId, {
          loader: loaderId,
          document: type === "Document",
          url: address(request.url),
          method: shortText(request.method),
        });
      },
    );
    events.on("Network.loadingFinished", ({ requestId }) =>
      this.#requests.delete(requestId),
    );
    events.on("Network.loadingFailed", ({ requestId, errorText }) => {
      const req = this.#requests.get(requestId);
      this.#requests.delete(requestId);
      if (!req || (!req.document && req.loader !== this.#loader)) return;
      this.#record({
        kind: "request_failed",
        message: message(errorText),
        method: req.method,
        url: req.url,
      });
    });
    events.on("Network.responseReceived", ({ requestId, response }) => {
      const req = this.#requests.get(requestId);
      if (!req || response.status < 400) return;
      const data: ErrorData = {
        kind: "http_error",
        status: response.status <= 599 ? response.status : undefined,
        message: "HTTP " + response.status,
        url: address(response.url),
        method: req.method,
      };
      if (req.document) this.#response = { loader: req.loader, data };
      else if (req.loader === this.#loader) this.#record(data);
    });
  }
}
