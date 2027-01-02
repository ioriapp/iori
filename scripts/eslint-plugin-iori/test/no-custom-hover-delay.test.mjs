import { ruleTester } from "./rule-tester.mjs";
import rule from "../rules/no-custom-hover-delay.mjs";

const cases = (messageId, codes) =>
  codes.map((code) => ({ code, errors: [{ messageId }] }));

ruleTester.run("no-custom-hover-delay", rule, {
  valid: [
    'import { Tooltip, TooltipProvider } from "../components/ui/tooltip.tsx"; const view = <TooltipProvider><Tooltip /></TooltipProvider>;',
    'import { Dialog } from "radix-ui"; const view = <Dialog.Root />;',
    'import * as Radix from "radix-ui"; const view = <Radix.Dialog.Root />;',
    'import type { Popover } from "radix-ui";',
    'import { type Popover } from "radix-ui";',
    // 行のハイライトと、通知を閉じるタイマーの停止
    "const view = <li onPointerEnter={() => setHoveredRow(id)} />;",
    "const view = <li onPointerEnter={() => { timer = setTimeout(() => setHighlighted(id), 100); }} />;",
    "const view = <div onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={() => { timer.current = setTimeout(() => setOpen(false), 5000); }} />;",
    "const view = <Button onClick={() => setTimeout(() => setOpen(false), 1800)} />;",
    "const { triggerProps } = useHoverPopover(options); const view = <PopoverTrigger asChild><Button {...triggerProps(id)} /></PopoverTrigger>;",
    'const isMac = /Mac/i.test(navigator.platform); const label = isMac ? "Cmd+K" : "Ctrl+K";',
    "const width = /Mac/.test(navigator.platform) ? 78 : 0;",
  ],
  invalid: [
    ...cases("primitive", [
      'import { Tooltip } from "radix-ui";',
      'import { Tooltip as T } from "radix-ui";',
      'import { "HoverCard" as Card } from "radix-ui";',
      'import { Popover as PopoverPrimitive } from "radix-ui";',
      'import * as Radix from "radix-ui"; const view = <Radix.Tooltip.Root></Radix.Tooltip.Root>;',
      'import * as Radix from "radix-ui"; const T = Radix.Tooltip;',
      'import * as Radix from "radix-ui"; const T = Radix["HoverCard"];',
      'import * as Radix from "radix-ui"; const { Popover: P } = Radix;',
      'import * as Tooltip from "@radix-ui/react-tooltip";',
      'import { Root } from "@radix-ui/react-hover-card";',
      'import { Root } from "@radix-ui/react-popover";',
      'const load = () => import("@radix-ui/react-tooltip");',
      'export { Tooltip } from "radix-ui";',
      'export * from "@radix-ui/react-popover";',
    ]),
    ...cases("delayProp", [
      "const view = <TooltipProvider delayDuration={0} />;",
      "const view = <TooltipProvider skipDelayDuration={300} />;",
      "const view = <HoverCard openDelay={100} />;",
      "const view = <HoverCard closeDelay={100} />;",
      "const view = <Tooltip {...{ delayDuration: 0 }} />;",
      "const props = { delayDuration: 0 }; const view = <Tooltip {...props} />;",
    ]),
    ...cases("hoverTimer", [
      "const view = <div onMouseEnter={() => setTimeout(() => setOpen(true), 500)} />;",
      "const view = <div onPointerEnter={() => { timer.current = window.setTimeout(() => setShown(true), 500); }} />;",
      "const view = <div onPointerEnter={() => setTimeout(setOpen, 500, true)} />;",
      "const view = <div onPointerEnter={() => setTimeout(() => onOpenChange(true), 500)} />;",
      // 同じファイルの関数を経由する
      'function View() { const hover = (key) => { timer.current = setTimeout(() => setOpened(key), 500); }; return <Button onPointerEnter={(event) => { if (event.pointerType === "mouse") hover(id); }} />; }',
      "function View() { const show = useCallback(() => setOpen(true), []); const enter = useCallback(() => { setTimeout(show, 500); }, []); return <Button onMouseEnter={enter} />; }",
      // 名前では分からなくても Popover の open に使う state
      "function View() { const [active, setActive] = useState(null); return <Popover open={active === id}><Button onPointerEnter={() => setTimeout(() => setActive(id), 500)} /></Popover>; }",
      "const view = <PopoverTrigger asChild><Button onPointerMove={() => setTimeout(() => setOpen(true), 500)} /></PopoverTrigger>;",
      "const view = <Tooltip.Trigger onFocus={() => setTimeout(() => setOpen(true), 500)} />;",
      "const useHover = () => ({ onPointerEnter: () => setTimeout(() => setOpen(true), 500) });",
    ]),
    ...cases("platformDelay", [
      "const hoverDelay = /Mac/.test(navigator.platform) ? 1500 : 500;",
      "const isMac = /Mac/i.test(navigator.platform); const hoverDelay = isMac ? 1500 : 500;",
      'const delays = { hover: navigator.platform.startsWith("Mac") ? 1500 : 500 };',
    ]),
  ],
});
