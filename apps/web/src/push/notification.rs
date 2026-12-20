// Keep in sync with packages/protocol/src/{cli,push-notifications}.ts and
// apps/client/src/notifications.ts (team candidate notifications).
use super::{Language, Settings};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::LazyLock;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Target {
    pub host_key: String,
    pub terminal_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub team_id: Option<String>,
}

#[derive(Serialize)]
pub(super) struct Notification {
    v: u8,
    pub id: String,
    kind: &'static str,
    title: String,
    body: String,
    pub target: Target,
    #[serde(skip)]
    pub stamp: Stamp,
}

// Persist identifiers only. CLI text, paths and approval summaries are transient.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq)]
pub(super) enum Stamp {
    Waiting(Option<i64>),
    Done(i64, bool),
    Repeated(i64),
    Candidate,
}

impl Language {
    fn text(self, en: &'static str, ja: &'static str) -> &'static str {
        match self {
            Self::En => en,
            Self::Ja => ja,
        }
    }
}

// Unicode previews based on Orca notification-options.ts, Copyright (c) 2026
// Lovecast Inc. MIT license: ../../../host/src/cli/ORCA-LICENSE.txt.
fn preview(text: &str, limit: usize) -> String {
    static SECRETS: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r#"(?i)((?:token|password|secret|api[_-]?key|authorization)(?:\s*[=:]\s*|\s+)(?:Bearer\s+)?|Bearer\s+)(?:"[^"]*"|'[^']*'|\S+)"#
    ).unwrap()
    });
    let text: String = text.chars()
        .filter(|c| !matches!(c,'\u{61c}'|'\u{200e}'|'\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
        .map(|c| if c.is_control() || c=='\u{feff}' {' '} else {c}).collect();
    let clean = SECRETS.replace_all(&text, "$1[redacted]");
    let text: String = clean.chars().take(4096).collect();
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut chars = collapsed.chars();
    let mut result: String = chars.by_ref().take(limit).collect();
    if chars.next().is_some() {
        result.pop();
        result.push('…');
    }
    result
}

fn basename(path: &str) -> &str {
    let name = path
        .trim_end_matches(['/', '\\'])
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("");
    if name.is_empty() { path } else { name }
}

fn context(terminal: &Value, folders: &[Value]) -> Option<String> {
    let path = terminal["worktreePath"]
        .as_str()
        .or_else(|| terminal["cwd"].as_str())?;
    let git = folders
        .iter()
        .find(|f| {
            f["path"] == path
                || f["worktrees"]
                    .as_array()
                    .is_some_and(|trees| trees.iter().any(|tree| tree["path"] == path))
        })
        .filter(|f| f["kind"] == "git")
        .and_then(|f| f["workspacePath"].as_str());
    let name = [git.map(basename), Some(basename(path))]
        .into_iter()
        .flatten()
        .filter(|v| !v.is_empty())
        .collect::<Vec<_>>()
        .join(" / ");
    Some(preview(&name, 80))
}

impl Stamp {
    pub fn needs_input(self) -> bool {
        matches!(self, Self::Waiting(_) | Self::Candidate)
    }

    pub fn enabled(self, settings: Settings) -> bool {
        match self {
            Self::Waiting(_) | Self::Candidate => settings.waiting,
            Self::Done(..) => settings.done,
            Self::Repeated(_) => settings.repeated_output,
        }
    }

    // A child keeps "notified" after assignment, even though the user no
    // longer needs to supply a candidate. Keep that history for deduplication.
    pub fn pending(self, item: &Value) -> bool {
        self != Self::Candidate || (item["state"] == "waiting" && item["waiting"] == "candidates")
    }

    pub fn terminal(terminal: &Value) -> Option<Self> {
        terminal["cli"]["name"].as_str()?;
        let status = &terminal["cliStatus"];
        let since = status["since"].as_i64()?;
        match status["state"].as_str()? {
            "waiting" => Some(Self::Waiting(status["waitingSince"].as_i64())),
            "done" => Some(Self::Done(since, status["outcome"] == "failure")),
            "active" => Some(Self::Repeated(status["repeatingSince"].as_i64()?)),
            _ => None,
        }
    }

    pub fn notification(
        self,
        host: &str,
        item: &Value,
        folders: &[Value],
        settings: Settings,
    ) -> Option<Notification> {
        if !self.enabled(settings) || !self.pending(item) {
            return None;
        }
        let lang = settings.language;
        let status = &item["cliStatus"];
        let attention = &status["attention"];
        let terminal = item["id"].as_str()?;
        let mut target = Target {
            host_key: host.to_owned(),
            terminal_id: terminal.to_owned(),
            team_id: None,
        };
        let (kind, tag, label, text) = match self {
            Self::Waiting(_) => (
                "waiting",
                "terminal",
                if attention["kind"] == "question" {
                    lang.text("Needs input", "入力待ち")
                } else {
                    lang.text("Waiting for approval", "承認待ち")
                },
                attention["summary"].as_str(),
            ),
            Self::Done(_, failed) => (
                "done",
                "terminal",
                if failed {
                    lang.text("Failed", "失敗")
                } else {
                    lang.text("Done", "完了")
                },
                status["response"].as_str(),
            ),
            Self::Repeated(_) => (
                "repeatedOutput",
                "repeated",
                lang.text("Repeated output", "出力の繰り返し"),
                Some(lang.text(
                    "The CLI is repeating the same output.",
                    "CLIが同じ内容を繰り返し出力しています。",
                )),
            ),
            Self::Candidate => {
                target.team_id = Some(item["teamId"].as_str()?.to_owned());
                (
                    "teamCandidates",
                    "team",
                    lang.text("No available candidate", "使える候補がありません"),
                    Some(lang.text(
                        "Set candidates in the team editor.",
                        "Teamの編集で候補を設定してください。",
                    )),
                )
            }
        };
        let title = if self == Self::Candidate {
            let title = item["title"].as_str()?;
            let role = item["role"]
                .as_str()
                .map(|s| format!("{s} · "))
                .unwrap_or_default();
            preview(&format!("{role}{title} - {label}"), 180)
        } else {
            let context = context(item, folders)?;
            let cli = preview(item["cli"]["name"].as_str()?, 40);
            format!("{context} - {cli} {label}")
        };
        let body = preview(
            text.filter(|s| !s.is_empty())
                .or_else(|| item["title"].as_str())
                .unwrap_or(""),
            180,
        );
        let destination = target.team_id.as_deref().unwrap_or(terminal);
        Some(Notification {
            v: 1,
            id: format!("{tag}:{host}:{destination}"),
            kind,
            title,
            body,
            target,
            stamp: self,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn terminal_previews_match_the_protocol_and_group_only_wait_and_completion() {
        let terminal = json!({
            "id":"t", "cwd":"/private/fallback/", "worktreePath":"C:\\git\\feature\\",
            "title":"Fallback", "cli":{"name":"Codex"},
        });
        let folder = json!({"kind":"git","workspacePath":"/private/repo/",
            "worktrees":[{"path":"C:\\git\\feature\\"}]});
        let notice = |mut status: Value, language: Language| {
            status["since"] = json!(1);
            let mut item = terminal.clone();
            item["cliStatus"] = status;
            Stamp::terminal(&item)
                .unwrap()
                .notification(
                    "host",
                    &item,
                    std::slice::from_ref(&folder),
                    Settings {
                        language,
                        repeated_output: true,
                        ..Default::default()
                    },
                )
                .unwrap()
        };
        let waiting = notice(
            json!({"state":"waiting","attention":{
                "kind":"approval","summary":"\u{202e}Run \u{0007}\n token='hidden value' Authorization: Bearer private  "
            }}),
            Language::Ja,
        );
        assert_eq!(waiting.title, "repo / feature - Codex 承認待ち");
        assert_eq!(
            waiting.body,
            "Run token=[redacted] Authorization: Bearer [redacted]"
        );
        let question = notice(
            json!({"state":"waiting","attention":{"kind":"question"}}),
            Language::En,
        );
        assert_eq!(question.title, "repo / feature - Codex Needs input");
        assert_eq!(question.body, "Fallback");
        let done = notice(
            json!({"state":"done","response":"🙂".repeat(181)}),
            Language::Ja,
        );
        assert_eq!(done.id, waiting.id);
        assert_eq!(done.body, format!("{}…", "🙂".repeat(179)));
        assert_eq!(done.title, "repo / feature - Codex 完了");
        let failed = notice(
            json!({"state":"done","outcome":"failure","response":"api-key=x"}),
            Language::En,
        );
        assert_eq!(failed.title, "repo / feature - Codex Failed");
        assert_eq!(failed.body, "api-key=[redacted]");
        let repeated = notice(json!({"state":"active","repeatingSince":1}), Language::Ja);
        assert_ne!(repeated.id, waiting.id);
        assert_eq!(repeated.title, "repo / feature - Codex 出力の繰り返し");
        assert_eq!(repeated.body, "CLIが同じ内容を繰り返し出力しています。");
        let mut item = terminal;
        item["worktreePath"] = Value::Null;
        item["cli"]["name"] = json!("a".repeat(41));
        item["cwd"] = json!(format!("/private/{}", "b".repeat(81)));
        let long = Stamp::Done(4, false)
            .notification("host", &item, &[], Settings::default())
            .unwrap();
        assert_eq!(
            long.title,
            format!("{}… - {}… Done", "b".repeat(79), "a".repeat(39))
        );
    }
}
