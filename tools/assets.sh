#!/bin/sh
# Rebuild web/data/{soldier.skin,soldier.png,bottle.mesh,crate.mesh,rifle.mesh,props.png,ground.png}.
# Needs python3 with numpy and Pillow. Tool paths come from the environment.
#   FORMA     forma/Sculta wrapper: FORMA WORKDIR eval ...   (workdir must be under /tmp)
#   OSSATURE  ossature binary        ELAN  elan binary        TEXGEN  texgen binary
set -e
HERE=$(cd "$(dirname "$0")/.." && pwd)
FORMA=${FORMA:?set FORMA}
OSSATURE=${OSSATURE:?set OSSATURE}
ELAN=${ELAN:?set ELAN}
TEXGEN=${TEXGEN:?set TEXGEN}
export TEXGEN_TELEMETRY=0
OUT=$HERE/web/data
W=$(mktemp -d /tmp/vc-assets.XXXXXX)
echo "work dir $W (left in place)"
mkdir -p "$OUT" "$W/tiles"

# 1. materials (texgen, 256 px, tile albedo only)
for m in "$HERE"/assets/materials/*.mat; do
    n=$(basename "$m" .mat)
    "$TEXGEN" render "$m" --out "$W/tiles/$n" --size 256 >/dev/null
done
python3 -c "
from PIL import Image; import sys
im = Image.open('$W/tiles/ground/albedo.png').convert('RGB'); assert im.size == (256, 256); im.save('$OUT/ground.png', optimize=True)"

# 2. models (forma) -> glb
python3 "$HERE/assets/models/soldier.py" > "$W/soldier.forma"
for p in bottle crate rifle; do python3 "$HERE/assets/models/props.py" $p > "$W/$p.forma"; done
for p in soldier bottle crate rifle; do
    "$FORMA" "$W" eval --strict --scene --out $p.glb $p.forma >/dev/null
done

# 3. rig (ossature), clips (elan) retargeted onto the rig
"$OSSATURE" rig "$W/soldier.glb" -o "$W/rigged.glb" >/dev/null
cd "$W"
"$ELAN" make stand:0.8 -o idle >/dev/null
"$ELAN" make "$HERE/assets/poses/aim.pose":0.8 -o aim >/dev/null
"$ELAN" make --from lie_back stand -o back >/dev/null
"$ELAN" make --from lie_front stand -o front >/dev/null
PO="$HERE/assets/poses"
# walk and run: strides, then foot planting (contacts are detected, see docs/ELAN_FINDINGS.md)
"$ELAN" make stride_l@0.5:0.6 stride_r@1.1:0.6 stride_l@1.7:0.6 stride_r@2.3:0.6 stride_l@2.9:0.6 stride_r@3.5:0.6 -o walk0 >/dev/null
"$ELAN" make "$PO/run_l.pose"@1.3:0.6 "$PO/run_r.pose"@2.6:0.6 "$PO/run_l.pose"@3.9:0.6 "$PO/run_r.pose"@5.2:0.6 "$PO/run_l.pose"@6.5:0.6 "$PO/run_r.pose"@7.8:0.6 -o run0 >/dev/null
for c in walk run; do
    "$ELAN" contacts ${c}0 >/dev/null
    "$ELAN" plant ${c}0 -o $c | python3 -c "import sys,json; d=json.load(sys.stdin); print('$c plant: slide %.3f -> %.3f m/s, hips lowered %.1f cm' % (d['slide_before_mps'], d['slide_after_mps'], d['hips_lowered_cm']))"
done
# prone, crawl
"$ELAN" make --from lie_front "$PO/prone_ready.pose":0.8 -o prone_idle >/dev/null
"$ELAN" make --from "$PO/prone_ready.pose" "$PO/crawl_l.pose"@0.35:0.6 "$PO/crawl_r.pose"@0.7:0.6 "$PO/crawl_l.pose"@1.05:0.6 "$PO/crawl_r.pose"@1.4:0.6 "$PO/crawl_l.pose"@1.75:0.6 "$PO/crawl_r.pose"@2.1:0.6 -o crawl >/dev/null
# crouch
"$ELAN" make "$PO/crouch.pose":0.9 -o crouch_idle >/dev/null
"$ELAN" make "$PO/crouch.pose":0.8 "$PO/crouch_stride_l.pose"@0.5:0.6 "$PO/crouch_stride_r.pose"@1.0:0.6 "$PO/crouch_stride_l.pose"@1.5:0.6 "$PO/crouch_stride_r.pose"@2.0:0.6 "$PO/crouch_stride_l.pose"@2.5:0.6 "$PO/crouch_stride_r.pose"@3.0:0.6 -o crouch_walk >/dev/null
# jump: load, flight (weight model re-times it), landing; takeoff and landing frames come from elan's flights
"$ELAN" make "$PO/jump_load.pose":0.6 "$PO/jump_air.pose"@0.3:0.6 jump_land@0.6:0.6 stand@0.6:0.6 -o jump | python3 -c "
import sys,json; d=json.load(sys.stdin)['flights'][0]
open('jump.marks','w').write('takeoff@%d,landing@%d' % (round(d['at_s']*30), round((d['at_s']+d['seconds'])*30)))"
# strafe: legs only (elan has no sideways root)
for s in l r; do
    "$ELAN" make "$PO/strafe_${s}_out.pose":0.6 "$PO/strafe_${s}_in.pose":0.6 "$PO/strafe_${s}_out.pose":0.6 "$PO/strafe_${s}_in.pose":0.6 "$PO/strafe_${s}_out.pose":0.6 "$PO/strafe_${s}_in.pose":0.6 "$PO/strafe_${s}_out.pose":0.6 "$PO/strafe_${s}_in.pose":0.6 -o strafe_$s >/dev/null
done
for c in idle aim back front walk run prone_idle crawl crouch_idle crouch_walk jump strafe_l strafe_r; do "$ELAN" retarget $c rigged.glb -o p_$c >/dev/null; done

# 4. UVs, texture, game files
python3 "$HERE/tools/vcassets.py" skin "$OUT/soldier.skin" "$OUT/soldier.png" rigged.glb "$W/tiles" --meta="$OUT/clips.json" \
    idle=p_idle.glb:tail=4 walk=p_walk.glb:loop:inplace run=p_run.glb:loop:inplace aim=p_aim.glb:tail=4 \
    back=p_back.glb front=p_front.glb prone_idle=p_prone_idle.glb:still crawl=p_crawl.glb:loop:inplace \
    crouch_idle=p_crouch_idle.glb:still crouch_walk=p_crouch_walk.glb:loop:inplace \
    jump=p_jump.glb:range=8-60:mark=$(cat jump.marks | sed 's/,/,/') strafe_l=p_strafe_l.glb:loop:inplace:metres=0.6 strafe_r=p_strafe_r.glb:loop:inplace:metres=0.6
python3 "$HERE/tools/vcassets.py" props "$OUT" "$OUT/props.png" "$W/tiles" \
    bottle=bottle.glb crate=crate.glb:mirror rifle=rifle.glb
python3 "$HERE/tools/preview.py" "$OUT" "$HERE/docs/img"
# contact sheets, one per new clip (side and 3/4 views, read back from soldier.skin)
for c in prone_idle:2 crawl:6 crouch_idle:2 crouch_walk:6 walk:6 run:6 jump:10 strafe_l:6 strafe_r:6; do
    python3 "$HERE/tools/clipsheet.py" "$OUT/soldier.skin" "$OUT/soldier.png" "$HERE/docs/img/clip_${c%%:*}.png" "$c"
done
