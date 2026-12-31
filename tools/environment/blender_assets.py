"""Run through Blender MCP. Refine Bloodshot trees, bake AO/shadows, export GPU LODs."""
import array
import json
import math
from pathlib import Path
import struct
import zlib

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "target/bloodshot/target/doof-environment"
OUTPUT = ROOT / "public/environment"
NAMES = ["Eucalypt", "Banksia", "She-oak", "Paperbark", "Moreton Bay fig"]
collection = bpy.data.collections.get("Doof environment")
if collection and not collection.get("doof_owned"):
    raise RuntimeError("Refusing to overwrite an unrelated Blender collection")
if collection:
    for obj in list(collection.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
else:
    collection = bpy.data.collections.new("Doof environment")
    collection["doof_owned"] = True
    bpy.context.scene.collection.children.link(collection)


def own(obj):
    for old in list(obj.users_collection):
        old.objects.unlink(obj)
    collection.objects.link(obj)


def web(v):
    return (v.x, v.z, -v.y)


def material_color(obj):
    if obj.data.materials:
        mat = obj.data.materials[0]
        if mat.use_nodes:
            for node in mat.node_tree.nodes:
                if node.type == "BSDF_PRINCIPLED":
                    return tuple(node.inputs["Base Color"].default_value[:3])
        return tuple(mat.diffuse_color[:3])
    return (0.12, 0.23, 0.10)


models = []
for species, name in enumerate(NAMES):
    for bare in (False, True):
        before = set(bpy.data.objects)
        suffix = "bare" if bare else "living"
        bpy.ops.import_scene.gltf(filepath=str(SOURCE / f"tree-{species}-{suffix}.glb"))
        objects = [obj for obj in bpy.data.objects if obj not in before and obj.type == "MESH"]
        objects.sort(key=lambda obj: obj.name)
        for i, obj in enumerate(objects):
            own(obj)
            obj.name = f"{name} {suffix} {'foliage' if not bare and i == len(objects)-1 else 'bark'}"
            obj["foliage"] = not bare and i == len(objects)-1
            if obj["foliage"]:
                # Enlarge each disconnected leaf around its own centre, not the tree origin.
                parent = list(range(len(obj.data.vertices)))
                def root(index):
                    while parent[index] != index:
                        parent[index] = parent[parent[index]]
                        index = parent[index]
                    return index
                for edge in obj.data.edges:
                    parent[root(edge.vertices[0])] = root(edge.vertices[1])
                islands = {}
                for vertex in obj.data.vertices:
                    islands.setdefault(root(vertex.index), []).append(vertex)
                for island in islands.values():
                    center = sum((v.co for v in island), Vector()) / len(island)
                    for vertex in island:
                        vertex.co = center + (vertex.co-center)*1.6
            obj["doof_species"] = species
            for poly in obj.data.polygons:
                poly.use_smooth = True
        models.append(objects)

# Blender-authored fern and broad-leaf undergrowth, with individual cambered blades.
for fern in (True, False):
    vertices, faces = [], []
    for stem in range(13 if fern else 9):
        az = stem * 2.39996323
        length = 0.75 + math.sin(stem * 17.3) * 0.18
        for leaf in range(7 if fern else 5):
            t = (leaf + 1) / (8 if fern else 6)
            for side in (-1, 1):
                center = Vector((math.cos(az)*length*t, math.sin(az)*length*t, math.sin(t*math.pi*.8)*length*.7))
                across = Vector((math.cos(az+side*1.0), math.sin(az+side*1.0), .2))
                blade = (1-t*.75) * (.24 if fern else .35)
                tip = center + across * blade
                width = Vector((-across.y, across.x, 0)) * blade * (.20 if fern else .42)
                middle = center.lerp(tip, .55) + Vector((0, 0, .035))
                first = len(vertices)
                vertices += [tuple(center), tuple(middle-width), tuple(middle+width), tuple(tip)]
                faces += [(first, first+1, first+2), (first+1, first+3, first+2)]
    mesh = bpy.data.meshes.new("Undergrowth blades")
    mesh.from_pydata(vertices, [], faces)
    obj = bpy.data.objects.new("Fern" if fern else "Ground foliage", mesh)
    collection.objects.link(obj)
    obj["foliage"] = True
    mat = bpy.data.materials.new(obj.name)
    mat.diffuse_color = (.12, .25, .07, 1)
    mat.use_nodes = True
    mat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value = (.12, .25, .07, 1)
    mesh.materials.append(mat)
    mesh.uv_layers.new()
    models.append([obj])

bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=6, radius=1, location=(0, 0, 2.4))
lantern = bpy.context.object
own(lantern)
lantern.name = "Forest lantern"
lantern.scale = (.24, .24, .34)
lantern["emissive"] = True
glow = bpy.data.materials.new("Warm paper lantern")
glow.diffuse_color = (1, .47, .14, 1)
glow.use_nodes = True
glow.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value = (1, .47, .14, 1)
lantern.data.materials.append(glow)
models.append([lantern])

vertices = array.array("f")
indices = array.array("I")
ranges, bounds = [], []
shadow = bytearray(1024 * 640 * 4)
canopy = bytearray(1024 * 2560 * 4)
canopy_normal = bytearray(1024 * 2560 * 4)
up = Vector((0, 0, 1))
depsgraph = bpy.context.evaluated_depsgraph_get()
bpy.context.view_layer.update()
for model, objects in enumerate(models):
    positions, polygons, face_colors = [], [], []
    for obj in objects:
        offset = len(positions)
        positions.extend(obj.matrix_world @ v.co for v in obj.data.vertices)
        polygons.extend(tuple(offset+i for i in p.vertices) for p in obj.data.polygons)
        face_colors.extend([material_color(obj)] * len(obj.data.polygons))
    bvh = BVHTree.FromPolygons(positions, polygons)
    radius = max(math.hypot(p.x, p.y) for p in positions)
    height = max(p.z for p in positions)
    bounds.append([round(radius, 3), round(height, 3)])
    for lod in range(2):
        start = len(indices)
        for obj in objects:
            modifier = obj.modifiers.new("Export LOD", "DECIMATE")
            modifier.ratio = (0.8 if lod == 0 else .28) if model < 10 else 1
            depsgraph.update()
            evaluated = obj.evaluated_get(depsgraph)
            mesh = evaluated.to_mesh()
            mesh.calc_loop_triangles()
            transform = obj.matrix_world
            normal_matrix = transform.to_3x3().inverted().transposed()
            color = material_color(obj)
            leaf = bool(obj.get("foliage"))
            emissive = bool(obj.get("emissive"))
            normals = {}
            uv = mesh.uv_layers.active
            for tri in mesh.loop_triangles:
                for loop_index in tri.loops:
                    loop = mesh.loops[loop_index]
                    vertex = mesh.vertices[loop.vertex_index]
                    key = (loop.vertex_index, tuple(round(x, 4) for x in mesh.corner_normals[loop_index].vector))
                    if key not in normals:
                        p = transform @ vertex.co
                        n = (normal_matrix @ mesh.corner_normals[loop_index].vector).normalized()
                        if n.length_squared < .5:
                            n = up.copy()
                        tangent = n.cross(up if abs(n.z) < .9 else Vector((1, 0, 0))).normalized()
                        bitangent = n.cross(tangent)
                        blocked = 0
                        for ray in range(6):
                            angle = ray * 2.39996323
                            direction = (n*.68 + tangent*math.cos(angle)*.72 + bitangent*math.sin(angle)*.72).normalized()
                            hit = bvh.ray_cast(p+n*.035, direction, 1.6)[0]
                            blocked += hit is not None
                        ao = max(.32, 1 - blocked*.095)
                        tint = .85 + .22 * ((math.sin(p.x*7.3+p.z*11.9+p.y*13.1)+1)*.5)
                        tex = tuple(uv.data[loop_index].uv) if uv else (0, 0)
                        index = len(vertices) // 12
                        vertices.extend((*web(p), *web(n), *tex, *(c*tint for c in color), 2 if emissive else ao if leaf else -ao))
                        normals[key] = index
                    indices.append(normals[key])
            evaluated.to_mesh_clear()
            obj.modifiers.remove(modifier)
        ranges.append([start, len(indices)-start])
    if model < 10:
        for angle in range(4):
            theta = angle * math.pi / 2
            direction = Vector((math.cos(theta)*.78, math.sin(theta)*.78, .70)).normalized()
            tile = model*4+angle
            for y in range(128):
                for x in range(128):
                    origin = Vector(((x+.5)/128*48-24, (y+.5)/128*48-24, .035))
                    hit = bvh.ray_cast(origin, direction, 45)[0]
                    value = 190 if hit else 0
                    at = (((tile//8)*128+y)*1024 + (tile%8)*128+x)*4
                    shadow[at:at+4] = bytes((value, value, value, 255))
        # Orthographic albedo/normal/depth impostors retain subpixel canopy coverage in mipmaps.
        for angle in range(8):
            theta = angle * math.pi / 4
            toward = Vector((math.cos(theta), math.sin(theta), 0))
            right = Vector((-toward.y, toward.x, 0))
            r = radius+.5
            tile = model*8+angle
            ray = bvh.ray_cast
            for y in range(256):
                altitude = y/255 * (height+.6) - .2
                for x in range(128):
                    origin = right*((x/127*2-1)*r) + toward*(r+2) + up*altitude
                    p, normal, face, distance = ray(origin, -toward, r*2+4)
                    if p is None:
                        continue
                    if normal.dot(toward) < 0:
                        normal = -normal
                    at = (((tile//8)*256+y)*1024 + (tile%8)*128+x)*4
                    ambient = .65+.35*min(1, max(0, altitude/max(height, .1)))
                    color = face_colors[face]
                    canopy[at:at+4] = bytes((*[min(255, round(c*ambient*255)) for c in color], 255))
                    n = web(normal)
                    depth = min(1, max(0, p.dot(toward)/(2*r)+.5))
                    canopy_normal[at:at+4] = bytes((*[round((c*.5+.5)*255) for c in n], round(depth*255)))
            print(f"Baked canopy {model} view {angle}")
    for obj in objects:
        obj.location.x += (model//2)*17 if model < 10 else (model-10)*9
        obj.location.y += (model%2)*24 if model < 10 else -12
    print(f"Exported {model}: {ranges[-2:]} bounds={bounds[-1]}")

assert vertices and indices and max(indices) < len(vertices)//12
OUTPUT.mkdir(parents=True, exist_ok=True)
with (OUTPUT / "vegetation.bin").open("wb") as out:
    out.write(struct.pack("<4I", 0x48534D44, 1, len(vertices)//12, len(indices)))
    out.write(vertices.tobytes())
    out.write(indices.tobytes())
(OUTPUT / "shadows.rgba").write_bytes(shadow)

def png(path, width, height, rgba):
    def chunk(tag, body):
        return struct.pack(">I", len(body)) + tag + body + struct.pack(">I", zlib.crc32(tag+body)&0xffffffff)
    rows = b"".join(b"\0"+rgba[y*width*4:(y+1)*width*4] for y in range(height))
    path.write_bytes(b"\x89PNG\r\n\x1a\n" +
        chunk(b"IHDR", struct.pack(">2I5B", width, height, 8, 6, 0, 0, 0)) +
        chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b""))

png(OUTPUT / "canopy.png", 1024, 2560, canopy)
png(OUTPUT / "canopy-normal.png", 1024, 2560, canopy_normal)
(OUTPUT / "meshes.json").write_text(json.dumps({"stride": 48, "ranges": ranges, "bounds": bounds}, indent=2)+"\n")
starts = ", ".join(f"{row[0]}u32" for row in ranges)
counts = ", ".join(f"{row[1]}u32" for row in ranges)
(ROOT / "app/environment_assets.blood").write_text(
    "// Generated by tools/environment/blender_assets.py; do not edit by hand.\nnamespace bush\n\n"
    f"pub const ENV_STARTS: [u32; {len(ranges)}] = [{starts}]\n"
    f"pub const ENV_COUNTS: [u32; {len(ranges)}] = [{counts}]\n"
    f"pub const ENV_RADII: [f32; 13] = [{', '.join(str(b[0]+.5) for b in bounds)}]\n"
    f"pub const ENV_HEIGHTS: [f32; 13] = [{', '.join(str(b[1]+.6) for b in bounds)}]\n")

# Keep the editable source models and a clean, inspectable art-department scene.
for obj in list(bpy.context.scene.objects):
    if obj.name in ("Cube", "Camera", "Light", "part_0", "part_1"):
        obj.hide_set(True)
        obj.hide_render = True
bpy.ops.object.camera_add(location=(55, -70, 45))
camera = bpy.context.object
own(camera)
camera.name = "Environment overview"
camera.rotation_euler = (Vector((33, 10, 6))-camera.location).to_track_quat("-Z", "Y").to_euler()
camera.data.type = "ORTHO"
camera.data.ortho_scale = 108
bpy.context.scene.camera = camera
bpy.context.scene.render.engine = "CYCLES"
bpy.context.scene.cycles.samples = 16
bpy.context.scene.render.resolution_x = 1600
bpy.context.scene.render.resolution_y = 1000
bpy.context.scene.render.resolution_percentage = 100
for position, energy, color in [((20,-20,30), 4500, (.64,.76,1)), ((45,10,30), 7000, (1,.81,.54))]:
    bpy.ops.object.light_add(type="AREA", location=position)
    lamp = bpy.context.object
    own(lamp)
    lamp.data.energy, lamp.data.color, lamp.data.shape, lamp.data.size = energy, color, "DISK", 25
bpy.context.scene.world.color = (.12,.12,.12)
bpy.ops.object.light_add(type="SUN", rotation=(math.radians(35), math.radians(-25), math.radians(-30)))
sun = bpy.context.object
own(sun)
sun.name = "Asset inspection sun"
sun.data.energy = 3
sun.data.color = (1, .91, .78)
art = ROOT / "art"
art.mkdir(exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=str(art / "environment.blend"))
print(json.dumps({"models": len(models), "vertices": len(vertices)//12, "indices": len(indices), "bytes": (OUTPUT/"vegetation.bin").stat().st_size}))
