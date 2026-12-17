# Owner brief: what was asked for, in the owner's words

This file is the yardstick for the final review. It records the owner's requests verbatim and the decisions the owner took. It does not record how the project interpreted them; that is in `GRAND_PLAN.md` and the plans, and is what the final review judges against this file.

## The original request (2026-12-16, verbatim)

> I wish to get a simulation prototype of the system first, please plan a 3D simulation, software stack is your's to decide, aim for a stack that can do the job well and let you need less effort for it.
> it should be able to play a DCM table with meaningful results using solid mediens(such as sticks, the details like springs or not is up to you to weight them), using a contraption that can be made in real-world.
> for the end program, I wish to have an interactive viewer, it should at least have sliders for nodes, stick thickness, and other useful options you can think of, a way for testing the computation itself, and a way to view the physical datas
>
> your job is to complete the grand plan that defines the contract for each sub category, then make a workflow to let each sub-cat has their own plan agent(Fable high) to make the detailed plan, several implementer(Opus high), and several reviewer(Opus high)
>
> please stay communicative with me throughout the planning.

Context the owner works in: the repository's layer notes (`L0-goal/` to `L5-readout-and-proof/`), `README.md`, and `sources/`. The system is a physical machine meant to take over the heavy step of an EEG analysis pipeline (the spectral DCM fit of Paper 2).

## Decisions the owner took (answers to questions, verbatim where free text)

| Date | Question put to the owner | Owner's answer |
|---|---|---|
| 12-16 | What "play a DCM table" means | "Play + fit back": table in, cross-spectra out and checked against a digital DCM prediction, plus a fitting loop that recovers the table from spectra |
| 12-16 | How links become one-way | "Powered sticks + passive compare" |
| 12-16 | How closely to copy the DCM's inner structure | "Both, switchable" (one mass per population, and one resonator per region) |
| 12-16 | What to check against | "Own reference + loader slot" for SPM files |
| 12-16 | Which workshop the default parts should assume | "No constraint yet" |
| 12-16 | Stop after planning for a review? | "straight though, but send the key decisions to me as soon as you got the plan" |
| 12-16 | Team size | "show me your sub-category split first, in my picture the matters that are linked together should be the same cat"; then accepted the five-category split and the standard team |
| 12-16 | Git | Branch, one commit per sub-category after its review passes |
| 12-16 | Improvements to the plan | Accepted all four: physics spike first; tests locked first and fixes re-checked; machine reviewed in two gates with the reduced variant last; small corrections |
| 12-17 | D1: which delay model the machine is judged against, after the spike showed SPM's delay operator cannot be copied | "let's do a": the machine's own physical delays |
| 12-17 | D2: judge the imperfect-parts test on a calibrated machine? D3: keep the precision default design? | "please proceed with your recommendations" (D2: judge calibrated, show both numbers; D3: keep the precision default) |

## The final review the owner asked for (2026-12-17, verbatim)

> and also add one Fable reviewer at the very end, focused on functionality and correctness, as in the solution actually fits the needs, not tuning the needs, or interpret it looser, to fits the solution
