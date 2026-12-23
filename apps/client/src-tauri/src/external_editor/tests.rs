use super::{
    ExternalEditorMode, ExternalEditorOpenRequest as Request, ExternalEditorTargetKind as Target,
    launch, ssh,
};

fn file(path: &str) -> Request {
    Request {
        editor_id: "vscode".into(),
        host_key: "host".into(),
        mode: ExternalEditorMode::Local,
        path: path.into(),
        target_kind: Target::File,
        line: Some(3),
        column: Some(1),
        remote_os: None,
    }
}

fn code(error: String) -> String {
    serde_json::from_str::<serde_json::Value>(&error).unwrap()["code"]
        .as_str()
        .unwrap()
        .into()
}

#[test]
fn local_targets_require_existing_absolute_paths_of_the_right_type() {
    for path in [
        "",
        ".",
        "relative",
        "//host/share",
        r"\\server\share",
        r"\\?\C:\tmp",
        r"\\.\COM1",
        "C:src",
        "/file\0",
        "C:/src\0",
    ] {
        assert!(!launch::absolute_path(path, false));
        assert!(!launch::absolute_path(path, true));
    }
    assert!(launch::absolute_path("C:/src", true));
    assert!(launch::absolute_path(r"c:\src", true));
    assert!(!launch::absolute_path("/src", true));
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut r = file(root.to_str().unwrap());
    assert_eq!(
        code(launch::local_arguments("vscode", &r).unwrap_err()),
        "invalid_path"
    );
    r.target_kind = Target::Folder;
    assert_eq!(
        launch::local_arguments("vscode", &r).unwrap(),
        [r.path.clone()]
    );
    r.path = root.join("Cargo.toml").to_str().unwrap().into();
    assert_eq!(
        code(launch::local_arguments("vscode", &r).unwrap_err()),
        "invalid_path"
    );
    r.target_kind = Target::File;
    assert!(launch::local_arguments("vscode", &r).is_ok());
    r.path = root.join("deleted-editor-target").to_str().unwrap().into();
    assert_eq!(
        code(launch::local_arguments("vscode", &r).unwrap_err()),
        "target_not_found"
    );
}

#[test]
fn local_position_syntax_and_colon_collisions() {
    let mut r = file("/日本 語/#?%.rs");
    let args = |kind, r: &Request| launch::arguments(kind, r, None).unwrap();
    for kind in ["vscode", "vscode-insiders", "vscodium", "cursor"] {
        assert_eq!(args(kind, &r), ["--goto", "/日本 語/#?%.rs:3:1"]);
    }
    for kind in ["zed", "sublime"] {
        assert_eq!(args(kind, &r), ["/日本 語/#?%.rs:3:1"]);
    }
    assert_eq!(
        args("intellij-idea", &r),
        ["--line", "3", "--column", "0", "/日本 語/#?%.rs"]
    );
    r.column = None;
    assert_eq!(args("rider", &r), ["--line", "3", "/日本 語/#?%.rs"]);
    assert_eq!(args("zed", &r), ["/日本 語/#?%.rs:3"]);
    r.path = "/name:43".into();
    assert_eq!(args("sublime", &r), ["/name:43"]);
    #[cfg(unix)]
    assert_eq!(args("vscode", &r), ["/name:43"]);
    r.path = "/a.code-workspace".into();
    r.line = None;
    assert_eq!(args("vscode", &r), ["--goto", "/a.code-workspace:1:1"]);
    assert_eq!(args("zed", &r), ["/a.code-workspace"]);
    r.target_kind = Target::Folder;
    assert_eq!(args("cursor", &r), ["/a.code-workspace"]);
}

#[test]
fn ssh_destination_accepts_only_names_bracketed_ipv6_and_valid_ports() {
    for dest in [
        "dev-host",
        "user@host",
        "host:1",
        "a_b@host.name:65535",
        "[::1]",
        "user@[2001:db8::1]:22",
    ] {
        assert!(ssh::validate(dest).is_ok(), "{dest}");
    }
    for dest in [
        "",
        " host",
        "ho\nst",
        "ssh://user@host",
        "a+b",
        "a/b",
        "a\\b",
        "-host",
        "-user@host",
        "user@-host",
        "@host",
        "user@",
        "a@b@c",
        "$(id)",
        "a;b",
        "host|cmd",
        "host:0",
        "host:+22",
        "host:65536",
        "host:",
        "::1",
        "[name]",
        "[::1]extra",
    ] {
        assert_eq!(
            code(ssh::validate(dest).unwrap_err()),
            "invalid_ssh_destination",
            "{dest}"
        );
    }
    let err = ssh::validate("user:secret@host").unwrap_err();
    assert!(!err.contains("secret"));
    assert_eq!(code(err), "ssh_password_not_allowed");
}

#[test]
fn ssh_paths_encode_components_and_preserve_drive_and_position_syntax() {
    let mut r = file("/日 #?%:x.rs");
    r.mode = ExternalEditorMode::Ssh;
    let args = |kind, r: &Request| ssh::arguments(kind, r, "dev@host:22").unwrap();
    for kind in ["vscode", "vscode-insiders", "vscodium", "cursor"] {
        assert_eq!(
            args(kind, &r),
            [
                "--goto",
                "--file-uri",
                "vscode-remote://ssh-remote+dev@host:22/%E6%97%A5%20%23%3F%25%3Ax.rs:3:1"
            ]
        );
    }
    assert_eq!(
        args("zed", &r),
        ["ssh://dev@host:22/%E6%97%A5%20%23%3F%25%3Ax.rs:3:1"]
    );
    r.path = "/a:123".into();
    assert_eq!(
        args("cursor", &r),
        [
            "--file-uri",
            "vscode-remote://ssh-remote+dev@host:22/a%3A123"
        ]
    );
    r.path = r"C:\src\a".into();
    r.remote_os = Some("Windows".into());
    r.column = None;
    assert_eq!(
        args("vscode", &r),
        [
            "--goto",
            "--file-uri",
            "vscode-remote://ssh-remote+dev@host:22/c:/src/a:3"
        ]
    );
    assert_eq!(args("zed", &r), ["ssh://dev@host:22/C:/src/a:3"]);
    r.line = None;
    r.path = "C:/a.code-workspace".into();
    assert_eq!(
        args("vscode", &r),
        [
            "--goto",
            "--file-uri",
            "vscode-remote://ssh-remote+dev@host:22/c:/a.code-workspace:1:1"
        ]
    );
    r.target_kind = Target::Folder;
    assert_eq!(
        args("vscode", &r),
        [
            "--folder-uri",
            "vscode-remote://ssh-remote+dev@host:22/c:/a.code-workspace"
        ]
    );
    assert_eq!(args("zed", &r), ["ssh://dev@host:22/C:/a.code-workspace"]);
    for path in ["//host/a", "a", "/a\0", "/a\n", r"\\server\share"] {
        assert_eq!(
            code(ssh::arguments("zed", &file(path), "host").unwrap_err()),
            "invalid_path"
        );
    }
}
