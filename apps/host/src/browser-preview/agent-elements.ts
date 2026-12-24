import { randomUUID } from "node:crypto";
import { previewKeys, type PreviewCommand } from "../preview-commands.ts";
import { shortText } from "./page-errors.ts";
import type { PreviewPage } from "./page.ts";

type ElementCommand = Extract<PreviewCommand, { ref: string }>;
type AXNode = {
  nodeId: string;
  parentId?: string;
  frameId?: string;
  backendDOMNodeId?: number;
  ignored: boolean;
  role?: { value: string };
  name?: { value: string };
};
type Ref = {
  pageGeneration: number;
  backendDOMNodeId: number;
  role: string;
  name: string;
};
type Check = () => void;
export class PreviewActionError extends Error {}
function stale(): never {
  throw new PreviewActionError(
    "Element unavailable or changed. Run iori preview snapshot again.",
  );
}

// Resolve the node in an isolated world. Page code cannot replace these DOM
// methods. Text is passed as a CDP argument, never interpolated in the script.
const visible = `(el)=>el instanceof Element && el.isConnected &&
 el.ownerDocument===document && window===window.top && window.origin===origin &&
 el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) &&
 Array.from(el.getClientRects()).some(r=>r.width && r.height) &&
 !el.closest('[inert],[aria-hidden="true"]')`;
const filterVisible = `function(origin,...nodes){
 const visible=${visible};
 const {offsetLeft:x,offsetTop:y,width,height}=window.visualViewport;
 return nodes.map(node=>{
   const el=node instanceof Text ? node.parentElement : node;
   if(!visible(el))return false;
   const field=el.closest("input,textarea,select");
   if(field && node!==field)return false;
   const host=el.getRootNode().host;
   if(host instanceof HTMLInputElement || host instanceof HTMLTextAreaElement)return false;
   return Array.from(el.getClientRects()).some(r=>
     r.width && r.height && r.right>x && r.bottom>y && r.left<x+width && r.top<y+height
   ) ? "viewport" : "outside";
 });
}`;
const act = `function(action,text,origin){
 const el=this;
 const visible=${visible};
 const valid=()=>el instanceof HTMLElement && visible(el);
 if(!valid())return false;
 const protectedField=()=>el.matches('input[type="password" i],input[type="hidden" i],input[type="file" i]') ||
 /(?:^|\\s)(?:current-password|new-password|one-time-code)(?:\\s|$)/i.test(el.getAttribute('autocomplete')||'');
 const enabled=()=>valid() && !el.matches(':disabled') && !el.closest('[aria-disabled="true"]') && !protectedField();
 if(!enabled())return false;
 if(action==="click"){
   el.click();
   return true;
 }
 if(action==="fill" && (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) || el.readOnly ||
   (el instanceof HTMLInputElement && !['text','search','url','tel','email','number'].includes(el.type))))return false;
 el.focus();
 if(el.getRootNode().activeElement!==el || !enabled() || document.activeElement instanceof HTMLIFrameElement)return false;
 if(action==="fill"){
   if(el.readOnly)return false;
   el.value=text;
   el.dispatchEvent(new Event("input",{bubbles:true,composed:true}));
   el.dispatchEvent(new Event("change",{bubbles:true}));
 }
 return true;
}`;

// Keep refs unique across shares and document replacements, including two
// different tabs subsequently shared with the same command session.
let nextRef = 0;
export class AgentElements {
  readonly #page: PreviewPage;
  #refs = new Map<string, Ref>();
  constructor(page: PreviewPage) {
    this.#page = page;
  }
  clear() {
    this.#refs.clear();
  }
  async #world() {
    const { executionContextId } = await this.#page.agentSend<{
      executionContextId: number;
    }>("Page.createIsolatedWorld", {
      frameId: this.#page.mainFrame,
      worldName: "iori-preview-agent",
    });
    return executionContextId;
  }
  async #visible(refs: Ref[], check: Check) {
    const page = this.#page;
    const executionContextId = await this.#world();
    const objectGroup = randomUUID();
    try {
      check();
      const nodes = await Promise.all(
        refs.map(async ({ backendDOMNodeId }) => {
          const resolved = await page
            .agentSend<{ object: { objectId?: string } }>("DOM.resolveNode", {
              backendNodeId: backendDOMNodeId,
              executionContextId,
              objectGroup,
            })
            .catch(() => undefined);
          const objectId = resolved?.object.objectId;
          return objectId ? { objectId } : { value: null };
        }),
      );
      check();
      const { result } = await page.agentSend<{
        result: { value?: (false | "viewport" | "outside")[] };
      }>("Runtime.callFunctionOn", {
        executionContextId,
        functionDeclaration: filterVisible,
        returnByValue: true,
        arguments: [{ value: page.committedOrigin }, ...nodes],
      });
      if (!result.value) stale();
      return result.value;
    } finally {
      void page
        .agentSend("Runtime.releaseObjectGroup", { objectGroup })
        .catch(() => undefined);
    }
  }
  async snapshot(check: Check) {
    const page = this.#page;
    const { pageGeneration, mainFrame } = page;
    const { nodes } = await page.agentSend<{ nodes: AXNode[] }>(
      "Accessibility.getFullAXTree",
      { frameId: mainFrame },
    );
    check();
    if (pageGeneration !== page.pageGeneration) stale();
    const candidates: Ref[] = [];
    const byId = new Map(nodes.map((node) => [node.nodeId, node]));
    for (const node of nodes) {
      const { backendDOMNodeId } = node;
      const role = node.role?.value;
      if (
        !backendDOMNodeId ||
        node.ignored ||
        !role ||
        ["none", "generic", "InlineTextBox", "Iframe", "RootWebArea"].includes(
          role,
        )
      )
        continue;
      // AX values, properties and editable descendants may contain passwords,
      // OTPs or text that is invisible in the rendered page.
      let parent: AXNode | undefined = node;
      let skip = false;
      while (parent) {
        if (
          (parent.frameId && parent.frameId !== mainFrame) ||
          (parent !== node &&
            [
              "Iframe",
              "textbox",
              "searchbox",
              "combobox",
              "spinbutton",
            ].includes(parent.role?.value ?? ""))
        ) {
          skip = true;
          break;
        }
        parent = parent.parentId ? byId.get(parent.parentId) : undefined;
      }
      if (skip) continue;
      const name = node.name?.value ?? "";
      if (
        !name &&
        ["StaticText", "paragraph", "section", "group"].includes(role)
      )
        continue;
      candidates.push({ pageGeneration, backendDOMNodeId, role, name });
    }
    const viewport: Ref[] = [];
    const outside: Ref[] = [];
    // Resolve in batches so very long pages do not exceed the JS argument limit.
    const batchSize = 256;
    for (let i = 0; i < candidates.length; i += batchSize) {
      const batch = candidates.slice(i, i + batchSize);
      const visibility = await this.#visible(batch, check);
      check();
      if (pageGeneration !== page.pageGeneration) stale();
      batch.forEach((candidate, index) => {
        if (visibility[index] === "viewport") viewport.push(candidate);
        else if (visibility[index] === "outside") outside.push(candidate);
      });
    }
    const refs = new Map<string, Ref>();
    const elements: { ref: string; role: string; name: string }[] = [];
    let bytes = 0;
    for (const candidate of viewport.concat(outside)) {
      const { role, name } = candidate;
      const ref = "e" + ++nextRef;
      const item = { ref, role: shortText(role), name: shortText(name) };
      bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
      if (bytes > 32 * 1024) break;
      refs.set(ref, candidate);
      elements.push(item);
    }
    this.#refs = refs;
    return {
      elements,
      truncated: elements.length < viewport.length + outside.length,
    };
  }
  async perform(command: ElementCommand, check: Check) {
    const ref = this.#refs.get(command.ref);
    if (!ref) stale();
    const page = this.#page;
    const validate = () => {
      check();
      if (ref.pageGeneration !== page.pageGeneration) stale();
    };
    validate();
    const backendNodeId = ref.backendDOMNodeId;
    const { nodes } = await page
      .agentSend<{ nodes: AXNode[] }>("Accessibility.getPartialAXTree", {
        backendNodeId,
        fetchRelatives: false,
      })
      .catch(stale);
    const node = nodes[0];
    if (
      !node ||
      node.ignored ||
      node.backendDOMNodeId !== backendNodeId ||
      node.role?.value !== ref.role ||
      (node.name?.value ?? "") !== ref.name
    )
      stale();
    validate();
    const executionContextId = await this.#world();
    validate();
    const {
      object: { objectId },
    } = await page
      .agentSend<{ object: { objectId?: string } }>("DOM.resolveNode", {
        backendNodeId,
        executionContextId,
      })
      .catch(stale);
    if (!objectId) stale();
    try {
      validate();
      const { result } = await page
        .agentSend<{ result: { value?: boolean } }>("Runtime.callFunctionOn", {
          objectId,
          functionDeclaration: act,
          returnByValue: true,
          arguments: [
            { value: command.kind },
            { value: command.kind === "fill" ? command.body : "" },
            { value: page.committedOrigin },
          ],
        })
        .catch(stale);
      if (!result.value) stale();
      if (command.kind === "press") {
        const code = command.key;
        const key = code === "Space" ? " " : code;
        const text =
          code === "Enter" ? "\r" : code === "Space" ? " " : undefined;
        const fields = { key, code, windowsVirtualKeyCode: previewKeys[code] };
        validate();
        await page.agentSend("Input.dispatchKeyEvent", {
          ...fields,
          type: "keyDown",
          text,
        });
        validate();
        await page.agentSend("Input.dispatchKeyEvent", {
          ...fields,
          type: "keyUp",
        });
      }
    } finally {
      void page
        .agentSend("Runtime.releaseObject", { objectId })
        .catch(() => undefined);
    }
  }
}
