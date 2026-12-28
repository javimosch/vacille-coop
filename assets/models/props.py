# Props for the coop spike, forma (Z up) script generator: python3 props.py bottle|crate|rifle
# forma (x, y, z) becomes glTF (x, z, -y), so a prop's length along glTF +z is forma -y.
import sys
def m(n, c, r=0.6, **k): return 'mat("%s", color=(%.2f,%.2f,%.2f), roughness=%.1f)' % (n, c[0], c[1], c[2], r)
which = sys.argv[1]
if which == 'bottle':   # 0.30 m, origin at the centre, 8-sided lathe: a body band and one long sloped shoulder-neck band, 48 triangles
    glass = m("glass", (.15,.45,.20), .1)
    print('b = revolve([(0,-0.15),(0.045,-0.15),(0.045,0.045),(0.017,0.15),(0,0.15)], segs=8) | %s' % glass)
elif which == 'crate':  # 1 m cube, origin at the centre of the base
    print('c = box(1,1,1,z0=0) | %s' % m("wood", (.6,.45,.28), .9))
elif which == 'rifle':  # about 0.85 m, muzzle at forma -y (glTF +z), origin at the grip
    wood = m("rwood", (.35,.22,.12), .8); dark = m("metal", (.14,.15,.16), .4)
    P = [('recv', 'box(0.045,0.25,0.065, at=(0,-0.075,0.03))', dark),
         ('hand', 'box(0.050,0.18,0.050, at=(0,-0.29,0.02))', wood),
         ('barrel', 'box(0.020,0.22,0.020, at=(0,-0.49,0.03))', dark),
         ('stock', 'box(0.045,0.20,0.075, at=(0,0.15,0.02))', wood),
         ('mag', 'box(0.032,0.06,0.15, at=(0,-0.13,-0.075))', dark),
         ('grip', 'box(0.035,0.05,0.11, at=(0,0.0,-0.055))', wood)]
    for n, e, mt in P: print('%s = %s | %s' % (n, e, mt))
