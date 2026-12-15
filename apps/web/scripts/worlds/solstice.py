from math import cos, sin, tau

import bpy


def loft(export, name, rings, closed=True):
    vertices, faces = [], []
    for row, ring in enumerate(rings):
        base, n = len(vertices), len(ring)
        vertices.extend(ring)
        if row:
            for i in range(n if closed else n - 1):
                a, b = base + i, base + (i + 1) % n
                faces.append((a - n, b - n, b, a))
    if closed:
        faces.extend([tuple(reversed(range(n))), tuple(range(base, base + n))])
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    export(name, mesh, closed=closed, smooth=True)


def turned(export, name, profile, sides=9):
    angles = [tau * i / sides for i in range(sides)]
    loft(export, name, [[(r*cos(a), r*sin(a), h) for a in angles] for h, r in profile])


def leaf(export, name, spine, fold):
    rings = []
    for t, (reach, height, width) in enumerate(spine):
        u = t / (len(spine) - 1)
        twist = .48*u - .14
        rings.append([(.12*u*u + side*width*cos(twist),
                       -reach + width*(fold*abs(side) + side*sin(twist)),
                       height + width*fold*abs(side)) for side in (1, 0, -1)])
    loft(export, name, rings, closed=False)


def cushion(export, name, width, depth, thickness):
    # The welt stands proud of a pinched shoulder just below the crown.
    rings = []
    for height, inset in [(-1, .14), (-.94, .034), (-.76, .004), (.06, -.008),
                          (.54, .009), (.61, -.013), (.73, -.013), (.76, .014),
                          (.92, .049), (1, .15)]:
        x, y = width/2 - inset, depth/2 - inset
        r = .073
        rings.append([(sx*u, sy*v, height*thickness/2) for sx, sy in
                      [(1, 1), (-1, 1), (-1, -1), (1, -1)]
                      for u, v in ([(x, y-r), (x, y), (x-r, y)] if sx == sy else
                                   [(x-r, y), (x, y), (x, y-r)])])
    loft(export, name, rings)


def build(export):
    turned(export, "pathLight", [
        (.21, .088), (.56, .088), (.59, .088), (.61, .056), (.65, .052),
        (2.09, .047), (2.14, .052), (2.16, .102), (2.19, .106),
        (2.22, .237), (2.23, .25), (2.265, .25), (2.27, .218),
        (2.296, .215), (2.299, .19)])
    turned(export, "pathShade", [
        (2.717, .194), (2.72, .234), (2.745, .237), (2.751, .328),
        (2.754, .36), (2.78, .36), (2.79, .338), (2.857, .134),
        (2.865, .07), (2.889, .062), (2.892, .049)])
    turned(export, "pathGlass", [(2.28, .19), (2.3, .202), (2.38, .212),
                                 (2.67, .212), (2.715, .202), (2.73, .196)])
    turned(export, "stoneware", [
        (-.018, .29), (.032, .29), (.043, .296), (.051, .352), (.081, .37),
        (.21, .405), (.46, .455), (.584, .47), (.59, .462), (.614, .462),
        (.617, .474), (.672, .475), (.68, .466), (.68, .417), (.665, .412),
        (.535, .408), (.515, .36)])
    leaf(export, "agaveBlade", [(.025, -.16, .018), (.1, .07, .152), (.2, .44, .179),
                                (.36, .85, .119), (.49, 1.09, .043), (.595, 1.29, .001)], .57)
    leaf(export, "lanceLeaf", [(.05, -.1, .014), (.104, .31, .023), (.116, .52, .054),
                               (.19, 1.08, .188), (.325, 1.44, .156), (.57, 1.62, .084),
                               (.86, 1.54, .002)], .34)
    cushion(export, "divanSeat", 1.044, 1.31, .34)
    cushion(export, "divanBack", 1.044, .89, .363)
    rings = []
    for depth, extent in [(-.174, .13), (-.146, .239), (-.084, .307), (-.01, .322),
                          (0, .344), (.01, .322), (.084, .307), (.146, .239), (.174, .13)]:
        ring = []
        for i in range(4):
            for x, z in [(1, 0), (.93, .8), (1, 1), (.8, .93)]:
                u, v = x*extent, z*extent
                for _ in range(i):
                    u, v = -v, u
                ring.append((u, -depth*(1-2.9*extent**2*x*z), v))
        rings.append(ring)
    loft(export, "throwPillow", rings)
