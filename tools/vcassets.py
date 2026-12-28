#!/usr/bin/env python3
"""vcassets.py: turn forma / ossature / elan glb files into the game's files, with UVs and one 256x256 texture.

  vcassets.py skin OUT.skin OUT.png RIGGED.glb TILES_DIR [--meta=clips.json] name=CLIP.glb[:loop][:inplace][:still][:tail=N][:range=A-B][:metres=M][:mark=name@frame,...] ...
  vcassets.py props OUT_DIR ATLAS.png TILES_DIR bottle=a.glb crate=b.glb:mirror rifle=c.glb

TILES_DIR holds texgen renders: TILES_DIR/<tile>/albedo.png (256x256).
Formats (little endian):
  SKN2: 'SKN2' u32 bones verts indices clips; bone char[32] i32 parent f32 t[3] f32 q[4];
        vertex f32 pos[3] nor[3] uv[2] u8 joint[4] f32 weight[4]; u16 index[] (+ pad to even);
        clip char[16] u32 frames f32 fps, then frames*bones*7 f32 (t, q).
  MSH1: 'MSH1' u32 verts indices; vertex f32 pos[3] nor[3] uv[2]; u16 index[] (+ pad to even).
The texture is painted by rasterising every triangle into its chart and colouring the texel from the material's
tile (texgen), plus a few decals that depend on the 3D position (eyes, bottle label, vest seams).
Charts: triangles of one connected piece that face the same axis direction, projected flat and shelf-packed.
"""
import json, math, struct, sys
import numpy as np
from PIL import Image

SIZE = 256
PAD = 2
FMT = {5120: 'b', 5121: 'B', 5122: 'h', 5123: 'H', 5125: 'I', 5126: 'f'}
WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
# forma material name -> (texgen tile, brightness)
TILE = {'uniform': ('camo', 1.0), 'vest': ('vest', 1.0), 'helmet': ('helmet', 1.0), 'skin': ('skin', 1.0),
        'face': ('skin', 1.0), 'boot': ('boot', 1.0), 'gear': ('gear', 1.0), 'glass': ('glass', 1.0),
        'wood': ('wood', 1.0), 'rwood': ('wood', 0.62), 'metal': ('metal', 1.0)}

# ---------------------------------------------------------------- glb reading
def load(path):
    d = open(path, 'rb').read()
    n = struct.unpack_from('<I', d, 12)[0]
    return json.loads(d[20:20 + n]), d[20 + n + 8:]

def read(j, blob, i):
    a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]
    w = WIDTH[a['type']]; f = FMT[a['componentType']]; size = struct.calcsize(f) * w
    at = v.get('byteOffset', 0) + a.get('byteOffset', 0); step = v.get('byteStride', size)
    return [struct.unpack_from('<%d%s' % (w, f), blob, at + k * step) for k in range(a['count'])]

def rotate(q, v):
    x, y, z, w = q
    tx, ty, tz = 2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])
    return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx]

def read_mesh(path, skinned):
    """Triangles as lists of three corners (dict pos, nor, mat, src, joint, weight); node transforms applied when static."""
    j, blob = load(path)
    out = []
    def prim(nd, chain):
        for p in j['meshes'][nd['mesh']]['primitives']:
            at = p['attributes']
            pos, nor = read(j, blob, at['POSITION']), read(j, blob, at['NORMAL'])
            mat = j['materials'][p['material']]['name']
            if skinned:
                jn, wt = read(j, blob, at['JOINTS_0']), read(j, blob, at['WEIGHTS_0'])
                scale = {5121: 255.0, 5123: 65535.0, 5126: 1.0}[j['accessors'][at['WEIGHTS_0']]['componentType']]
            idx = [k for (k,) in read(j, blob, p['indices'])]
            for t in range(0, len(idx), 3):
                tri = []
                for k in idx[t:t + 3]:
                    v, nn = list(pos[k]), list(nor[k])
                    for s, q, tr in chain:
                        v = [c + d for c, d in zip(rotate(q, [v[i] * s[i] for i in range(3)]), tr)]
                        nn = rotate(q, nn)
                    c = dict(pos=v, nor=nn, mat=mat, src=(id(p), k))
                    if skinned:
                        c['joint'] = list(jn[k]); c['weight'] = [x / scale for x in wt[k]]
                    tri.append(c)
                out.append(tri)
    def walk(n, chain):
        nd = j['nodes'][n]
        assert 'matrix' not in nd, 'matrix nodes not handled'
        chain = [(nd.get('scale', [1, 1, 1]), nd.get('rotation', [0, 0, 0, 1]), nd.get('translation', [0, 0, 0]))] + chain
        if 'mesh' in nd: prim(nd, [] if skinned else chain)
        for c in nd.get('children', []): walk(c, chain)
    for r in j['scenes'][j.get('scene', 0)]['nodes']: walk(r, [])
    return j, blob, out

# ---------------------------------------------------------------- charts and packing
def components(tris):
    """Triangles that share an edge (positions to 1 mm) are one connected piece; a touching corner does not join pieces."""
    parent = {}
    def find(a):
        while parent.setdefault(a, a) != a:
            parent[a] = parent[parent[a]]; a = parent[a]
        return a
    key = lambda c: tuple(round(x * 1000) for x in c['pos'])
    edge = {}
    for i, t in enumerate(tris):
        parent[i] = parent.get(i, i)
        for k in range(3):
            e = tuple(sorted((key(t[k]), key(t[(k + 1) % 3]))))
            if e in edge: parent[find(i)] = find(edge[e])
            else: edge[e] = i
    return [find(i) for i in range(len(tris))]

def face_normal(t):
    a, b, c = (np.array(x['pos']) for x in t)
    n = np.cross(b - a, c - a); l = np.linalg.norm(n)
    return n / l if l > 0 else np.array([0, 1.0, 0])

def build_charts(tris, group=None, mirror=()):
    """key (piece, axis, sign) -> triangle ids. Pieces of the `mirror` groups put opposite faces in one chart (sign 0)."""
    comp = components(tris)
    charts = {}
    for i, t in enumerate(tris):
        n = face_normal(t); ax = int(np.argmax(np.abs(n))); sg = 1 if n[ax] > 0 else -1
        g = group[i] if group else ''
        charts.setdefault(((g, comp[i]), ax, 0 if g in mirror else sg), []).append(i)
    return charts

def project(p, ax, sg):
    """Flat coordinates seen from outside: u to the right, v down (y up in the world). sg 0 (shared chart) acts as +1."""
    x, y, z = p; s = sg or 1
    if ax == 2: return (x * s, -y)       # +z face seen from +z: +x is right
    if ax == 0: return (-z * s, -y)      # +x face seen from +x: -z is right
    return (x, z * s)                    # +y face seen from above: u = x, v = z

def pack(charts, tris, weight):
    boxes = {}
    for k, ids in charts.items():
        pts = np.array([project(c['pos'], k[1], k[2]) for i in ids for c in tris[i]])
        w = weight.get(k[0][0], 1.0)
        boxes[k] = (pts.min(0), pts.min(0) + (pts.max(0) - pts.min(0)) * w)
    def layout(s):
        rects = {k: (int(math.ceil((hi[0] - lo[0]) * s)) + 1 + 2 * PAD, int(math.ceil((hi[1] - lo[1]) * s)) + 1 + 2 * PAD)
                 for k, (lo, hi) in boxes.items()}
        order = sorted(rects, key=lambda k: (-rects[k][1], -rects[k][0]))
        x = y = rowh = 0; pos = {}
        for k in order:
            w, h = rects[k]
            if w > SIZE: return None
            if x + w > SIZE: x = 0; y += rowh; rowh = 0
            if y + h > SIZE: return None
            pos[k] = (x, y); x += w; rowh = max(rowh, h)
        return pos, rects
    lo_s, hi_s = 1.0, 4000.0
    for _ in range(40):
        mid = (lo_s + hi_s) / 2
        if layout(mid): lo_s = mid
        else: hi_s = mid
    pos, rects = layout(lo_s)
    return lo_s, pos, boxes

def paint(tris, charts, tiles, decal, weight={}):
    s, pos, boxes = pack(charts, tris, weight)
    H = W = SIZE
    cover = np.zeros((H, W), np.int32); seen = np.zeros((H, W), bool)
    P = np.zeros((H, W, 3)); N = np.zeros((H, W, 3)); M = np.full((H, W), -1, np.int32)
    names = sorted({t[0]['mat'] for t in tris}); mid = {n: i for i, n in enumerate(names)}
    uvs = {}
    for k, ids in charts.items():
        lo, _ = boxes[k]; ox, oy = pos[k]; wt = weight.get(k[0][0], 1.0)
        for i in ids:
            pts = []
            for ci, c in enumerate(tris[i]):
                u, v = project(c['pos'], k[1], k[2])
                px, py = ox + PAD + (u - lo[0]) * s * wt, oy + PAD + (v - lo[1]) * s * wt
                pts.append((px, py)); uvs[(i, ci)] = (px / SIZE, py / SIZE)
            (x0, y0), (x1, y1), (x2, y2) = pts
            den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
            if abs(den) < 1e-9: continue
            xs = np.arange(max(0, int(math.floor(min(x0, x1, x2)))), min(W, int(math.ceil(max(x0, x1, x2))) + 1))
            ys = np.arange(max(0, int(math.floor(min(y0, y1, y2)))), min(H, int(math.ceil(max(y0, y1, y2))) + 1))
            gy, gx = np.meshgrid(ys + 0.5, xs + 0.5, indexing='ij')
            a = ((y1 - y2) * (gx - x2) + (x2 - x1) * (gy - y2)) / den
            b = ((y2 - y0) * (gx - x2) + (x0 - x2) * (gy - y2)) / den
            c = 1 - a - b
            ins = (a >= -0.02) & (b >= -0.02) & (c >= -0.02)
            if not ins.any(): continue
            yy, xx = np.meshgrid(ys, xs, indexing='ij')
            yy, xx, aa, bb, cc = yy[ins], xx[ins], a[ins], b[ins], c[ins]
            pp = [np.array(q['pos']) for q in tris[i]]; nn = [np.array(q['nor']) for q in tris[i]]
            P[yy, xx] = aa[:, None] * pp[0] + bb[:, None] * pp[1] + cc[:, None] * pp[2]
            N[yy, xx] = aa[:, None] * nn[0] + bb[:, None] * nn[1] + cc[:, None] * nn[2]
            strict = (aa > 1e-4) & (bb > 1e-4) & (cc > 1e-4)
            cover[yy[strict], xx[strict]] += 1
            seen[yy, xx] = True
            M[yy, xx] = mid[tris[i][0]['mat']]
    over = int((cover > 1).sum()); used = int(seen.sum())
    img = np.zeros((H, W, 3), np.float64)
    yy, xx = np.mgrid[0:H, 0:W]
    for n, i in mid.items():
        tile, gain = TILE[n]
        sel = M == i
        img[sel] = tiles[tile][yy[sel], xx[sel]] * gain
        decal(n, img, sel, P, N)
    # grow the painted texels a few texels so filtering and mip maps do not pull in the background
    have = M >= 0
    for _ in range(PAD + 1):
        grow = np.zeros_like(have); acc = np.zeros_like(img)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, -1), (1, -1), (-1, 1)):
            sh = np.roll(np.roll(have, dy, 0), dx, 1); shi = np.roll(np.roll(img, dy, 0), dx, 1)
            take = sh & ~have & ~grow
            acc[take] = shi[take]; grow |= take
        img[grow] = acc[grow]; have |= grow
    img[~have] = tiles[TILE[names[-1]][0]][yy[~have], xx[~have]] * 0.6
    return np.clip(img, 0, 255).astype(np.uint8), uvs, dict(texels=used, overlap=over, density=s, charts=len(charts))

def load_tiles(d):
    return {n: np.asarray(Image.open('%s/%s/albedo.png' % (d, n)).convert('RGB'), dtype=np.float64)
            for n in sorted({t for t, _ in TILE.values()})}

# ---------------------------------------------------------------- decals (colour from the 3D position, y up)
def soldier_decal(name, img, sel, P, N):
    x, y, z = P[..., 0], P[..., 1], P[..., 2]
    front = sel & (N[..., 2] > 0.6)
    if name == 'face':
        for ex in (-0.032, 0.032):
            img[front & ((x - ex) ** 2 + (y - 1.585) ** 2 < 0.0075 ** 2)] = (25, 20, 18)
            img[front & (abs(x - ex) < 0.017) & (abs(y - 1.607) < 0.003)] = (70, 50, 38)
        img[front & (abs(x) < 0.03) & (abs(y - 1.535) < 0.004)] = (110, 50, 45)
    if name == 'vest':
        for px in (-0.085, 0.0, 0.085):
            img[front & (abs(x - px) < 0.004) & (y < 1.40) & (y > 1.16)] *= 0.45
        for py in (1.20, 1.30):
            img[front & (abs(y - py) < 0.004)] *= 0.45
    if name == 'boot':
        img[sel & (y < 0.025)] *= 1.7
    if name == 'helmet':
        img[sel & (abs(y - 1.66) < 0.006)] = (28, 34, 20)

def props_decal(name, img, sel, P, N):
    x, y, z = P[..., 0], P[..., 1], P[..., 2]
    if name == 'glass':  # bottle centred on the origin, y up: paper label round the body, dark cap
        lab = sel & (y > -0.075) & (y < 0.01) & (np.hypot(x, z) > 0.04)
        img[lab] = (225, 215, 180)
        img[lab & (y > -0.05) & (y < -0.025) & (abs(x + z) < 0.06)] = (150, 40, 35)
        img[sel & (y > 0.13)] = (60, 60, 60)

# ---------------------------------------------------------------- writers
def save_png(arr, path):
    Image.fromarray(arr, 'RGB').save(path, optimize=True)

def pad2(idx):
    b = struct.pack('<%dH' % len(idx), *idx)
    return b + (b'\0\0' if len(idx) % 2 else b'')

def unwrap(tris, uvs, extra):
    """Vertices are split per chart: key (source vertex, uv)."""
    verts = []; index = {}; idx = []; flipped = 0
    for i, t in enumerate(tris):
        for k, c in enumerate(t):
            key = (c['src'], uvs[(i, k)])
            if key not in index:
                index[key] = len(verts); verts.append(extra(c, uvs[(i, k)]))
            idx.append(index[key])
        if np.dot(face_normal(t), np.mean([c['nor'] for c in t], 0)) < 0: flipped += 1
    assert len(verts) < 65536
    return verts, idx, flipped

# ---------------------------------------------------------------- skin
def qmul(a, b):
    ax, ay, az, aw = a; bx, by, bz, bw = b
    return np.array([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
                     aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz])

def qslerp_from_identity(q, t):
    """q^t for a unit quaternion (shortest way)."""
    if q[3] < 0: q = -q
    ang = 2 * math.acos(min(1.0, q[3])); s = math.sqrt(max(1e-12, 1 - q[3] ** 2))
    ax = q[:3] / s if s > 1e-6 else np.array([0, 0, 0.0])
    h = ang * t / 2
    return np.array([*(ax * math.sin(h)), math.cos(h)])

def loop_close(seq):
    """seq[-1] should equal seq[0] (same phase). Distribute the difference linearly over the cycle."""
    n = len(seq) - 1; out = seq.copy()
    for k in range(seq.shape[1]):
        # q_a = q_b * c  ->  c = q_b^-1 q_a
        qb = seq[n, k, 3:]; qa = seq[0, k, 3:]
        c = qmul(np.array([-qb[0], -qb[1], -qb[2], qb[3]]), qa)
        for f in range(len(seq)):
            t = f / n
            out[f, k, 3:] = qmul(seq[f, k, 3:], qslerp_from_identity(c, t))
            if k != 0 or True:
                out[f, k, :3] = seq[f, k, :3] + (seq[0, k, :3] - seq[n, k, :3]) * t
    # the root's travel is not a residual: keep it moving (restore hips x and z)
    out[:, 0, 0] = seq[:, 0, 0]; out[:, 0, 2] = seq[:, 0, 2]
    return out

def cycle(src, fps):
    """One cycle out of a clip: the two frames, 0.9 to 1.5 s apart, whose pose matches best (joint turns and hip height)."""
    rot = src[:, :, 3:]
    def gap(a, b):
        g = float(np.sum(1 - np.abs(np.sum(rot[a] * rot[b], axis=1))))
        return g + 4 * abs(src[a, 0, 1] - src[b, 0, 1])
    frames = len(src)
    pairs = [(gap(a, b), a, b) for a in range(int(0.4 * fps), frames) for b in range(a + int(0.9 * fps), min(a + int(1.5 * fps), frames - int(0.2 * fps)))]
    d, a, b = min(pairs)
    print('  cycle: frames %d..%d of %d, mismatch %.4f' % (a, b, frames, d))
    return a, b

def cmd_skin(out, png, rigged, tiles_dir, clips, meta_path=None):
    j, blob, tris = read_mesh(rigged, True)
    skin = j['skins'][0]; joints = skin['joints']; nodes = j['nodes']
    up = {c: i for i, n in enumerate(nodes) for c in n.get('children', [])}
    order = []
    def visit(n):
        order.append(n)
        for c in nodes[n].get('children', []):
            if c in joints: visit(c)
    for n in joints:
        if up.get(n) not in joints: visit(n)
    assert len(order) == len(joints) and all(up.get(n) in joints or n not in up for n in order), 'skeleton has other ancestors'
    index = {n: k for k, n in enumerate(order)}
    bones = b''
    for n in order:
        nd = nodes[n]
        assert 'matrix' not in nd and nd.get('scale', [1, 1, 1]) == [1, 1, 1]
        bones += struct.pack('<32si7f', nd['name'].encode(), index.get(up.get(n), -1),
                             *nd.get('translation', [0, 0, 0]), *nd.get('rotation', [0, 0, 0, 1]))
    tiles = load_tiles(tiles_dir)
    charts = build_charts(tris)
    arr, uvs, info = paint(tris, charts, tiles, soldier_decal)
    save_png(arr, png)
    def extra(c, uv):
        w = np.array(c['weight'], np.float64); w = w / w.sum() if w.sum() > 0 else np.array([1.0, 0, 0, 0])
        return (c['pos'], c['nor'], uv, [index[joints[x]] for x in c['joint']], w.tolist())
    verts, idx, flipped = unwrap(tris, uvs, extra)
    vb = b''.join(struct.pack('<3f3f2f4B4f', *v[0], *v[1], *v[2], *v[3], *v[4]) for v in verts)
    ys = [v[0][1] for v in verts]
    print('%s: %d triangles, %d vertices, %d charts, %.0f texels/m, overlapping texels %d of %d, flipped faces %d, y %.3f..%.3f'
          % (out, len(idx) // 3, len(verts), info['charts'], info['density'], info['overlap'], info['texels'], flipped, min(ys), max(ys)))
    anims = b''; meta = {}
    for spec in clips:
        name, rest = spec.split('=', 1)
        parts = rest.split(':'); path = parts[0]; flags = parts[1:]
        opt = dict(f.split('=', 1) for f in flags if '=' in f)
        cj, cb = load(path)
        by_name = {n.get('name'): i for i, n in enumerate(cj['nodes'])}
        a = cj['animations'][0]
        track = {(c['target']['node'], c['target']['path']): a['samplers'][c['sampler']] for c in a['channels']}
        times = max((read(cj, cb, s['input']) for s in a['samplers']), key=len)
        frames = len(times); fps = (frames - 1) / times[-1][0]
        data = {key: read(cj, cb, s['output']) for key, s in track.items()}
        # every frame of the source clip as bones x 7 (t, q)
        src = np.zeros((frames, len(order), 7))
        for k, n in enumerate(order):
            i = by_name[nodes[n]['name']]
            t = data.get((i, 'translation')); r = data.get((i, 'rotation'))
            for f in range(frames):
                src[f, k, :3] = t[min(f, len(t) - 1)] if t else cj['nodes'][i].get('translation', [0, 0, 0])
                src[f, k, 3:] = r[min(f, len(r) - 1)] if r else cj['nodes'][i].get('rotation', [0, 0, 0, 1])
        loop = 'loop' in flags
        if 'range' in opt:
            first, last = [int(x) for x in opt['range'].split('-')]
        elif loop:
            first, last = cycle(src, fps)
        else:
            first, last = 0, frames - 1
        for f in flags:
            if f.startswith('tail='): first = max(first, last - int(f[5:]) + 1)
        if 'still' in flags: first = last - 1       # a pose to hold: the final frame (the only exact one), twice
        seq = src[first:last + 1].copy()
        m = {'frames': 0, 'fps': round(fps, 3), 'loop': loop}
        if loop:
            # close the loop: frame `last` is the same phase as `first`; spread the residual over the cycle and drop `last`
            n = len(seq) - 1
            seq = loop_close(seq)[:n]
            hip = src[:, 0, :3]
            d = hip[last] - hip[first]
            m['metres_per_cycle'] = round(math.hypot(d[0], d[2]), 3)
            m['seconds_per_cycle'] = round(n / fps, 3)
            m['hips_y_range'] = [round(float(seq[:, 0, 1].min()), 3), round(float(seq[:, 0, 1].max()), 3)]
            print('  %s travels %.2f m in %.2f s = %.2f m/s over the cycle' % (name, m['metres_per_cycle'], n / fps, m['metres_per_cycle'] / (n / fps)))
        if 'inplace' in flags:
            seq[:, 0, 0] = seq[0, 0, 0]; seq[:, 0, 2] = seq[0, 0, 2]
        m['frames'] = len(seq)
        for k, v in opt.items():
            if k == 'metres': m['metres_per_cycle'] = float(v); m['metres_estimated'] = True
            if k == 'mark':
                for item in v.split(','):
                    nm, fr = item.split('@'); m.setdefault('marks', {})[nm] = int(fr) - first
        meta[name] = m
        anims += struct.pack('<16sIf', name.encode(), len(seq), fps)
        for fr in seq:
            for k in range(len(order)): anims += struct.pack('<7f', *fr[k])
        print('  clip %s: %d frames at %.1f fps %s' % (name, len(seq), fps, ' '.join(flags)))
    if meta_path:
        import json
        json.dump(meta, open(meta_path, 'w'), indent=1, sort_keys=True)
    open(out, 'wb').write(b'SKN2' + struct.pack('<4I', len(order), len(verts), len(idx), len(clips)) + bones + vb + pad2(idx) + anims)

# ---------------------------------------------------------------- props
DENSITY = {'crate': 0.7, 'bottle': 2.2, 'rifle': 1.7}   # texel density of each prop against the packer's base

def cmd_props(outdir, atlas, tiles_dir, specs):
    tiles = load_tiles(tiles_dir)
    tris = []; owner = []; mirror = set(); names = []
    for spec in specs:
        name, rest = spec.split('=', 1); parts = rest.split(':')
        names.append(name)
        if 'mirror' in parts[1:]: mirror.add(name)
        for t in read_mesh(parts[0], False)[2]:
            tris.append(t); owner.append(name)
    charts = build_charts(tris, owner, mirror)
    arr, uvs, info = paint(tris, charts, tiles, props_decal, DENSITY)
    save_png(arr, atlas)
    for name in names:
        ids = [i for i, o in enumerate(owner) if o == name]
        sub = {(n, k): uvs[(i, k)] for n, i in enumerate(ids) for k in range(3)}
        verts, idx, flipped = unwrap([tris[i] for i in ids], sub, lambda c, uv: (c['pos'], c['nor'], uv))
        vb = b''.join(struct.pack('<3f3f2f', *v[0], *v[1], *v[2]) for v in verts)
        open('%s/%s.mesh' % (outdir, name), 'wb').write(b'MSH1' + struct.pack('<2I', len(verts), len(idx)) + vb + pad2(idx))
        Pm = np.array([v[0] for v in verts])
        print('%s/%s.mesh: %d triangles, %d vertices, flipped faces %d, bbox %s..%s'
              % (outdir, name, len(idx) // 3, len(verts), flipped, Pm.min(0).round(3).tolist(), Pm.max(0).round(3).tolist()))
    print('props atlas: %d charts, %.0f texels/m, overlapping texels %d of %d (crate shares opposite faces)'
          % (info['charts'], info['density'], info['overlap'], info['texels']))

if __name__ == '__main__':
    if sys.argv[1] == 'skin':
        rest = sys.argv[6:]; mp = None
        if rest and rest[0].startswith('--meta='): mp = rest[0][7:]; rest = rest[1:]
        cmd_skin(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5], rest, mp)
    elif sys.argv[1] == 'props': cmd_props(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5:])
    else: sys.exit(__doc__)
