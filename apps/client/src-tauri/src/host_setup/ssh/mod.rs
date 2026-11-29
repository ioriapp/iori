#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
pub mod askpass;
#[cfg_attr(
    not(any(windows, target_os = "linux", target_os = "macos")),
    expect(
        dead_code,
        reason = "SSH config is compiled and linted on every desktop; session runtime targets Windows, Linux, and macOS"
    )
)]
mod config;
#[cfg_attr(
    not(any(windows, target_os = "linux", target_os = "macos")),
    expect(
        dead_code,
        reason = "SSH output is compiled and linted on every desktop; session runtime targets Windows, Linux, and macOS"
    )
)]
pub(super) mod output;
#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
pub(super) mod platform;
#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
mod session;
#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
pub use session::*;

#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
mod remote;
#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
mod windows;
