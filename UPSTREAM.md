# DLZ Creator upstream decisions

Last checked against **v0.10.0** on [fork main](https://github.com/eyuethanyu/DLZ-Creator-Modded/commit/e9e4779) (`e9e4779`) and **v0.10.0** on [upstream develop](https://github.com/Oulsen/DLZ-Creator-Modded/commit/e86e8fc) (`e86e8fc`). The review includes open fork work. Issue and PR numbers below refer to the fork.

Recommend **Yes** for fixes and additions that benefit full-size and XS owners while preserving Mackie workflows, saved settings and familiar controls. Prefer opt-in behavior for changes to sound, routing or layout. Record why any replacement is necessary and how existing users keep their setup. **Hold** means a named question needs an answer. **No** means keep the current change in the fork.

For **Yes** items, [ ] Pending means the change still needs an upstream submission. Mark it [x] Submitted and link the upstream PR or shared findings when posted. A dash (—) means no submission is planned under the current recommendation.

## Mixer changes

| Change | Fork status | Recommend upstream? | Submitted upstream? | Reason and next decision |
| --- | --- | --- | --- | --- |
| [EQ preset overwrite #11](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/11) | [PR #19](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/19) open, diagnostic work | **Yes** if reproduced | [ ] Pending | Users expect recall to load their latest save. Confirm where the old values persist, then propose the smallest fix with a save, overwrite and recall test. |
| [Spectrum modes #4](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/4) | [PR #7](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/7) merged | **Yes** | [ ] Pending | Off, Pre-EQ and Post-EQ add a listening comparison on screen. Map the old On setting to the original tap and verify the displayed signal on both models. |
| [Channel and main ten-band EQ #1](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/1) | [PR #8](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/8) merged | **Hold** | — | Offer extra bands alongside a familiar four-band starting view. Verify old mixes sound the same, extra bands start neutral and the mixer has processing headroom. Consider with #17. |
| [Selectable EQ band count #17](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/17) | Proposed, default 10 | **Yes** with changes | [ ] Pending | Use four for the upstream starting layout. Preserve existing active bands on upgrade and retain values when reducing the count. Explain any audible change before applying it. |
| [Headphone EQ #2](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/2) | [PR #9](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/9) merged | **Yes** | [ ] Pending | Per-jack correction adds a monitoring option. Verify bypass by default, independent recall on four full-size and two XS jacks, and isolation from Main and recordings. |
| [Squiglink EQ import #13](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/13) | [PR #18](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/18) open | **Yes** | [ ] Pending | Optional card and paired-browser import saves manual entry. Check unsupported filters, preview and overwrite confirmation, including #11. Offer compatible targets independently of expanded EQ. |
| [Test oscillator #14](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/14) | [PR #20](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/20) open | **Hold** | — | Useful for line checks. Verify explicit local start, low initial level, selected outputs only and automatic stop on exit, recall or loss of control on each model. |
| [60-band analyzer #6](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/6) | Awaiting #5 and owner choice | **Hold** | — | Decide after measuring the cost under load. Preserve the current analyzer as a fallback if the higher resolution compromises responsiveness or audio. |

## Fixes bundled with features

| Change | Fork status | Recommend upstream? | Submitted upstream? | Reason and next decision |
| --- | --- | --- | --- | --- |
| Clear queued readings when switching spectrum taps | In #7, branch commit `2dfc30e` | **Yes** with #4 | [ ] Pending | Prevent readings from the previous tap appearing under the new label on the mixer and browser. |
| Validate recalled EQ together and handle delayed selector feedback | In #8, branch commit `72a66d6` | **Hold** | — | Check whether four-band recall or the existing full-size selector exhibits either problem independently. Split out any confirmed stock fix. |
| Serialize headphone imports and preserve pending corrections | In #9, branch commits `8ae9db6` and `c5525fc` | **Yes** with #2 | [ ] Pending | Protect saved work when profiles are missing, invalid or imported concurrently. Include upstream's newer SD and USB settings restore paths in recall checks. |
| Release-note fallback links and download source checks | Merged with fork distribution changes | **No** as bundled | — | The destination depends on the fork. Reconsider a standalone fix if upstream can reproduce incorrect links or accept downloads from another distribution. |

## Research and fork operations

| Change | Fork status | Recommend upstream? | Submitted upstream? | Reason and next decision |
| --- | --- | --- | --- | --- |
| [Flexible input routing #3](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/3) | Investigation open | **Hold** | — | Share verified source mappings by model. Assess any routing feature separately once stock assignments, linked channels and recall are understood. |
| [Analyzer benchmark #5](https://github.com/eyuethanyu/DLZ-Creator-Modded/issues/5) | Investigation open | **Yes** for findings | [ ] Pending | Share reproducible performance measurements with model and workload. Evaluate the production choice under #6. |
| [v0.10.0 release #10](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/10) and [signing and installer #12](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/12) | Merged | **No** | — | Fork version, release links, signing identity and fresh-install requirement belong to this distribution. Evaluate any independent installer fix separately. |
| [Main-only workflow #15](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/15) and [agent guidance #16](https://github.com/eyuethanyu/DLZ-Creator-Modded/pull/16) | Merged | **No** | — | These describe how the fork is managed. Upstream takes contributions through develop. |

## Updating the list

On each review, compare fork main, open issues, PRs and local work with upstream develop. Record each branch's `VERSION` and commit in the checkpoint above. Refresh the commits even when the versions stay the same.

Add one row per distinct decision, including standalone fixes inside larger PRs. Update existing rows as evidence changes. Keep the reason for a reversal, retain submission links and record the outcome beside each link (open, merged, declined or superseded). Check upstream's current [contribution guide](https://github.com/Oulsen/DLZ-Creator-Modded/blob/develop/CONTRIBUTING.md) before proposing work.
