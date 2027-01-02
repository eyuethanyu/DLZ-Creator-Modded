# DLZ Creator upstream decisions

Last checked against **v0.11.0** on [fork main](https://github.com/eyuethanyu/DLZ-Creator-Modded/commit/d651d13) (`d651d13`) and **v0.12.0** on [upstream develop](https://github.com/Oulsen/DLZ-Creator-Modded/commit/1a63372) (`1a63372`). The review includes open fork work. Issue and PR numbers below refer to the fork.

Recommend **Yes** for fixes and additions that benefit full-size and XS owners while preserving Mackie workflows, saved settings and familiar controls. Prefer opt-in behavior for changes to sound, routing or layout. Record why any replacement is necessary and how existing users keep their setup. **Hold** means a named question needs an answer. **No** means keep the current change in the fork.

For **Yes** items, ⏳ Pending means the change still needs an upstream submission. Mark it ✅ Submitted and link the upstream PR or shared findings when posted. A dash (—) means no submission is planned under the current recommendation.

## Mixer changes

| Change | Fork status | Recommend upstream? | Submitted upstream? | Reason and next decision |
| --- | --- | --- | --- | --- |
| [EQ preset overwrite #11](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/11) | [PR #19](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/19) merged, #11 open | **Yes** if reproduced | ⏳ Pending | The PC recall test passed on both model flags. Trace the stock same-name save, stored gain and recall after restart before proposing a fix. The #13 importer uses a separate writer. |
| [Spectrum modes #4](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/4) | [PR #7](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/7) merged | **Yes** | ⏳ Pending | Off, Pre-EQ and Post-EQ add a listening comparison on screen. Map the old On setting to the original tap and verify the displayed signal on both models. |
| [Channel and main ten-band EQ #1](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/1) | [PR #8](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/8) merged, #22 adds layout choice | **Hold** | — | #17 now offers a four-band view. Ten filters still occupy processing slots. Verify headroom and unchanged sound on old mixes before proposing expanded EQ. |
| [Selectable EQ band count #17](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/17) | [PR #22](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/22) merged, 3–10 bands, default 10 | **Yes** with changes | ⏳ Pending | Start upstream at four for new setups. Retain the active count on upgrade. Lowering the count preserves values but immediately bypasses higher filters, so warn before the sound changes. Check the new control in upstream’s redesigned Settings. |
| [Headphone EQ #2](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/2) | [PR #9](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/9) merged | **Yes** | ⏳ Pending | Per-jack correction adds a monitoring option. Verify bypass by default, independent recall on four full-size and two XS jacks, and isolation from Main and recordings. |
| [Squiglink EQ import #13](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/13) | [PR #18](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/18) merged | **Yes** | ⏳ Pending | Card and paired-browser imports include preview and confirmation. Check recall after restart on both models and warn if #17 would bypass imported filters. Keep compatible targets available with stock EQ. |
| [Test oscillator #14](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/14) | [PR #20](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/20) open, sine only | **Hold** | — | Host checks cover routing. Mixer playback is gated pending DSP verification. Confirm local start at low level, selected outputs only, isolation from recording and network sends, and automatic stop on control loss, recall or sleep on both models. |
| [Pink noise #24](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/24) and [white noise #25](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/25) | Proposed separately | **Hold** | — | Both help with system checks. Wait for #14’s output and stop tests, then measure each signal’s peak and average levels and require a fresh start when changing sources. |
| [60-band analyzer #6](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/6) | #5 simulation favors 20 bands | **Hold** | — | All simulated 60-band candidates missed bass, timing or integration targets. Keep 20 bands until a calibrated candidate passes under mixer load and the owner selects a backend. |

## Fixes bundled with features

| Change | Fork status | Recommend upstream? | Submitted upstream? | Reason and next decision |
| --- | --- | --- | --- | --- |
| Clear queued readings when switching spectrum taps | In #7, branch commit `2dfc30e` | **Yes** with #4 | ⏳ Pending | Prevent readings from the previous tap appearing under the new label on the mixer and browser. |
| Validate recalled EQ together and handle delayed selector feedback | In #8, branch commit `72a66d6` | **Hold** | — | Check whether four-band recall or the existing full-size selector exhibits either problem independently. Split out any confirmed stock fix. |
| Serialize headphone imports and preserve pending corrections | In #9, branch commits `8ae9db6` and `c5525fc` | **Yes** with #2 | ⏳ Pending | Protect saved work when profiles are missing, invalid or imported concurrently. Include upstream's newer SD and USB settings restore paths in recall checks. |
| Release-note fallback links and download source checks | Merged with fork distribution changes | **No** as bundled | — | The destination depends on the fork. Reconsider a standalone fix if upstream can reproduce incorrect links or accept downloads from another distribution. |
| Verify preset writes and recover from failed EQ imports | In [PR #18](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/18) | **Yes** with #13 | ⏳ Pending | Recheck the destination before writing and restore headphone settings on failure. Test competing edits and storage failures independently of the stock overwrite report. |
| Settings compatibility fixtures and test reliability | In [PR #26](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/26) | **Hold** | — | Compare upstream’s [restore tests](https://github.com/Oulsen/DLZ-Creator-Modded/pull/419) with the fork’s fixtures. Share only missing cases reproducible with upstream settings. Check whether the OSC retry test still fails there. |

## Research and fork operations

| Change | Fork status | Recommend upstream? | Submitted upstream? | Reason and next decision |
| --- | --- | --- | --- | --- |
| [Flexible input routing #3](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/3) | Stereo selector found in existing mod | **Hold** | — | The full-size stereo strips already offer Channel Source in Pro and Standard. Verify XS behavior and recall before proposing any missing assignment. Check upstream’s paired-browser controls for overlap. |
| [Analyzer benchmark #5](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/5) | Simulation reported, investigation open | **Yes** for findings | ⏳ Pending | Share the measured tradeoffs and workload, labeling simulation results separately from mixer measurements. Include reproducible bass and timing checks for #6. |
| [v0.10.0 release #10](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/10) and [signing and installer #12](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/12) | Merged | **No** | — | Fork version, release links, signing identity and fresh-install requirement belong to this distribution. Evaluate any independent installer fix separately. |
| [Main-only workflow #15](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/15) and [agent guidance #16](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/16) | Merged | **No** | — | These describe how the fork is managed. Upstream takes contributions through develop. |
| [PR #26](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/26) signed releases on version merges and [PR #27](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/27) Discord removal | Merged | **No** | — | The fork controls its publication process and announcement channels. Upstream recently revised its own [release announcement](https://github.com/Oulsen/DLZ-Creator-Modded/pull/477). |
| [PR #21](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/21) upstream tracker and [PR #23](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/23) submission markers | Merged | **No** | — | The recommendations and submission history belong to this fork. |

## Updating the list

On each review, compare fork main, open issues, PRs and local work with upstream develop. Record each branch's `VERSION` and commit in the checkpoint above. Refresh the commits when reviewing new work, even within a version. Skip a PR if the only change would be recording the tracker’s own merge.

Add one row per distinct decision, including standalone fixes inside larger PRs. Update existing rows as evidence changes. Keep the reason for a reversal, retain submission links and record the outcome beside each link (open, merged, declined or superseded). Check upstream's current [contribution guide](https://github.com/Oulsen/DLZ-Creator-Modded/blob/develop/CONTRIBUTING.md) before proposing work.
