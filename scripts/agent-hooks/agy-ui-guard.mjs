import { readFile } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const uiWords =
  /画面|ユーザーインターフェース|\bUI\b|見た目|配置|ボタン|ズレ|ずれ|崩れ|折りたたみ|折り畳み|色|配色|アイコン|余白|デザイン|レイアウト|\bBoard\b|サイドバー|開閉|メニュー|タブ|パネル|モーダル|ダイアログ|スクロール|行の高さ|幅|モバイル|\bscreen\b|\bsidebar\b|\blayout\b|\bbutton\b|\bvisual\b|\bappearance\b|\bspacing\b|\bicon\b|\bcolor\b/iu;
const uiChangeWords =
  /(?:追加|新設|変更|改修|改善|再設計|実装|作成|移動|並べ替え|削除|切り替え|調整|修正|広げ|狭め|寄せ|揃え|変える|直す|add|change|modify|implement|redesign|remove|adjust|resize|move|restyle)/iu;
const newDesignWords =
  /(?:新規|新しい|新設|再設計|デザイン.{0,8}(?:変更|刷新|設計)|設計.{0,8}(?:変更|追加|新設)|(?:追加|新設).{0,10}(?:画面|ボタン|メニュー|サイドバー|パネル|アイコン|操作)|(?:画面|ボタン|メニュー|サイドバー|パネル|アイコン|操作).{0,10}(?:追加|新設)|(?:layout|design|redesign).{0,12}(?:change|add|new|implement))/iu;
const bugfixWords =
  /(?:バグ修正|不具合修正|不具合(?:を|の).{0,12}(?:修正|直す)|問題(?:を|の).{0,12}(?:修正|直す)|エラー.{0,12}(?:修正|直す)|誤字|既存仕様(?:どおり|通り)|仕様(?:どおり|通り)|レビュー指摘)/iu;
const testOnlyWords =
  /(?:テストのみ|テストだけ|E2Eテスト(?:を)?(?:追加|作成|実行)|ユニットテスト|試験のみ|test only|unit tests? only|E2E tests?)/iu;
const evidenceProductNames = [
  "Product Designer",
  "GitHub",
  "GitLab",
  "Jira",
  "Linear",
  "VS Code",
  "Primer",
  "shadcn",
  "Vercel",
  "Orca",
  "T3 Code",
];
const proposalWords =
  /案\s*[A-Z0-9]|推奨|提案|代案|見直し案|設計案|再設計案|変更案|どうでしょうか|いかがでしょうか|(?:レイアウト|配置|ボタン|余白|色|配色|アイコン|見た目|デザイン|サイドバー|メニュー|画面).{0,14}(?:にしま|にします|に変更|へ変更|を追加|を並べ|を置き|へ移|を隠し|を折り)/iu;
const stopReason =
  "UI に関する提案・修正案を返そうとしていますが、既存製品（2〜3 製品）の一次情報調査（search_web）または Product Designer への委譲が行われていません。回答を確定する前に一次情報を確認し、参照製品と採用理由を添えて答え直してください。";
const preInvocationMessage =
  "大きさにかかわらず、UI の修正案・設計案・実装委譲を出す前に既存製品（2〜3 製品）の一次情報を調査し、参照した製品名と採用理由を明記すること。未調査の思いつき代案を返さないこと。";
const preToolReason =
  "UI の見た目・配置・操作を変更する UI Worker 委譲には、既存製品の一次情報または承認済み docs/design/ の根拠が必要です。";

function objectsIn(value, result = []) {
  if (!value || typeof value !== "object") return result;
  result.push(value);
  if (Array.isArray(value)) {
    for (const child of value) objectsIn(child, result);
  } else {
    for (const child of Object.values(value)) objectsIn(child, result);
  }
  return result;
}

function identityFor(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  if (typeof value.type === "string") {
    const type = value.type.toLowerCase().replaceAll("-", "_");
    if (type === "generic" || type === "system_message") return "";
    if (type === "user_input") return "user";
    if (type === "planner_response") return "assistant";
  }
  const identities = [
    value.role,
    value.speaker,
    value.source,
    value.type,
    value.kind,
  ];
  for (const identity of identities) {
    if (typeof identity !== "string") continue;
    const normalized = identity.toLowerCase().replaceAll("-", "_");
    if (
      normalized === "user" ||
      normalized === "human" ||
      normalized === "user_explicit" ||
      normalized === "user_message"
    )
      return "user";
    if (
      normalized === "assistant" ||
      normalized === "model" ||
      normalized === "assistant_message"
    )
      return "assistant";
  }
  return "";
}

function recordRole(record) {
  const direct = identityFor(record);
  if (direct) return direct;
  for (const value of objectsIn(record).slice(1)) {
    const role = identityFor(value);
    if (role) return role;
  }
  return "";
}

async function transcriptRecords(input) {
  if (typeof input?.transcriptPath !== "string") return [];
  try {
    const content = await readFile(input.transcriptPath, "utf8");
    return content
      .split(/\r?\n/u)
      .filter((line) => line.trim())
      .flatMap((line) => {
        try {
          return [JSON.parse(line)];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
}

function containsImageAttachment(value) {
  const imageFile = /\.(?:avif|bmp|gif|heic|jpe?g|png|svg|webp)(?:[?#].*)?$/iu;
  return objectsIn(value).some((item) => {
    if (Array.isArray(item.media) && item.media.length > 0) return true;
    for (const [key, child] of Object.entries(item)) {
      const normalizedKey = key.toLowerCase().replaceAll("_", "");
      if (
        typeof child === "string" &&
        ((normalizedKey.includes("mime") &&
          child.toLowerCase().startsWith("image/")) ||
          ((normalizedKey.includes("image") || normalizedKey === "src") &&
            child.length > 0) ||
          (/(?:^|path|file|name)$/u.test(normalizedKey) &&
            imageFile.test(child)))
      )
        return true;
    }
    return [item.type, item.kind, item.mediaType, item.media_type].some(
      (type) => typeof type === "string" && /image/iu.test(type),
    );
  });
}

async function isUiTurn(input) {
  if (typeof input?.lastUserInput === "string") {
    if (/^\s*\[iori\]/u.test(input.lastUserInput)) return false;
    if (uiWords.test(input.lastUserInput)) return true;
  }
  const records = await transcriptRecords(input);
  for (let index = records.length - 1; index >= 0; index--) {
    if (recordRole(records[index]) === "user")
      return containsImageAttachment(records[index]);
  }
  return false;
}

function optionValue(words, name) {
  for (let index = 0; index < words.length; index++) {
    if (words[index] === name) return words[index + 1];
    if (words[index].startsWith(`${name}=`))
      return words[index].slice(name.length + 1);
  }
  return undefined;
}

function shellCommands(line) {
  const commands = [[]];
  let word = "";
  let active = false;
  let quote = "";
  const pushWord = () => {
    if (active) commands.at(-1).push(word);
    word = "";
    active = false;
  };
  const pushCommand = () => {
    pushWord();
    if (commands.at(-1).length) commands.push([]);
  };

  for (let index = 0; index < line.length; index++) {
    const character = line[index];
    if (quote === "'") {
      if (character === "'") quote = "";
      else word += character;
      continue;
    }
    if (character === "\\" && quote !== "'") {
      if (index + 1 < line.length) word += line[++index];
      active = true;
      continue;
    }
    if (quote === '"') {
      if (character === '"') quote = "";
      else word += character;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      active = true;
      continue;
    }
    if (character === "\n" || ";|&".includes(character)) {
      pushCommand();
      if (line[index + 1] === character) index++;
      continue;
    }
    if (/\s/u.test(character)) {
      pushWord();
      continue;
    }
    word += character;
    active = true;
  }
  pushWord();
  return commands.filter((command) => command.length);
}

function roleFromWords(words) {
  const role = optionValue(words, "--role");
  if (role === "UI Worker") return role;
  if (role === "UI" && words[words.indexOf("--role") + 2] === "Worker")
    return "UI Worker";
  return undefined;
}

function delegateInvocation(commandLine) {
  if (typeof commandLine !== "string") return undefined;
  for (const words of shellCommands(commandLine)) {
    for (let index = 0; index < words.length - 1; index++) {
      if (basename(words[index]).toLowerCase() !== "iori") continue;
      if (words[index + 1] === "delegate")
        return {
          words: words.slice(index),
          role: roleFromWords(words.slice(index)),
        };
    }
  }
  return undefined;
}

function hereDocument(commandLine) {
  const pattern = /<<(-)?[ \t]*(?:'([^']+)'|"([^"]+)"|([^\s;&|<>]+))/gu;
  for (const match of commandLine.matchAll(pattern)) {
    const delimiter = match[2] ?? match[3] ?? match[4];
    const lineStart = commandLine.indexOf("\n", match.index + match[0].length);
    if (lineStart < 0) continue;
    const lines = commandLine.slice(lineStart + 1).split(/\r?\n/u);
    const stripTabs = Boolean(match[1]);
    const end = lines.findIndex(
      (line) => (stripTabs ? line.replace(/^\t+/u, "") : line) === delimiter,
    );
    if (end >= 0)
      return lines
        .slice(0, end)
        .map((line) => (stripTabs ? line.replace(/^\t+/u, "") : line))
        .join("\n");
  }
  return "";
}

async function delegateBody(input, commandLine, words) {
  const file = optionValue(words, "--file");
  if (file && file !== "-") {
    const roots = [input.cwd, ...(input.workspacePaths ?? []), process.cwd()]
      .filter((root) => typeof root === "string" && root.length > 0)
      .map((root) => resolve(root));
    for (const root of roots) {
      try {
        return await readFile(resolve(root, file), "utf8");
      } catch {
        // Try the workspace roots before treating the body as unavailable.
      }
    }
    return "";
  }
  const body = optionValue(words, "--body");
  if (typeof body === "string" && body !== "-") return body;
  return hereDocument(commandLine);
}

function requestsUiChange(body) {
  if (!uiWords.test(body) || !uiChangeWords.test(body)) return false;
  if (bugfixWords.test(body) && !newDesignWords.test(body)) return false;
  if (testOnlyWords.test(body) && !newDesignWords.test(body)) return false;
  return true;
}

async function hasDesignEvidence(body, input) {
  if (
    /https?:\/\/(?!(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$))/iu.test(body)
  )
    return true;
  if (
    evidenceProductNames.some((name) =>
      new RegExp(
        `(?:^|[^\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?:$|[^\\p{L}\\p{N}])`,
        "iu",
      ).test(body),
    )
  )
    return true;
  const references =
    body.match(/(?:\.\.?[\\/])?docs[\\/]design[\\/][\w./\\-]+\.md/giu) ?? [];
  const roots = [input.cwd, ...(input.workspacePaths ?? []), process.cwd()]
    .filter((root) => typeof root === "string" && root.length > 0)
    .map((root) => resolve(root));
  for (const reference of references) {
    for (const root of roots) {
      const pathValue = reference.replaceAll("\\", "/");
      const path = isAbsolute(pathValue)
        ? resolve(pathValue)
        : resolve(root, pathValue);
      const designRoot = resolve(root, "docs/design");
      const pathFromDesign = relative(designRoot, path);
      if (
        pathFromDesign.startsWith("..") ||
        pathFromDesign === "" ||
        pathFromDesign.startsWith("/")
      )
        continue;
      try {
        await readFile(path, "utf8");
        return true;
      } catch {
        // A path is evidence only when it resolves to an existing design file.
      }
    }
  }
  return false;
}

async function preToolUse(input) {
  const commandLine = input?.toolCall?.args?.CommandLine;
  const invocation = delegateInvocation(commandLine);
  if (invocation?.role !== "UI Worker") return {};
  const body = await delegateBody(input, commandLine, invocation.words);
  if (!(await hasDesignEvidence(body, input)) && requestsUiChange(body))
    return { decision: "deny", reason: preToolReason };
  return {};
}

function isToolCall(value, parentKey = "") {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const type = String(value.type ?? value.kind ?? "").toLowerCase();
  return (
    ["toolcall", "tool_call", "tooluse", "tool_use", "function_call"].includes(
      type,
    ) ||
    ["toolcall", "toolcalls", "tooluse", "tooluses", "functioncall"].includes(
      parentKey.toLowerCase().replaceAll("_", ""),
    ) ||
    (typeof (value.toolName ?? value.tool_name) === "string" &&
      (value.args !== undefined || value.input !== undefined))
  );
}

function toolName(value) {
  return String(
    value?.name ??
      value?.toolName ??
      value?.tool_name ??
      value?.function?.name ??
      "",
  ).toLowerCase();
}

function toolCalls(record) {
  const calls = [];
  function visit(value, parentKey = "") {
    if (!value || typeof value !== "object") return;
    if (isToolCall(value, parentKey)) calls.push(value);
    if (Array.isArray(value)) {
      for (const child of value) visit(child, parentKey);
    } else {
      for (const [key, child] of Object.entries(value)) visit(child, key);
    }
  }
  visit(record);
  return calls;
}

function researchedIn(record) {
  for (const call of toolCalls(record)) {
    const name = toolName(call);
    if (
      name === "search_web" ||
      name === "searchweb" ||
      name === "read_url_content" ||
      name === "readurlcontent"
    )
      return true;
    const serialized = JSON.stringify(call);
    if (
      (name === "read_file" || name === "readfile" || name === "view_file") &&
      /docs[\\/]design[\\/]/iu.test(serialized)
    )
      return true;
    if (
      /(?:iori\s+delegate|\bdelegate\b)/iu.test(serialized) &&
      /Product Designer/iu.test(serialized)
    )
      return true;
  }
  return false;
}

function textOfAssistant(record) {
  const texts = [];
  function visit(value, key = "") {
    if (typeof value === "string") {
      if (["text", "content", "message", "body", "response"].includes(key))
        texts.push(value);
      return;
    }
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const child of value) visit(child, key);
      return;
    }
    for (const [childKey, child] of Object.entries(value))
      visit(child, childKey.toLowerCase());
  }
  visit(record);
  return texts.join("\n");
}

async function stop(input) {
  if (
    input?.continuationActive === true ||
    input?.terminationReason !== "NO_TOOL_CALL" ||
    !(await isUiTurn(input))
  )
    return {};
  const records = await transcriptRecords(input);
  const userIndices = records
    .map((record, index) => (recordRole(record) === "user" ? index : -1))
    .filter((index) => index >= 0);
  const currentStart = userIndices.at(-1);
  if (currentStart === undefined) return {};
  const latestResponse = records
    .slice(currentStart + 1)
    .reverse()
    .find((record) => recordRole(record) === "assistant");
  if (!latestResponse || !proposalWords.test(textOfAssistant(latestResponse)))
    return {};
  const previousStart = userIndices.at(-2) ?? currentStart;
  if (records.slice(previousStart).some(researchedIn)) return {};
  return { decision: "continue", reason: stopReason };
}

export async function handleHook(input) {
  try {
    switch (input?.hookEventName) {
      case "PreInvocation":
        if (input.invocationNum !== 0 || !(await isUiTurn(input))) return {};
        return {
          injectSteps: [
            { systemMessage: { systemMessage: preInvocationMessage } },
          ],
        };
      case "PreToolUse":
        return await preToolUse(input);
      case "Stop":
        return await stop(input);
      default:
        return {};
    }
  } catch {
    return {};
  }
}

async function main() {
  let payload = "";
  for await (const chunk of process.stdin) payload += chunk;
  let input;
  try {
    input = JSON.parse(payload);
  } catch {
    process.stdout.write("{}\n");
    return;
  }
  process.stdout.write(JSON.stringify(await handleHook(input)) + "\n");
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
)
  await main();
