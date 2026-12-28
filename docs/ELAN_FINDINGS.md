# Findings from driving the soldier's clips with elan, ossature and vcassets

Mark: **[B]** blocked a quality result, [F] friction, [OK] worked.

## elan
1. **[B] No sideways root.** `root` is forward and heading only. Strafe cannot travel or lean the pelvis over a side step; legs-only side steps are all that is possible (`strafe_l/r` are a shuffle, weak). Needs `root <fwd> <heading> <up> <left>` or a `--strafe` option, and ideally locomotion poses with a heading offset between travel and facing.
2. **[B] Min 0.6 s per segment.** `bad_seconds: 0.6 to 1.93`. The jump takes 1.77 s where the game wants 0.8 s, and the fastest run step is 0.6 s. Allow 0.2 s for held/atomic poses, or `elan retime clip --scale`.
3. **[B] No loop mode.** For a cycle I make 6 strides and hunt the best matching frame pair afterwards (vcassets `cycle`). Wanted: `elan make --loop pose_a pose_b` that returns exactly one cycle, closed (first=last pose, same velocity), plus the metres travelled per cycle in the JSON (`cycle_m`).
4. **[B] Quality of non-model motions.** Prone and crawl are far from the model's data (reach 10-16 cm warnings, the final pose only is exact). The crawl is pose interpolation: the knee draw reads, the body does not push forward, hips are slightly lifted. Needs ground-contact points on forearms/knees (`plant` handles feet only; `--pin` exists for hands but only for support windows). Wanted: `elan contacts --parts` for elbow/knee/hand and `plant` that supports them.
5. [F] `still` poses: `make pose:0.8` ends with the body still settling over the last 4 frames (the crouch drifted). Only the last frame is exact. Wanted `elan make --hold` that returns a settled pose, or `elan pose -o x` writing a glb/clip too (today `elan pose` only draws a png, so I used `make` and keep the last frame).
6. [F] The stick-figure sheet is tiny for prone poses (0.5 m figure drawn in 240 px); I had to render the rigged skin myself (`tools/clipsheet.py`) to judge anything. Wanted: `elan look` zoom to the figure bounds, plus a floor line and a side view of the clip frames at N positions.
7. [F] `plant` makes slide measurable but modest: walk 0.372 -> 0.103 m/s, run 0.382 -> 0.127 m/s; the remaining slide is within the in-place conversion (hips pinned, feet travel at body speed, so the game must move at m/cycle / cycle time x playback). It does help; the run still shows reach errors (reach 12-23 cm on my run poses).
8. [F] `contacts`/`plant` only on clips that move forward; on in-place or non-feet clips there is no use. The detected contacts were right for walk and run, no edit needed.
9. [F] `jump_land`, `stand` etc. are fine, but `root up` for an airborne pose gave rise_cm 16 where I posed 45 cm: with the weight model on, the flight is re-timed and shortened (0.47 s, 16 cm). That is documented but the JSON should report what was asked vs kept. Takeoff and landing times exist (`flights.at_s`, `seconds`) and were the only way to get the contact frames: good, [OK].
10. [F] `--from <pose>` only takes a pose, not an existing clip's last frame; chaining prone -> crawl needed the same pose file. [OK] otherwise.
11. [F] Shipped poses have no crouch, prone-ready, run, crawl or side step: I wrote 11 poses by guessing signs (prone: `Hips fwd 90` rotates "forward" into the ground, so arms need fwd 120 + forearm 65, not intuitive). Wanted: `elan pose --mirror` (left/right swap, I did strafe_r by script), a prone preset family, and a help on trunk-relative axes when Hips is pitched.
12. [F] Rifle holding: the arms hold a rifle that is not in the mesh; no attach/grip support in `retarget` (a socket bone or `--prop` would help).

## ossature (rig, retarget)
13. [F] `retarget` computes arm_out per clip (0 to 8 deg here), so the same rig gets slightly different arms per clip. Wanted a fixed `--arm-out` for all clips of a character (I did not need to set it, but the run's 8 deg vs aim's 0 deg shows in the idle-to-run blend).
14. [F] Retarget output keeps the hips translation as world travel; the rig has no root bone, so the game must pin hips x/z for in-place clips itself (vcassets `inplace`). A separate root bone with the travel would let games choose.

## vcassets (ours)
15. [F] Needed: loop detection that includes hips height (added), residual closure (added), `still`, `range`, `mark`, `metres`, and a `clips.json` (all added). A clip table field for loop/marks in SKN2 itself would avoid the sidecar.
16. [F] `metres_per_cycle` is the hips travel of the elan clip. For strafe it is a hand estimate (0.6, flagged `metres_estimated`).

## Verdicts (honest)
Good: walk, run (a real jog with flight), crouch_walk, crouch_idle. Acceptable: prone_idle (alive, head up, forearms forward; the rifle is not drawn), jump. Weak: crawl (reads as crawling, not convincing), strafe (side shuffle only).
