import type {
  BrowserPreviewClientMessage,
  BrowserPreviewServerMessage,
} from "@iori/protocol";

export type BrowserPreviewViewportMode = "auto" | "desktop" | "mobile";
export const viewportWidths = { desktop: 1280, mobile: 390 };

export type PreviewEvent<T extends BrowserPreviewServerMessage["type"]> =
  Extract<BrowserPreviewServerMessage, { type: T }>;
type WithoutPageId<T> = T extends { pageId: string }
  ? Omit<T, "pageId">
  : never;
export type SendPreview = (
  command: WithoutPageId<BrowserPreviewClientMessage>,
) => void;

export type BrowserPreviewStrings = ReturnType<
  typeof defaultBrowserPreviewStrings
>;
export function defaultBrowserPreviewStrings(language: string) {
  const ja = language.toLowerCase().startsWith("ja");
  const t = (jp: string, en: string) => (ja ? jp : en);
  return {
    title: t("Webプレビュー", "Web Preview"),
    open: t("開く", "Open"),
    cancel: t("キャンセル", "Cancel"),
    close: t("閉じる", "Close"),
    retry: t("再試行", "Retry"),
    disconnected: t("未接続", "Disconnected"),
    failed: t(
      "Webプレビューを読み込めませんでした。",
      "Could not load Web Preview.",
    ),
    settings: t("設定を開く", "Open settings"),
    system: t(
      "このHostにインストール済み · 追加ダウンロードなし",
      "Installed on this Host · No extra download",
    ),
    installOpen: t("インストールして開く", "Install and open"),
    enableOpen: t("有効化して開く", "Enable and open"),
    install: t("インストール", "Install"),
    enable: t("有効にする", "Enable"),
    download: (size?: string) =>
      t(
        "Chrome for Testing をダウンロード" +
          (size ? "（約 " + size + "）" : ""),
        "Download Chrome for Testing" + (size ? " (~" + size + ")" : ""),
      ),
    capacity: (size: string, extracted?: string) =>
      t(
        "約 " + size + (extracted ? "（展開後 約 " + extracted + "）" : ""),
        "~" +
          size +
          (extracted ? " (~" + extracted + " after extraction)" : ""),
      ),
    downloading: t("ダウンロード中", "Downloading"),
    verifying: t("検証中", "Verifying"),
    extracting: t("展開中", "Extracting"),
    checking: t("起動を確認中", "Checking startup"),
    canceling: t("キャンセル中", "Canceling"),
    background: t(
      "別の会話へ移ってもインストールは続きます。",
      "Installation continues if you switch chats.",
    ),
    continued: t(
      "閉じてもインストールは続きます。",
      "Installation continues if you close settings.",
    ),
    status: t("状態", "Status"),
    notInstalled: t("未インストール", "Not installed"),
    browser: t("ブラウザ", "Browser"),
    ready: t("利用可能", "Ready"),
    storage: t("使用量", "Storage used"),
    data: t("閲覧データ", "Browsing data"),
    clearScope: t(
      "このHostのすべてのworktreeの閲覧データを削除します。",
      "Deletes browsing data for all worktrees on this Host.",
    ),
    confirmClear: t("閲覧データを消去しますか？", "Clear browsing data?"),
    forceClear: t("閉じて消去", "Close and clear"),
    clear: t("閲覧データを消去", "Clear browsing data"),
    cleared: t("消去済み", "Cleared"),
    missingFont: t(
      "日本語フォントが見つかりません。",
      "No Japanese font found.",
    ),
    launchFailed: t(
      "ブラウザを起動できませんでした。",
      "Could not start the browser.",
    ),
    sessionLimit: t(
      "同時に開けるWebプレビューの上限に達しました。別のプレビューを閉じてください。",
      "Too many Web Previews are open. Close another preview.",
    ),
    installing: t(
      "Webプレビューをインストール中です。",
      "Installing Web Preview.",
    ),
    uninstalling: t(
      "Webプレビューをアンインストール中です。",
      "Uninstalling Web Preview.",
    ),
    unauthorized: t(
      "このWebプレビューを開く権限がありません。",
      "You don’t have permission to open this Web Preview.",
    ),
    sandboxUnavailable: t(
      "ブラウザのサンドボックスを利用できません。",
      "The browser sandbox is unavailable.",
    ),
    browserBlocked: t(
      "ブラウザの起動がブロックされました。",
      "The browser was blocked from starting.",
    ),
    downloadFailed: t(
      "ブラウザをダウンロードできませんでした。",
      "Could not download the browser.",
    ),
    diskFull: t(
      "Hostの空き容量が不足しています。",
      "The Host is low on disk space.",
    ),
    verificationFailed: t(
      "ダウンロードしたファイルを検証できませんでした。",
      "Could not verify the downloaded file.",
    ),
    unsupportedPlatform: t(
      "このHostにはブラウザをインストールできません。",
      "The browser can’t be installed on this Host.",
    ),
    missingLibraries: t("共有ライブラリ不足", "Missing libraries"),
    sandbox: t(
      "一般ユーザーで起動し、AppArmor とコンテナーの設定を確認してください。",
      "Run as a non-root user and check AppArmor and container settings.",
    ),
    sandboxSettings: t(
      "サンドボックスなしでの起動は設定で許可できます。",
      "You can allow running without a sandbox in settings.",
    ),
    sandboxWarning: t(
      "このHostのブラウザの保護が弱まります。",
      "Browser protection on this Host is reduced.",
    ),
    allowNoSandbox: t(
      "このHostでサンドボックスなし起動を許可（非推奨）",
      "Allow running without a sandbox on this Host (not recommended)",
    ),
    uninstall: t("アンインストールする", "Uninstall"),
    release: t("使用を解除する", "Stop using"),
    confirmUninstall: t(
      "Webプレビューをアンインストールしますか？",
      "Uninstall Web Preview?",
    ),
    confirmRelease: t(
      "Webプレビューの使用を解除しますか？",
      "Stop using Web Preview?",
    ),
    forceUninstall: t("閉じてアンインストール", "Close and uninstall"),
    forceRelease: t("閉じて使用を解除", "Close and stop using"),
    address: t("URL またはポート番号", "URL or port number"),
    invalid: t(
      "http://、https:// で始まる URL またはポート番号を入力してください。",
      "Enter a URL starting with http:// or https://, or a port number.",
    ),
    listening: t("待ち受け中のポート", "Listening ports"),
    back: t("戻る", "Back"),
    forward: t("進む", "Forward"),
    reload: t("再読み込み", "Reload"),
    stop: t("停止", "Stop"),
    keyboard: t("キーボード", "Keyboard"),
    more: t("その他", "More"),
    auto: t("自動", "Auto"),
    desktop: t("デスクトップ幅 (1280px)", "Desktop width (1280px)"),
    mobile: t("モバイル幅 (390px)", "Mobile width (390px)"),
    zoomIn: t("拡大", "Zoom in"),
    zoomOut: t("縮小", "Zoom out"),
    reset: t("ズームをリセット", "Reset zoom"),
    fit: t("画面に合わせる", "Fit to screen"),
    copy: t("コピー", "Copy"),
    copied: t("コピーしました", "Copied"),
    copyAddress: t("アドレスをコピー", "Copy address"),
    copySelection: t("選択文字をコピー", "Copy selection"),
    paste: t("貼り付け", "Paste"),
    clearTree: t(
      "このworktreeの閲覧データを消去",
      "Clear browsing data for this worktree",
    ),
    closeTab: t("タブを閉じる", "Close tab"),
    blocked: (origin: string) =>
      t(
        origin + " への接続をブロックしました。",
        "Connection to " + origin + " blocked.",
      ),
    tab: t("このタブで許可", "Allow in this tab"),
    worktree: t("このworktreeで許可", "Allow in this worktree"),
    download_blocked: t(
      "このプレビューではダウンロードできません。",
      "You can’t download files in this preview.",
    ),
    file_chooser_blocked: t(
      "このプレビューではファイルを選択できません。",
      "You can’t choose files in this preview.",
    ),
    popup_blocked: t("ポップアップをブロックしました。", "Pop-up blocked."),
    refused: (address: string) =>
      t(
        address + " に接続できませんでした。",
        "Could not connect to " + address + ".",
      ),
    checkServer: (host: string) =>
      t(
        host + " で開発サーバーが起動しているか確認してください。",
        "Check that the development server is running on " + host + ".",
      ),
    terminal: t("Terminalを開く", "Open Terminal"),
    reloadPage: t("ページを再読み込み", "Reload page"),
    reconnecting: t("再接続中…", "Reconnecting…"),
    expired: t(
      "長時間使用されなかったため、プレビューを終了しました。",
      "The preview closed after a long period of inactivity.",
    ),
    ended: t("プレビューを終了しました。", "The preview has ended."),
    reopen: t("開き直す", "Reopen"),
  };
}
