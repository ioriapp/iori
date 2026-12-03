//! Recovers the WebView2 window after an abnormal process exit.
//!
//! A dead renderer or GPU process leaves the window alive but blank or frozen.
//! Microsoft's WebView2 guidance is to reload the web view when those
//! processes exit, so this module decides when to reload, rate limits the
//! retries, and writes one diagnostic line per event.

// Only the tests reach the Windows half on other targets.
#![cfg_attr(
    not(windows),
    expect(dead_code, reason = "the Windows-only ProcessFailed handler")
)]

use std::path::Path;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Reloads allowed inside [`RELOAD_WINDOW`]; beyond that the client only logs.
const RELOAD_LIMIT: usize = 3;
const RELOAD_WINDOW: Duration = Duration::from_secs(60);
/// Maximum size of the diagnostic log; the oldest lines are dropped first.
const LOG_LIMIT: usize = 64 * 1024;

/// The WebView2 process that failed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum FailedKind {
    BrowserProcessExited,
    RenderProcessExited,
    RenderProcessUnresponsive,
    FrameRenderProcessExited,
    UtilityProcessExited,
    SandboxHelperProcessExited,
    GpuProcessExited,
    PpapiPluginProcessExited,
    PpapiBrokerProcessExited,
    UnknownProcessExited,
    /// A kind newer than this client; the raw value is kept for the log.
    Other(i32),
}

impl FailedKind {
    /// Renderer and GPU processes can be restarted by reloading the page.
    fn needs_reload(self) -> bool {
        matches!(
            self,
            Self::RenderProcessExited
                | Self::RenderProcessUnresponsive
                | Self::FrameRenderProcessExited
                | Self::GpuProcessExited
        )
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::BrowserProcessExited => "browser_process_exited",
            Self::RenderProcessExited => "render_process_exited",
            Self::RenderProcessUnresponsive => "render_process_unresponsive",
            Self::FrameRenderProcessExited => "frame_render_process_exited",
            Self::UtilityProcessExited => "utility_process_exited",
            Self::SandboxHelperProcessExited => "sandbox_helper_process_exited",
            Self::GpuProcessExited => "gpu_process_exited",
            Self::PpapiPluginProcessExited => "ppapi_plugin_process_exited",
            Self::PpapiBrokerProcessExited => "ppapi_broker_process_exited",
            Self::UnknownProcessExited => "unknown_process_exited",
            Self::Other(_) => "other",
        }
    }
}

/// Why WebView2 reported the process failure, when it is known.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum FailedReason {
    Unexpected,
    Unresponsive,
    Terminated,
    Crashed,
    LaunchFailed,
    OutOfMemory,
    ProfileDeleted,
    /// A reason newer than this client; the raw value is kept for the log.
    Other(i32),
}

impl FailedReason {
    fn as_str(self) -> &'static str {
        match self {
            Self::Unexpected => "unexpected",
            Self::Unresponsive => "unresponsive",
            Self::Terminated => "terminated",
            Self::Crashed => "crashed",
            Self::LaunchFailed => "launch_failed",
            Self::OutOfMemory => "out_of_memory",
            Self::ProfileDeleted => "profile_deleted",
            Self::Other(_) => "other",
        }
    }
}

/// What the client did after the event.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Action {
    Reload,
    LogOnly,
}

impl Action {
    fn as_str(self) -> &'static str {
        match self {
            Self::Reload => "reload",
            Self::LogOnly => "log-only",
        }
    }
}

/// Rate limits reloads so a crash loop cannot spin forever.
#[derive(Default)]
pub(crate) struct Recovery {
    reloads: Vec<Instant>,
}

impl Recovery {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    /// Records the event at `now` and returns what to do about it.
    pub(crate) fn decide(&mut self, kind: FailedKind, now: Instant) -> Action {
        if !kind.needs_reload() {
            return Action::LogOnly;
        }
        self.reloads
            .retain(|at| now.duration_since(*at) < RELOAD_WINDOW);
        if self.reloads.len() >= RELOAD_LIMIT {
            return Action::LogOnly;
        }
        self.reloads.push(now);
        Action::Reload
    }
}

/// Builds the single diagnostic line.
///
/// It holds the time, the process kind, reason and exit code, and the action
/// only. URLs, paths and page content never reach the log.
pub(crate) fn format_line(
    at: SystemTime,
    kind: FailedKind,
    reason: Option<FailedReason>,
    exit_code: Option<i32>,
    action: Action,
) -> String {
    let exit_code = exit_code.map_or_else(|| "unknown".to_owned(), |code| code.to_string());
    format!(
        "time={} kind={} reason={} exit_code={} action={}\n",
        utc_timestamp(at),
        kind.as_str(),
        reason.map_or("unknown", FailedReason::as_str),
        exit_code,
        action.as_str(),
    )
}

/// Appends one line, dropping the oldest lines when the file grows too large.
/// Failures are ignored so a diagnostic problem never stops the client.
pub(crate) fn append_log(path: &Path, line: &str) {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let existing = std::fs::read_to_string(path).unwrap_or_default();
    let _ = std::fs::write(path, trimmed(&existing, line, LOG_LIMIT));
}

/// Keeps the newest complete lines plus `line` within `limit` bytes.
fn trimmed(existing: &str, line: &str, limit: usize) -> String {
    let mut kept = String::new();
    if line.len() < limit {
        let mut start = existing.len().saturating_sub(limit - line.len());
        while start < existing.len() && !existing.is_char_boundary(start) {
            start += 1;
        }
        // Drop the partial line the budget cut through.
        let start = if start == 0 {
            0
        } else {
            existing[start..]
                .find('\n')
                .map_or(existing.len(), |at| start + at + 1)
        };
        kept.push_str(&existing[start..]);
    }
    kept.push_str(line);
    kept
}

/// Formats `at` as `YYYY-MM-DDTHH:MM:SSZ`.
fn utc_timestamp(at: SystemTime) -> String {
    let seconds = at
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs());
    let days = (seconds / 86_400) as i64;
    let time = seconds % 86_400;
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        time / 3_600,
        time % 3_600 / 60,
        time % 60,
    )
}

/// Converts days since the Unix epoch to a civil date (Howard Hinnant's
/// `civil_from_days` algorithm).
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let day_of_era = shifted.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = if month_prime < 10 {
        month_prime + 3
    } else {
        month_prime - 9
    };
    (if month <= 2 { year + 1 } else { year }, month, day)
}

/// Registers the `ProcessFailed` handler on the window's WebView2.
#[cfg(windows)]
pub(crate) fn install(app: &tauri::AppHandle, window: &tauri::WebviewWindow) -> tauri::Result<()> {
    use tauri::Manager;

    let log = app
        .path()
        .app_local_data_dir()
        .ok()
        .map(|dir| dir.join("webview2-process-failed.log"));
    window.with_webview(move |webview| {
        use webview2_com::ProcessFailedEventHandler;

        let mut recovery = Recovery::new();
        let result = unsafe { webview.controller().CoreWebView2() }.and_then(|view| {
            let handler = ProcessFailedEventHandler::create(Box::new(move |sender, args| {
                let (kind, reason, exit_code) = describe(args.as_ref());
                let action = recovery.decide(kind, Instant::now());
                if action == Action::Reload
                    && let Some(sender) = sender
                    && let Err(error) = unsafe { sender.Reload() }
                {
                    eprintln!("failed to reload WebView2 after process failure: {error}");
                }
                let line = format_line(SystemTime::now(), kind, reason, exit_code, action);
                eprintln!("WebView2 process failed: {}", line.trim_end());
                if let Some(path) = &log {
                    append_log(path, &line);
                }
                Ok(())
            }));
            let mut token = 0;
            unsafe { view.add_ProcessFailed(&handler, &mut token) }
        });
        if let Err(error) = result {
            eprintln!("failed to watch WebView2 process failures: {error}");
        }
    })
}

/// Reads the failure details WebView2 provides.
#[cfg(windows)]
fn describe(
    args: Option<
        &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2ProcessFailedEventArgs,
    >,
) -> (FailedKind, Option<FailedReason>, Option<i32>) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_REASON,
        ICoreWebView2ProcessFailedEventArgs2,
    };
    use windows::core::Interface;

    let Some(args) = args else {
        return (FailedKind::Other(-1), None, None);
    };
    let mut raw_kind = COREWEBVIEW2_PROCESS_FAILED_KIND(0);
    let kind = unsafe { args.ProcessFailedKind(&mut raw_kind) }
        .map_or(FailedKind::Other(-1), |()| failed_kind(raw_kind.0));
    let Ok(details) = args.cast::<ICoreWebView2ProcessFailedEventArgs2>() else {
        return (kind, None, None);
    };
    let mut raw_reason = COREWEBVIEW2_PROCESS_FAILED_REASON(0);
    let reason = unsafe { details.Reason(&mut raw_reason) }
        .ok()
        .map(|()| failed_reason(raw_reason.0));
    let mut exit_code = 0;
    let exit_code = unsafe { details.ExitCode(&mut exit_code) }
        .ok()
        .map(|()| exit_code);
    (kind, reason, exit_code)
}

#[cfg(windows)]
fn failed_kind(raw: i32) -> FailedKind {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;

    let kind = COREWEBVIEW2_PROCESS_FAILED_KIND(raw);
    if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
        FailedKind::BrowserProcessExited
    } else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
        FailedKind::RenderProcessExited
    } else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE {
        FailedKind::RenderProcessUnresponsive
    } else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_FRAME_RENDER_PROCESS_EXITED {
        FailedKind::FrameRenderProcessExited
    } else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_UTILITY_PROCESS_EXITED {
        FailedKind::UtilityProcessExited
    } else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_SANDBOX_HELPER_PROCESS_EXITED {
        FailedKind::SandboxHelperProcessExited
    } else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_GPU_PROCESS_EXITED {
        FailedKind::GpuProcessExited
    } else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_PPAPI_PLUGIN_PROCESS_EXITED {
        FailedKind::PpapiPluginProcessExited
    } else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_PPAPI_BROKER_PROCESS_EXITED {
        FailedKind::PpapiBrokerProcessExited
    } else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_UNKNOWN_PROCESS_EXITED {
        FailedKind::UnknownProcessExited
    } else {
        FailedKind::Other(raw)
    }
}

#[cfg(windows)]
fn failed_reason(raw: i32) -> FailedReason {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;

    let reason = COREWEBVIEW2_PROCESS_FAILED_REASON(raw);
    if reason == COREWEBVIEW2_PROCESS_FAILED_REASON_UNEXPECTED {
        FailedReason::Unexpected
    } else if reason == COREWEBVIEW2_PROCESS_FAILED_REASON_UNRESPONSIVE {
        FailedReason::Unresponsive
    } else if reason == COREWEBVIEW2_PROCESS_FAILED_REASON_TERMINATED {
        FailedReason::Terminated
    } else if reason == COREWEBVIEW2_PROCESS_FAILED_REASON_CRASHED {
        FailedReason::Crashed
    } else if reason == COREWEBVIEW2_PROCESS_FAILED_REASON_LAUNCH_FAILED {
        FailedReason::LaunchFailed
    } else if reason == COREWEBVIEW2_PROCESS_FAILED_REASON_OUT_OF_MEMORY {
        FailedReason::OutOfMemory
    } else if reason == COREWEBVIEW2_PROCESS_FAILED_REASON_PROFILE_DELETED {
        FailedReason::ProfileDeleted
    } else {
        FailedReason::Other(raw)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RECOVERABLE: [FailedKind; 4] = [
        FailedKind::RenderProcessExited,
        FailedKind::RenderProcessUnresponsive,
        FailedKind::FrameRenderProcessExited,
        FailedKind::GpuProcessExited,
    ];

    #[test]
    fn reloads_recoverable_kinds_up_to_the_limit() {
        for kind in RECOVERABLE {
            let mut recovery = Recovery::new();
            let base = Instant::now();
            for step in 0..RELOAD_LIMIT {
                let now = base + Duration::from_secs(step as u64);
                assert_eq!(recovery.decide(kind, now), Action::Reload, "{kind:?}");
            }
            let now = base + Duration::from_secs(RELOAD_LIMIT as u64);
            assert_eq!(recovery.decide(kind, now), Action::LogOnly, "{kind:?}");
        }
    }

    #[test]
    fn reloads_again_after_the_window_passes() {
        let mut recovery = Recovery::new();
        let base = Instant::now();
        for step in 0..RELOAD_LIMIT {
            let now = base + Duration::from_secs(step as u64);
            assert_eq!(
                recovery.decide(FailedKind::RenderProcessExited, now),
                Action::Reload
            );
        }
        assert_eq!(
            recovery.decide(
                FailedKind::RenderProcessExited,
                base + Duration::from_secs(59)
            ),
            Action::LogOnly
        );
        assert_eq!(
            recovery.decide(
                FailedKind::RenderProcessExited,
                base + Duration::from_secs(61)
            ),
            Action::Reload
        );
    }

    #[test]
    fn browser_exit_and_unknown_kinds_only_log() {
        let mut recovery = Recovery::new();
        let now = Instant::now();
        assert_eq!(
            recovery.decide(FailedKind::BrowserProcessExited, now),
            Action::LogOnly
        );
        assert_eq!(recovery.decide(FailedKind::Other(42), now), Action::LogOnly);
        assert_eq!(
            recovery.decide(FailedKind::UtilityProcessExited, now),
            Action::LogOnly
        );
    }

    #[test]
    fn log_line_holds_only_the_diagnostic_fields() {
        let at = UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        let line = format_line(
            at,
            FailedKind::RenderProcessExited,
            Some(FailedReason::Crashed),
            Some(1),
            Action::Reload,
        );
        assert_eq!(
            line,
            "time=2023-11-14T22:13:20Z kind=render_process_exited reason=crashed exit_code=1 action=reload\n"
        );
    }

    #[test]
    fn log_line_omits_missing_details() {
        let line = format_line(
            UNIX_EPOCH,
            FailedKind::Other(42),
            None,
            None,
            Action::LogOnly,
        );
        assert_eq!(
            line,
            "time=1970-01-01T00:00:00Z kind=other reason=unknown exit_code=unknown action=log-only\n"
        );
    }

    #[test]
    fn log_keeps_the_newest_complete_lines() {
        let existing: String = (0..10).map(|line| format!("old-{line:02}\n")).collect();
        let kept = trimmed(&existing, "new\n", 30);
        assert_eq!(kept, "old-07\nold-08\nold-09\nnew\n");
    }

    #[test]
    fn log_appends_when_it_fits() {
        assert_eq!(trimmed("a\n", "b\n", 10), "a\nb\n");
    }
}
