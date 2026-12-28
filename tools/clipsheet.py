#!/usr/bin/env python3
"""clipsheet.py: draw a contact sheet of clips from a soldier.skin, two views (side and 3/4) per frame.

  clipsheet.py SKIN PNG OUT.png NAME[:frames] ...     frames = number of evenly spaced frames (default 8)
Reads the real game file (same skinning as the game). Used to judge clips by eye."""
import sys, os
import numpy as np
from PIL import Image, ImageDraw
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import preview as pv

def main(skin, png, out, specs):
    bones, V, idx, clips = pv.read_skin(skin)
    tex = Image.open(png).convert('RGB'); UV = V['uv']
    rows = []
    for spec in specs:
        name, _, n = spec.partition(':'); n = int(n or 8)
        fps, a = clips[name]
        picks = np.linspace(0, a.shape[0] - 1, min(n, a.shape[0])).astype(int)
        for yaw, label in ((np.pi / 2, 'side'), (-0.6, '3/4')):
            tiles = []
            for f in picks:
                P, N = pv.skinned(bones, V, a[f])
                c = P.mean(0)
                t = pv.render(P, N, UV, idx, tex, yaw, np.array([c[0], 0.55, c[2]]), 105, (240, 240))
                d = ImageDraw.Draw(t); d.line([(0, 120 + int(0.55 * 105)), (240, 120 + int(0.55 * 105))], fill=(90, 90, 40)); d.text((3, 3), '%s %s f%d' % (name, label, f), fill=(255, 255, 0))
                tiles.append(t)
            rows.append(pv.sheet(tiles, len(tiles), (240, 240)))
    W = max(r.width for r in rows); H = sum(r.height for r in rows)
    img = Image.new('RGB', (W, H), (38, 38, 38)); y = 0
    for r in rows: img.paste(r, (0, y)); y += r.height
    img.save(out)

if __name__ == '__main__': main(sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:])
