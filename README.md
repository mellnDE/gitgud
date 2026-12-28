# GitGud

A fast, visual, cross-platform Git GUI and multi-repository project manager for **macOS**, **Windows**, and **Linux** — built with **Tauri v2**, **Rust**, and **React**.

[![CI](https://github.com/mellnDE/gitgud/actions/workflows/ci.yml/badge.svg)](https://github.com/mellnDE/gitgud/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/mellnDE/gitgud?color=3b82f6)](https://github.com/mellnDE/gitgud/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)

---

## Features

- **Multi-Repo Project Dashboard**: Track all your local repositories in one place with live branch badges, **ahead (`↑`) / behind (`↓`)** counters, dirty file indicators, quick Fetch/Pull/Push actions, and **Fetch All**.
- **Flexible Repository Onboarding**: Add existing folders, recursively scan a projects directory, clone directly from any SSH/HTTPS remote URL, or initialize a new local repo and link it to a remote (`GitHub`, `GitLab`, `Gitea`, `Forgejo`, self-hosted).
- **Changes & Diff Viewer**: Stage/unstage individual files or individual hunks, switch between **Unified** and **Side-by-Side (Split)** diffs with syntax highlighting, compose commits with Conventional Commit prefixes, and amend previous commits.
- **Conflict Assistant**: Highlights conflicted files during merge/rebase/cherry-pick with one-click *Use Ours*, *Use Theirs*, *Open in Editor*, *Mark Resolved*, and *Continue / Abort*.
- **Interactive Commit Graph**: Smooth SVG branch & merge lane tree with ref badges, branch filtering, search, commit inspector with inline file diffs, plus *Create Branch*, *Create Tag*, *Cherry-Pick*, *Revert*, and *Reset (Soft / Mixed / Hard)*.
- **Activity Graph & Contribution Heatmap**: 52-week GitHub-style calendar heatmap (per repository or across **all tracked projects combined**) with weekday labels, clickable Gitea-style **day contribution feed** (branch/repo context, relative time, clickable SHA jumping to Graph), commit frequency charts (Daily / Weekly / Monthly), and streak KPIs.
- **Branch, Remote & Tag Management**: Create, switch, rebase, rename, and delete local branches. Merge local or fetched remote branches into the checked-out branch, then push separately. Check out remote-tracking branches and delete remote branches when the server allows it. Add, edit, or remove remotes and create, push, or delete tags.
- **Stash Manager**: Create stashes (including untracked files), inspect live stash diffs, apply, pop, branch from stash, or drop.
- **Files Repository Browser, History & Blame**: GitHub/GitLab/Gitea-style repository browser enabled by default with **Local vs. Remote** snapshot toggle, breadcrumbs, rendered **README** preview, **About** sidebar (description, remote link, stats, languages, sync status), code viewer, and integrated **Git Blame** & **File History** (`--follow`).
- **Repo Analytics**: Top contributors breakdown, language distribution bar, and file churn hotspots.
- **Git Command Log & Mini Console**: Transparent live log of every Git command GitGud runs (with exit status, duration, and expandable output) plus an interactive `git` command prompt.
- **Customizable & Hideable Workspace**: Toggle any module tab or dashboard widget on/off via **Customize View**, switch 1-click presets (**Minimal**, **Standard**, **Power-User**), resize UI scale (`Cmd/Ctrl +`, `−`, `0`), collapse the sidebar (`Cmd/Ctrl+B`) or command drawer (`` Cmd/Ctrl+` ``), use the Command Palette (`Cmd/Ctrl+K`), and choose **Dark**, **Light**, or **System** theme.
- **Live Sync**: Debounced filesystem watcher for instant status updates plus configurable background **Auto-Fetch** (default every 5 minutes, pausable).

---

## Download

Pre-built binaries are published automatically on the [GitHub Releases](https://github.com/mellnDE/gitgud/releases/latest) page:

| Platform | Architecture | Installer |
| --- | --- | --- |
| **macOS** | Apple Silicon (`aarch64`) | `GitGud_*_aarch64.dmg` |
| **macOS** | Intel (`x86_64`) | `GitGud_*_x64.dmg` |
| **Windows** | 64-bit (`x64`) | `GitGud_*_x64-setup.exe` / `GitGud_*_x64_en-US.msi` |
| **Linux** | 64-bit (`x64`) | `.AppImage` / `.deb` / `.rpm` |

### Prerequisites & SSH Agents

GitGud uses your system `git` installation so your existing SSH keys, GPG commit signing, `.gitconfig`, and Git Credential Manager work seamlessly.

- **Automatic SSH Agent Discovery**: On macOS and Linux, GitGud imports `SSH_AUTH_SOCK` and `PATH` from your login shell and auto-detects running sockets from **Bitwarden**, **1Password**, **Secretive**, **GNOME Keyring**, and **GPG Agent** (selectable under **Settings → SSH Agent**). On Windows, GitGud uses `C:\Windows\System32\OpenSSH\ssh.exe` when available so named-pipe agents (Bitwarden / 1Password / OpenSSH) work out of the box.
- **SSH Host Keys**: New SSH host keys are accepted automatically on first connection (`StrictHostKeyChecking=accept-new`) while still blocking changed keys (configurable in **Settings**).

### Fetch over HTTPS and push over SSH

In **Branches & Remotes**, edit a remote and choose **Suggest HTTPS for fetch**. Compare the suggested URL with the HTTPS clone URL from your Git host. GitGud keeps the SSH Push URL, and you can test HTTPS read access before saving. Private repositories need HTTPS credentials that your Git credential helper can supply.

Leave **Include SSH remotes in background auto-fetch** off to skip SSH fetches while still fetching split remotes over HTTPS. Pushes use SSH and still follow your SSH agent's approval rules.

### Import from Gitea in Firefox

With the [Gitea GitHub Theme add-on](https://github.com/mellnDE/gitea-github-theme-firefox/releases) installed, open a repository on Gitea and choose **Code → Open with GitGud**. On Linux, launch GitGud once after installation to register the link.

Review or change the destination, fetch URL, and optional push URL in GitGud before clicking **Clone & Track**. When both URLs are available, GitGud clones and fetches over HTTPS and sets the SSH URL as the push URL for `origin`. If a push URL is absent, Git uses the fetch URL. Git's local credential helper handles HTTPS authentication for private repositories.

### Branch tools in Canary

In **Branches, Remotes & Tags**, **Create & Publish** lets you choose a starting ref and a Push remote. Local branches without an upstream can also be published from the branch list. Use **Compare Branches** to review commits and open the pull request page for two fetched branches on the same host. **Reflog & Recovery** creates a local branch at a past HEAD entry. **Worktrees** lists working directories and can add one for an existing or new branch. See the [Canary branch tools plan](docs/canary-branch-tools.md).

### In-App Updates & Canary Channel

Starting with **`v0.1.2`**, GitGud supports signed **in-app auto-updates** (**Settings → GitGud Updates**) for **macOS**, **Windows**, and **Linux (AppImage)**:

- **Stable & Canary Channels**: Toggle **Allow canary releases** in **Settings → GitGud Updates** to check bleeding-edge builds from the `canary` branch alongside **Stable**, and install or switch between either channel directly in-app.
- **macOS Gatekeeper (first manual install only)**: After dragging `GitGud.app` into `/Applications`, run once in Terminal:
  ```bash
  xattr -cr /Applications/GitGud.app
  ```
  Subsequent in-app updates do not set the browser quarantine flag, so `xattr -cr` does not need to be repeated.
- **Windows SmartScreen**: Click **More info** → **Run anyway** on the initial installer prompt.
- **Linux (`.deb` / `.rpm`)**: In-app update check links directly to the GitHub Release page for package manager upgrades.

---

## Development

### Requirements

- [Node.js](https://nodejs.org/) 22+ & [pnpm](https://pnpm.io/) 10+
- [Rust](https://rustup.rs/) (stable toolchain)
- `git` on `PATH`
- Platform-specific [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) (on Ubuntu/Debian: `libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev patchelf`)

### Run Locally

```bash
# Install frontend dependencies
pnpm install

# Run the desktop app in development mode
pnpm tauri dev

# Run frontend typecheck, tests & production bundle
pnpm typecheck
pnpm test
pnpm build

# Run Rust formatting, linter & full Git integration test suite
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml

# Build native release package for your OS
pnpm tauri build
```

---

## License

MIT © [mellnDE](https://github.com/mellnDE)
