import type { CliUsagePool, UsageMappingRule } from "@iori/protocol";

/** The CLI definition and user settings that resolve a model's usage source. */
export interface CliUsagePolicy {
  name?: string;
  supportsOwnUsage: boolean;
  defaultMappings?: readonly UsageMappingRule[];
  userMappings?: readonly UsageMappingRule[];
}
export interface UsageResolutionContext {
  cli(cliId: string): CliUsagePolicy | undefined;
  pools?(cli: string): readonly CliUsagePool[];
}
