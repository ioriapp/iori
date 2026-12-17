import { cn } from "cn"
import { useUiTranslation } from "../use-ui-translation.ts"
import { Loader2Icon } from "lucide-react"

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  const t = useUiTranslation()
  return (
    <Loader2Icon data-slot="spinner" role="status" aria-label={t("Loading")} className={cn("size-4 animate-spin motion-reduce:animate-none motion-reduce:-rotate-45", className)} {...props} />
  )
}

export { Spinner }
