from math import cos, exp, pi, sin, tau
from random import Random

import bpy

# A stack is one unit tall with a quarter-unit radius, about the shape of those in the scene,
# so the export bevel rounds only the caprock rim and the buried foot, not every ledge.
RADIUS = .25


def wrap(angle):
    return (angle + pi) % tau - pi


def stack(export, name, seed, beds, sides, lean, taper, cap, flutes=0):
    rng = Random(seed)
    # Fewer sides cannot carry five lobes without folds the bevel would catch.
    lobes = [(rng.uniform(0, tau), rng.uniform(.05, .11), k) for k in ((2, 3, 5) if sides >= 26 else (2, 3))]
    joints = [(rng.uniform(0, tau), rng.uniform(.06, .1)) for _ in range(rng.randint(2, 3))]
    # Joints span at least three sides, or their walls would be steep enough to be bevelled.
    width = max(.2, 1.5 * tau / sides)

    def outline(angle):
        r = 1 + sum(a * sin(k * angle + phase) for phase, a, k in lobes) + flutes * sin(sides // 5 * angle)
        for at, depth in joints:
            r *= 1 - depth * exp(-(wrap(angle - at) / width) ** 2)
        return r

    thickness = [rng.uniform(.6, 1.4) for _ in range(beds)]
    total = sum(thickness)
    # Hard beds stand proud as ledges; the soft ones between them weather back.
    stations, h = [(-.05, .9)], -.05
    for i, t in enumerate(thickness):
        top = h + t / total * 1.05
        span = top - h
        if i % 2 == 0 or i == beds - 1:
            stations += [(h + .3 * span, 1), (top - .25 * span, 1), (top, .91)]
        else:
            stations += [(h + .5 * span, .85), (top, .91)]
        h = top

    rings = []
    for row, (z, inset) in enumerate(stations):
        rise = max(z, 0)
        reach = RADIUS * inset * (1 - taper * rise) * (cap if z > 1 - 1.5 / beds else 1)
        # Each bed weathers on its own, so a ledge stands out on one side and sinks back on another.
        if row % 3 == 0:
            bed = [(rng.uniform(0, tau), rng.uniform(.03, .09), k) for k in (1, 2, 3)]
        # Caprocks wear smooth; unprotected crests break up.
        crest = cap == 1 and z > 1 - .5 / beds
        ring = []
        for j in range(sides):
            angle = tau * j / sides
            r = reach * outline(angle) * (1 + sum(a * sin(k * angle + p) for p, a, k in bed))
            ragged = crest * rng.uniform(-.07, .07)
            ring.append((r * cos(angle) + lean * rise, r * sin(angle), z + ragged))
        rings.append(ring)

    # The foot stays open: it is buried in the sand.
    points, faces = [], []
    for row, ring in enumerate(rings):
        points.extend(ring)
        if row:
            a, b = (row - 1) * sides, row * sides
            faces.extend((a + j, a + (j + 1) % sides, b + (j + 1) % sides, b + j) for j in range(sides))
    # A low crown on the caprock, so the top catches light across its width.
    last = (len(rings) - 1) * sides
    crown = len(points)
    points.append((sum(p[0] for p in rings[-1]) / sides, sum(p[1] for p in rings[-1]) / sides, h + .05))
    faces.extend((last + j, last + (j + 1) % sides, crown) for j in range(sides))

    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, [], faces)
    export(name, mesh, closed=True)


def build(export):
    stack(export, "butte", 583, 5, 22, .03, .55, 1, .06)
    stack(export, "spire", 71, 5, 25, .05, .62, 1, .07)
    stack(export, "hoodoo", 19, 3, 10, .03, .3, 1.25)
