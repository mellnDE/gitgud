use std::collections::HashMap;
use std::fs;
use std::path::Path;

use chrono::{Duration, NaiveDate};
use tempfile::TempDir;

use crate::git::operations;
use crate::git::parsers::{
    build_single_hunk_patch, compute_activity, detect_language, parse_blame_porcelain,
    parse_commit_log, parse_credential_fill_username, parse_ls_remote_default_branch,
    parse_remote_endpoint, parse_scoped_config, parse_ssh_auth_banner, parse_status_porcelain_v2_z,
    parse_unified_diff, remote_url_to_web_url, suggest_https_fetch_url,
};
use crate::git::runner::{parse_shell_args, GitRunner};
use crate::models::{ActivityCommitBrief, AppSettings, RefBadge, TrackedRepo};

#[tokio::test]
async fn clone_preserves_separate_fetch_and_push_urls() {
    let dir = TempDir::new().unwrap();
    let runner = GitRunner::with_options("git".into(), None, false, String::new());
    let source = dir.path().join("source.git");
    let source_url = source.to_str().unwrap();
    runner
        .run(dir.path(), None, &["init", "--bare", source_url], None)
        .await
        .unwrap();

    let destination = dir.path().join("my projects").join("imported");
    let push = "ssh://git@forge.example:2222/team/project.git";
    operations::clone_repo(&runner, source_url, &destination, Some(push))
        .await
        .unwrap();

    let fetch_url = runner
        .run(&destination, None, &["remote", "get-url", "origin"], None)
        .await
        .unwrap();
    let push_url = runner
        .run(
            &destination,
            None,
            &["remote", "get-url", "--push", "origin"],
            None,
        )
        .await
        .unwrap();
    assert_eq!(fetch_url.stdout.trim(), source_url);
    assert_eq!(push_url.stdout.trim(), push);
}

#[test]
fn test_parse_status_v2_full() {
    let raw = concat!(
        "# branch.oid 0123456789abcdef0123456789abcdef01234567\0",
        "# branch.head main\0",
        "# branch.upstream origin/main\0",
        "# branch.ab +3 -2\0",
        "1 MM N... 100644 100644 100644 aaa bbb src/app.rs\0",
        "2 R. N... 100644 100644 100644 aaa bbb R100 new_name.rs\0old_name.rs\0",
        "u UU N... 100644 100644 100644 100644 aaa bbb ccc conflict.txt\0",
        "? untracked file.txt\0"
    );

    let st = parse_status_porcelain_v2_z(raw);
    assert_eq!(st.branch, "main");
    assert!(!st.is_detached);
    assert_eq!(st.upstream.as_deref(), Some("origin/main"));
    assert_eq!(st.ahead, 3);
    assert_eq!(st.behind, 2);
    assert_eq!(st.staged.len(), 2);
    assert_eq!(st.staged[1].path, "new_name.rs");
    assert_eq!(st.staged[1].orig_path.as_deref(), Some("old_name.rs"));
    assert_eq!(st.unstaged.len(), 2);
    assert!(st.unstaged[1].is_untracked);
    assert_eq!(st.unstaged[1].path, "untracked file.txt");
    assert_eq!(st.conflicts.len(), 1);
    assert_eq!(st.conflicts[0].path, "conflict.txt");
}

#[test]
fn test_parse_status_unborn_head() {
    let raw = "# branch.oid (initial)\0# branch.head main\0? README.md\0";
    let st = parse_status_porcelain_v2_z(raw);
    assert!(st.head_oid.is_none());
    assert_eq!(st.branch, "main");
    assert_eq!(st.unstaged.len(), 1);
}

#[test]
fn test_parse_unified_diff_and_single_hunk_patch() {
    let raw = "\
diff --git a/hello.txt b/hello.txt
index 1111111..2222222 100644
--- a/hello.txt
+++ b/hello.txt
@@ -1,3 +1,3 @@
 line 1
-line 2
+line two
 line 3
@@ -10,2 +10,3 @@
 tail 1
+tail 2
 tail 3
";
    let diff = parse_unified_diff(raw, "hello.txt");
    assert!(!diff.is_binary);
    assert_eq!(diff.hunks.len(), 2);
    assert_eq!(diff.hunks[0].lines.len(), 4);
    assert_eq!(diff.hunks[0].lines[1].old_line_no, Some(2));
    assert_eq!(diff.hunks[0].lines[2].new_line_no, Some(2));

    let patch = build_single_hunk_patch(&diff, 1).expect("hunk 1 patch");
    assert!(patch.contains("@@ -10,2 +10,3 @@"));
    assert!(!patch.contains("-line 2"));
    assert!(patch.contains("+tail 2"));
}

#[test]
fn test_parse_commit_log_and_refs() {
    let mut refs = HashMap::new();
    refs.insert(
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".to_string(),
        vec![RefBadge {
            name: "main".to_string(),
            kind: "local".to_string(),
        }],
    );
    let raw = "\x1eaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\x1fbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\x1fAlice\x1falice@example.com\x1f1700000000\x1ffeat: initial commit\n";
    let commits = parse_commit_log(raw, &refs);
    assert_eq!(commits.len(), 1);
    assert_eq!(commits[0].short_sha, "aaaaaaa");
    assert_eq!(commits[0].parents.len(), 1);
    assert_eq!(commits[0].refs.len(), 1);
    assert_eq!(commits[0].refs[0].name, "main");
}

#[test]
fn test_parse_blame_porcelain_caches_author() {
    let sha = "1234567890abcdef1234567890abcdef12345678";
    let raw = format!(
        "{sha} 1 1 2\nauthor Jane Dev\nauthor-time 1700000100\n\tfn main() {{\n{sha} 2 2\n\t    println!(\"hi\");\n"
    );
    let lines = parse_blame_porcelain(&raw);
    assert_eq!(lines.len(), 2);
    assert_eq!(lines[0].author, "Jane Dev");
    assert_eq!(lines[1].author, "Jane Dev");
    assert_eq!(lines[1].line_number, 2);
}

#[test]
fn test_remote_url_to_web_url() {
    assert_eq!(
        remote_url_to_web_url("git@github.com:mellnDE/gitgud.git").as_deref(),
        Some("https://github.com/mellnDE/gitgud")
    );
    assert_eq!(
        remote_url_to_web_url("ssh://git@gitlab.com/org/repo.git").as_deref(),
        Some("https://gitlab.com/org/repo")
    );
    assert_eq!(
        remote_url_to_web_url("https://gitea.example.com/team/app.git").as_deref(),
        Some("https://gitea.example.com/team/app")
    );
    assert_eq!(remote_url_to_web_url("/local/bare.git"), None);
}

#[test]
fn test_parse_shell_args() {
    assert_eq!(
        parse_shell_args("git commit -m \"hello world\"").unwrap(),
        vec!["commit", "-m", "hello world"]
    );
    assert_eq!(
        parse_shell_args("status -sb").unwrap(),
        vec!["status", "-sb"]
    );
    assert!(parse_shell_args("commit -m \"unclosed").is_err());
}

#[test]
fn test_detect_language_and_activity_streaks() {
    assert_eq!(detect_language("src/main.rs").map(|x| x.0), Some("Rust"));
    assert_eq!(detect_language("Cargo.lock"), None);

    let today = NaiveDate::from_ymd_opt(2026, 12, 27).unwrap();
    let ts = |days_ago: i64| {
        (today - Duration::days(days_ago))
            .and_hms_opt(12, 0, 0)
            .unwrap()
            .and_utc()
            .timestamp()
    };

    let commits = vec![
        ActivityCommitBrief {
            sha: "1".into(),
            short_sha: "1".into(),
            repo_id: "r1".into(),
            repo_name: "gitgud".into(),
            author: "A".into(),
            subject: "c1".into(),
            timestamp: ts(0),
            branch: None,
        },
        ActivityCommitBrief {
            sha: "2".into(),
            short_sha: "2".into(),
            repo_id: "r1".into(),
            repo_name: "gitgud".into(),
            author: "A".into(),
            subject: "c2".into(),
            timestamp: ts(1),
            branch: None,
        },
        ActivityCommitBrief {
            sha: "3".into(),
            short_sha: "3".into(),
            repo_id: "r1".into(),
            repo_name: "gitgud".into(),
            author: "A".into(),
            subject: "c3".into(),
            timestamp: ts(2),
            branch: None,
        },
    ];
    let act = compute_activity(commits, today);
    assert_eq!(act.total_commits, 3);
    assert_eq!(act.current_streak, 3);
    assert_eq!(act.longest_streak, 3);
    assert_eq!(act.heatmap.len(), 365);
    assert_eq!(act.daily.len(), 30);
    assert_eq!(act.weekly.len(), 16);
    assert_eq!(act.monthly.len(), 12);
}

async fn setup_repo_with_identity(runner: &GitRunner, dir: &Path) {
    runner
        .run(dir, None, &["init", "-b", "main"], None)
        .await
        .unwrap();
    runner
        .run(dir, None, &["config", "user.name", "Test Dev"], None)
        .await
        .unwrap();
    runner
        .run(
            dir,
            None,
            &["config", "user.email", "test@example.com"],
            None,
        )
        .await
        .unwrap();
}

#[tokio::test]
async fn test_end_to_end_git_workflow_and_conflicts() {
    let tmp = TempDir::new().unwrap();
    let bare_path = tmp.path().join("origin.git");
    let work_path = tmp.path().join("work");
    let other_path = tmp.path().join("other");
    fs::create_dir_all(&bare_path).unwrap();
    fs::create_dir_all(&work_path).unwrap();

    let runner = GitRunner::with_options("git".to_string(), None, true, String::new());
    runner
        .run(&bare_path, None, &["init", "--bare", "-b", "main"], None)
        .await
        .unwrap();

    setup_repo_with_identity(&runner, &work_path).await;
    let bare_str = bare_path.to_string_lossy().to_string();
    runner
        .run(
            &work_path,
            None,
            &["remote", "add", "origin", &bare_str],
            None,
        )
        .await
        .unwrap();

    let repo = TrackedRepo {
        id: "r1".into(),
        name: "work".into(),
        path: work_path.to_string_lossy().to_string(),
        pinned: false,
        color: "#3b82f6".into(),
        added_at: 0,
    };

    // Initial commit & push with upstream
    fs::write(
        work_path.join("app.rs"),
        "fn main() {\n    println!(\"v1\");\n}\n",
    )
    .unwrap();
    operations::stage_all(&runner, &repo).await.unwrap();
    operations::commit_changes(&runner, &repo, "feat: initial", false)
        .await
        .unwrap();
    operations::push_repo(&runner, &repo, true, false)
        .await
        .unwrap();

    // Clone into `other`, push a commit to create behind=1 after fetch
    operations::clone_repo(&runner, &bare_str, &other_path, None)
        .await
        .unwrap();
    runner
        .run(
            &other_path,
            None,
            &["config", "user.name", "Other Dev"],
            None,
        )
        .await
        .unwrap();
    runner
        .run(
            &other_path,
            None,
            &["config", "user.email", "other@example.com"],
            None,
        )
        .await
        .unwrap();
    fs::write(other_path.join("other.txt"), "hello from remote\n").unwrap();
    runner
        .run(&other_path, None, &["add", "."], None)
        .await
        .unwrap();
    runner
        .run(&other_path, None, &["commit", "-m", "remote commit"], None)
        .await
        .unwrap();
    runner
        .run(&other_path, None, &["push"], None)
        .await
        .unwrap();

    // Fetch and verify behind == 1
    operations::fetch_repo(&runner, &repo).await.unwrap();
    let summary = operations::get_repo_summary(&runner, &repo).await;
    assert_eq!(summary.behind, 1);
    assert_eq!(summary.ahead, 0);

    // Pull fast-forward
    operations::pull_repo(&runner, &repo, false).await.unwrap();
    let summary_after = operations::get_repo_summary(&runner, &repo).await;
    assert_eq!(summary_after.behind, 0);

    // Stash create, diff, pop
    fs::write(work_path.join("scratch.txt"), "temp work\n").unwrap();
    operations::create_stash(&runner, &repo, Some("wip scratch"), true)
        .await
        .unwrap();
    let stashes = operations::list_stashes(&runner, &repo).await.unwrap();
    assert_eq!(stashes.len(), 1);
    operations::pop_stash(&runner, &repo, &stashes[0].reference)
        .await
        .unwrap();
    assert!(work_path.join("scratch.txt").exists());
    fs::remove_file(work_path.join("scratch.txt")).unwrap();

    // Create branch + tag + analytics + blame + conflict resolution
    operations::create_tag(&runner, &repo, "v0.1.0", None, Some("First release"))
        .await
        .unwrap();
    let tags = operations::list_tags(&runner, &repo).await.unwrap();
    assert_eq!(tags.len(), 1);
    assert_eq!(tags[0].name, "v0.1.0");
    let branches = operations::list_branches(&runner, &repo).await.unwrap();
    assert!(branches.iter().any(|b| b.name == "main" && b.is_current));

    let blame = operations::get_file_blame(&runner, &repo, "app.rs")
        .await
        .unwrap();
    assert_eq!(blame.len(), 3);

    let analytics = operations::get_repo_analytics(&runner, &repo)
        .await
        .unwrap();
    assert!(!analytics.contributors.is_empty());
    assert_eq!(analytics.languages[0].language, "Rust");

    // Trigger real merge conflict and resolve using 'ours'
    operations::create_branch(&runner, &repo, "feature", None, true)
        .await
        .unwrap();
    fs::write(
        work_path.join("app.rs"),
        "fn main() {\n    println!(\"feature\");\n}\n",
    )
    .unwrap();
    operations::stage_all(&runner, &repo).await.unwrap();
    operations::commit_changes(&runner, &repo, "feat: feature change", false)
        .await
        .unwrap();

    operations::checkout_branch(&runner, &repo, "main", None)
        .await
        .unwrap();
    fs::write(
        work_path.join("app.rs"),
        "fn main() {\n    println!(\"main\");\n}\n",
    )
    .unwrap();
    operations::stage_all(&runner, &repo).await.unwrap();
    operations::commit_changes(&runner, &repo, "feat: main change", false)
        .await
        .unwrap();

    let merge_res = operations::merge_branch(&runner, &repo, "refs/heads/feature", "main").await;
    assert!(merge_res.is_err());

    let wt = operations::get_working_tree(&runner, &repo).await.unwrap();
    assert_eq!(wt.merge_state, "merge");
    assert_eq!(wt.conflicts.len(), 1);

    operations::resolve_conflict(&runner, &repo, "app.rs", "ours")
        .await
        .unwrap();
    operations::continue_operation(&runner, &repo)
        .await
        .unwrap();

    let final_wt = operations::get_working_tree(&runner, &repo).await.unwrap();
    assert_eq!(final_wt.merge_state, "none");
    assert!(final_wt.conflicts.is_empty());
}

#[tokio::test]
async fn test_branch_actions_with_distinct_fetch_and_push_targets() {
    let tmp = TempDir::new().unwrap();
    let work = tmp.path().join("work");
    let fetch = tmp.path().join("fetch.git");
    let push = tmp.path().join("push.git");
    let runner = GitRunner::with_options("git".into(), None, true, String::new());
    fs::create_dir(&work).unwrap();
    for remote in [&fetch, &push] {
        fs::create_dir(remote).unwrap();
        runner
            .run(remote, None, &["init", "--bare", "-b", "main"], None)
            .await
            .unwrap();
    }
    setup_repo_with_identity(&runner, &work).await;
    let repo = TrackedRepo {
        id: "branches".into(),
        name: "work".into(),
        path: work.to_string_lossy().into_owned(),
        pinned: false,
        color: String::new(),
        added_at: 0,
    };
    runner
        .run(
            &work,
            None,
            &["commit", "--allow-empty", "-m", "Initial"],
            None,
        )
        .await
        .unwrap();
    runner
        .run(
            &work,
            None,
            &["remote", "add", "team/upstream", &fetch.to_string_lossy()],
            None,
        )
        .await
        .unwrap();
    runner
        .run(
            &work,
            None,
            &[
                "remote",
                "set-url",
                "--push",
                "team/upstream",
                &push.to_string_lossy(),
            ],
            None,
        )
        .await
        .unwrap();
    runner
        .run(
            &work,
            None,
            &["push", &fetch.to_string_lossy(), "main:refs/heads/main"],
            None,
        )
        .await
        .unwrap();
    runner
        .run(&work, None, &["push", "team/upstream", "main"], None)
        .await
        .unwrap();
    operations::create_branch(&runner, &repo, "topic/old", None, true)
        .await
        .unwrap();
    fs::write(work.join("topic.txt"), "feature").unwrap();
    operations::stage_all(&runner, &repo).await.unwrap();
    operations::commit_changes(&runner, &repo, "Add feature", false)
        .await
        .unwrap();
    runner
        .run(
            &work,
            None,
            &["push", "-u", "team/upstream", "topic/old"],
            None,
        )
        .await
        .unwrap();
    runner
        .run(
            &work,
            None,
            &["push", &fetch.to_string_lossy(), "topic/old"],
            None,
        )
        .await
        .unwrap();
    runner
        .run(&work, None, &["fetch", "team/upstream"], None)
        .await
        .unwrap();

    let invalid = operations::rename_branch(&runner, &repo, "topic/old", "bad name")
        .await
        .unwrap_err();
    assert!(invalid.to_string().contains("Git does not allow"));
    operations::rename_branch(&runner, &repo, "topic/old", "topic/new")
        .await
        .unwrap();
    let branches = operations::list_branches(&runner, &repo).await.unwrap();
    assert!(branches.iter().any(|branch| branch.is_current
        && branch.name == "topic/new"
        && branch.upstream.as_deref() == Some("team/upstream/topic/old")));

    operations::checkout_branch(&runner, &repo, "main", None)
        .await
        .unwrap();
    runner
        .run(
            &work,
            None,
            &["branch", "--unset-upstream", "topic/new"],
            None,
        )
        .await
        .unwrap();
    assert!(
        operations::delete_branch(&runner, &repo, "topic/new", false, false, None)
            .await
            .is_err()
    );
    let source = "refs/remotes/team/upstream/topic/old";
    assert!(
        operations::merge_branch(&runner, &repo, source, "topic/new")
            .await
            .is_err()
    );
    assert!(!work.join("topic.txt").exists());
    operations::merge_branch(&runner, &repo, source, "main")
        .await
        .unwrap();
    assert_eq!(
        fs::read_to_string(work.join("topic.txt")).unwrap(),
        "feature"
    );
    operations::delete_branch(&runner, &repo, "topic/new", false, false, None)
        .await
        .unwrap();

    runner
        .run(
            &push,
            None,
            &["symbolic-ref", "HEAD", "refs/heads/topic/old"],
            None,
        )
        .await
        .unwrap();
    let error = operations::delete_branch(
        &runner,
        &repo,
        "team/upstream/topic/old",
        false,
        true,
        Some("team/upstream"),
    )
    .await
    .unwrap_err();
    assert!(error.to_string().contains("default branch"));
    runner
        .run(
            &push,
            None,
            &["symbolic-ref", "HEAD", "refs/heads/main"],
            None,
        )
        .await
        .unwrap();
    runner
        .run(
            &push,
            None,
            &["config", "receive.denyDeletes", "true"],
            None,
        )
        .await
        .unwrap();
    let error = operations::delete_branch(
        &runner,
        &repo,
        "team/upstream/topic/old",
        false,
        true,
        Some("team/upstream"),
    )
    .await
    .unwrap_err();
    assert!(error.to_string().contains("deletion prohibited"));
    runner
        .run(
            &push,
            None,
            &["config", "receive.denyDeletes", "false"],
            None,
        )
        .await
        .unwrap();
    operations::delete_branch(
        &runner,
        &repo,
        "team/upstream/topic/old",
        false,
        true,
        Some("team/upstream"),
    )
    .await
    .unwrap();
    for (remote, expected_code) in [(&push, 1), (&fetch, 0)] {
        let exists = runner
            .run_allow_codes(
                remote,
                None,
                &["show-ref", "--verify", "--quiet", "refs/heads/topic/old"],
                None,
                &[0, 1],
            )
            .await
            .unwrap();
        assert_eq!(exists.exit_code, expected_code);
    }
}

#[test]
fn test_suggest_https_fetch_url() {
    for (source, expected) in [
        (
            "git@github.com:mellnDE/gitgud.git",
            "https://github.com/mellnDE/gitgud.git",
        ),
        (
            "ssh://git@git.example:2222/team/subgroup/app.git",
            "https://git.example/team/subgroup/app.git",
        ),
        ("gitea:team/app.git", "https://gitea/team/app.git"),
        (
            "git@[2001:db8::1]:team/app.git",
            "https://[2001:db8::1]/team/app.git",
        ),
    ] {
        assert_eq!(suggest_https_fetch_url(source).as_deref(), Some(expected));
    }
    for source in [
        "https://git.example/team/app.git",
        "/tmp/app.git",
        r"C:\repo.git",
        "git@server:~/app.git",
        "git@server:",
    ] {
        assert_eq!(suggest_https_fetch_url(source), None);
    }
}

#[tokio::test]
async fn test_background_fetch_skips_only_ssh_fetch_urls() {
    let tmp = TempDir::new().unwrap();
    let upstream_path = tmp.path().join("upstream");
    let work_path = tmp.path().join("work");
    fs::create_dir(&upstream_path).unwrap();
    fs::create_dir(&work_path).unwrap();
    let runner = GitRunner::with_options("git".into(), None, false, String::new());
    setup_repo_with_identity(&runner, &upstream_path).await;
    setup_repo_with_identity(&runner, &work_path).await;
    runner
        .run(
            &upstream_path,
            None,
            &["commit", "--allow-empty", "-m", "Initial"],
            None,
        )
        .await
        .unwrap();
    let repo = TrackedRepo {
        id: "split-remotes".into(),
        name: "work".into(),
        path: work_path.to_string_lossy().into_owned(),
        pinned: false,
        color: String::new(),
        added_at: 0,
    };
    let ssh_url = "ssh://git@127.0.0.1:1/team/app.git";
    let upstream = upstream_path.to_string_lossy();
    operations::add_remote(&runner, &repo, "origin", ssh_url, None)
        .await
        .unwrap();
    operations::add_remote(&runner, &repo, "ssh-only", ssh_url, None)
        .await
        .unwrap();
    operations::add_remote(&runner, &repo, "excluded", &upstream, None)
        .await
        .unwrap();
    runner
        .run(
            &work_path,
            None,
            &["config", "remote.excluded.skipFetchAll", "true"],
            None,
        )
        .await
        .unwrap();
    operations::set_remote_urls(&runner, &repo, "origin", Some(&upstream), Some(ssh_url))
        .await
        .unwrap();
    operations::fetch_repo_in_background(&runner, &repo, false)
        .await
        .unwrap();

    let ref_name = "refs/remotes/origin/main";
    runner
        .run(&work_path, None, &["show-ref", "--verify", ref_name], None)
        .await
        .unwrap();
    assert!(runner
        .run(
            &work_path,
            None,
            &["show-ref", "--verify", "refs/remotes/excluded/main"],
            None
        )
        .await
        .is_err());
    let origin = operations::list_remotes(&runner, &repo)
        .await
        .unwrap()
        .into_iter()
        .find(|remote| remote.name == "origin")
        .unwrap();
    assert_eq!(origin.fetch_url, upstream);
    assert_eq!(origin.push_url, ssh_url);
    assert_eq!(origin.explicit_push_urls, [ssh_url]);

    operations::checkout_branch(&runner, &repo, "main", Some(ref_name))
        .await
        .unwrap();
    runner
        .run(
            &upstream_path,
            None,
            &["commit", "--allow-empty", "-m", "Update"],
            None,
        )
        .await
        .unwrap();
    operations::fetch_repo_in_background(&runner, &repo, false)
        .await
        .unwrap();
    let summary = operations::get_repo_summary(&runner, &repo).await;
    assert_eq!(summary.behind, 1);
    assert_eq!(summary.branch, "main");

    operations::set_remote_urls(&runner, &repo, "origin", None, Some(""))
        .await
        .unwrap();
    let origin = operations::list_remotes(&runner, &repo)
        .await
        .unwrap()
        .into_iter()
        .find(|remote| remote.name == "origin")
        .unwrap();
    assert_eq!(origin.push_url, upstream);
    assert!(origin.explicit_push_urls.is_empty());

    runner
        .run(
            &work_path,
            None,
            &[
                "config",
                &format!("url.{ssh_url}.insteadOf"),
                "https://example.test/team/app.git",
            ],
            None,
        )
        .await
        .unwrap();
    let error =
        operations::test_https_fetch_url(runner, &repo, "https://example.test/team/app.git")
            .await
            .unwrap_err();
    assert!(error.to_string().contains("rewrites this URL"));
}

#[test]
fn test_missing_editor_explains_how_to_configure_it() {
    let tmp = TempDir::new().unwrap();
    let executable = tmp.path().join("missing-gitgud-editor");
    let error =
        operations::open_in_editor(&tmp.path().to_string_lossy(), &executable.to_string_lossy())
            .unwrap_err();
    assert!(error.to_string().contains("was not found"));
    assert!(error.to_string().contains("Settings"));
}

#[test]
fn test_parse_remote_endpoint_and_identity_helpers() {
    let https = parse_remote_endpoint("https://github.com/mellnDE/gitgud.git");
    assert_eq!(https.transport, "https");
    assert_eq!(https.host.as_deref(), Some("github.com"));
    assert_eq!(https.path.as_deref(), Some("mellnDE/gitgud.git"));

    let scp = parse_remote_endpoint("git@github.com:mellnDE/gitgud.git");
    assert_eq!(scp.transport, "ssh");
    assert_eq!(scp.ssh_user.as_deref(), Some("git"));
    assert_eq!(scp.host.as_deref(), Some("github.com"));
    assert_eq!(scp.port, None);

    let ssh_port = parse_remote_endpoint("ssh://git@gitea.example.com:2222/org/repo.git");
    assert_eq!(ssh_port.transport, "ssh");
    assert_eq!(ssh_port.ssh_user.as_deref(), Some("git"));
    assert_eq!(ssh_port.host.as_deref(), Some("gitea.example.com"));
    assert_eq!(ssh_port.port, Some(2222));

    let local = parse_remote_endpoint("/tmp/origin.git");
    assert_eq!(local.transport, "local");

    assert_eq!(
        parse_scoped_config("local\tAlice Dev\n"),
        (Some("local".to_string()), Some("Alice Dev".to_string()))
    );
    assert_eq!(
        parse_credential_fill_username(
            "protocol=https\nhost=github.com\nusername=mellnDE\npassword=super-secret\n"
        ),
        Some("mellnDE".to_string())
    );
    assert_eq!(
        parse_ssh_auth_banner("Hi mellnDE! You've successfully authenticated, but GitHub does not provide shell access."),
        (true, Some("mellnDE".to_string()))
    );
    assert_eq!(
        parse_ssh_auth_banner("Welcome to GitLab, @alexdev!"),
        (true, Some("alexdev".to_string()))
    );
    assert_eq!(
        parse_ssh_auth_banner("Hi there, octocat! You've successfully authenticated with the key."),
        (true, Some("octocat".to_string()))
    );
    assert_eq!(
        parse_ssh_auth_banner("Host key verification failed."),
        (false, None)
    );

    assert_eq!(
        parse_ls_remote_default_branch("ref: refs/heads/develop\tHEAD\n0123456789abcdef\tHEAD\n"),
        Some("develop".to_string())
    );
    assert_eq!(
        parse_ls_remote_default_branch("ref: refs/heads/master HEAD\n"),
        Some("master".to_string())
    );
    assert_eq!(
        parse_ls_remote_default_branch("0123456789abcdef\tHEAD\n"),
        None
    );

    // Ensure v0.1.0 config JSON without sshAcceptNewHosts / sshAgentSocket deserializes cleanly.
    let legacy_json = r#"{
        "theme": "dark",
        "layoutPreset": "standard",
        "visibility": {
            "graph": true,
            "activity": true,
            "branches": true,
            "stashes": true,
            "files": false,
            "analytics": false,
            "commandLog": true,
            "dashboardHeatmap": true,
            "dashboardAheadBehind": true,
            "dashboardQuickActions": true,
            "dashboardPaths": true
        },
        "autoFetchEnabled": true,
        "autoFetchIntervalMinutes": 5,
        "preferredEditor": "code",
        "gitBinaryPath": "git",
        "checkUpdates": true
    }"#;
    let parsed: AppSettings = serde_json::from_str(legacy_json).unwrap();
    assert!(parsed.ssh_accept_new_hosts);
    assert_eq!(parsed.ssh_agent_socket, "");
    assert!(!parsed.auto_fetch_ssh);
    assert!(parsed.identity_profiles.is_empty());
    assert_eq!(parsed.repo_sort, "custom");
}

#[test]
fn test_ssh_env_parsers_and_masking() {
    use crate::git::ssh_env;

    let sample_keys = "\
256 SHA256:abc123 github (ED25519)
4096 SHA256:def456 work laptop (RSA)
The agent has no identities.
";
    assert_eq!(
        ssh_env::parse_ssh_add_list(sample_keys),
        vec![
            "ED25519 · github".to_string(),
            "RSA · work laptop".to_string()
        ]
    );
    assert_eq!(
        ssh_env::classify_agent_label("/Users/dev/.bitwarden-ssh-agent.sock", "Fallback"),
        "Bitwarden SSH Agent"
    );
    assert_eq!(
        ssh_env::classify_agent_label(
            "/Users/dev/Library/Containers/com.bitwarden.desktop/Data/.bitwarden-ssh-agent.sock",
            "Fallback"
        ),
        "Bitwarden SSH Agent (App Store)"
    );
    assert_eq!(
        ssh_env::classify_agent_label("/home/dev/.1password/agent.sock", "Fallback"),
        "1Password SSH Agent"
    );
    assert_eq!(
        ssh_env::mask_home_path_with_home("/Users/dev/.bitwarden-ssh-agent.sock", "/Users/dev"),
        "~/.bitwarden-ssh-agent.sock"
    );

    let env_raw = b"noise\0__GITGUD_ENV_START__\0PATH=/opt/homebrew/bin:/usr/bin\0SSH_AUTH_SOCK=/tmp/agent.sock\0SECRET_TOKEN=ignored\0__GITGUD_ENV_END__\0tail";
    let env = ssh_env::parse_login_env_bytes(env_raw);
    assert_eq!(env.path.as_deref(), Some("/opt/homebrew/bin:/usr/bin"));
    assert_eq!(env.ssh_auth_sock.as_deref(), Some("/tmp/agent.sock"));
}

#[tokio::test]
async fn test_repo_identity_get_set_and_unset_local() {
    let tmp = TempDir::new().unwrap();
    let dir = tmp.path();
    let runner = GitRunner::with_options("git".to_string(), None, true, String::new());
    setup_repo_with_identity(&runner, dir).await;
    runner
        .run(
            dir,
            None,
            &[
                "remote",
                "add",
                "origin",
                "git@github.com:mellnDE/gitgud.git",
            ],
            None,
        )
        .await
        .unwrap();

    let repo = TrackedRepo {
        id: "id-test".into(),
        name: "gitgud".into(),
        path: dir.to_string_lossy().to_string(),
        pinned: false,
        color: "#3b82f6".into(),
        added_at: 0,
    };

    let initial = operations::get_repo_identity(&runner, &repo, &[])
        .await
        .unwrap();
    assert_eq!(initial.transport, "ssh");
    assert_eq!(initial.remote_host.as_deref(), Some("github.com"));
    assert_eq!(initial.user_name.as_deref(), Some("Test Dev"));
    assert_eq!(initial.user_name_scope.as_deref(), Some("local"));

    let updated = operations::set_repo_identity(
        &runner,
        &repo,
        "mellnDE",
        "alex@workstation.local",
        "local",
        &[],
    )
    .await
    .unwrap();
    assert_eq!(updated.user_name.as_deref(), Some("mellnDE"));
    assert_eq!(
        updated.user_email.as_deref(),
        Some("alex@workstation.local")
    );
    assert!(!updated.warnings.is_empty());

    // Clear local override cleanly
    let cleared = operations::set_repo_identity(&runner, &repo, "", "", "local", &[])
        .await
        .unwrap();
    // Either inherits global or becomes None; should succeed without error
    let _ = cleared.user_name;
}

#[tokio::test]
async fn test_identity_profile_matching_and_ssh_remote_check() {
    use crate::models::IdentityProfile;

    let profiles = vec![
        IdentityProfile {
            id: "gh".into(),
            label: "GitHub".into(),
            user_name: "mellnDE".into(),
            user_email: "123+mellnDE@users.noreply.github.com".into(),
            match_hosts: vec!["GitHub.com".into()],
        },
        IdentityProfile {
            id: "work".into(),
            label: "Work".into(),
            user_name: "Alex".into(),
            user_email: "alex@company.example".into(),
            match_hosts: vec!["git.company.example".into()],
        },
    ];

    assert_eq!(
        operations::find_matching_profile(&profiles, Some("github.com")).map(|p| p.id.as_str()),
        Some("gh")
    );
    assert_eq!(
        operations::find_matching_profile(&profiles, Some("gitlab.com")),
        None
    );

    let tmp = TempDir::new().unwrap();
    let ssh_dir = tmp.path().join("ssh-repo");
    fs::create_dir_all(&ssh_dir).unwrap();

    let runner = GitRunner::with_options("git".to_string(), None, true, String::new());
    runner
        .run(&ssh_dir, None, &["init", "-b", "main"], None)
        .await
        .unwrap();
    runner
        .run(
            &ssh_dir,
            None,
            &[
                "remote",
                "add",
                "origin",
                "git@github.com:mellnDE/sample.git",
            ],
            None,
        )
        .await
        .unwrap();

    let ssh_repo = TrackedRepo {
        id: "r-ssh".into(),
        name: "ssh-repo".into(),
        path: ssh_dir.to_string_lossy().to_string(),
        pinned: false,
        color: "#3b82f6".into(),
        added_at: 0,
    };
    // Auto-apply matching profile when no local user.email override exists
    let applied = operations::apply_matching_host_profile(&runner, &ssh_dir, &profiles).await;
    assert_eq!(applied.as_deref(), Some("GitHub"));
    let id_after = operations::get_repo_identity(&runner, &ssh_repo, &profiles)
        .await
        .unwrap();
    assert_eq!(id_after.user_name.as_deref(), Some("mellnDE"));
    assert_eq!(
        id_after.user_email.as_deref(),
        Some("123+mellnDE@users.noreply.github.com")
    );
    assert_eq!(id_after.matched_profile_id.as_deref(), Some("gh"));
    assert!(!id_after.matched_profile_mismatch);

    // Must not overwrite existing explicit local override
    let second = operations::apply_matching_host_profile(&runner, &ssh_dir, &profiles).await;
    assert_eq!(second, None);
}

#[tokio::test]
async fn test_init_repo_pulls_remote_non_main_default_branch() {
    let tmp = TempDir::new().unwrap();
    let bare_path = tmp.path().join("remote.git");
    let seed_path = tmp.path().join("seed");
    let init_path = tmp.path().join("local-init");
    fs::create_dir_all(&bare_path).unwrap();
    fs::create_dir_all(&seed_path).unwrap();

    let runner = GitRunner::with_options("git".to_string(), None, true, String::new());
    runner
        .run(&bare_path, None, &["init", "--bare", "-b", "develop"], None)
        .await
        .unwrap();

    setup_repo_with_identity(&runner, &seed_path).await;
    runner
        .run(&seed_path, None, &["checkout", "-B", "develop"], None)
        .await
        .unwrap();
    fs::write(seed_path.join("hello.txt"), "from remote develop\n").unwrap();
    runner
        .run(&seed_path, None, &["add", "hello.txt"], None)
        .await
        .unwrap();
    runner
        .run(&seed_path, None, &["commit", "-m", "initial develop"], None)
        .await
        .unwrap();
    runner
        .run(
            &seed_path,
            None,
            &[
                "remote",
                "add",
                "origin",
                bare_path.to_string_lossy().as_ref(),
            ],
            None,
        )
        .await
        .unwrap();
    runner
        .run(&seed_path, None, &["push", "-u", "origin", "develop"], None)
        .await
        .unwrap();

    let remote_url = bare_path.to_string_lossy().to_string();
    operations::init_repo(
        &runner,
        &init_path,
        Some("main"),
        Some("origin"),
        Some(&remote_url),
        true,
    )
    .await
    .unwrap();

    let branch_out = runner
        .run(
            &init_path,
            None,
            &["rev-parse", "--abbrev-ref", "HEAD"],
            None,
        )
        .await
        .unwrap();
    assert_eq!(branch_out.stdout.trim(), "develop");

    let upstream_out = runner
        .run(
            &init_path,
            None,
            &["rev-parse", "--abbrev-ref", "@{upstream}"],
            None,
        )
        .await
        .unwrap();
    assert_eq!(upstream_out.stdout.trim(), "origin/develop");

    let pulled = fs::read_to_string(init_path.join("hello.txt")).unwrap();
    assert_eq!(pulled, "from remote develop\n");
}

#[cfg(unix)]
#[tokio::test]
async fn test_runner_network_timeout_and_cancel() {
    use std::time::{Duration, Instant};
    use tokio::sync::watch;

    let tmp = TempDir::new().unwrap();
    let dir = tmp.path();
    let setup_runner = GitRunner::with_options("git".to_string(), None, true, String::new());
    setup_runner.run(dir, None, &["init"], None).await.unwrap();
    setup_runner
        .run(
            dir,
            None,
            &[
                "config",
                "--local",
                "core.sshCommand",
                "sh -c 'sleep 10' --",
            ],
            None,
        )
        .await
        .unwrap();

    // Test 1: timeout aborts hung network command well before sleep 10 completes
    let timeout_runner = GitRunner::with_options("git".to_string(), None, true, String::new())
        .with_network_timeout(Duration::from_millis(250));
    let start = Instant::now();
    let err = timeout_runner
        .run(
            dir,
            None,
            &["ls-remote", "git@example.invalid:a/b.git"],
            None,
        )
        .await
        .expect_err("expected timeout error");
    assert!(start.elapsed() < Duration::from_secs(3));
    assert!(
        err.to_string().contains("timed out"),
        "unexpected error: {err}"
    );

    // Test 2: cancel signal aborts hung network command immediately
    let (cancel_tx, cancel_rx) = watch::channel(0u64);
    let cancel_runner = GitRunner::with_options("git".to_string(), None, true, String::new())
        .with_cancel_rx(cancel_rx)
        .with_network_timeout(Duration::from_secs(30));
    let trigger = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(150)).await;
        cancel_tx.send_modify(|g| *g = g.wrapping_add(1));
    });
    let start = Instant::now();
    let err = cancel_runner
        .run(
            dir,
            None,
            &["ls-remote", "git@example.invalid:a/b.git"],
            None,
        )
        .await
        .expect_err("expected cancel error");
    trigger.await.unwrap();
    assert!(start.elapsed() < Duration::from_secs(3));
    assert!(
        err.to_string().contains("Cancelled:"),
        "unexpected error: {err}"
    );
}

#[test]
fn test_strip_windows_verbatim_prefix() {
    assert_eq!(
        operations::strip_windows_verbatim_prefix(r"\\?\D:\Program Files\Godot\froggy"),
        r"D:\Program Files\Godot\froggy"
    );
    assert_eq!(
        operations::strip_windows_verbatim_prefix(r"\\?\UNC\nas\repos\froggy"),
        r"\\nas\repos\froggy"
    );
    assert_eq!(
        operations::strip_windows_verbatim_prefix("/Users/dev/projects/gitgud"),
        "/Users/dev/projects/gitgud"
    );
}

#[tokio::test]
async fn canary_branch_tools_cover_publish_compare_reflog_and_worktrees() {
    use crate::git::branch_tools;

    let dir = TempDir::new().unwrap();
    let work = dir.path().join("repo");
    let remote = dir.path().join("server.git");
    fs::create_dir(&work).unwrap();
    fs::create_dir(&remote).unwrap();
    let runner = GitRunner::with_options("git".into(), None, false, String::new());
    setup_repo_with_identity(&runner, &work).await;
    runner
        .run(&remote, None, &["init", "--bare"], None)
        .await
        .unwrap();
    let repo = TrackedRepo {
        id: "tools".into(),
        name: "repo".into(),
        path: work.to_string_lossy().into_owned(),
        pinned: false,
        color: String::new(),
        added_at: 0,
    };
    runner
        .run(
            &work,
            None,
            &["remote", "add", "review", remote.to_str().unwrap()],
            None,
        )
        .await
        .unwrap();
    runner
        .run(
            &work,
            None,
            &["commit", "--allow-empty", "-m", "Base commit"],
            None,
        )
        .await
        .unwrap();
    runner
        .run(&work, None, &["tag", "base"], None)
        .await
        .unwrap();
    runner
        .run(
            &work,
            None,
            &["commit", "--allow-empty", "-m", "Head commit"],
            None,
        )
        .await
        .unwrap();

    branch_tools::publish_branch(
        &runner,
        &repo,
        "topic/published",
        "review",
        Some("HEAD"),
        false,
    )
    .await
    .unwrap();
    let upstream = runner
        .run_silent(
            &work,
            &["rev-parse", "--abbrev-ref", "topic/published@{upstream}"],
            None,
            &[0],
        )
        .await
        .unwrap();
    assert_eq!(upstream.stdout.trim(), "review/topic/published");
    branch_tools::publish_branch(&runner, &repo, "topic/published", "review", None, false)
        .await
        .unwrap();

    runner
        .run(
            &work,
            None,
            &["push", "review", "base:refs/heads/occupied"],
            None,
        )
        .await
        .unwrap();
    let rejected =
        branch_tools::publish_branch(&runner, &repo, "occupied", "review", Some("HEAD"), false)
            .await;
    assert!(rejected
        .unwrap_err()
        .to_string()
        .contains("Local branch 'occupied' was created"));
    let remote_tip = runner
        .run_silent(&remote, &["rev-parse", "refs/heads/occupied"], None, &[0])
        .await
        .unwrap();
    let local_base = runner
        .run_silent(&work, &["rev-parse", "base"], None, &[0])
        .await
        .unwrap();
    assert_eq!(remote_tip.stdout.trim(), local_base.stdout.trim());
    assert!(runner
        .run_silent(
            &work,
            &["show-ref", "--verify", "refs/heads/occupied"],
            None,
            &[0]
        )
        .await
        .is_ok());

    let result = branch_tools::compare_branches(&runner, &repo, "base", "topic/published")
        .await
        .unwrap();
    let comparison = serde_json::to_value(result).unwrap();
    assert_eq!(comparison["baseOnly"], 0);
    assert_eq!(comparison["headOnly"], 1);
    assert_eq!(comparison["commits"][0]["subject"], "Head commit");

    let log = serde_json::to_value(
        branch_tools::list_head_reflog(&runner, &repo)
            .await
            .unwrap(),
    )
    .unwrap();
    let base_entry = log
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["message"].as_str().unwrap().contains("Base commit"))
        .unwrap();
    operations::create_branch(
        &runner,
        &repo,
        "recover/base",
        base_entry["sha"].as_str(),
        false,
    )
    .await
    .unwrap();
    let recovery_tip = runner
        .run_silent(&work, &["rev-parse", "recover/base"], None, &[0])
        .await
        .unwrap();
    assert_eq!(recovery_tip.stdout.trim(), local_base.stdout.trim());

    let linked = dir.path().join("second worktree");
    branch_tools::add_worktree(
        &runner,
        &repo,
        linked.to_str().unwrap(),
        "recover/base",
        None,
    )
    .await
    .unwrap();
    let another = dir.path().join("new worktree");
    branch_tools::add_worktree(
        &runner,
        &repo,
        another.to_str().unwrap(),
        "base",
        Some("topic/worktree"),
    )
    .await
    .unwrap();
    let trees = branch_tools::list_worktrees(&runner, &repo).await.unwrap();
    assert_eq!(trees.len(), 3);
    let tree = serde_json::to_value(
        trees
            .iter()
            .find(|tree| tree.path.ends_with("second worktree"))
            .unwrap(),
    )
    .unwrap();
    assert_eq!(tree["branch"], "recover/base");
    assert_eq!(tree["head"], local_base.stdout.trim());
    assert!(branch_tools::add_worktree(
        &runner,
        &repo,
        dir.path().join("duplicate").to_str().unwrap(),
        "recover/base",
        None
    )
    .await
    .is_err());
}

struct BranchActionRepo {
    _dir: TempDir,
    runner: GitRunner,
    repo: TrackedRepo,
}

impl BranchActionRepo {
    async fn new() -> Self {
        let dir = TempDir::new().unwrap();
        let root = dir.path().join("repo");
        fs::create_dir(&root).unwrap();
        let runner = GitRunner::with_options("git".into(), None, false, String::new());
        setup_repo_with_identity(&runner, &root).await;
        let fixture = Self {
            _dir: dir,
            runner,
            repo: TrackedRepo {
                id: "branch-actions".into(),
                name: "repo".into(),
                path: root.to_str().unwrap().into(),
                pinned: false,
                color: String::new(),
                added_at: 0,
            },
        };
        fixture.write("app", "base\n");
        fixture.write(".gitignore", "*.ignored\n");
        fixture.git(&["add", "--all"]).await;
        fixture.git(&["commit", "-m", "Initial commit"]).await;
        fixture.git(&["branch", "dev"]).await;
        fixture
    }

    fn root(&self) -> &Path {
        Path::new(&self.repo.path)
    }

    fn write(&self, path: &str, content: &str) {
        fs::write(self.root().join(path), content).unwrap();
    }

    async fn git(&self, args: &[&str]) -> String {
        self.runner
            .run(self.root(), None, args, None)
            .await
            .unwrap()
            .stdout
    }

    async fn linked(&self, branch: &str) -> TrackedRepo {
        let path = self._dir.path().join("linked checkout");
        let path = path.to_str().unwrap();
        self.git(&["worktree", "add", "-b", branch, path, "HEAD"])
            .await;
        TrackedRepo {
            id: "linked".into(),
            path: path.into(),
            ..self.repo.clone()
        }
    }

    async fn switch(&self, to: &str) -> Result<(), crate::models::AppError> {
        crate::git::switch_changes::switch_and_restore(&self.runner, &self.repo, to).await
    }

    async fn edit(&self, label: &str) -> (String, String, String) {
        self.write("app", &format!("{label} staged\n"));
        self.git(&["add", "app"]).await;
        self.write("app", &format!("{label} staged\n{label} unstaged\n"));
        self.write("untracked", label);
        self.diffs().await
    }

    async fn diffs(&self) -> (String, String, String) {
        (
            self.git(&["diff", "--cached"]).await,
            self.git(&["diff"]).await,
            self.git(&["status", "--short"]).await,
        )
    }
}

#[tokio::test]
async fn undo_local_dev_commit_keeps_exact_diff_staged_and_remote_unchanged() {
    let fixture = BranchActionRepo::new().await;
    let runner = &fixture.runner;
    let repo = &fixture.repo;
    fixture.git(&["checkout", "dev"]).await;
    fixture.git(&["remote", "add", "origin", "."]).await;
    fixture
        .git(&["update-ref", "refs/remotes/origin/dev", "HEAD"])
        .await;
    fixture
        .git(&["branch", "--set-upstream-to=origin/dev", "dev"])
        .await;
    let initial = operations::undo_last_commit_info(runner, repo)
        .await
        .unwrap_err()
        .to_string();
    assert!(initial.contains("initial commit"), "{initial}");
    let base = fixture.git(&["rev-parse", "origin/dev"]).await;
    fixture.write("app", "zoom change\n");
    fixture.git(&["commit", "-am", "Zoom changes"]).await;
    let head = fixture.git(&["rev-parse", "HEAD"]).await;
    let diff = fixture.git(&["diff", "HEAD^1", "HEAD"]).await;

    let info = operations::undo_last_commit_info(runner, repo)
        .await
        .unwrap();
    assert_eq!(info.branch, "dev");
    assert_eq!(info.head, head.trim());
    assert_eq!(info.target, base.trim());
    assert!(!info.published);
    assert_eq!(fixture.git(&["rev-parse", "HEAD"]).await, head);
    assert!(fixture.git(&["status", "--short"]).await.is_empty());

    fixture
        .git(&["update-ref", "refs/remotes/origin/published-dev", "HEAD"])
        .await;
    assert!(
        operations::undo_last_commit_info(runner, repo)
            .await
            .unwrap()
            .published
    );
    fixture
        .git(&["update-ref", "-d", "refs/remotes/origin/published-dev"])
        .await;
    let status = operations::get_working_tree(runner, repo).await.unwrap();
    assert_eq!(status.ahead, 1);
    operations::undo_last_commit(runner, repo, &info.branch, &info.head, &info.target)
        .await
        .unwrap();
    assert_eq!(fixture.git(&["rev-parse", "dev"]).await, base);
    assert_eq!(fixture.git(&["rev-parse", "origin/dev"]).await, base);
    assert_eq!(fixture.git(&["diff", "--cached"]).await, diff);
    assert!(fixture.git(&["diff"]).await.is_empty());
    assert_eq!(
        operations::get_working_tree(runner, repo)
            .await
            .unwrap()
            .ahead,
        0
    );
}

#[tokio::test]
async fn graph_reset_modes_control_index_and_working_tree() {
    let fixture = BranchActionRepo::new().await;
    let target = fixture.git(&["rev-parse", "HEAD"]).await;
    fixture.write("app", "new\n");
    fixture.git(&["commit", "-am", "Second commit"]).await;
    for (mode, expected) in [("soft", "M  app\n"), ("mixed", " M app\n"), ("hard", "")] {
        operations::reset_to_commit(&fixture.runner, &fixture.repo, target.trim(), mode)
            .await
            .unwrap();
        assert_eq!(fixture.git(&["status", "--short"]).await, expected);
    }
    assert_eq!(
        fs::read_to_string(fixture.root().join("app")).unwrap(),
        "base\n"
    );
}

#[tokio::test]
async fn switch_restores_exact_staging_for_both_branches_and_preserves_manual_stash() {
    let fixture = BranchActionRepo::new().await;
    fixture.write("app", "manual stash\n");
    fixture.git(&["stash", "push", "-m", "manual"]).await;
    let manual = fixture.git(&["stash", "list", "--format=%H %gs"]).await;
    fixture.write("local.ignored", "do not move");
    fixture.git(&["checkout", "dev"]).await;
    let dev = fixture.edit("dev").await;

    fixture.switch("main").await.unwrap();
    assert!(fixture.git(&["status", "--short"]).await.is_empty());
    assert!(!fixture.root().join("untracked").exists());
    assert_eq!(
        fs::read_to_string(fixture.root().join("app")).unwrap(),
        "base\n"
    );
    let main = fixture.edit("main").await;
    fixture.switch("dev").await.unwrap();
    assert_eq!(fixture.diffs().await, dev);
    assert_eq!(
        fs::read_to_string(fixture.root().join("untracked")).unwrap(),
        "dev"
    );
    fixture.switch("main").await.unwrap();
    assert_eq!(fixture.diffs().await, main);
    assert_eq!(
        fs::read_to_string(fixture.root().join("untracked")).unwrap(),
        "main"
    );
    assert_eq!(
        fs::read_to_string(fixture.root().join("local.ignored")).unwrap(),
        "do not move"
    );
    assert!(fixture
        .git(&["stash", "list", "--format=%H %gs"])
        .await
        .ends_with(&manual));
    assert!(!fixture
        .git(&["stash", "list"])
        .await
        .contains("On main: GitGud"));
}

#[tokio::test]
async fn unsuccessful_checkout_restores_source_and_keeps_ignored_files() {
    let fixture = BranchActionRepo::new().await;
    let linked = fixture.linked("occupied").await;
    let before = fixture.edit("main").await;
    let error = fixture.switch("occupied").await.unwrap_err().to_string();
    assert!(error.contains("Checked out: main"), "{error}");
    assert_eq!(fixture.git(&["branch", "--show-current"]).await, "main\n");
    assert_eq!(fixture.diffs().await, before);
    assert!(fixture.git(&["stash", "list"]).await.is_empty());

    fs::write(Path::new(&linked.path).join("local.ignored"), "target").unwrap();
    fixture
        .runner
        .run(
            Path::new(&linked.path),
            None,
            &["add", "-f", "local.ignored"],
            None,
        )
        .await
        .unwrap();
    fixture
        .runner
        .run(
            Path::new(&linked.path),
            None,
            &["commit", "-m", "Track ignored name"],
            None,
        )
        .await
        .unwrap();
    fixture.git(&["branch", "clash", "occupied"]).await;
    fixture.write("local.ignored", "source");
    assert!(fixture.switch("clash").await.is_err());
    assert_eq!(fixture.diffs().await, before);
    assert_eq!(
        fs::read_to_string(fixture.root().join("local.ignored")).unwrap(),
        "source"
    );
}

#[tokio::test]
async fn switch_conflict_keeps_owned_snapshot_and_offers_retry() {
    use crate::git::switch_changes;

    let fixture = BranchActionRepo::new().await;
    fixture.git(&["checkout", "dev"]).await;
    let head = fixture.git(&["rev-parse", "HEAD"]).await;
    fixture.write("app", "unsaved dev\n");
    fixture.switch("main").await.unwrap();
    let snapshot = fixture.git(&["stash", "list", "--format=%H %gs"]).await;
    fixture.write("app", "committed change\n");
    fixture.git(&["commit", "-am", "Change same line"]).await;
    fixture.git(&["branch", "-f", "dev", "HEAD"]).await;

    let error = fixture.switch("dev").await.unwrap_err().to_string();
    assert!(error.contains("Checked out: dev"), "{error}");
    assert!(error.contains("Restore Saved Changes"), "{error}");
    assert!(fixture.git(&["status", "--short"]).await.contains("UU app"));
    assert_eq!(
        fixture.git(&["stash", "list", "--format=%H %gs"]).await,
        snapshot
    );
    assert!(
        switch_changes::has_saved_changes(&fixture.runner, &fixture.repo)
            .await
            .unwrap()
    );
    assert!(
        switch_changes::restore_saved_changes(&fixture.runner, &fixture.repo)
            .await
            .is_err()
    );

    // Clean the failed application and put dev back on its original base to allow a retry.
    fixture
        .git(&["restore", "--source=HEAD", "--staged", "--worktree", "app"])
        .await;
    fixture.git(&["checkout", "main"]).await;
    fixture.git(&["branch", "-f", "dev", head.trim()]).await;
    fixture.git(&["checkout", "dev"]).await;
    switch_changes::restore_saved_changes(&fixture.runner, &fixture.repo)
        .await
        .unwrap();
    assert_eq!(fixture.git(&["status", "--short"]).await, " M app\n");
    assert_eq!(
        fs::read_to_string(fixture.root().join("app")).unwrap(),
        "unsaved dev\n"
    );
    assert!(fixture.git(&["stash", "list"]).await.is_empty());
}

#[tokio::test]
async fn switch_saves_the_same_branch_separately_in_two_worktrees() {
    use crate::git::switch_changes;

    let fixture = BranchActionRepo::new().await;
    let linked = fixture.linked("linked").await;
    fixture.git(&["checkout", "dev"]).await;
    let first = fixture.edit("first checkout").await;
    fixture.switch("main").await.unwrap();

    let root = Path::new(&linked.path);
    fixture
        .runner
        .run(root, None, &["checkout", "dev"], None)
        .await
        .unwrap();
    assert!(!switch_changes::has_saved_changes(&fixture.runner, &linked)
        .await
        .unwrap());
    fs::write(root.join("app"), "second checkout\n").unwrap();
    fixture
        .runner
        .run(root, None, &["add", "app"], None)
        .await
        .unwrap();
    switch_changes::switch_and_restore(&fixture.runner, &linked, "linked")
        .await
        .unwrap();

    fixture.switch("dev").await.unwrap();
    assert_eq!(fixture.diffs().await, first);
    fixture.switch("main").await.unwrap();
    switch_changes::switch_and_restore(&fixture.runner, &linked, "dev")
        .await
        .unwrap();
    assert_eq!(
        fixture
            .runner
            .run(root, None, &["status", "--short"], None)
            .await
            .unwrap()
            .stdout,
        "M  app\n"
    );
    assert_eq!(
        fs::read_to_string(root.join("app")).unwrap(),
        "second checkout\n"
    );
}

#[tokio::test]
async fn worktree_removal_protects_open_main_dirty_untracked_and_locked_directories() {
    use crate::git::branch_tools;

    let fixture = BranchActionRepo::new().await;
    let linked = fixture.linked("worktree-branch").await;
    let linked_root = Path::new(&linked.path);
    let branch = fixture.git(&["rev-parse", "worktree-branch"]).await;
    let remove = |repo, path| branch_tools::remove_worktree(&fixture.runner, repo, path);

    assert!(remove(&fixture.repo, &fixture.repo.path).await.is_err());
    assert!(remove(&linked, &fixture.repo.path).await.is_err());
    assert!(remove(&linked, &linked.path).await.is_err());

    fs::write(linked_root.join("app"), "dirty").unwrap();
    let error = remove(&fixture.repo, &linked.path)
        .await
        .unwrap_err()
        .to_string();
    assert!(error.contains("modified or untracked"), "{error}");
    assert!(linked_root.exists());
    fs::write(linked_root.join("app"), "base\n").unwrap();
    fs::write(linked_root.join("untracked"), "new").unwrap();
    assert!(remove(&fixture.repo, &linked.path).await.is_err());
    assert!(linked_root.join("untracked").exists());
    fs::remove_file(linked_root.join("untracked")).unwrap();

    fixture
        .git(&[
            "worktree",
            "lock",
            "--reason",
            "keep this worktree",
            &linked.path,
        ])
        .await;
    let error = remove(&fixture.repo, &linked.path)
        .await
        .unwrap_err()
        .to_string();
    assert!(error.contains("locked"), "{error}");
    assert!(linked_root.exists());
    fixture.git(&["worktree", "unlock", &linked.path]).await;
    remove(&fixture.repo, &linked.path).await.unwrap();
    assert!(!linked_root.exists());
    assert_eq!(fixture.git(&["rev-parse", "worktree-branch"]).await, branch);
    assert_eq!(
        branch_tools::list_worktrees(&fixture.runner, &fixture.repo)
            .await
            .unwrap()
            .len(),
        1
    );
}
