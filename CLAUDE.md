# DLZ Creator Modded

Reverse engineering and modding the Mackie DLZ Creator and DLZ Creator XS (Allwinner A40i,
Armbian/Ubuntu 22.04 armhf; one firmware for both, the factory marks an XS with `/root/.dlzlite`).
Mods run from a microSD clone of the eMMC; the eMMC stays stock. Our dump and test mixer are an XS;
the full-size runs the same firmware (build 1731); one owner's full-size installed and ran v0.1.0, another's runs a recent version (v0.7.0 [guess])
(`notes/hardware.md`, "Full-size DLZ Creator").

## Read first

- `notes/architecture.md`: how the software fits together (start here)
- `notes/modding-guide.md`: ground rules, hook points, dev loop
- `notes/system.md`, `notes/components/*.md`, `notes/hardware.md`, `notes/mod.md`, `notes/updates.md` for details
- `notes/open-questions.md` before assuming anything tagged **[guess]**
- `docs/CODING-STANDARDS.md` before writing or changing code

Code follows `docs/CODING-STANDARDS.md`, which applies to new and changed lines. In practice:
- Comments say why, never the history of a change, and carry no `#N:` labels.
- Functions fit on a screen, and state does not live on function objects.
- Errors are never swallowed silently, and every failure falls back to stock.
- Nothing new depends on anything that is not on the card.

Its section 0 lists the text that is frozen and must never be reformatted or "cleaned up":
- the `patch.py` anchors
- the hash-pinned guard files
- `dlzmod-update`'s guard list and gate lines

Lint with the root configs (`eslint.config.js`, `ruff.toml`, `.shellcheckrc`), and run no
formatter over existing code. Where existing code is far from the standards, follow
the refactor plan in issue #354, not a drive-by rewrite.

Keep these notes current: when a fact is learned or verified, update the note and its confidence
tag (**[device]** / **[static]** / **[guess]**) instead of leaving it in the conversation.

## Hard rules

- Never write to the eMMC or to the dump. Analysis is read-only (`install/mount-ro.sh`).
- Never run Mackie updaters from SD; never touch the GD32 (firmware, markers, openocd); never
  add or remove `/root/.dlzlite` (it picks the GD32/FPGA firmware per model).
- Every mod must be reproducible via `install/build-sd.sh` from a clean dump.
- **Both models, always**: every feature is built for the XS and the full-size. One model only is
  never decided alone: if a model cannot have it (other hardware, no room), stop and ask the
  maintainer before building, say so at the top of the report, not only in PR text, and give the
  other model its own issue in the next milestone. Only an XS is at hand for tests: code that is the
  same for both models ships to both, tested on the XS, with no separate full-size check issue and
  no release waiting on one; a full-size problem comes in as a `MOD BUG`. Code that differs per
  model (`.dlzlite`, `LITE_MODE` branches) says in its PR what the full-size path was checked with.
- Nothing new or changed runs on the mixer or lands on a card (mod changes, `install/**`, U-Boot
  scripts, `uboot.env`, initramfs, installer, spikes, rebuilt images) before the `device-review`
  skill has run: on a PR that changes what runs on the mixer, after `/code-review` and its fixes and
  before the drop-in and the merge (below); on an image, spike or card, for what no merged PR's review
  covered (build scripts, the card, the installer, a spike): as much review as the change's risk tier
  asks for (no agent for tests-covered changes and other mod logic, which Claude reads against the
  skill's brick checklist; 1 blind brick reviewer for a sensitive path; 2 reviewers, all at once,
  for new write paths and boot routes; the brick angle is part of every review), claims verified,
  findings fixed or consciously accepted. Reviews are kept lean (Pro plan): no more agents than the
  tier asks, `model: sonnet` unless the skill names Opus.
- Card rehearsals (`tests/README.md`: card images, minutes each) only for what the mixer must not
  be the first to try: failure, restore and power-cut paths, new write paths, the brick angles. What
  a normal run on the mixer shows (a name, a text, a screen, an update or install that goes through)
  is tested on the mixer itself, after the fast tests, the sandbox and the device review. Say why
  before starting a rehearsal.
- `VERSION` is the mod version shown in Settings and on the installer's screens (`v0.1.0` .. `v9.99.99`);
  bumped by PR into `main` for the next cycle (below); a new version is released only when
  functionality is added or changed, not for cosmetic tweaks.
- The install guide (`docs/INSTALL.md`) shows the installer's screens (`docs/images/install/`, with
  the version sticker). When an installer text, its look or `VERSION` changes: copy changed texts
  into `dev/installer-mockup.py`, re-render with `--no-sheet docs/images/install`, and read the guide
  against the change. `--check docs/images/install` (WSL) says whether the screens are current.
- The roadmap lives in the fork's issues (`eyuethanyu/DLZ-Creator-Modded`).
  Read the issue and all its comments before starting work (life cycle, labels and milestones:
  `docs/DEVELOPMENT.md` "GitHub workflow"). Title `(DLZ FEATURE|DLZ BUG|MOD FEATURE|MOD BUG|DEV) ...`
  in plain language, no technical terms (DLZ FEATURE = something the mod lets the mixer do, MOD
  FEATURE = the mod itself: install, updates, safety, support; DLZ BUG = stock Mackie
  behaviour, MOD BUG = caused by the mod; DEV = our own tools: tests, reviews, the dev card, build
  and release scripts, CI, features and bugs alike, never in the changelog; a new feature request
  starts as DLZ FEATURE until triage says otherwise; the type label matches the prefix:
  `dlz-feature`, `dlz-bug`, `mod-feature`, `mod-bug`, `dev`), or
  `(ANALYSIS) ...?` for an idea that first needs research (label `analysis`); lasting knowledge lives
  in the topic notes and the body points to it, work details of one issue go into its own body (a
  collapsed `<details>` block under "Technical notes"). Ask the owner before creating any new
  issue. Never post Mackie code or dump secrets in issues. Keep fixes to unshipped changes with
  the work that introduced them. Use `MOD BUG` for a defect in a released version and `DLZ BUG`
  for stock Mackie behaviour.
- Start every branch from fresh `origin/main`. Target `main` with every PR, including docs,
  fixes, version bumps, patches and release preparation. Push only the work branch. Related
  milestone issues can share a PR with one commit per issue and a device review at the highest
  applicable tier. Give each new write path or boot route its own PR.
- Open a draft with `Refs #N` for each related issue. Get a fresh, independent agent review on
  every PR, including docs. Post the verdict, findings and reviewed commit as a PR comment.
  Fix findings on the branch and have the new diff reviewed. Mark ready after a positive review
  and green checks. Only the owner gives final approval and merges.
- Changes that run on the mixer also need device review of the final diff and the applicable
  mixer checks before merge (`docs/DEVELOPMENT.md`, "On the mixer before the merge"). Repeat
  the checks affected by any fixes. Record missing hardware checks explicitly.
- After a verified merge into `main`, comment on completed feature and bug issues with the PR,
  commit, target version and outstanding tests. Close them as **Fixed in main**. Leave incomplete
  work, research and checklist references open. Mark **Released** only after publication.
- Start the next cycle with a dedicated `VERSION` bump PR into `main` (`docs/vX.Y.Z-bump`).
  It opens the newest `## vX.Y.Z` section of `CHANGELOG.md`. Each PR completing a user-facing
  milestone issue adds its title in order (DLZ FEATURE, DLZ BUG, MOD FEATURE, MOD BUG) and updates
  the README's "What the mod does" when needed. Docs-only fixes need no version or tag.
- Before a release, review all changes on `main` since the last published tag and check the
  milestone, version and changelog. If files need edits, send a short-lived preparation PR to
  `main` for owner review and merge. Build and test the final `origin/main` tip. If it moves,
  rebuild and retest. Run `release.sh ready` immediately before the maintainer pushes an annotated
  version tag on that tested commit. A tag creates a draft. Keep
  signing approval, file comparison, mixer acceptance and publication separate
  (`docs/DEVELOPMENT.md`, "Releases" and "Patches").
- `dumps/` and `build/` are private and git-ignored. Never commit Mackie binaries, dumps or `.upd`
  files; in notes, describe Mackie code and point to it (file, function, search string), never paste
  it. Names, paths, settings, message fields and `patch.py`'s anchors are fine; copied code lines are not.
- Never write secrets from the dump into notes or output (password hashes, SSH keys, Wi-Fi
  credentials, the `lock` value, personal emails in `package.json`): state presence only.

## UI sandbox (the dev page, http://127.0.0.1/)

- "The dev page" / "the sandbox" = Mackie's mixer UI running on this PC in the device layout, with
  the mod's patches. Start, re-patch, screenshots and stop: the `ui-sandbox` skill
  (`.claude/skills/ui-sandbox/`). Always stop it with the skill's `stop`: ending the background
  task alone leaves node.exe on ports 80/89.
- Details and limits: `notes/modding-guide.md`, section "PC sandbox".

## Working with the dump (WSL)

- The rootfs lives in `/root/dlz/orig.img` in WSL distro **Ubuntu** (not the default
  `docker-desktop`). Mount, from the repo root: `wsl -d Ubuntu -u root -e bash install/mount-ro.sh`
  → `/mnt/dlz`.
- From Git Bash, set `MSYS_NO_PATHCONV=1` or `/mnt/...` paths get mangled.
- WSL drops the mount when the distro idles out: keep it alive with a background
  `wsl -d Ubuntu -u root -e sleep 7000`, or remount.
- Available in WSL: strings, readelf, objdump, file, python3 (Pillow), debugfs, dtc, qemu-user, ffmpeg,
  dosfstools. Not: node, rg, jq.
- Device binaries from the dump run under emulation, read-only:
  `QEMU_LD_PREFIX=/mnt/dlz LD_LIBRARY_PATH=$L/blas:$L/lapack:$L qemu-arm /mnt/dlz/usr/bin/<tool>` with
  `L=/mnt/dlz/usr/lib/arm-linux-gnueabihf` (blas/lapack are absolute `/etc/alternatives` links).
- Bundles `/srv/server.js` and `/srv/app.js` are minified one-liners: search with
  `grep -o ".\{40\}ANCHOR.\{40\}"`, never print whole lines.
