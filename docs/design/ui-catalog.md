# UI部品の対応表

`pnpm --filter @iori/client dev` で表示されるURLの末尾に `src/catalog/index.html` を付ける。ライト／ダークとPC／モバイルを切り替えて確認できる。開発・試験専用で、Hostへの接続は不要。

| 用途             | 共通部品                                                                                                | 避けること                            |
| ---------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| 一覧と詳細       | `MasterDetailLayout` の直下に `NavList` と本文。項目は `NavListSection`、`NavListItem`                  | 画面別の幅や選択色                    |
| ページと章       | `page-layout.tsx` の `PageBody`、`PageHeader`、章を並べる親の中に `SettingsChapter` → `SettingsSection` | 章の境界に罫線を追加                  |
| 編集・保存       | `FieldRow`、`SectionSave`、`UnsavedChangesDialog`                                                       | 画面別の保存欄                        |
| 操作・入力       | `Button`、行内の操作は `ItemButton`、`Input`、`Textarea`、`Select`、`Switch`、`Checkbox`、`Radio`       | HTMLのbutton・input・selectを直接記述 |
| タブ・ダイアログ | `Tabs`、`Dialog`                                                                                        | 画面別の色や角丸                      |
| 状態・再試行     | `Badge`、`StatusIndicator`、`AsyncState`、`LoadRecovery`                                                | 状態を色だけで表示                    |

- `Button` の標準サイズは `default`（28px）。操作が密集する行では `xs`（24px）を使う。アイコンのみの場合はそれぞれ `icon`、`icon-xs` を使う。
- モバイルなどのタッチ操作では、`Button` と `ItemButton` の枠は文字やアイコンに合わせ、透明な余白で[タップ領域](ui.md#画面の骨組み)を確保する。
- `AsyncState` の[0件表示](ui.md#内容の状態)は、画面・ペイン全体では中央揃え、設定の章や見出しの下のセクション内では左揃えにする。

モックアップも `apps/client/src/` に置き、`pnpm lint` を実行する。配色は [共通のトークン](visual-style.md#スタイルの実装基盤)を使う。部品の見た目は `variant` と `size` で選ぶ。
