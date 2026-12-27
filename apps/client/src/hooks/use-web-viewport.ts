import { useLayoutEffect } from "react";
import { native } from "../native.ts";
import { isIosWeb } from "../web-session.ts";

export function useWebViewport(isMobile: boolean) {
  useLayoutEffect(() => {
    document.documentElement.dataset.ioriMobile = String(isMobile);
    return () => {
      delete document.documentElement.dataset.ioriMobile;
    };
  }, [isMobile]);

  useLayoutEffect(() => {
    if (!native.isWebRuntime) return;
    const viewport = window.visualViewport;
    const { style, dataset } = document.documentElement;
    if (isIosWeb()) dataset.ioriIosWeb = "true";
    let frame: number | undefined;
    const update = () => {
      frame = undefined;
      if (viewport && viewport.scale !== 1) return;
      const height = Math.min(
        window.innerHeight,
        viewport?.height ?? window.innerHeight,
      );
      if (height <= 0) return;
      style.setProperty("--iori-viewport-height", `${height}px`);
      style.setProperty("--iori-viewport-top", `${viewport?.offsetTop ?? 0}px`);
    };
    const schedule = () => {
      frame ??= requestAnimationFrame(update);
    };
    update();
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("pageshow", schedule);
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      viewport?.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("pageshow", schedule);
      delete dataset.ioriIosWeb;
      style.removeProperty("--iori-viewport-height");
      style.removeProperty("--iori-viewport-top");
    };
  }, []);
}
