from math import cos, sin, tau

import bpy


def turned(name, profile, sides, x=0):
    mesh = bpy.data.meshes.new(name)
    vertices, faces = [], []
    for i, (height, radius) in enumerate(profile):
        for j in range(sides):
            angle = tau * j / sides
            vertices.append((x + radius * cos(angle), radius * sin(angle), height))
            if i:
                a = i * sides + j
                b = i * sides + (j + 1) % sides
                faces.append((a - sides, b - sides, b, a))
    faces.extend([tuple(reversed(range(sides))), tuple(range(len(vertices) - sides, len(vertices)))])
    mesh.from_pydata(vertices, [], faces)
    return mesh


def ironwork(name, resolution=0):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = 1
    curve.bevel_resolution = resolution
    curve.use_fill_caps = True

    def bar(radius, *path):
        spline = curve.splines.new("POLY")
        spline.points.add(len(path) - 1)
        for point, (x, height, depth) in zip(spline.points, path):
            point.co = x, -depth, height, 1
            point.radius = radius

    return curve, bar


def lamp(export):
    # Origin one metre above the paving to keep the finial in packed range.
    export("halftonePost", turned("Cast pedestal", [
        (-1.03, .146), (-.947, .146), (-.91, .123), (-.89, .116),
        (-.52, .099), (-.489, .111), (-.455, .111), (-.422, .098),
        (-.39, .068), (-.34, .059), (2.53, .046), (2.56, .072),
        (2.61, .072), (2.64, .056), (2.89, .056), (2.95, .079),
        (2.98, .079), (3.05, .029),
    ], 12), closed=True)
    metal, bar = ironwork("Crook and stays", 1)
    bar(.044, (0, 2.87, 0), (.17, 2.991, 0), (.29, 3.05, 0), (.41, 3.07, 0),
        (.52, 3.051, 0), (.594, 2.996, 0), (.63, 2.916, 0), (.63, 2.81, 0))
    bar(.021, (0, 2.59, 0), (.14, 2.72, 0), (.218, 2.825, 0), (.26, 2.93, 0), (.28, 3.04, 0))
    for j in range(6):
        a = tau * j / 6
        bar(.013, *((.63 + r * cos(a), h, r * sin(a)) for h, r in
                     [(2.676, .194), (2.50, .16), (2.437, .135), (2.381, .05)]))
    export("halftoneCrook", metal)
    export("halftoneShade", turned("Spun reflector", [
        (2.645, .244), (2.652, .261), (2.665, .269), (2.68, .266), (2.694, .254), (2.739, .178),
        (2.78, .13), (2.821, .096), (2.861, .083), (2.88, .06),
    ], 16, .63), closed=True)
    export("halftoneGlass", turned("Opal diffuser", [
        (2.388, .066), (2.403, .095), (2.44, .126), (2.505, .15), (2.667, .181),
    ], 16, .63), closed=True)


def bin_models(export):
    export("halftoneBin", turned("Tapered liner", [
        (-.024, .222), (-.012, .242), (.012, .252), (.059, .252), (.103, .235),
        (.631, .272), (.668, .294), (.693, .31), (.731, .31), (.765, .3),
        (.792, .272), (.805, .236), (.805, .195), (.793, .175), (.766, .161),
        (.71, .161), (.397, .18), (.369, .167), (.357, .146),
    ], 20), closed=True)
    ribs, bar = ironwork("Basket straps")
    for j in range(16):
        a = tau * j / 16
        bar(.029, *((r * cos(a), h, r * sin(a)) for h, r in
                    [(.038, .232), (.65, .283)]))
    export("halftoneRibs", ribs)


def escape(export):
    frame, bar = ironwork("Balcony and knee braces")
    for z in [.07, .95]:
        bar(.064, (-1.92, -.051, z), (1.92, -.051, z))
    grate, slat = ironwork("Lower landing infill")
    bar(.043, (-1.88, -.049, .329), (1.88, -.049, .329))
    for i in range(26):
        x = (i - 12.5) * .14
        if -1.16 < x < 1.06:
            bar(.033, (x, -.019, .049), (x, -.019, .335))
            slat(.033, (x, -.019, .35), (x, -.019, .978))
        else:
            bar(.033, (x, -.019, .049), (x, -.019, .978))
    export("halftoneGrate", grate)
    for side in [-1, 1]:
        x = 1.86 * side
        bar(.054, (x, -.048, -.06), (x, -.048, .976))
        bar(.044, (x, -.01, -.035), (x, -.01, .95), (x, .84, .95))
        bar(.043, (x, .84, -.035), (x, .84, .95))
        for z in [.28, .51, .74]:
            bar(.021, (x, -.018, z), (x, .85, z))
        x = 1.57 * side
        bar(.041, (x, -.604, -.03), (x, -.071, .802))
        bar(.055, (x, -.65, .027), (x, -.025, .027))
    for i in range(-7, 8):
        x = i * .2325
        bar(.029 if i % 4 == 0 else .019, (x, -.043, .95), (x, .855, .95))
    for height, radius in [(.129, .023), (.672, .02), (.843, .046)]:
        bar(radius, (-1.89, height, .95), (1.89, height, .95))
    export("halftoneLanding", frame)
    stairs, bar = ironwork("Stair stringers and treads")
    for z in [.41, .83]:
        bar(.047, (-1.32, -2.46, z), (1.12, -.028, z))
        bar(.025, (-1.32, -1.77, z), (1.12, .662, z))
        for i in [0, 5, 10]:
            x, y = -1.32 + i * .244, -2.46 + i * .2432
            bar(.021, (x, y, z), (x, y + .7, z))
    for i in range(1, 10):
        x, y = -1.32 + i * .244, -2.46 + i * .2432
        bar(.056, (x, y, .4), (x, y, .84))
    export("halftoneStairs", stairs)


def build(export):
    lamp(export)
    bin_models(export)
    escape(export)
