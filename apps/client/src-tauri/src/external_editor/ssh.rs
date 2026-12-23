use super::{ExternalEditorOpenRequest as Request, error_json, invalid_path, launch};
use std::{fmt::Write, net::Ipv6Addr};

fn valid_name(value: &str) -> bool {
    !value.is_empty()
        && !value.starts_with('-')
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

pub(super) fn validate(destination: &str) -> Result<(), String> {
    let invalid = || error_json("invalid_ssh_destination", "Invalid SSH destination");
    if destination.contains("://") {
        return Err(invalid());
    }
    let address = match destination.split_once('@') {
        Some((user, _)) if user.contains(':') => {
            return Err(error_json(
                "ssh_password_not_allowed",
                "SSH password not allowed",
            ));
        }
        Some((user, address)) if valid_name(user) => address,
        Some(_) => return Err(invalid()),
        None => destination,
    };
    let port = if let Some(bracketed) = address.strip_prefix('[') {
        let (ip, suffix) = bracketed.split_once(']').ok_or_else(invalid)?;
        ip.parse::<Ipv6Addr>().map_err(|_| invalid())?;
        if suffix.is_empty() {
            return Ok(());
        }
        suffix.strip_prefix(':').ok_or_else(invalid)?
    } else {
        let (host, port) = address
            .split_once(':')
            .map_or((address, None), |(h, p)| (h, Some(p)));
        if !valid_name(host) {
            return Err(invalid());
        }
        let Some(port) = port else { return Ok(()) };
        port
    };
    if !port.bytes().all(|b| b.is_ascii_digit()) || !matches!(port.parse::<u16>(), Ok(1..)) {
        return Err(invalid());
    }
    Ok(())
}

pub(super) fn arguments(kind: &str, request: &Request, dest: &str) -> Result<Vec<String>, String> {
    validate(dest)?;
    let path = &request.path;
    let windows = request.remote_os.as_deref() == Some("Windows") || launch::drive_path(path);
    if !launch::absolute_path(path, windows) || path.chars().any(char::is_control) {
        return Err(invalid_path());
    }
    let zed = kind == "zed";
    let mut uri = if zed {
        format!("ssh://{dest}")
    } else {
        format!("vscode-remote://ssh-remote+{dest}")
    };
    let rest = if windows {
        let drive = path.as_bytes()[0] as char;
        uri.push('/');
        uri.push(if zed {
            drive
        } else {
            drive.to_ascii_lowercase()
        });
        uri.push(':');
        &path[2..]
    } else {
        path.as_str()
    };
    for b in rest.bytes() {
        match b {
            b'\\' if windows => uri.push('/'),
            b'/' | b'-' | b'_' | b'.' | b'~' | b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' => {
                uri.push(b as char)
            }
            _ => write!(&mut uri, "%{b:02X}").unwrap(),
        }
    }
    launch::arguments(kind, request, Some(uri))
}
