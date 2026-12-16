// Only fixed labels and typed status codes cross the logging boundary. Driver
// errors, request data and responses can all contain credentials or user data.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Failure {
    pub stage: &'static str,
    pub reason: &'static str,
    pub status: Option<u16>,
}

impl Failure {
    pub fn new(stage: &'static str, reason: &'static str) -> Self {
        Self {
            stage,
            reason,
            status: None,
        }
    }

    pub fn log(self, event: &'static str) {
        let Self {
            stage,
            reason,
            status,
        } = self;
        if let Some(status) = status {
            eprintln!("iori-web {event} stage={stage} reason={reason} status={status}");
        } else {
            eprintln!("iori-web {event} stage={stage} reason={reason}");
        }
    }
}

// One incident per independently retried operation. Reconnecting alone does
// not count as recovery if subscription or the initial sync still fails.
#[derive(Default)]
pub struct Incident {
    last: Option<Failure>,
    count: u64,
}

impl Incident {
    pub fn failed(&mut self, failure: Failure) {
        self.count += 1;
        if self.last.replace(failure) != Some(failure) {
            failure.log("push-monitor-failed");
        }
    }

    pub fn recovered(&mut self) {
        if let Some(Failure { stage, reason, .. }) = self.last.take() {
            let count = std::mem::take(&mut self.count);
            eprintln!(
                "iori-web push-monitor-recovered stage={stage} reason={reason} count={count}"
            );
        }
    }
}

// An in-memory table may be poisoned by a panicking task. Never include its
// contents in the diagnostic. Authentication uses a fallible, closed path.
pub fn lock<'a, T>(
    mutex: &'a std::sync::Mutex<T>,
    stage: &'static str,
) -> std::sync::MutexGuard<'a, T> {
    mutex.lock().unwrap_or_else(|error| {
        Failure::new(stage, "lock").log("state-failed");
        error.into_inner()
    })
}

// CLI recovery instructions are authored here in the application. Only
// explicitly marked static text can reach stderr alongside a classification.
#[derive(Debug)]
struct Advice(Failure, &'static str);

impl std::fmt::Display for Advice {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.1)
    }
}

impl std::error::Error for Advice {}

impl Failure {
    pub fn advice(self, hint: &'static str) -> std::io::Error {
        std::io::Error::other(Advice(self, hint))
    }
}

fn io_reason(kind: std::io::ErrorKind) -> &'static str {
    use std::io::ErrorKind;
    match kind {
        ErrorKind::NotFound => "not_found",
        ErrorKind::PermissionDenied => "permission_denied",
        ErrorKind::AddrInUse => "address_in_use",
        ErrorKind::AddrNotAvailable => "address_unavailable",
        ErrorKind::InvalidData => "invalid_data",
        ErrorKind::StorageFull => "storage_full",
        _ => "io_error",
    }
}

pub fn io_stage(stage: &'static str) -> impl Fn(std::io::Error) -> std::io::Error {
    move |error| {
        if error.get_ref().is_some_and(|e| e.is::<Advice>()) {
            error
        } else {
            Failure::new(stage, io_reason(error.kind())).advice("")
        }
    }
}

pub fn report_cli(error: &std::io::Error) {
    if let Some(Advice(failure, hint)) = error.get_ref().and_then(|e| e.downcast_ref::<Advice>()) {
        failure.log("cli-failed");
        if !hint.is_empty() {
            eprintln!("iori-web: {hint}");
        }
    } else {
        Failure::new("cli", io_reason(error.kind())).log("cli-failed");
    }
}

// ClientCore exposes cancellations as these fixed errors. Do not forward
// any error text: transport errors may also contain addresses and keys.
pub fn host_error(stage: &'static str, error: &str) {
    let reason = match error {
        "read cancelled" | "subscription cancelled" | "terminal stream is closed" => return,
        "connection is not available" => "disconnected",
        _ => "host_request",
    };
    Failure::new(stage, reason).log("host-failed");
}
