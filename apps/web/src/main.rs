mod assets;
mod auth;
mod cli;
mod diagnostics;
mod http;
mod push;
mod socket;
mod storage;
mod transfer;
mod updates;

#[tokio::main]
async fn main() -> std::process::ExitCode {
    match cli::run().await {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(error) => {
            diagnostics::report_cli(&error);
            std::process::ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests;
