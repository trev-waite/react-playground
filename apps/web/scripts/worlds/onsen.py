from math import atan2, cos, pi, sin, tau

import bpy


class Loft:
    def __init__(self):
        self.points = []
        self.faces = []

    def solid(self, rings, loop=False):
        first = len(self.points)
        for row, ring in enumerate(rings):
            start = len(self.points)
            self.points.extend(ring)
            count = len(ring)
            if row:
                self.join(start - count, start, count)
        if loop:
            self.join(start, first, count)
        else:
            self.faces.append(tuple(range(first, first + count)))
            self.faces.append(tuple(range(start, start + count)))

    def join(self, a, b, count):
        for i in range(count):
            j = (i + 1) % count
            self.faces.append((a + i, a + j, b + j, b + i))

    def mesh(self, name):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.points, [], self.faces)
        return mesh


def bath_rock(export, name, outline, crown, lean):
    rock = Loft()
    # Paired contours form a narrow fracture along the angled bedding plane.
    rings = []
    for h, radius, slip in [(-1.32, 1, 0), (.18, 1.03, 0), (.31, .946, 0),
                            (.37, .966, 1), (.78, .89, 1), (1, .65, 1)]:
        ring = []
        for i, (x, y) in enumerate(outline):
            slope = .17*x - .09*y + .05*sin(3*i)
            z = h + (slope if h < .5 else crown[i])
            ring.append((x*radius + lean*slip, y*radius + .08*h + .09*x*slip, z))
        rings.append(ring)
    rock.solid(rings)
    export(name, rock.mesh(name), closed=True)


def toro(export):
    stone = Loft()
    # Double corners keep the square plan while the eaves sweep up at the hips.
    square = [(1, .85), (.85, 1), (-.85, 1), (-1, .85),
              (-1, -.85), (-.85, -1), (.85, -1), (1, -.85)]

    def courses(profile):
        stone.solid([[(x*r, y*r, h) for x, y in square] for h, r in profile])

    courses([(0, .56), (.13, .56), (.2, .51), (.28, .33), (.31, .25),
             (.7, .224), (.76, .25), (.79, .36), (.9, .49), (.99, .49), (1, .4)])
    eaves = [(1.57, .44), (1.63, .48), (1.64, .73), (1.73, .76),
             (1.77, .62), (1.81, .44), (1.96, .23), (2.03, .17)]
    hips = square + [(1, 0), (0, 1), (-1, 0), (0, -1)]
    hips.sort(key=lambda p: atan2(p[1], p[0]))
    stone.solid([[(x*r, y*r, h + .29*abs(x*y)*r**3) for x, y in hips] for h, r in eaves])
    stone.solid([[(r*cos(i*pi/4), r*sin(i*pi/4), h) for i in range(8)]
                 for h, r in [(2, .2), (2.08, .21), (2.11, .115), (2.2, .174),
                              (2.28, .13), (2.39, .025)]])
    export("toroStone", stone.mesh("Granite lantern"), closed=True, smooth=True)

    pillar = Loft()
    pillar.solid([[(x*r+.312, y*r+.312, h) for x, y in [(-1,-1), (1,-1), (1,1), (-1,1)]]
                  for h, r in [(.96, .087), (1.08, .087), (1.12, .062),
                               (1.49, .062), (1.53, .087), (1.61, .087)]])
    export("toroPost", pillar.mesh("Fire box pier"), closed=True)


def pail(export):
    stave = Loft()
    stave.solid([[(r*sin(a), r*cos(a), h) for r, a in
                  [(outer, -.258), (outer, 0), (outer, .258),
                   (outer-.057, .258), (outer-.057, 0), (outer-.057, -.258)]]
                 for h, outer in [(0, .389), (.644, .473)]])
    export("hinokiStave", stave.mesh("Cypress stave"), closed=True)
    hoop = Loft()
    hoop.solid([[(r*cos(i*tau/20), r*sin(i*tau/20), h+.13*(r-.45)) for i in range(20)]
                for h, r in [(-.036, .433), (-.037, .469), (.037, .478), (.036, .443)]], loop=True)
    export("pailBand", hoop.mesh("Hammered hoop"), closed=True, smooth=True)


def tile(export):
    ridge = bpy.data.curves.new("Kawara cap", "CURVE")
    ridge.dimensions = "3D"
    ridge.bevel_depth = .077
    ridge.bevel_resolution = 1
    ridge.use_fill_caps = True
    spline = ridge.splines.new("POLY")
    spline.points.add(24)
    for i, p in enumerate(spline.points):
        u = i/12 - 1
        p.co = (3.825*u, 0, 1.77*(.5 + .49*cos(pi*u) + .14*u**6) + .024, 1)
    export("kawara", ridge)


def build(export):
    bath_rock(export, "splitStone",
              [(-.93, -.52), (-.42, -.83), (.72, -.76), (.94, -.42),
               (.85, .59), (.38, .82), (-.72, .68), (-.89, .36)],
              [-.12, -.17, -.04, .18, .16, .08, .02, .01], .105)
    bath_rock(export, "shelfStone",
              [(-.84, -.66), (.13, -.86), (.65, -.61), (.96, .24),
               (.77, .61), (-.29, .85), (-.72, .64), (-.99, -.16)],
              [.05, .11, .08, -.26, -.22, -.07, -.02, .01], -.09)
    toro(export)
    pail(export)
    tile(export)
