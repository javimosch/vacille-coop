# Low-poly soldier for ossature: T pose, facing forma -y (glTF +Z), arms along x, feet on z=0, about 1.75 m.
# One material name per kind of surface (uniform, vest, helmet, skin, boots, gear): tools/uvpaint.py keys the texture on it.
def m(n, c, r=0.8): return 'mat("%s", color=(%.2f,%.2f,%.2f), roughness=%.1f)' % (n, c[0], c[1], c[2], r)
uni = m("uniform", (.30,.36,.22)); vest = m("vest", (.20,.24,.17)); helm = m("helmet", (.26,.31,.20))
skin = m("skin", (.80,.58,.45)); face = m("face", (.80,.58,.45)); boot = m("boot", (.10,.09,.08)); gear = m("gear", (.15,.15,.14))
def hexs(w, d, cx=0, cy=0):
    return [(cx + w*a, cy + d*b) for a, b in ((1,0),(.5,.87),(-.5,.87),(-1,0),(-.5,-.87),(.5,-.87))]
def loft(name, sections, mat):   # (z, half width x, half depth y, centre x, centre y); 6 points per ring
    s = ["(%s, [%s])" % (z, ", ".join("(%.3f,%.3f)" % p for p in hexs(w, d, cx, cy))) for z, w, d, cx, cy in sections]
    return "%s = loft([%s], segs=6) | %s" % (name, ", ".join(s), mat)
L = [loft('torso', [(0.92,.16,.11,0,0), (1.10,.15,.10,0,0), (1.30,.19,.12,0,0), (1.44,.20,.11,0,0)], uni),
     'neck = cyl(0.05, 0.10, segs=6) | move(0,0,1.40) | %s' % skin,
     'face = box(0.15, 0.15, 0.17, at=(0,-0.01,1.58)) | %s' % face,
     'helm = sphere(0.135, segs=8, rings=4) | scale(1,1.1,0.85) | move(0,0.01,1.65) | %s' % helm,
     'vest = box(0.34, 0.25, 0.30, at=(0,-0.005,1.27)) | %s' % vest,
     'pack = box(0.26, 0.12, 0.32, at=(0,0.17,1.25)) | %s' % gear,
     'belt = box(0.34, 0.24, 0.07, at=(0,0,0.97)) | %s' % gear]
for s, n in ((1, "l"), (-1, "r")):
    x = s * 0.095
    L.append(loft('leg_%s' % n, [(0.09,.050,.055,x,0), (0.50,.065,.075,x,0), (0.95,.095,.10,x,0)], uni))
    L.append('boot_%s = box(0.11, 0.26, 0.10, at=(%.3f, -0.05, 0.05)) | %s' % (n, x, boot))
    L.append('arm_%s = tube([(%.3f,0,1.40),(%.3f,0,1.40),(%.3f,0,1.40)], r=0.05) | %s' % (n, s*0.17, s*0.46, s*0.72, uni))
    L.append('hand_%s = box(0.10, 0.08, 0.05, at=(%.3f,-0.005,1.40)) | %s' % (n, s*0.77, skin))
print("\n".join(L))
