import { randomUUID } from "node:crypto";
import {
  BROWSER_PREVIEW_JPEG_HEADER_BYTES,
  BROWSER_PREVIEW_MAX_FRAME_BYTES,
  encodeBrowserPreviewJpegFrame,
  normalizeBrowserPreviewUrl,
  type BrowserPreviewViewport as Viewport,
  type BrowserPreviewClientMessage as ClientMessage,
  type BrowserPreviewServerMessage as ServerMessage,
  type BrowserPreviewColorScheme as Scheme,
} from "@iori/protocol";
import type { CdpClient } from "./cdp-client.ts";
import { PageErrors } from "./page-errors.ts";
import type { PreviewProxy } from "./proxy.ts";

type History = {
  currentIndex: number;
  entries: { id: number; title: string; url: string }[];
};
function canGoBack({ entries, currentIndex }: History) {
  const firstIndex =
    entries[0]?.url === "about:blank" && entries.length > 1 ? 1 : 0;
  return currentIndex > firstIndex;
}
type FrameMetadata = {
  pageScaleFactor: number;
  offsetTop: number;
  scrollOffsetX: number;
  scrollOffsetY: number;
  deviceWidth: number;
  deviceHeight: number;
};
type Point = { x: number; y: number };
type Dialog = Extract<ServerMessage, { type: "dialog" }>;
type State = Extract<ServerMessage, { type: "state" }>;
type Focus = Extract<ServerMessage, { type: "focus" }>;
type Select = Extract<ServerMessage, { type: "selectPopup" }>;

const maxJpegBytes =
  BROWSER_PREVIEW_MAX_FRAME_BYTES - BROWSER_PREVIEW_JPEG_HEADER_BYTES - 1;
const focusScript = `(()=>{
 const el=document.activeElement;
 if(!el)return {editable:false};
 const {x,y,width,height}=el.getBoundingClientRect();
 const rect={x,y,width,height};
 if(el instanceof HTMLSelectElement && !el.multiple && !el.disabled){
 globalThis.selectedElement=el;
 return {rect,editable:false,selectedIndex:el.selectedIndex,options:Array.from(el.options,(o,index)=>({index,label:o.label,disabled:o.matches(":disabled")}))};
 }
 return {rect,editable:!!(el.isContentEditable||((el instanceof HTMLInputElement||el instanceof HTMLTextAreaElement)&&!el.disabled&&!el.readOnly)),
 inputType:el.type,inputMode:el.inputMode,enterKeyHint:el.enterKeyHint};
})()`;
const pageScript = `if(window===window.top){
 document.addEventListener("DOMContentLoaded",()=>{
 const update=()=>globalThis.ioriTitle(document.title);
 update();
 if(document.head)new MutationObserver(update).observe(document.head,{subtree:true,childList:true,characterData:true});
 },{once:true});
}
document.addEventListener("click",event=>{
 const link=event.composedPath().find(el=>el instanceof HTMLAnchorElement);
 if(link?.target.toLowerCase()==="_blank")link.target="_self";
},true)`;

export class PreviewPage {
  readonly client: CdpClient;
  readonly proxy: PreviewProxy;
  readonly pageId = randomUUID();
  readonly state: State = {
    type: "state",
    pageId: this.pageId,
    url: "",
    title: "",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  };
  readonly emit: (message: ServerMessage | Uint8Array) => void;
  #blockedDocument?: URL;
  #failingBlocked?: Promise<void>;
  #refused?: State["error"];
  #document?: URL;
  #capturing = false;
  #pendingCapture?: { length: number; metadata: FrameMetadata };
  #screencastFrame = 0;
  #target = "";
  #main = "";
  #session = "";
  #viewport!: Viewport;
  #active = false;
  #frame = 0;
  #waiting?: number;
  #latest?: { bytes: Buffer; metadata: FrameMetadata };
  #metadata?: FrameMetadata;
  #tapStart?: Point;
  #select?: string;
  #dialog?: Dialog;
  #navigation?: PromiseWithResolvers<void>;
  readonly errors = new PageErrors();
  pageGeneration = 0;
  committedOrigin = "";
  errorPage = false;
  share?: {
    origin: string;
    committed: () => void;
    blocked: () => void;
    dialog: () => void;
  };
  get viewport() {
    return this.#viewport;
  }
  get mainFrame() {
    return this.#main;
  }
  get dialogOpen() {
    return !!this.#dialog;
  }
  get navigation() {
    return this.#navigation?.promise;
  }
  agentSend<T>(method: string, params: object = {}) {
    return this.#send<T>(method, params);
  }
  #blockedNavigation(url: URL | null) {
    if (!this.share) return false;
    if (
      url &&
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.origin === this.share.origin
    )
      return false;
    this.emit({
      type: "blocked",
      pageId: this.pageId,
      origin: url?.origin ?? "",
      kind: "forbidden",
      canAllow: false,
    });
    this.share.blocked();
    return true;
  }
  #finishNavigation() {
    this.#navigation?.resolve();
    this.#navigation = undefined;
  }
  constructor(
    client: CdpClient,
    proxy: PreviewProxy,
    emit: PreviewPage["emit"],
  ) {
    this.client = client;
    this.proxy = proxy;
    this.emit = emit;
  }
  #send<T = unknown>(method: string, params: object = {}) {
    return this.client.send<T>(method, params, this.#session);
  }
  async initialize() {
    const { targetInfos } = await this.client.send<{
      targetInfos: { type: string; targetId: string }[];
    }>("Target.getTargets");
    this.#target =
      targetInfos.find((t) => t.type === "page")?.targetId ??
      (
        await this.client.send<{ targetId: string }>("Target.createTarget", {
          url: "about:blank",
        })
      ).targetId;
    this.#session = (
      await this.client.send<{ sessionId: string }>("Target.attachToTarget", {
        targetId: this.#target,
        flatten: true,
      })
    ).sessionId;
    this.#main = (
      await this.#send<{ frameTree: { frame: { id: string } } }>(
        "Page.getFrameTree",
      )
    ).frameTree.frame.id;
    this.#subscribe();
    await Promise.all([
      this.#send("Page.enable"),
      this.#send("Fetch.enable", {
        patterns: [{ requestStage: "Request" }],
      }),
      this.#send("Network.enable", {
        maxTotalBufferSize: 1_048_576,
        maxResourceBufferSize: 65_536,
        maxPostDataSize: 0,
      }),
      this.#send("Runtime.enable"),
      this.#send("Runtime.addBinding", {
        name: "ioriTitle",
        executionContextName: "iori-preview",
      }),
      this.#send("Security.enable"),
      this.#send("Security.setOverrideCertificateErrors", { override: true }),
      this.#send("Page.setInterceptFileChooserDialog", {
        enabled: true,
        cancel: true,
      }),
      this.#send("Page.addScriptToEvaluateOnNewDocument", {
        source: pageScript,
        worldName: "iori-preview",
      }),
      this.client.send("Browser.setDownloadBehavior", {
        behavior: "deny",
        eventsEnabled: true,
      }),
      // Pause new pages before their first request, including window.open.
      this.client.send("Target.setAutoAttach", {
        autoAttach: true,
        waitForDebuggerOnStart: true,
        flatten: true,
        filter: [{ type: "page" }],
      }),
    ]);
  }
  #subscribe() {
    const { events } = this.client;
    this.errors.subscribe(events, () => this.#main);
    const pageId = this.pageId;
    const notice = (kind: Extract<ServerMessage, { type: "notice" }>["kind"]) =>
      this.emit({ type: "notice", pageId, kind });
    events.on(
      "Fetch.requestPaused",
      ({ requestId, frameId, request, resourceType }) => {
        const url = URL.parse(request.url);
        let blocked = false;
        if (frameId === this.#main && resourceType === "Document") {
          this.#blockedDocument = undefined;
          this.#refused = undefined;
          if (this.#blockedNavigation(url) || !url) {
            blocked = true;
            this.proxy.document();
          } else {
            this.#document = url;
            blocked = !this.proxy.document(url);
          }
        } else if (url) blocked = this.proxy.blocksResource(url);
        if (blocked) {
          const fail = this.#send("Fetch.failRequest", {
            requestId,
            errorReason: "Aborted",
          })
            .then(() => undefined)
            .catch(() => undefined);
          if (frameId === this.#main && resourceType === "Document")
            this.#failingBlocked = fail;
        } else {
          void this.#send("Fetch.continueRequest", { requestId }).catch(
            () => undefined,
          );
        }
      },
    );
    events.on("Browser.downloadWillBegin", () => notice("download_blocked"));
    events.on("Page.fileChooserOpened", () => notice("file_chooser_blocked"));
    events.on(
      "Page.javascriptDialogOpening",
      ({
        type,
        message,
        url,
        defaultPrompt,
      }: {
        type: Dialog["dialogType"];
        message: string;
        url: string;
        defaultPrompt?: string;
      }) => {
        const dialogId = randomUUID();
        this.#dialog = {
          type: "dialog",
          pageId,
          dialogId,
          dialogType: type,
          message,
          defaultPrompt,
          origin: URL.parse(url)?.origin ?? "",
        };
        this.share?.dialog();
        if (this.#active) this.emit(this.#dialog);
        else if (!this.share) this.#dismiss();
      },
    );
    events.on("Page.javascriptDialogClosed", () => {
      this.#dialog = undefined;
    });
    events.on("Security.certificateError", ({ eventId, requestURL }) => {
      const url = URL.parse(requestURL);
      const action =
        url && this.proxy.certificateAllowed(url) ? "continue" : "cancel";
      if (action === "continue" && url) this.proxy.retryCertificate(url);
      void this.#send("Security.handleCertificateError", {
        eventId,
        action,
      }).catch(() => undefined);
    });
    events.on("Page.windowOpen", ({ url }) => {
      if (this.#blockedNavigation(URL.parse(url))) return;
      const target = normalizeBrowserPreviewUrl(url);
      if (target.ok)
        void this.navigate(target.url, false).catch(() => undefined);
      else notice("popup_blocked");
    });
    events.on("Target.attachedToTarget", ({ targetInfo }) => {
      if (targetInfo.type === "page" && targetInfo.targetId !== this.#target)
        void this.client
          .send("Target.closeTarget", { targetId: targetInfo.targetId })
          .catch(() => undefined);
    });
    events.on("Runtime.bindingCalled", ({ name, payload }) => {
      if (name === "ioriTitle" && payload !== this.state.title) {
        this.state.title = payload;
        this.#publish();
      }
    });
    events.on("Page.frameStartedNavigating", ({ frameId }) => {
      if (frameId === this.#main)
        this.#navigation ??= Promise.withResolvers<void>();
    });
    events.on("Page.frameStartedLoading", ({ frameId }) => {
      if (frameId === this.#main) {
        this.state.loading = true;
        this.state.error = undefined;
        this.#publish();
      }
    });
    const committed = ({
      frame,
    }: {
      frame: {
        id: string;
        parentId?: string;
        url: string;
        urlFragment?: string;
        unreachableUrl?: string;
        securityOrigin: string;
        loaderId: string;
      };
    }) => {
      if (frame.parentId) return;
      this.#main = frame.id;
      this.#select = undefined;
      const url = URL.parse(frame.url + (frame.urlFragment ?? ""));
      this.#document = undefined;
      this.#finishNavigation();
      this.pageGeneration++;
      this.errorPage =
        !!frame.unreachableUrl ||
        url?.protocol === "chrome-error:" ||
        !!this.#refused;
      this.committedOrigin =
        !this.errorPage &&
        (url?.protocol === "http:" || url?.protocol === "https:") &&
        frame.securityOrigin === url.origin
          ? url.origin
          : "";
      this.share?.committed();
      this.errors.commit(frame.loaderId);
      if (url) this.proxy.top(url);
      if (url?.protocol === "http:" || url?.protocol === "https:") {
        this.#blockedDocument = undefined;
        this.state.url = url.href;
      }
      this.#refresh();
    };
    events.on("Page.frameNavigated", committed);
    events.on("Page.documentOpened", committed);
    events.on("Page.navigatedWithinDocument", ({ frameId, url }) => {
      if (frameId === this.#main) {
        this.#finishNavigation();
        this.state.url = url;
        this.#refresh();
      }
    });
    events.on("Page.frameStoppedLoading", ({ frameId }) => {
      if (frameId === this.#main) {
        this.#finishNavigation();
        this.state.loading = false;
        if (this.#refused) {
          this.state.error = this.#refused;
          this.#refused = undefined;
          this.#publish();
        }
        this.proxy.document();
        this.#document = undefined;
        this.#refresh();
      }
    });
    events.on("Page.screencastFrame", ({ data, sessionId, metadata }) => {
      void this.#send("Page.screencastFrameAck", { sessionId }).catch(
        () => undefined,
      );
      if (!this.#active) return;
      const bytes = Buffer.from(data, "base64");
      if (bytes.length > maxJpegBytes) {
        void this.#capture(bytes.length, metadata).catch(() => undefined);
      } else {
        this.#pendingCapture = undefined;
        this.#screencastFrame++;
        this.#latest = { bytes, metadata };
        this.#flush();
      }
    });
  }
  async #capture(length: number, metadata: FrameMetadata) {
    if (this.#capturing) {
      this.#pendingCapture = { length, metadata };
      return;
    }
    this.#capturing = true;
    const viewport = this.#viewport;
    const { width, height, deviceScaleFactor } = viewport;
    const frame = this.#screencastFrame;
    try {
      const { visualViewport } = await this.#send<{
        visualViewport: { pageX: number; pageY: number; scale: number };
      }>("Page.getLayoutMetrics");
      const { pageX, pageY, scale } = visualViewport;
      let clipScale =
        scale *
        Math.min(
          1,
          2560 / (width * deviceScaleFactor),
          1600 / (height * deviceScaleFactor),
        ) *
        Math.sqrt(maxJpegBytes / length);
      for (const quality of [50, 35, 25]) {
        if (
          !this.#active ||
          viewport !== this.#viewport ||
          frame !== this.#screencastFrame
        )
          return;
        const { data } = await this.#send<{ data: string }>(
          "Page.captureScreenshot",
          {
            format: "jpeg",
            quality,
            clip: {
              x: pageX,
              y: pageY,
              width: width / scale,
              height: height / scale,
              scale: clipScale,
            },
          },
        );
        if (
          !this.#active ||
          viewport !== this.#viewport ||
          frame !== this.#screencastFrame
        )
          return;
        const bytes = Buffer.from(data, "base64");
        if (bytes.length <= maxJpegBytes) {
          this.#latest = {
            bytes,
            metadata: { ...metadata, pageScaleFactor: scale },
          };
          this.#flush();
          return;
        }
        clipScale *= Math.sqrt(maxJpegBytes / bytes.length) * 0.9;
      }
    } finally {
      this.#capturing = false;
      const next = this.#pendingCapture;
      this.#pendingCapture = undefined;
      if (next && this.#active)
        void this.#capture(next.length, next.metadata).catch(() => undefined);
    }
  }
  blocked(
    event: Omit<Extract<ServerMessage, { type: "blocked" }>, "pageId">,
    document?: URL,
  ) {
    if (document && this.#blockedNavigation(document)) return;
    if (document && event.canAllow) this.#blockedDocument = document;
    this.emit({ ...event, pageId: this.pageId });
  }
  allow(origin: string) {
    this.proxy.allow(origin);
    if (this.#blockedDocument?.origin !== origin) return;
    const target = this.#blockedDocument;
    this.#blockedDocument = undefined;
    const pending = this.#failingBlocked;
    this.#failingBlocked = undefined;
    void Promise.resolve(pending)
      .then(() => this.navigate(target.href, false))
      .catch(() => undefined);
  }
  failed(document: URL) {
    if (this.#document !== document) return;
    const address =
      document.hostname +
      ":" +
      (document.port || (document.protocol === "https:" ? 443 : 80));
    // Wait for Chromium to commit its error page so a reload targets the failed URL.
    this.#refused = {
      code: "connection_refused",
      message: "connection_refused",
      address,
    };
  }
  #publish() {
    this.emit({ ...this.state });
  }
  #refresh() {
    void this.#send<History>("Page.getNavigationHistory")
      .then(({ currentIndex, entries }) => {
        this.state.canGoBack = canGoBack({ currentIndex, entries });
        this.state.canGoForward = currentIndex < entries.length - 1;
        this.#publish();
      })
      .catch(() => undefined);
  }
  #flush() {
    if (!this.#latest || this.#waiting !== undefined || !this.#active) return;
    this.#frame = (this.#frame + 1) >>> 0;
    this.#waiting = this.#frame;
    this.#metadata = this.#latest.metadata;
    this.emit(
      encodeBrowserPreviewJpegFrame({
        ...this.#viewport,
        frameId: this.#frame,
        jpegBytes: this.#latest.bytes,
      }),
    );
    this.#latest = undefined;
  }
  async navigate(input: string, user = true) {
    const url = normalizeBrowserPreviewUrl(input);
    if (!url.ok) {
      this.state.error = {
        code: url.reason,
        message: url.reason,
        address: input,
      };
      this.#publish();
      return;
    }
    if (!user && this.#blockedNavigation(new URL(url.url))) return;
    this.#navigation ??= Promise.withResolvers<void>();
    if (user) {
      this.state.url = url.url;
      this.proxy.grant(new URL(url.url));
    }
    const { errorText } = await this.#send<{ errorText?: string }>(
      "Page.navigate",
      { url: url.url },
    );
    if (
      errorText &&
      errorText !== "net::ERR_ABORTED" &&
      !this.state.error &&
      !this.#refused &&
      this.state.url === url.url
    ) {
      this.state.error = {
        code: "navigation_failed",
        message: errorText,
        address: url.url,
      };
      this.#publish();
    }
  }
  async resize(viewport: Viewport) {
    const { width, height, deviceScaleFactor, mobile } = (this.#viewport =
      viewport);
    await this.#send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor,
      mobile,
    });
    if (this.#viewport !== viewport) return;
    await this.#send("Emulation.setTouchEmulationEnabled", { enabled: mobile });
    const version = await this.client.send<{ product: string }>(
      "Browser.getVersion",
    );
    if (this.#viewport !== viewport) return;
    await this.#send("Emulation.setUserAgentOverride", {
      userAgent: mobile
        ? `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version.product.split("/")[1]} Mobile Safari/537.36`
        : "",
    });
    if (this.#active) {
      await this.#send("Page.stopScreencast");
      if (this.#active) await this.#startScreencast();
    }
  }
  #startScreencast() {
    const { width, height, deviceScaleFactor } = this.#viewport;
    return this.#send("Page.startScreencast", {
      format: "jpeg",
      quality: 75,
      maxWidth: Math.min(2560, Math.round(width * deviceScaleFactor)),
      maxHeight: Math.min(1600, Math.round(height * deviceScaleFactor)),
    });
  }
  color(value: Scheme) {
    return this.#send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value }],
    });
  }
  #dismiss() {
    if (this.#dialog)
      void this.#send("Page.handleJavaScriptDialog", { accept: false }).catch(
        () => undefined,
      );
    this.#dialog = undefined;
  }
  async active(value: boolean) {
    if (!value && !this.share) this.#dismiss();
    if (this.#active === value) return;
    this.#active = value;
    this.#waiting = undefined;
    this.#latest = undefined;
    if (value) {
      if (this.#dialog) this.emit(this.#dialog);
      this.#publish();
      await this.#startScreencast();
    } else await this.#send("Page.stopScreencast");
  }
  async #evaluate<T>(expression: string) {
    const { executionContextId } = await this.#send<{
      executionContextId: number;
    }>("Page.createIsolatedWorld", {
      frameId: this.#main,
      worldName: "iori-preview",
    });
    const { result } = await this.#send<{ result: { value: T } }>(
      "Runtime.evaluate",
      { expression, contextId: executionContextId, returnByValue: true },
    );
    return result.value;
  }
  async #focus() {
    const info = await this.#evaluate<Focus & Partial<Select>>(focusScript);
    if (!info) return;
    const {
      rect,
      editable,
      inputType,
      inputMode,
      enterKeyHint,
      options,
      selectedIndex,
    } = info;
    const pageId = this.pageId;
    this.emit({
      type: "focus",
      pageId,
      rect,
      editable,
      inputType,
      inputMode,
      enterKeyHint,
    });
    this.#select = undefined;
    if (options && selectedIndex !== undefined) {
      const selectId = (this.#select = randomUUID());
      this.emit({
        type: "selectPopup",
        pageId,
        selectId,
        rect,
        options,
        selectedIndex,
      });
    }
  }
  #inputPoint({ x, y }: Point) {
    // CDP の入力は表示領域の左上を基準とする CSS px。ページのスクロール量は加えない。
    const { pageScaleFactor, offsetTop } = this.#metadata ?? {
      pageScaleFactor: 1,
      offsetTop: 0,
    };
    return { x: x / pageScaleFactor, y: (y - offsetTop) / pageScaleFactor };
  }
  async handle(m: ClientMessage) {
    const pageId = this.pageId;
    switch (m.type) {
      case "frameAck":
        if (m.frameId === this.#waiting) {
          this.#waiting = undefined;
          this.#flush();
        }
        return;
      case "setActive":
        return this.active(m.active);
      case "resize":
        return this.resize(m);
      case "setColorScheme":
        return this.color(m.colorScheme);
      case "navigate":
        return this.navigate(m.url);
      case "stop":
        return this.#send("Page.stopLoading");
      case "reload": {
        const url = URL.parse(this.state.url);
        if (url) this.proxy.grant(url);
        return this.#send("Page.reload");
      }
      case "goBack":
      case "goForward": {
        const { entries, currentIndex } = await this.#send<History>(
          "Page.getNavigationHistory",
        );
        if (m.type === "goBack" && !canGoBack({ currentIndex, entries }))
          return;
        const entry = entries[currentIndex + (m.type === "goBack" ? -1 : 1)];
        if (entry) {
          await this.#send("Page.navigateToHistoryEntry", {
            entryId: entry.id,
          });
        }
        return;
      }
      case "mouse": {
        const { action, x, y, button, buttons, modifiers, clickCount } = m;
        await this.#send("Input.dispatchMouseEvent", {
          type: {
            move: "mouseMoved",
            up: "mouseReleased",
            down: "mousePressed",
          }[action],
          ...this.#inputPoint({ x, y }),
          button: button ?? (action === "move" ? "none" : "left"),
          buttons,
          clickCount: clickCount ?? (action === "move" ? 0 : 1),
          modifiers,
        });
        if (action === "up") await this.#focus();
        return;
      }
      case "wheel": {
        const { x, y, deltaX, deltaY, modifiers } = m;
        return this.#send("Input.dispatchMouseEvent", {
          type: "mouseWheel",
          ...this.#inputPoint({ x, y }),
          deltaX,
          deltaY,
          modifiers,
        });
      }
      case "touch": {
        const point = m.points[0];
        if (m.action === "start")
          this.#tapStart = m.points.length === 1 ? point : undefined;
        if (
          m.action === "move" &&
          this.#tapStart &&
          (!point ||
            m.points.length !== 1 ||
            Math.hypot(
              point.x - this.#tapStart.x,
              point.y - this.#tapStart.y,
            ) >= 10)
        )
          this.#tapStart = undefined;
        const tap = m.action === "end" && !m.points.length && !!this.#tapStart;
        if (m.action === "end" || m.action === "cancel")
          this.#tapStart = undefined;
        await this.#send("Input.dispatchTouchEvent", {
          type: {
            start: "touchStart",
            move: "touchMove",
            end: "touchEnd",
            cancel: "touchCancel",
          }[m.action],
          touchPoints: m.points.map((point) => ({
            ...point,
            ...this.#inputPoint(point),
          })),
          modifiers: m.modifiers,
        });
        if (tap) await this.#focus();
        return;
      }
      case "key":
        return this.#send("Input.dispatchKeyEvent", {
          type: { down: "keyDown", up: "keyUp", char: "char" }[m.action],
          key: m.key,
          code: m.code,
          text: m.text,
          windowsVirtualKeyCode: m.keyCode,
          modifiers: m.modifiers,
          autoRepeat: m.repeat,
        });
      case "insertText":
      case "pasteText":
        return this.#send("Input.insertText", { text: m.text });
      case "copySelection": {
        const text = await this.#evaluate<string>(
          'document.activeElement?.type==="password"?"":String(getSelection()??"")',
        );
        this.emit({ type: "copyResult", pageId, requestId: m.requestId, text });
        return;
      }
      case "dialogResponse":
        if (this.#dialog?.dialogId === m.dialogId)
          return this.#send("Page.handleJavaScriptDialog", {
            accept: m.accept,
            promptText: m.promptText,
          });
        return;
      case "chooseSelect":
      case "dismissSelect":
        if (this.#select !== m.selectId) return;
        this.#select = undefined;
        await this.#send("Input.dispatchKeyEvent", {
          type: "keyDown",
          key: "Escape",
          code: "Escape",
          windowsVirtualKeyCode: 27,
        });
        if (m.type === "chooseSelect")
          await this.#evaluate(`(()=>{
 const el=globalThis.selectedElement;
 const index=${m.selectedIndex};
 if(!el||el!==document.activeElement||!el.options[index]||el.options[index].matches(":disabled"))return;
 el.selectedIndex=index;
 for(const type of ["input","change"])el.dispatchEvent(new Event(type,{bubbles:true}));
 })()`);
        return;
      case "allowOrigin":
      case "closeSession":
        return;
    }
  }
}
