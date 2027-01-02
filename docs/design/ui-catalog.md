# UI部品の対応表

`pnpm --filter @iori/client dev` で表示されるURLの末尾に `src/catalog/index.html` を付ける。ライト／ダークとPC／モバイルを切り替えて確認できる。開発・試験専用で、Hostへの接続は不要。

| 用途             | 共通部品                                                                                                | 避けること                            |
| ---------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| 一覧と詳細       | `MasterDetailLayout` の直下に `NavList` と本文。項目は `NavListSection`、`NavListItem`                  | 画面別の幅や選択色                    |
| ページと章       | `page-layout.tsx` の `PageBody`、`PageHeader`、章を並べる親の中に `SettingsChapter` → `SettingsSection` | 章の境界に罫線を追加                  |
| 編集・保存       | `FieldRow`、`SectionSave`、`UnsavedChangesDialog`                                                       | 画面別の保存欄                        |
| 操作・入力       | `Button`、行内の操作は `ItemButton`、`Input`、`Textarea`、`Select`、`Switch`、`Checkbox`、`Radio`       | HTMLのbutton・input・selectを直接記述 |
| 値のコピー       | `CopyBlock`。URLや1行のコマンドは右端、複数行のコードは右上にコピーアイコンを置く                       | コピー専用の見出し行やテキストボタン  |
| タブ・ダイアログ | `Tabs`、`Dialog`、`DialogContent`、`DialogHeader`、`DialogBody`、`DialogFooter`                         | 画面別の色や角丸                      |
| 補足の表示       | 説明だけなら `Tooltip`、操作できる内容は `Popover`。ホバーでも開くなら `useHoverPopover`                | 画面別の遅延やタイマー                |
| 状態・再試行     | `Badge`、`StatusIndicator`、`AsyncState`、`LoadRecovery`                                                | 状態を色だけで表示                    |

- [作業用ダイアログ](dialogs.md)の固定枠は `DialogContent` の `frame` で指定する。標準は `work`（高さ35rem）、短い選択や進捗表示は `work-compact`（高さ23.5rem）、長いフォームやプレビューは `work-tall`（高さ43.75rem）、2列のフォームは `work-wide`（幅60rem×高さ43.75rem）を使う。PCでは利用可能な領域の中央に配置し、モバイルでは全画面にする。PCで上寄せにするのはQuick OpenとFilesの検索パレットだけとする。単純な確認は既定の `confirm` を使う。
- 本文は `DialogBody`、独立してスクロールする一覧には `dialogScrollClass`、コマンドの候補には `<CommandList showScrollbar>` を使う。いずれもスクロールバーを表示できるようにし、`scrollbar-gutter: stable` で行幅を保つ。
- 作業一覧の開閉ボタンとその空き幅には `workTreeToggle` と `workTreeToggleSpace`、会話とTerminalの字下げには `workSessionIndent`、Boardと子には `workChildIndent` を使う。タッチ操作で右端のボタンの幅を保つために、一覧に `workActionColumns` を適用する。
- 設定とAI Agents/Teamsの単一選択は `navSelection` を使う。作業一覧は `WorktreeItem` で親の左端に縦線を付け、`SessionRow` と `ChildRows` で表示中のタブの行に `workTabSelection` を使う。
- 親・子・単独のCLIの題名と補助行には `workConversationTitle` と `workConversationDetail`、経過時間には `workElapsed`、会話の右端の「…」には `workRowMenu` を使う。
- worktree・フォルダー・会話・Terminalの「…」はすべて `icon-xs` に揃える。親の直下のBoardは `ItemButton` の `row` と `workSingleLine` で1行にする。
- `Button` の標準サイズは `default`（28px）。操作が密集する行では `xs`（24px）を使う。アイコンのみの場合はそれぞれ `icon`、`icon-xs` を使う。
- `ToggleGroup` / `Toggle` の見える高さは `default`=28px、`sm`=24px とし、`ToggleGroupItem` 自体に `min-h-touch` 等を付けて枠を40pxに膨らませない。親要素に `.button-target-group` を付けて透明余白（`::after`）でタップ領域を確保する。
- コンパクトな下線タブ（`TabsList variant="line" size="sm"` と `.button-target-group`）は、サイドバーの「ワークスペース / 最近」のように検索枠の直下で枠線の重なりを避けるビュー切替に使い、見える高さ24pxのまま透明余白でタップ領域を確保する。直隣の絞り込みトグル（「作業中のみ」）には枠なしの `Button variant="ghost" size="xs"`（`aria-pressed`）を使う。
- `ItemButton`（`row` / `inline` / `tab`）と `Button variant="ghost"` の使い分け：一覧行全体や文中のリンク的操作には枠を持たない `ItemButton` を使い、行端やヘッダーに置く24px/28pxの枠なし単体操作ボタン・メニュートリガーには `Button variant="ghost"`（`size="xs"` / `icon-xs` / `default` / `icon`）を使う。`Button variant="ghost"` に手動で `border` を足して枠付きボタンを作ったり、`size-10` / `min-h-touch` でアイコン・小ボタンの可視枠を膨らませたりしない（ESLint `no-button-restyle` で検査）。
- `CopyBlock` は[GeistのSnippet](https://vercel.com/geist/snippet)と[shadcn/uiのInput Group](https://ui.shadcn.com/docs/components/radix/input-group#inputgroupbutton)に合わせ、値とコピー操作を同じ行に置く。複数行では[shadcn/uiのコードブロック](https://github.com/shadcn-ui/ui/blob/main/apps/v4/components/copy-button.tsx)に合わせる。長い値は本文だけを横にスクロールし、アイコンの位置は固定する。画面に収まらない文字がある側だけ、本文の端をフェードさせる。「接続を確認」など別の操作は枠の外に置く。
- タッチ操作では `Button` の透明な余白で[タップ領域](ui.md#画面の骨組み)を確保する。「行の高さ」に合わせる一覧行は `mobile` と `pointer-coarse` の両方で `min-h-touch`、仮想一覧の計測には `LIST_ROW_PROBE_CLASS` と `useRowHeight` を使う。ダイアログ下部は `DialogFooter` で44pxを確保する。
- `AsyncState` の[0件表示](ui.md#内容の状態)は、画面・ペイン全体では中央揃え、設定の章や見出しの下のセクション内では左揃えにする。

## ホバーで開く表示の遅延

- `Tooltip` はすべてのOSで、ポインターを置いてから500msで開く（VS Codeの簡易ホバーとWindows標準のツールチップと同じ）。続けて別の項目へ移っても遅延を省略しない。遅延は `components/ui/tooltip.tsx` で固定し、呼び出し側では指定できない。
- 操作できる内容を持つ `Popover` をホバーでも開くときは、`components/ui/popover.tsx` の `useHoverPopover` を使う。Windows・Linuxは500ms、macOSは1500msで開く（VS Codeの `workbench.hover.delay` と同じ）。クリック・タップ・Enter・Spaceではすぐに開閉する。ホバーで開いた後に押すと固定し、閉じた後はポインターが一度外に出るまでホバーで開かない。
- 画面側でRadixの `Tooltip`・`HoverCard`・`Popover` を直接使うこと、遅延のpropsを指定すること、ホバーで開くためのタイマーを作ることは、ESLintの `iori/no-custom-hover-delay` で禁止する。

`src/catalog/` は単体の共通部品や小さな部品状態の表示確認専用とし、画面全体の比較用モックアップや簡易ダイアログを `catalog/` 内に自作しない（`pnpm lint` で検査）。既存画面の事前比較が必要なときは仮画面を別造りせず、作業ツリーの実Clientの対象箇所だけを最小限試作して検証用Host＋WebUIで実画面の現状／提案スクリーンショットを比較する。
