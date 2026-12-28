# Canary plan for branch tools

The Canary groups the new actions under **Branches, Remotes & Tags**. The stable channel keeps its own release workflow.

1. **Create and publish.** Pick a starting branch or commit, choose the remote and decide whether to switch to the new local branch. If publishing fails, keep the branch and offer a retry from the local branch list. Only create a remote branch or accept an identical tip on retry. An existing remote branch with a different tip must stay intact.
2. **Compare and open a pull request.** Compare two fetched or local refs and show the commit counts and recent commits on the source side. Offer a link to the GitHub, Gitea or Forgejo compare page when both refs come from the same remote. The host handles sign-in and submission.
3. **Recover from the reflog.** Show recent entries from the current worktree's HEAD reflog. Recover an entry by creating a new local branch at its commit.
4. **Manage worktrees.** List linked working directories and open them in the file manager. Add a worktree from an existing branch or create a branch in a new directory. Git checks whether the destination and branch are available.

Check the frontend and Rust tests, including a rejected publish against an occupied remote branch and a worktree with a space in its path. Build the signed Canary for Linux, Windows and both macOS architectures. Keep the release as a draft until it is approved for publication.
