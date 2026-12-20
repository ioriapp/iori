import { createContext, useContext } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "./components/ui/button.tsx";

export type MobileListNavigation = {
  attentionCount: number;
  back: () => void;
};

export const MobileList = createContext<MobileListNavigation | undefined>(
  undefined,
);

export function MobileListBack({
  t,
  leave,
}: {
  t: (key: string) => string;
  leave?: (back: () => void) => void;
}) {
  const list = useContext(MobileList);
  if (!list) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-touch"
      className="relative size-11 min-h-[44px] touch-manipulation active:bg-primary/20 motion-safe:active:scale-[0.97] transition-transform motion-reduce:transition-none motion-reduce:active:not-aria-[haspopup]:translate-y-0 min-w-[44px] shrink-0 text-muted-foreground hover:text-foreground"
      title={t("Back to list")}
      aria-label={t("Back to list")}
      data-iori-action="back-to-list"
      onClick={() => (leave ? leave(list.back) : list.back())}
    >
      <ArrowLeft className="size-5" aria-hidden="true" />
      {list.attentionCount > 0 && (
        <span className="absolute top-0 right-0 min-w-4 rounded-sm bg-status-waiting px-1 text-2xs leading-4 font-semibold text-background">
          {list.attentionCount}
        </span>
      )}
    </Button>
  );
}
