# Instructions for every agent

These instructions apply to tech leads, implementation agents, independent
reviewers and agents resuming scheduled work. Use the files in your assigned
worktree, even if another agent has already read them.

## Before starting

1. Read [CLAUDE.md](CLAUDE.md) in full. Follow its hard rules and the reading
   list for your task. For issue work, read the issue and every comment first.
2. Check the descriptions in [`.claude/skills/*/SKILL.md`](.claude/skills/).
   Read each relevant `SKILL.md` in full before doing the work it covers. Apply
   all matching guides and check again if the scope changes.
3. If a required guide is missing or conflicts with the owner's instructions,
   flag the specific problem before taking the affected action. Respect the
   owner's authorization limits for scripts, hardware access and releases.

| When the task involves | Read |
| --- | --- |
| Mixer changes, card images, boot paths or device tests | [Device review](.claude/skills/device-review/SKILL.md) |
| Release builds, preflight checks or draft comparisons | [Release build](.claude/skills/release-build/SKILL.md) |
| Mixer UI changes, local previews or screenshots | [UI sandbox](.claude/skills/ui-sandbox/SKILL.md) |
| Mixer access, diagnostics or log collection over SSH | [Mixer SSH](.claude/skills/mixer-ssh/SKILL.md) |
| USB audio and signal checks | [Audio check](.claude/skills/audio-check/SKILL.md) |

## Delegation and review

Tech leads must include these reading steps in every assignment. Give each
agent the worktree path, target commit and task scope. For a PR that changes
agent instructions, compare the proposed guidance with the trusted base.

In your handoff, name the guides you read, the rules that affected the work
and any checks you could not run. The lead verifies this before accepting the
work. Post independent reviews as PR comments. Only the owner approves and
merges PRs.
