import { Eye, EyeOff } from "lucide-react";
import { Button } from "../components/ui/button";
export function ViewedToggle({
  viewed,
  path,
  label,
  onClick,
  detail = false,
}: {
  viewed: boolean;
  path: string;
  label: string;
  onClick: () => void;
  detail?: boolean;
}) {
  const Icon = viewed ? Eye : EyeOff;
  return (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost"
      aria-label={label}
      title={label}
      aria-pressed={viewed}
      data-iori-action={detail ? "git-diff-viewed" : "git-toggle-viewed"}
      data-path={path}
      onClick={onClick}
      className="ml-1 shrink-0 text-muted-foreground aria-pressed:bg-accent aria-pressed:text-primary mobile:size-10 pointer-coarse:size-10"
    >
      <Icon aria-hidden="true" />
    </Button>
  );
}
