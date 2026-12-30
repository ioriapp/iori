use base64::prelude::*;
use notify::{RecursiveMode, Watcher};
use serde_json::{Value, json};
use std::{
    env, fs,
    io::{self, Read, Write},
    path::{Component, Path, PathBuf},
    sync::mpsc,
};
use uuid::Uuid;

fn failure(message: &str) -> io::Error {
    io::Error::other(message)
}

struct ExchangeFiles {
    temporary: PathBuf,
    response: PathBuf,
}
impl Drop for ExchangeFiles {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.temporary);
        let _ = fs::remove_file(&self.response);
    }
}

fn exchange(directory: &Path, envelope: &Value) -> io::Result<Value> {
    let id = Uuid::new_v4();
    let request = directory.join(format!("{id}.request.json"));
    let files = ExchangeFiles {
        temporary: directory.join(format!("{id}.request.json.tmp")),
        response: directory.join(format!("{id}.response.json")),
    };
    let (sender, changes) = mpsc::channel();
    let mut watcher = notify::recommended_watcher(sender)
        .map_err(|_| failure("Could not watch the iori command response."))?;
    // Watch before publishing; also watch the parent to observe session removal.
    for path in [Some(directory), directory.parent()].into_iter().flatten() {
        watcher
            .watch(path, RecursiveMode::NonRecursive)
            .map_err(|_| failure("The iori team CLI session has ended."))?;
    }
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut output = options.open(&files.temporary)?;
    output.write_all(&serde_json::to_vec(envelope)?)?;
    drop(output);
    fs::rename(&files.temporary, &request)?;
    loop {
        match fs::read(&files.response) {
            Ok(bytes) => {
                return serde_json::from_slice(&bytes)
                    .map_err(|_| failure("Could not read the iori command response."));
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                if !request.try_exists()? {
                    // Publication can finish between the first read and the
                    // request check. Read the response after observing removal.
                    let bytes = fs::read(&files.response)
                        .map_err(|_| failure("The iori team CLI session has ended."))?;
                    return serde_json::from_slice(&bytes)
                        .map_err(|_| failure("Could not read the iori command response."));
                }
            }
            Err(_) => return Err(failure("Could not read the iori command response.")),
        }
        // Completion is driven by filesystem events, without a time limit.
        match changes.recv() {
            Ok(Ok(_)) => {}
            _ => return Err(failure("The iori team CLI session has ended.")),
        }
    }
}

const INVALID_ATTACHMENT: &str =
    "--attach requires a regular file inside the working directory, without links.";

#[cfg(unix)]
fn open_attachment(relative: &Path) -> io::Result<fs::File> {
    use std::{
        ffi::CString,
        os::{
            fd::{AsRawFd, FromRawFd},
            unix::ffi::OsStrExt,
        },
    };

    // Resolve one name at a time relative to an already opened directory.
    // Never re-open a checked path or follow '..' across the working directory.
    let mut directories = Vec::<fs::File>::new();
    let mut parts = relative.components().peekable();
    while let Some(part) = parts.next() {
        let name = match part {
            Component::Normal(name) => CString::new(name.as_bytes())?,
            Component::CurDir => continue,
            Component::ParentDir => {
                directories
                    .pop()
                    .ok_or_else(|| failure(INVALID_ATTACHMENT))?;
                continue;
            }
            _ => return Err(failure(INVALID_ATTACHMENT)),
        };
        let parent = directories
            .last()
            .map_or(libc::AT_FDCWD, AsRawFd::as_raw_fd);
        let mut flags =
            libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_NOCTTY;
        if parts.peek().is_some() {
            flags |= libc::O_DIRECTORY;
        }
        // SAFETY: parent is AT_FDCWD or a live descriptor, name is NUL terminated,
        // and O_CREAT is absent. O_NONBLOCK prevents a FIFO from blocking open.
        let fd = unsafe { libc::openat(parent, name.as_ptr(), flags) };
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: openat just returned a fresh descriptor owned by this function.
        let file = unsafe { fs::File::from_raw_fd(fd) };
        if parts.peek().is_none() {
            return Ok(file);
        }
        directories.push(file);
    }
    Err(failure(INVALID_ATTACHMENT))
}

#[cfg(windows)]
fn open_attachment(relative: &Path) -> io::Result<fs::File> {
    use std::os::windows::{
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
    };
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
        FILE_READ_ATTRIBUTES, FILE_SHARE_READ, FILE_TYPE_DISK, GetFileType,
    };

    // Hold each parent without write/delete sharing while opening its child.
    // OPEN_REPARSE_POINT inspects the link or junction itself.
    // Use a verbatim absolute base so Windows does not normalize trailing
    // spaces/dots into a different component or treat a name as a DOS device.
    let mut path = fs::canonicalize(env::current_dir()?)?;
    let mut directories = Vec::new();
    let mut parts = relative.components().peekable();
    while let Some(part) = parts.next() {
        match part {
            Component::Normal(name) if !name.to_string_lossy().contains([':', '/', '\\']) => {
                path.push(name)
            }
            Component::CurDir => continue,
            Component::ParentDir => {
                directories
                    .pop()
                    .ok_or_else(|| failure(INVALID_ATTACHMENT))?;
                path.pop();
                continue;
            }
            _ => return Err(failure(INVALID_ATTACHMENT)),
        }
        let mut options = fs::OpenOptions::new();
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS);
        if parts.peek().is_some() {
            options
                .access_mode(FILE_READ_ATTRIBUTES)
                .share_mode(FILE_SHARE_READ);
        } else {
            options.read(true);
        }
        let file = options.open(&path)?;
        let info = file.metadata()?;
        // SAFETY: file owns the live handle during the type query.
        if info.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
            || unsafe { GetFileType(file.as_raw_handle()) } != FILE_TYPE_DISK
        {
            return Err(failure(INVALID_ATTACHMENT));
        }
        if parts.peek().is_none() {
            return Ok(file);
        }
        if !info.is_dir() {
            return Err(failure(INVALID_ATTACHMENT));
        }
        directories.push(file);
    }
    Err(failure(INVALID_ATTACHMENT))
}

struct Attachment {
    path: PathBuf,
    title: Option<String>,
}

fn take_attachments(argv: &mut Vec<String>) -> io::Result<Vec<Attachment>> {
    let mut attachments = Vec::new();
    if !matches!(
        argv.first().map(String::as_str),
        Some("delegate" | "send" | "ask" | "report")
    ) {
        return Ok(attachments);
    }
    let mut args = std::mem::take(argv).into_iter().peekable();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--attach" => {
                let path = args
                    .next()
                    .filter(|p| !p.is_empty() && !p.starts_with("--"))
                    .ok_or_else(|| failure("Required: --attach PATH."))?;
                let title = if args.next_if(|a| a == "--attach-title").is_some() {
                    Some(
                        args.next()
                            .filter(|t| !t.trim().is_empty() && !t.starts_with("--"))
                            .ok_or_else(|| failure("Required: --attach-title TITLE."))?,
                    )
                } else {
                    None
                };
                attachments.push(Attachment {
                    path: path.into(),
                    title,
                });
            }
            "--attach-title" => {
                return Err(failure("Put --attach-title directly after --attach PATH."));
            }
            "--" => {
                argv.push(arg);
                argv.extend(args);
                break;
            }
            "--body" | "--file" | "--title" | "--role" | "--repo" | "--worktree"
            | "--difficulty" | "--continue" | "--plan" | "--kind" | "--reply-to" => {
                argv.push(arg);
                argv.extend(args.next());
            }
            _ => argv.push(arg),
        }
    }
    Ok(attachments)
}

fn attachment_relative_path(path: &Path) -> io::Result<&Path> {
    if !path.is_absolute() {
        return Ok(path);
    }
    let cwd = env::current_dir()?;
    if let Ok(relative) = path.strip_prefix(&cwd) {
        return Ok(relative);
    }
    let physical = fs::canonicalize(cwd)?;
    if let Ok(relative) = path.strip_prefix(&physical) {
        return Ok(relative);
    }
    // Windows canonicalize returns a verbatim path, but the caller may
    // supply the same physical directory in drive-letter or UNC notation.
    #[cfg(windows)]
    if let Some(verbatim) = physical.to_str().and_then(|s| s.strip_prefix(r"\\?\")) {
        let plain = match verbatim.strip_prefix(r"UNC\") {
            Some(unc) => PathBuf::from(format!(r"\\{unc}")),
            None => PathBuf::from(verbatim),
        };
        if let Ok(relative) = path.strip_prefix(plain) {
            return Ok(relative);
        }
    }
    // Unix getcwd loses the logical spelling. Stop resolving prefixes at
    // cwd so open_attachment still checks every component inside it.
    #[cfg(unix)]
    {
        let mut prefix = PathBuf::new();
        let mut parts = path.components();
        while let Some(part) = parts.next() {
            if part == Component::ParentDir || parts.as_path().as_os_str().is_empty() {
                break;
            }
            prefix.push(part);
            if fs::canonicalize(&prefix).is_ok_and(|dir| dir == physical) {
                return Ok(parts.as_path());
            }
        }
    }
    Err(failure(INVALID_ATTACHMENT))
}

impl Attachment {
    fn open(&self) -> io::Result<(&str, fs::File, u64)> {
        let relative = attachment_relative_path(&self.path)?;
        let name = relative
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(|| failure(INVALID_ATTACHMENT))?;
        let file = open_attachment(relative).map_err(|_| failure(INVALID_ATTACHMENT))?;
        let info = file.metadata()?;
        if !info.is_file() {
            return Err(failure(INVALID_ATTACHMENT));
        }
        Ok((name, file, info.len()))
    }

    fn upload(
        &self,
        directory: &Path,
        credentials: &Value,
        send_id: &str,
        index: usize,
    ) -> io::Result<Value> {
        let (name, mut file, mut remaining) = self.open()?;
        let mut buffer = vec![0; 192 * 1024];
        let mut sequence = 0u64;
        loop {
            let size = remaining.min(buffer.len() as u64) as usize;
            file.read_exact(&mut buffer[..size])?;
            remaining -= size as u64;
            let mut request = credentials.clone();
            request["upload"] = json!({
                "sendId": send_id, "index": index, "sequence": sequence,
                "data": BASE64_STANDARD.encode(&buffer[..size]), "final": remaining == 0,
            });
            if remaining == 0 {
                request["upload"]["name"] = json!(name);
                if let Some(title) = &self.title {
                    request["upload"]["title"] = json!(title);
                }
            }
            let response = exchange(directory, &request)?;
            if response["ok"] != true {
                return Err(failure("Attachment upload failed."));
            }
            if remaining == 0 {
                let transfer_id = response["data"]["transferId"]
                    .as_str()
                    .ok_or_else(|| failure("Attachment upload failed."))?;
                let mut reference = json!({"transferId": transfer_id, "name": name});
                if let Some(title) = &self.title {
                    reference["title"] = json!(title);
                }
                return Ok(reference);
            }
            sequence += 1;
        }
    }
}

fn terminal_output(output: &str) -> String {
    use std::fmt::Write;
    let mut safe = String::with_capacity(output.len());
    for c in output.chars() {
        if c.is_control() && !matches!(c, '\n' | '\t') {
            // Also valid inside JSON strings, preserving C1 characters on decode.
            write!(safe, "\\u{:04x}", c as u32).unwrap();
        } else {
            safe.push(c);
        }
    }
    safe
}

fn run() -> io::Result<i32> {
    let mut argv: Vec<String> = env::args_os()
        .skip(1)
        .map(|argument| {
            argument
                .into_string()
                .map_err(|_| failure("Invalid command argument."))
        })
        .collect::<io::Result<_>>()?;
    let json_output = argv.iter().any(|argument| argument == "--json");
    argv.retain(|argument| argument != "--json");
    let attachments = take_attachments(&mut argv)?;
    if let Some(index) = argv.iter().position(|argument| argument == "--file") {
        let file = argv
            .get(index + 1)
            .filter(|file| !file.is_empty())
            .ok_or_else(|| failure("Use one of --body or --file."))?;
        if argv.iter().any(|argument| argument == "--body") {
            return Err(failure("Use one of --body or --file."));
        }
        let root = fs::canonicalize(env::current_dir()?)?;
        let file = fs::canonicalize(file)?;
        if !file.starts_with(root) {
            return Err(failure(
                "--file は作業フォルダーの中のファイルだけ読めます。他は --body - で渡してください",
            ));
        }
        let body = String::from_utf8_lossy(&fs::read(file)?).into_owned();
        argv.splice(index..index + 2, ["--body".into(), body]);
    }
    if let Some(index) = argv.iter().position(|argument| argument == "--body")
        && argv.get(index + 1).is_some_and(|body| body == "-")
    {
        let mut bytes = Vec::new();
        io::stdin().read_to_end(&mut bytes)?;
        argv[index + 1] = String::from_utf8_lossy(&bytes).into_owned();
    }
    let required = |name| {
        env::var(name)
            .ok()
            .filter(|value| !value.is_empty())
            .ok_or_else(|| failure("iori is available in an iori team CLI only."))
    };
    let directory = required("IORI_COMMAND_DIRECTORY")?;
    let auth = required("IORI_COMMAND_AUTH")?;
    let session = required("IORI_COMMAND_SESSION")?;
    let directory = Path::new(&directory);
    let mut request = json!({ "session": session, "auth": auth });
    if !attachments.is_empty() {
        let send_id = Uuid::new_v4().to_string();
        let mut references = Vec::new();
        for (index, attachment) in attachments.iter().enumerate() {
            match attachment.upload(directory, &request, &send_id, index) {
                Ok(reference) => references.push(reference),
                Err(error) => {
                    // Discard earlier attachments as well as a partial file.
                    request["abortUpload"] = json!(send_id);
                    let _ = exchange(directory, &request);
                    return Err(error);
                }
            }
        }
        request["sendId"] = json!(send_id);
        request["attachments"] = Value::Array(references);
    }
    request["argv"] = json!(argv);
    request["json"] = json!(json_output);
    let result = exchange(directory, &request)?;
    let ok = result["ok"].as_bool().unwrap_or(false);
    let output = if json_output {
        let value = match result.get("data") {
            Some(data) => json!({ "ok": ok, "data": data }),
            None => json!({ "ok": ok, "text": result["text"] }),
        };
        serde_json::to_string(&value)?
    } else {
        result["text"].as_str().unwrap_or("").to_owned()
    };
    writeln!(io::stdout().lock(), "{}", terminal_output(&output))?;
    Ok(if ok { 0 } else { 1 })
}

fn main() {
    match run() {
        Ok(code) => std::process::exit(code),
        Err(error) => {
            // Never print the routing environment or request envelope.
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
}

#[cfg(all(test, unix))]
#[test]
fn attachment_rejects_fifo_without_a_writer() {
    let path = format!("iori-fifo-{}", Uuid::new_v4());
    let name = std::ffi::CString::new(path.as_bytes()).unwrap();
    // SAFETY: name is a NUL-terminated relative path owned by this test.
    assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
    let attachment = Attachment {
        path: path.into(),
        title: None,
    };
    let result = attachment.open();
    fs::remove_file(&attachment.path).unwrap();
    assert_eq!(result.unwrap_err().to_string(), INVALID_ATTACHMENT);
}
