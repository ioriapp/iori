import { ruleTester } from "./rule-tester.mjs";
import rule from "../rules/no-standalone-catalog-screen.mjs";

const filename = "/repo/apps/client/src/catalog/Preview.tsx";

function lines(count, first) {
  return (
    [
      first,
      ...Array.from(
        { length: count - 1 },
        (_, index) => `const value${index} = ${index};`,
      ),
    ].join("\n") + "\n"
  );
}

ruleTester.run("no-standalone-catalog-screen", rule, {
  valid: [
    {
      filename,
      code: `import { Board } from "../teams/Board.tsx";
const view = <Board />;`,
    },
    {
      filename,
      code: `import { HostUpdatesDialog } from "@/updates/ConnectedHostUpdates.tsx";
const view = <HostUpdatesDialog />;`,
    },
    {
      name: "200 行以下の薄いハーネスは通る",
      filename,
      code: lines(200, 'import { Navigation } from "../Navigation.tsx";'),
    },
    {
      filename,
      code: `import type { BoardProps } from "../teams/Board.tsx";
import { Button } from "../components/ui/button.tsx";
import { Board } from "../teams/Board.tsx";
const view = <Board />;`,
    },
  ],
  invalid: [
    {
      filename,
      code: `import { Button } from "../components/ui/button.tsx";
import { UpdateProgress } from "./UpdateProgress.tsx";
const view = <Button />;`,
      errors: [{ messageId: "missingProductImport" }],
    },
    {
      filename,
      code: `import type { BoardProps } from "../teams/Board.tsx";
const view = null;`,
      errors: [{ messageId: "missingProductImport" }],
    },
    {
      filename,
      code: `import { type BoardProps } from "../teams/Board.tsx";
const view = null;`,
      errors: [{ messageId: "missingProductImport" }],
    },
    {
      filename,
      code: `import { useBoard } from "../hooks/use-board.ts";
import { formatElapsed } from "../lib/format.ts";
import { t } from "../i18n.ts";
const view = t("Board");`,
      errors: [{ messageId: "missingProductImport" }],
    },
    {
      name: "200 行を超える薄いハーネスを拒否する",
      filename,
      code: lines(201, 'import { Navigation } from "../Navigation.tsx";'),
      errors: [{ messageId: "tooLarge" }],
    },
    {
      name: "実画面の import が無く 200 行を超える場合も両方拒否する",
      filename,
      code: lines(201, 'import { Button } from "../components/ui/button.tsx";'),
      errors: [
        { messageId: "missingProductImport" },
        { messageId: "tooLarge" },
      ],
    },
  ],
});
