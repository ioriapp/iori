import { definitionOrder } from "@iori/protocol";

export { modelProvider, groupModels } from "@iori/protocol";

export function modelOrder(
  cliOrder: string[],
  language: string,
  availableModels: Record<string, readonly string[]> = {},
) {
  const compareCli = definitionOrder(cliOrder, language);
  const rank = (entry: { cli: string; model: string }) => {
    if (entry.model === "") return -1;
    const models = availableModels[entry.cli] ?? [];
    const index = models.indexOf(entry.model);
    return index === -1 ? models.length : index;
  };
  return (
    a: { cli: string; model: string },
    b: { cli: string; model: string },
  ) => compareCli(a.cli, b.cli) || rank(a) - rank(b);
}
