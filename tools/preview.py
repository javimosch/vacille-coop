#!/usr/bin/env python3
"""preview.py: read the game files back (soldier.skin, *.mesh, pngs) and draw contact sheets with a small z-buffer rasteriser.

  preview.py DATA_DIR OUT_DIR      writes soldier_sheet.png, clips_sheet.png, props_sheet.png
This checks the files the game will load, not the intermediate glb: skinning, uvs, winding and texture all go through it.
"""
import struct, sys
import numpy as np
from PIL import Image

def read_skin(path):
    d = open(path, 'rb').read(); assert d[:4] == b'SKN2'
    nb, nv, ni, nc = struct.unpack_from('<4I', d, 4); o = 20
    bones = []
    for _ in range(nb):
        name, par, *r = struct.unpack_from('<32si7f', d, o); o += 32 + 4 + 28
        bones.append((name.split(b'\0')[0].decode(), par, np.array(r[:3]), np.array(r[3:])))
    V = np.frombuffer(d, np.dtype([('p', '<f4', 3), ('n', '<f4', 3), ('uv', '<f4', 2), ('j', 'u1', 4), ('w', '<f4', 4)]), nv, o); o += nv * 52
    idx = np.frombuffer(d, '<u2', ni, o).astype(int); o += (ni + (ni & 1)) * 2
    clips = {}
    for _ in range(nc):
        name, fr, fps = struct.unpack_from('<16sIf', d, o); o += 24
        a = np.frombuffer(d, '<f4', fr * nb * 7, o).reshape(fr, nb, 7); o += fr * nb * 28
        clips[name.split(b'\0')[0].decode()] = (fps, a)
    assert o == len(d), (o, len(d))
    return bones, V, idx, clips

def read_mesh(path):
    d = open(path, 'rb').read(); assert d[:4] == b'MSH1'
    nv, ni = struct.unpack_from('<2I', d, 4)
    V = np.frombuffer(d, '<f4', nv * 8, 12).reshape(nv, 8)
    idx = np.frombuffer(d, '<u2', ni, 12 + nv * 32).astype(int)
    return V[:, :3], V[:, 3:6], V[:, 6:8], idx

def qmat(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])

def world(bones, local):
    out = []
    for i, (n, par, t, q) in enumerate(bones):
        m = np.eye(4); m[:3, :3] = qmat(local[i][3:]); m[:3, 3] = local[i][:3]
        out.append(out[par] @ m if par >= 0 else m)
    return out

def skinned(bones, V, frame):
    rest = world(bones, [np.concatenate([b[2], b[3]]) for b in bones])
    cur = world(bones, frame) if frame is not None else rest
    sk = [c @ np.linalg.inv(r) for c, r in zip(cur, rest)]
    P = np.zeros((len(V), 3)); Nn = np.zeros((len(V), 3))
    for k in range(4):
        M = np.array([sk[j] for j in V['j'][:, k]])
        w = V['w'][:, k:k + 1]
        P += w * (np.einsum('nij,nj->ni', M[:, :3, :3], V['p']) + M[:, :3, 3])
        Nn += w * np.einsum('nij,nj->ni', M[:, :3, :3], V['n'])
    return P, Nn

def render(P, Nn, UV, idx, tex, yaw, center, scale, size=(200, 280), pitch=0.0):
    W, H = size
    c, s = np.cos(yaw), np.sin(yaw); cp, sp = np.cos(pitch), np.sin(pitch)
    R = np.array([[c, 0, -s], [0, 1, 0], [s, 0, c]])
    Rp = np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]])
    X = (P - center) @ R.T @ Rp.T; N = Nn @ R.T @ Rp.T
    img = np.full((H, W, 3), 38, np.uint8); zb = np.full((H, W), -1e9)
    sx = X[:, 0] * scale + W / 2; sy = H / 2 - X[:, 1] * scale; z = X[:, 2]
    light = np.array([0.4, 0.7, 0.6]); light /= np.linalg.norm(light)
    T = np.asarray(tex)
    for t in range(0, len(idx), 3):
        a, b, cc = idx[t:t + 3]
        x0, y0, x1, y1, x2, y2 = sx[a], sy[a], sx[b], sy[b], sx[cc], sy[cc]
        den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if den >= 0: continue                      # back face (counter-clockwise seen from outside, y flipped)
        xs = np.arange(max(0, int(min(x0, x1, x2))), min(W, int(max(x0, x1, x2)) + 2))
        ys = np.arange(max(0, int(min(y0, y1, y2))), min(H, int(max(y0, y1, y2)) + 2))
        if len(xs) == 0 or len(ys) == 0: continue
        gy, gx = np.meshgrid(ys + .5, xs + .5, indexing='ij')
        u = ((y1 - y2) * (gx - x2) + (x2 - x1) * (gy - y2)) / den
        v = ((y2 - y0) * (gx - x2) + (x0 - x2) * (gy - y2)) / den
        w = 1 - u - v
        ins = (u >= 0) & (v >= 0) & (w >= 0)
        if not ins.any(): continue
        zz = u * z[a] + v * z[b] + w * z[cc]
        yy, xx = np.meshgrid(ys, xs, indexing='ij')
        ok = ins & (zz > zb[yy, xx])
        if not ok.any(): continue
        uu = (u[ok, None] * UV[a] + v[ok, None] * UV[b] + w[ok, None] * UV[cc])
        tx = np.clip((uu[:, 0] * 256).astype(int), 0, 255); ty = np.clip((uu[:, 1] * 256).astype(int), 0, 255)
        nn = u[ok, None] * N[a] + v[ok, None] * N[b] + w[ok, None] * N[cc]
        nn /= np.maximum(np.linalg.norm(nn, axis=1, keepdims=True), 1e-9)
        lam = 0.45 + 0.55 * np.clip(nn @ light, 0, 1)
        img[yy[ok], xx[ok]] = np.clip(T[ty, tx] * lam[:, None], 0, 255).astype(np.uint8)
        zb[yy[ok], xx[ok]] = zz[ok]
    return Image.fromarray(img)

def sheet(tiles, cols, cell):
    rows = (len(tiles) + cols - 1) // cols
    out = Image.new('RGB', (cols * cell[0], rows * cell[1]), (38, 38, 38))
    for i, t in enumerate(tiles): out.paste(t, ((i % cols) * cell[0], (i // cols) * cell[1]))
    return out

def main(data, out):
    bones, V, idx, clips = read_skin(data + '/soldier.skin')
    tex = Image.open(data + '/soldier.png').convert('RGB')
    UV = V['uv']
    print('bones:', ' '.join(b[0] for b in bones))
    print('clips:', ' '.join('%s=%d@%g' % (n, c[1].shape[0], c[0]) for n, c in clips.items()))
    P, Nn = skinned(bones, V, None)
    tiles = [render(P, Nn, UV, idx, tex, yaw, np.array([0, 0.9, 0]), 150, (200, 290)) for yaw in (0, np.pi / 2, np.pi, -np.pi / 2)]
    sheet(tiles, 4, (200, 290)).save(out + '/soldier_sheet.png')
    # clips: a few frames of each, front 3/4 view, the body centred on the hips
    tiles = []
    for name in ('idle', 'aim', 'walk', 'run', 'back', 'front'):
        fps, a = clips[name]
        picks = [0] if a.shape[0] == 1 else np.linspace(0, a.shape[0] - 1, 5 if name in ('walk', 'run') else 6).astype(int)
        for f in picks:
            Pf, Nf = skinned(bones, V, a[f])
            c = Pf.mean(0)
            tiles.append(render(Pf, Nf, UV, idx, tex, -0.6, np.array([c[0], 0.8, c[2]]), 105, (170, 220)))
        tiles += [Image.new('RGB', (170, 220), (20, 20, 20))] * ((6 - len(picks) % 6) % 6)
    sheet(tiles, 6, (170, 220)).save(out + '/clips_sheet.png')
    tiles = []
    ptex = Image.open(data + '/props.png').convert('RGB')
    for name, centre, sc in (('bottle', [0, 0, 0], 600), ('crate', [0, 0.5, 0], 140), ('rifle', [0, 0, 0.2], 200)):
        p, n, uv, ix = read_mesh('%s/%s.mesh' % (data, name))
        for yaw, pitch in ((0.6, 0.35), (2.4, 0.35), (np.pi / 2, 0)):
            tiles.append(render(p, n, uv, ix, ptex, yaw, np.array(centre), sc, (200, 200), pitch))
    sheet(tiles, 3, (200, 200)).save(out + '/props_sheet.png')

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
