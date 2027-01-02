import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomic } from "../../fs/atomic-write.ts";
import { writeAgentsFile } from "../team-rules.ts";

const ruleLimit = 23_500;
const frontmatter = "---\ntrigger: always_on\n---\n";

function antigravityChunks(text: string): string[] {
  const chunks: string[] = [];
  let start = 0;
  let budget = ruleLimit;
  do {
    let end = start;
    let bytes = 0;
    let afterNewline = start;
    while (end < text.length) {
      const code = text.codePointAt(end)!;
      const size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
      if (bytes + size > budget) break;
      bytes += size;
      end += size === 4 ? 2 : 1;
      if (code === 10) afterNewline = end;
    }
    if (end < text.length && afterNewline > start) end = afterNewline;
    chunks.push(text.slice(start, end));
    start = end;
    budget = ruleLimit - Buffer.byteLength(frontmatter);
  } while (start < text.length);
  return chunks;
}

export async function writeAntigravityTeamRules(
  directory: string,
  text: string,
) {
  const [root, ...parts] = antigravityChunks(text);
  const rules = join(directory, ".agents", "rules");
  const retained = new Set<string>();
  if (parts.length) {
    await mkdir(rules, { recursive: true, mode: 0o700 });
    for (const [index, part] of parts.entries()) {
      const file = `iori-role-${index + 2}.md`;
      await writeFileAtomic(join(rules, file), frontmatter + part);
      retained.add(file);
    }
  }
  const files = await readdir(rules).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const file of files) {
    if (/^iori-role-\d+\.md$/u.test(file) && !retained.has(file))
      await rm(join(rules, file), { force: true });
  }
  await writeAgentsFile(directory, root!);
}
