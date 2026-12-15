from math import cos, sin, tau
from random import Random

import bpy
from mathutils import Vector


class Form:
    def __init__(self):
        self.vertices = []
        self.faces = []

    def loft(self, sections):
        start = len(self.vertices)
        for row, section in enumerate(sections):
            n = len(section)
            base = len(self.vertices)
            self.vertices.extend(section)
            if row:
                for i in range(n):
                    a, b = base + i, base + (i + 1) % n
                    self.faces.append((a - n, b - n, b, a))
        self.faces.extend([tuple(reversed(range(start, start + n))), tuple(range(base, base + n))])

    def mesh(self, name, crease=0):
        data = bpy.data.meshes.new(name)
        data.from_pydata([(x, -z, y) for x, y, z in self.vertices], [], self.faces)
        if crease:
            weights = data.attributes.new("crease_edge", "FLOAT", "EDGE")
            for weight in weights.data:
                weight.value = crease
        return data

    def growth(self, stations, sides, furrow=0.1):
        centers = [Vector(point[:3]) for point in stations]
        sections = []
        u = Vector((0, 0, 1))
        for i, center in enumerate(centers):
            axis = (centers[min(i + 1, len(centers) - 1)] - centers[max(i - 1, 0)]).normalized()
            v = axis.cross(u).normalized()
            u = v.cross(axis)
            ring = []
            for j in range(sides):
                a = tau * j / sides + 0.09 * i
                radius = stations[i][3] * (1 + furrow * (cos(j * 3.1) + 0.51 * sin(j * 4 + i)))
                ring.append(center + radius * (u * cos(a) + v * sin(a)))
            sections.append(ring)
        self.loft(sections)


def oak(export):
    trunk = Form()
    trunk.growth([(0, -.24, 0, .69), (0, .05, 0, .56), (-.09, .45, .05, .46),
                  (-.07, 1.04, .02, .39), (-.17, 1.48, -.07, .41), (-.11, 1.88, -.04, .5),
                  (.06, 2.2, -.08, .34), (-.11, 2.85, -.18, .25), (.1, 3.6, -.1, .11)], 22, .23)
    export("oakBole", trunk.mesh("Fluted heartwood"), closed=True, smooth=True)

    root = Form()
    root.growth([(.43, 2.64, .04, .15), (.7, 1.41, -.1, .21), (.82, .64, .07, .33),
                 (1.15, .22, .1, .34), (1.61, .08, -.13, .22), (2.28, -.39, -.2, .09)], 6)
    export("buttress", root.mesh("Lateral root"), closed=True, smooth=True)

    branch = Form()
    branch.growth([(0, 0, 0, .41), (.53, .35, .08, .38), (.84, .81, .13, .29),
                   (1.59, .91, -.06, .24), (2.12, 1.41, -.21, .19),
                   (2.34, 2.12, -.12, .12), (3.12, 2.63, .24, .05)], 6)
    branch.growth([(1.31, .87, .01, .2), (1.96, 1.15, .41, .17),
                   (2.64, 1.21, .73, .11), (3.01, 1.99, .96, .04)], 5)
    branch.growth([(.7, .62, .08, .21), (.89, 1.41, -.17, .16),
                   (1.48, 1.97, -.65, .09), (1.45, 2.75, -.87, .04)], 5)
    export("oakFork", branch.mesh("Scaffold limb"), closed=True, smooth=True)


def fir(export):
    rng = Random(39)
    sprays = Form()
    for i in range(7):
        angle = tau * i / 7 + rng.uniform(-.1, .1)
        length = rng.uniform(.76, 1.13)

        def tip(r, w, h):
            return (r * length * cos(angle) - w * sin(angle), h, r * length * sin(angle) + w * cos(angle))

        # Drooping lateral shoots share a central ridge. Leave daylight between the tips.
        k = len(sprays.vertices)
        sprays.vertices.extend([tip(0, 0, 1.47), tip(.49, 0, .53), tip(1, .03, .03)])
        for side in (-1, 1):
            a = len(sprays.vertices)
            sprays.vertices.extend([tip(.49, side * .32, .36), tip(.89, side * .25, -.07),
                                    tip(.68, side * .12, .11), tip(.93, side * .13, -.08)])
            sprays.faces.extend([(k, k + 1, a), (a, k + 1, a + 1), (k + 1, a + 2, a + 3),
                                 (k + 1, a + 3, k + 2)])
    crown = Form()
    for layer in range(5):
        y = .07 + .17 * layer
        r = .23 - .034 * layer
        center = len(crown.vertices)
        crown.vertices.append((0, y + .38 - layer * .031, 0))
        for j in range(4):
            angle = j * tau / 4 + layer * 2.4
            k = len(crown.vertices)
            for delta, size, height in [(-.76, .78, .02), (0, 1, -.09), (.76, .72, .04)]:
                length = r * size * rng.uniform(.86, 1.12)
                crown.vertices.append((cos(angle + delta) * length, y + height, sin(angle + delta) * length))
            crown.faces.extend([(center, k, k + 1), (center, k + 1, k + 2)])
    for name, form in [("firSprays", sprays), ("firCrown", crown)]:
        foliage(export, name, form)


def foliage(export, name, sprays):
    # Split the folded needles so the exporter doesn't bevel their ridges.
    needles = Form()
    for face in sprays.faces:
        start = len(needles.vertices)
        needles.vertices.extend(sprays.vertices[j] for j in face)
        needles.faces.append((start, start + 1, start + 2))
    export(name, needles.mesh(name), closed=True)


def stone(export, name, bottom, top):
    block = Form()
    block.loft([bottom, top])
    export(name, block.mesh(name, .68), closed=True, smooth=True)


def bridge(export):
    def timber(name, sections, crease):
        form = Form()
        form.loft([[(x * width / 2, y, z * depth / 2) for x, z in
                    [(-1, -1), (1, -1), (1, 1), (-1, 1)]] for y, width, depth in sections])
        export(name, form.mesh(name, crease), closed=True, smooth=True)

    timber("trestlePost", [(-.42, .23, .23), (.12, .23, .23), (.19, .194, .194),
                            (1.36, .194, .194), (1.43, .23, .23), (1.56, .23, .23),
                            (1.62, .12, .12)], .88)
    board = Form()
    board.loft([[(x, y, z) for x, y in [(-.161, -.137), (.161, -.137),
                                       (.161, 0), (-.161, 0)]] for z in (-1.27, 1.27)])
    export("footboard", board.mesh("Adzed plank"), closed=True)
    timber("handrail", [(-.07, 1.56, .15), (.037, 1.56, .15), (.07, 1.56, .104)], .91)


def build(export):
    oak(export)
    fir(export)
    stone(export, "riverstone",
          [(-1, -.39, .3), (-.48, -.61, -.92), (.58, -.48, -.7), (1, -.32, .24), (.31, -.53, .88)],
          [(-.86, .31, .21), (-.36, .69, -.61), (.24, .74, -.56), (.83, .32, .23), (.16, .47, .76)])
    stone(export, "scree",
          [(-1, -.82, .62), (-.56, -.97, -.58), (.73, -.74, -.66), (.94, -.8, .71)],
          [(-.81, .51, .33), (-.47, .74, -.61), (.31, 1, -.35), (.32, .86, .43)])
    bridge(export)
