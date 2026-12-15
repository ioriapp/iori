import { useEffect, useRef } from "react";
import { useWebBackDepth } from "../hooks/use-web-back.ts";

export function useNarrowBack(
  onBackHandler: ((handler: (() => boolean) | undefined) => void) | undefined,
  showsDetail: boolean,
  action: () => boolean,
  detailKey?: boolean,
) {
  // A file opened from a Git commit goes back to the commit before its list.
  useWebBackDepth(showsDetail ? (detailKey ? 2 : 1) : 0);
  const back = useRef(onBackHandler);
  back.current = onBackHandler;
  const currentAction = useRef(action);
  currentAction.current = action;
  useEffect(() => {
    back.current?.(showsDetail ? () => currentAction.current() : undefined);
  }, [showsDetail, detailKey]);
  useEffect(() => () => back.current?.(undefined), []);
}
