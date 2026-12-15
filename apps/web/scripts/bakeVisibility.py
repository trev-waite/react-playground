"""blender -b --factory-startup --python apps/web/scripts/bakeVisibility.py"""
import base64
from math import sin, cos, sqrt, pi
from pathlib import Path
import struct
import subprocess

from mathutils.bvhtree import BVHTree


worlds = Path(__file__).resolve().parents[1] / "src/live/shaders/TinyWorlds"


def geometry(module):
    # Use the exact transformed triangles the browser draws. Glazing transmits sunlight.
    source = """
    import { Mesh, STRIDE } from "./mesh";
    import { %s as scene } from "./%s";
    const mesh = new Mesh(scene.triangles);
    scene.build(mesh);
    const vertices = mesh.vertices(), points = new Float32Array(vertices.length / STRIDE * 3);
    for(let i=0,j=0;i<vertices.length;i+=STRIDE) {
      points[j++] = vertices[i]; points[j++] = vertices[i+1]; points[j++] = vertices[i+2];
    }
    await Bun.write(Bun.stdout,points);
    """ % (module, module)
    data = subprocess.check_output(["bun", "-e", source], cwd=worlds)
    verts = list(struct.iter_unpack("<fff", data))
    return BVHTree.FromPolygons(verts, [(i, i+1, i+2) for i in range(0, len(verts), 3)], all_triangles=True)


def bake(module, name, corner, width, height, density, light):
    tree = geometry(module)
    nx, nz = round(width * density), round(height * density)
    hemi, sun = [], []
    for i in range(56):
        t = (i + .5) / 56
        a = i * pi * (3 - sqrt(5))
        u, v = sqrt(t) * cos(a), sqrt(t) * sin(a)
        hemi.append((u, sqrt(1-t), v))
        if i < 16:
            sun.append((light[0]+.064*u, light[1]+.058*v, light[2]-.04*u))
    pixels = bytearray()
    for j in range(nz):
        for i in range(nx):
            pos = (corner[0]+(i+.5)/density, corner[1], corner[2]+(j+.5)/density)
            occlusion = 0.
            for direction in hemi:
                distance = tree.ray_cast(pos, direction, 2.35)[3]
                if distance is not None:
                    occlusion += (1 - distance / 2.35)**2
            visible = sum(tree.ray_cast(pos, d, 22)[0] is None for d in sun)
            pixels.extend((round(255 * (1-occlusion/len(hemi))), round(255*visible/len(sun))))
    (worlds / (name + ".ts")).write_text(
        "// Baked with scripts/bakeVisibility.py. Ambient visibility and sunlight, RG8.\n"
        f'export const {name} = {{ width: {nx}, height: {nz}, pixels: "{base64.b64encode(pixels).decode()}" }};\n')


bake("solstice", "loungeLight", (-8, 3.525, -6.75), 16, 9, 12, (.73, .328, 1))
