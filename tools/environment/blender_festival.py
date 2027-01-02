"""Blender-authored festival kit. Run via Blender MCP or blender --background --python."""
import array
import json
import math
from pathlib import Path
import struct

import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "public/environment"
scene = bpy.data.scenes.get("Doof festival")
if scene is None:
    scene = bpy.data.scenes.new("Doof festival")
bpy.context.window.scene = scene
collection = bpy.data.collections.get("Doof festival kit")
if collection and not collection.get("doof_owned"):
    raise RuntimeError("Refusing to replace an unrelated collection")
if collection:
    for obj in list(collection.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
else:
    collection = bpy.data.collections.new("Doof festival kit")
    collection["doof_owned"] = True
    scene.collection.children.link(collection)

models, names = [], []
current = []
WOOD = (.27, .145, .065)
METAL = (.045, .055, .065)
CANVAS = (.64, .47, .27)
CREAM = (.82, .78, .62)


def cv(p):
    return Vector((p[0], -p[2], p[1]))


def own(obj, material, color, bone):
    for old in list(obj.users_collection):
        old.objects.unlink(obj)
    collection.objects.link(obj)
    obj["festival_material"] = material
    obj["festival_bone"] = bone
    obj["festival_color"] = color
    if obj.type in ("LIGHT", "CAMERA"):
        return obj
    mat = bpy.data.materials.new(obj.name)
    mat.diffuse_color = (*color, 1)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = .78 if material != 6 else .37
    if material in (7, 8, 9):
        bsdf.inputs["Emission Color"].default_value = (*color, 1)
        bsdf.inputs["Emission Strength"].default_value = 3
    obj.data.materials.append(mat)
    current.append(obj)
    return obj


def cube(name, p, scale, color=WOOD, material=4, bevel=.035, bone=0):
    bpy.ops.mesh.primitive_cube_add(size=2, location=cv(p))
    obj = bpy.context.object
    obj.name = name
    obj.scale = (scale[0], scale[2], scale[1])
    if bevel:
        modifier = obj.modifiers.new("Soft manufactured edges", "BEVEL")
        modifier.width, modifier.segments = bevel, 2
    return own(obj, material, color, bone)


def oval(name, p, scale, color, material=6, bone=0):
    small = max(scale)<.04
    bpy.ops.mesh.primitive_uv_sphere_add(segments=8 if small else 12, ring_count=4 if small else 6, radius=1, location=cv(p))
    obj = bpy.context.object
    obj.name = name
    obj.scale = (scale[0], scale[2], scale[1])
    for polygon in obj.data.polygons:
        polygon.use_smooth = True
    return own(obj, material, color, bone)


def rod(name, a, b, radius=.045, color=METAL, material=6, bone=0, top=None):
    a, b = cv(a), cv(b)
    bpy.ops.mesh.primitive_cone_add(vertices=12, radius1=radius, radius2=radius if top is None else top,
                                  depth=(b-a).length, location=(a+b)*.5)
    obj = bpy.context.object
    obj.name = name
    obj.rotation_euler = (b-a).to_track_quat("Z", "Y").to_euler()
    for polygon in obj.data.polygons:
        polygon.use_smooth = len(polygon.vertices) == 4
    return own(obj, material, color, bone)


def surface(name, vertices, faces, color, material=5, bone=0):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([cv(p) for p in vertices], [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    return own(obj, material, color, bone)


def label(text, p, size=.25, color=CREAM, material=8):
    curve = bpy.data.curves.new(text, "FONT")
    curve.body, curve.size, curve.align_x = text, size, "CENTER"
    curve.extrude, curve.bevel_depth = .004, .001
    curve.resolution_u, curve.bevel_resolution = 3, 0
    obj = bpy.data.objects.new(text, curve)
    collection.objects.link(obj)
    obj.location, obj.rotation_euler = cv(p), (math.pi/2, 0, 0)
    return own(obj, material, color, 0)


def finish(name):
    global current
    models.append(current)
    names.append(name)
    current = []


# Three stage silhouettes retain the established stage footprint and video aperture.
for style in range(3):
    for plank in range(24):
        cube("Oiled deck plank", (-5.75+plank*.5, .34, 0), (.244, .34, 3), bevel=.012)
    for x in (-6.2, 6.2):
        for z in (-3.2, 3.2):
            rod("Timber mast", (x, 0, z), (x, 9.2 if style == 0 else 6.8, z), .115, WOOD, 4)
            rod("Mast foot collar", (x, .05, z), (x, .34, z), .17)
    if style == 0:
        vertices = []
        for z in range(9):
            for x in range(17):
                px, pz = (x/16*2-1)*6.6, (z/8*2-1)*3.7
                vertices.append((px, 9-abs(px)*.2+.15*math.sin(pz*.7)+.025*px*pz, pz))
        faces = [(z*17+x, z*17+x+1, (z+1)*17+x+1, (z+1)*17+x) for z in range(8) for x in range(16)]
        sail = surface("Stitched tension sail", vertices, faces, CANVAS)
        solid = sail.modifiers.new("Sail thickness", "SOLIDIFY"); solid.thickness = .045
        for x in (-6.5, 0, 6.5):
            rod("Sail tension seam", (x, 9-abs(x)*.2, -3.7), (x, 9-abs(x)*.2, 3.7), .015, CREAM, 5)
    elif style == 1:
        for x in (-5.9, 5.9):
            cube("Cinema upright", (x, 3.8, -3.2), (.17, 3.4, .2))
        for y in (.4, 7.2):
            cube("Cinema cross rail", (0, y, -3.2), (6.05, .17, .2))
        for x in (-5.65, 5.65):
            cube("Palette portal upright", (x,3.8,-2.97), (.035,3.15,.04), (.5,.2,.7), 9, .01)
        for y in (.65, 6.95):
            cube("Palette portal cross rail", (0,y,-2.97), (5.65,.035,.04), (.5,.2,.7), 9, .01)
    else:
        for side in (-1, 1):
            for i in range(3):
                x, h = side*(3.3+i*1.35), 4.4+i*1.5
                cube("Carved totem", (x, h*.5, -3.65), (.28, h*.5, .3))
                for y in range(2, int(h*4)):
                    cube("Totem carved inset", (x, y*.25, -3.32), (.17, .035, .018), (.09, .055, .025), 6, .01)
                cube("Totem light crown", (x, h, -3.65), (.3, .07, .32), (.5, .28, .09), 9)
    for side in (-1, 1):
        x = side*4.8
        cube("Stacked speaker cabinet", (x, 1.88, 2.1), (.7, 1.2, .65), METAL, 6, .065)
        for y in (1.33, 2.43):
            rod("Recessed driver", (x, y, 2.74), (x, y, 2.77), .40, (.012, .014, .018), 6)
            rod("Driver dust cap", (x, y, 2.76), (x, y, 2.8), .15, (.045, .048, .052), 6)
            for ring in range(12):
                angle = ring*math.tau/12
                oval("Grille fastener", (x+math.cos(angle)*.51, y+math.sin(angle)*.51, 2.77), (.017, .017, .012), CREAM)
        cube("Moving-head base", (side*4.5, 4.64, -1.4), (.33, .09, .24), METAL, 6)
        cube("Moving-head yoke", (side*4.5, 4.88, -1.4), (.29, .21, .08), METAL, 6)
        rod("Moving-head barrel", (side*4.5, 4.95, -1.5), (side*4.5, 4.95, -1.08), .19)
        rod("Reactive light lens", (side*4.5, 4.95, -1.07), (side*4.5, 4.95, -1.04), .15, (.45, .15, .6), 9)
    cube("DJ table", (0, 1.05, -.6), (1.8, .55, .6))
    cube("Mixing console", (0, 1.64, -.6), (1.3, .055, .42), METAL, 6)
    for x in (-.8, .8):
        rod("Deck platter", (x, 1.69, -.6), (x, 1.72, -.6), .29, (.09, .1, .11), 6)
    for i in range(9):
        cube("Mixer fader", (-.25+i*.063, 1.71, -.5), (.012, .012, .09), CREAM, 6, .004)
    previous = None
    for i in range(33):
        x = -6.4+i*.4
        point = (x, 5.25+.02*x*x, 3.45)
        if previous:
            rod("Festoon cable", previous, point, .012, METAL, 6)
        if i % 2 == 0:
            rod("Festoon socket", point, (x, point[1]-.1, 3.45), .045)
            oval("Warm festoon bulb", (x, point[1]-.15, 3.45), (.08, .105, .08), (1, .64, .24), 8)
        previous = point
    finish(["Sail stage", "Cinema stage", "Totem stage"][style])

surface("Projection surface", [(-5.615,.685,-3.2),(5.615,.685,-3.2),(5.615,6.915,-3.2),(-5.615,6.915,-3.2)],
        [(0,1,2,3)], (.9,.9,.86), 10)
finish("Live video screen")
bpy.ops.mesh.primitive_torus_add(major_segments=64, minor_segments=6, major_radius=1.7,
    minor_radius=.075, location=cv((0,3.4,-2.8)), rotation=(math.pi/2,0,0))
own(bpy.context.object,9,(.5,.2,.7),0).name = "Reactive halo"
finish("Stage halo")

# Ribbed paper rather than an unarticulated emissive sphere. Origin is the lamp centre.
oval("Paper shade", (0,0,0), (.38,.5,.38), (1,.58,.22), 7)
for i in range(11):
    y = -.45+i*.09
    radius = .38*math.sqrt(max(.05,1-(y/.5)**2))
    bpy.ops.mesh.primitive_torus_add(major_segments=24, minor_segments=4, major_radius=radius,
        minor_radius=.009, location=cv((0,y,0)))
    own(bpy.context.object,4,(.22,.10,.035),0).name = "Bamboo shade rib"
rod("Shade top", (0,.46,0), (0,.55,0), .10, METAL)
rod("Hanging loop", (0,.5,0), (0,.8,0), .016)
rod("Lantern mast", (0,-3.4,0), (0,.9,0), .045, WOOD, 4)
finish("Ribbed lantern")

PAINTS = [(.68,.34,.085), (.055,.33,.18), (.77,.43,.12), (.045,.30,.44)]
for kind, title in enumerate(["PIES & SAUSAGE ROLLS", "NEPALESE CURRY", "EGG & BACON ROLLS", "COLD BEER"]):
    paint = PAINTS[kind]
    # Front is +Z, matching the existing serving side and interaction footprint.
    cube("Rounded van body", (0,1.55,-.15), (2.4,.85,1.1), paint, 17, .12)
    cube("Roof cap", (0,2.43,-.15), (2.42,.065,1.12), CREAM, 6, .08)
    cube("Lower sill", (0,.72,-.15), (2.44,.12,1.12), METAL, 6, .04)
    cube("Serving window recess", (.1,1.77,.965), (1.4,.43,.05), (.018,.025,.023), 6)
    cube("Serving counter", (.1,1.3,1.19), (1.6,.055,.31), (.42,.43,.39), 6)
    for x in (-1.34, 1.54):
        cube("Window aluminium trim", (x,1.77,1.035), (.028,.46,.025), CREAM, 6, .008)
    for y in (1.3,2.22):
        cube("Window horizontal trim", (.1,y,1.035), (1.46,.028,.025), CREAM, 6, .008)
    for i in range(16):
        cube("Canvas awning stripe", (-2.58+i*.344,2.41,1.3), (.172,.06,.42),
             paint if i%2==0 else CREAM, 18, .006)
        cube("Scalloped awning valance", (-2.58+i*.344,2.30,1.7), (.172,.12,.018),
             paint if i%2==0 else CREAM, 18, .045)
    for side in (-1, 1):
        rod("Awning strut", (side*2.3,1.9,.98), (side*2.6,2.4,1.6), .025)
        for z in (-1.15,1.15):
            rod("Rubber wheel", (side*1.7,.37,z-.10), (side*1.7,.37,z+.10), .35, (.015,.019,.022), 6)
            outer = z+(.11 if z>0 else -.11)
            rod("Wheel hub", (side*1.7,.37,outer), (side*1.7,.37,outer+.01), .16, (.3,.32,.32), 6)
        cube("Van light", (side*2.30,.89,1.03), (.075,.06,.025), (1,.42,.07), 8)
    cube("Roof sign", (0,2.83,0), (1.75,.30,.19), (.055,.075,.065), 6)
    label(title, (0,2.75,.205), .28, (1,.79,.38))
    cube("Menu board", (-1.85,1.63,1.01), (.28,.43,.025), (.025,.04,.035), 6)
    for i, text in enumerate(["FREE", "FRESH", "ENJOY"]):
        label(text, (-1.85,1.85-i*.22,1.045), .12, CREAM, 6)
    for i in range(4):
        rod("Counter bottle", (-.6+i*.35,1.35,1.2), (-.6+i*.35,1.57,1.2), .035, (.13,.26,.14), 6)
    finish(title.title())

# Bone-local meshes use the very same eleven procedural joints as the existing audience.
for outfit, title in enumerate(["Onesie", "Bush camper", "Print shirt", "Flares", "Black layers", "Poncho", "Shorts", "Cape"]):
    skin = (.52,.30,.17)
    torso_mat = 12 if outfit in (3,6,7) else 11
    oval("Tailored torso", (0,.53,0), (.22,.66,.15), (.28,.18,.25), torso_mat, 1)
    if outfit in (3,7):
        oval("Cropped top", (0,.86,-.004), (.228,.28,.16), (.48,.20,.34), 11, 1)
    oval("Neck", (0,-.22,0), (.075,.095,.075), skin, 12, 2)
    oval("Face", (0,0,0), (.17,.205,.16), skin, 12, 2)
    oval("Nose", (0,-.012,-.163), (.033,.044,.036), skin, 12, 2)
    for side in (-1,1):
        oval("Ear", (side*.165,-.005,0), (.035,.065,.035), skin, 12, 2)
        oval("Eye", (side*.066,.035,-.147), (.022,.014,.012), (.02,.016,.015), 14, 2)
        oval("Brow", (side*.068,.07,-.145), (.038,.009,.008), (.025,.018,.013), 14, 2)
    oval("Hair cap", (0,.14,.015), (.18,.095,.17), (.04,.025,.018), 14, 2)
    for side in range(2):
        leg = .095 if outfit==4 else .155 if outfit in (2,5) else .12
        rod("Trouser thigh", (0,0,0), (0,1,0), leg, (.18,.12,.22), 15, 3+side, top=leg*.93)
        rod("Lower leg", (0,0,0), (0,1,0), leg, (.18,.12,.22),
            12 if outfit in (1,6) else 15, 5+side, top=leg+(.055 if outfit==3 else -.015))
        oval("Knee joint", (0,0,0), (leg,.25,leg), (.18,.12,.22),
             12 if outfit in (1,6) else 15, 5+side)
        oval("Boot", (0,0,-.055), (.14,.11,.22), (.035,.025,.03), 14, 11+side)
        rod("Sleeve", (0,0,0), (0,1,0), .09, (.28,.18,.25),
            12 if outfit in (3,6,7) else 11, 7+side, top=.072)
        rod("Forearm", (0,0,0), (0,1,0), .068, skin, 12, 9+side, top=.052)
        oval("Elbow joint", (0,0,0), (.072,.20,.072), skin, 12, 9+side)
        oval("Hand", (0,1,0), (.075,.13,.05), skin, 12, 9+side)
    if outfit in (0,1,2,6):
        oval("Festival hat", (0,.19,0), (.24,.13,.23), (.3,.22,.12), 16, 2)
        oval("Hat brim", (0,.14,-.02), (.32,.022,.29), (.3,.22,.12), 16, 2)
    if outfit==0:
        for side in (-1,1):
            oval("Onesie ears", (side*.18,.34,0), (.06,.15,.06), (.28,.18,.25), 11, 2)
    if outfit in (0,1,2,4,7):
        for side in (-1,1):
            cube("Sunglasses", (side*.078,.025,-.16), (.06,.035,.018), (.025,.024,.03), 14, .02, 2)
    if outfit in (1,2,6):
        cube("Belt bag", (0,.1,-.17), (.22,.13,.075), (.24,.16,.07), 16, .05, 1)
    if outfit==5:
        oval("Draped poncho", (0,.65,.01), (.38,.74,.24), (.33,.24,.12), 16, 1)
        oval("Top knot", (0,.29,.04), (.08,.085,.08), (.035,.025,.02), 14, 2)
    if outfit in (4,7):
        surface("Pleated cape", [(-.3,1,.20),(.3,1,.20),(-.57,-1.6,.23),(0,-1.62,.34),(.57,-1.6,.23)],
                [(0,2,3),(0,3,1),(1,3,4)], (.18,.09,.24), 16, 1)
    finish(title)

# Camping props face -Z, the same forward axis as people and inward campsite headings.
vertices, faces = [], []
for z in range(9):
    depth = -1.6+z*.4
    for arc in range(17):
        angle = arc*math.pi/16
        vertices.append((1.35*math.cos(angle), .07+math.sin(angle)*(1.65+.1*math.cos(depth)), depth))
for z in range(8):
    for arc in range(16):
        a = z*17+arc
        faces.append((a,a+1,a+18,a+17))
fly = surface("Dome tent fly", vertices, faces, (.63,.67,.62), 21)
fly.modifiers.new("Fly thickness", "SOLIDIFY").thickness = .018
for depth in (-1.6,1.6):
    wall = [(0,.07,depth)]+[(1.35*math.cos(i*math.pi/16),.07+math.sin(i*math.pi/16)*(1.65+.1*math.cos(depth)),depth) for i in range(17)]
    surface("Tent end wall", wall, [(0,i,i+1) for i in range(1,17)], (.63,.67,.62), 21)
door = [(-.62,.08,-1.625),(.62,.08,-1.625),(.55,1.03,-1.625),(.35,1.23,-1.625),
        (-.35,1.23,-1.625),(-.55,1.03,-1.625)]
surface("Open inward doorway", door, [(0,1,2,3,4,5)], (.018,.024,.023), 6)
for i in range(len(door)-1):
    rod("Door zipper",door[i],door[i+1],.014,CREAM,6)
cube("Tent groundsheet",(0,.065,0),(1.37,.04,1.63),(.055,.065,.052),6,.02)
for depth in (-1.25,1.25):
    for i in range(16):
        a,b = i*math.pi/16,(i+1)*math.pi/16
        rod("Tent pole",(1.36*math.cos(a),.08+math.sin(a)*1.73,depth),
            (1.36*math.cos(b),.08+math.sin(b)*1.73,depth),.017,CREAM,6)
for side in (-1,1):
    for depth in (-1.35,1.35):
        rod("Guy rope",(side*1.05,.8,depth),(side*1.65,.05,depth*1.17),.009,CREAM,6)
        rod("Tent peg",(side*1.65,.01,depth*1.17),(side*1.65,.12,depth*1.17),.015)
finish("Dome tent")

cube("Camper wagon body",(0,.79,0),(1.0,.43,2.18),(.34,.38,.41),22,.10)
cube("Wagon cabin",(0,1.44,.15),(.86,.43,1.18),(.34,.38,.41),22,.12)
cube("Front windscreen",(0,1.48,-1.045),(.73,.30,.018),(.035,.07,.09),6,.03)
cube("Rear windscreen",(0,1.49,1.345),(.73,.29,.018),(.035,.07,.09),6,.03)
for side in (-1,1):
    for depth in (-.48,.67):
        cube("Side window",(side*.875,1.49,depth),(.018,.28,.48),(.035,.07,.09),6,.025)
        rod("Car wheel",(side*.96,.39,depth*2.3),(side*1.13,.39,depth*2.3),.36,(.016,.021,.024),6)
        rod("Wheel hub",(side*1.135,.39,depth*2.3),(side*1.15,.39,depth*2.3),.16,(.31,.33,.34),6)
        cube("Door handle",(side*.90,1.18,depth),(.023,.025,.11),CREAM,6,.01)
    cube("Headlight",(side*.70,.88,-2.195),(.21,.12,.025),(.6,.57,.42),6,.04)
    cube("Rear light",(side*.74,.9,2.195),(.16,.14,.025),(.42,.035,.025),6,.03)
    rod("Roof rack rail",(side*.65,1.94,-.8),(side*.65,1.94,1.1),.025)
cube("Roof luggage",(0,2.03,.15),(.55,.14,.68),(.36,.43,.34),23,.12)
finish("Camper wagon")

cube("Camping chair seat",(0,.44,0),(.40,.025,.34),(.46,.58,.56),23,.025)
surface("Camping chair back",[(-.4,.46,.29),(.4,.46,.29),(.4,1.05,.43),(-.4,1.05,.43)],
        [(0,1,2,3)],(.46,.58,.56),23)
for side in (-1,1):
    rod("Folding chair front leg",(side*.43,.04,-.36),(side*.43,.67,.30),.025)
    rod("Folding chair rear leg",(side*.43,.04,.37),(side*.43,.67,-.30),.025)
    rod("Chair back upright",(side*.43,.37,.26),(side*.43,1.08,.44),.025)
    cube("Camping chair arm",(side*.44,.67,-.02),(.055,.025,.35),(.10,.13,.12),6,.025)
finish("Camping chair")

# A real board in the world; the six piece meshes are instanced from the live match.
cube("Chess table top", (0,.73,0), (.60,.05,.60), WOOD, 4, .025)
for x in (-.48,.48):
    for z in (-.48,.48):
        rod("Chess table leg", (x,.02,z), (x,.71,z), .045, WOOD, 4)
cube("Chess board frame", (0,.785,0), (.44,.015,.44), (.14,.08,.04), 6, .008)
for row in range(8):
    for col in range(8):
        cube("Chess square", ((col-3.5)*.1,.801,(row-3.5)*.1), (.05,.002,.05),
             (.69,.61,.43) if (row+col)%2==0 else (.08,.13,.14), 6, 0)
finish("Chess table")
for piece in ("Pawn","Knight","Bishop","Rook","Queen","King"):
    height = {"Pawn":.10,"Knight":.13,"Bishop":.145,"Rook":.12,"Queen":.16,"King":.18}[piece]
    rod(piece+" foot",(0,.006,0),(0,.018,0),.034,CREAM,24,top=.029)
    rod(piece+" stem",(0,.018,0),(0,height*.70,0),.024,CREAM,24,top=.013)
    if piece=="Pawn":
        oval("Pawn head",(0,.083,0),(.023,.023,.023),CREAM,24)
    elif piece=="Knight":
        # Extruded horse profile, with a projecting muzzle and two ears.
        profile=[(-.02,.04),(.015,.04),(.024,.095),(.036,.105),(.026,.125),(.005,.13),(-.006,.11),(-.028,.09)]
        verts=[(x,y,z) for x in (-.014,.014) for z,y in profile]
        n=len(profile)
        surface("Knight horse",verts,[tuple(range(n-1,-1,-1)),tuple(range(n,n*2))]+
                [(j,(j+1)%n,(j+1)%n+n,j+n) for j in range(n)],CREAM,24)
    elif piece=="Bishop":
        oval("Bishop mitre",(0,.119,0),(.022,.032,.022),CREAM,24)
        oval("Bishop tip",(0,.15,0),(.008,.009,.008),CREAM,24)
    elif piece=="Rook":
        rod("Rook tower",(0,.075,0),(0,.108,0),.031,CREAM,24)
        for x,z in ((-.022,0),(.022,0),(0,-.022),(0,.022)):
            cube("Rook crenellation",(x,.118,z),(.01,.014,.01),CREAM,24,.001)
    else:
        rod(piece+" collar",(0,height*.67,0),(0,height*.72,0),.028,CREAM,24)
        oval(piece+" crown",(0,height*.81,0),(.024,.018,.024),CREAM,24)
        if piece=="King":
            cube("King cross upright",(0,.166,0),(.005,.022,.005),CREAM,24,.001)
            cube("King cross arms",(0,.174,0),(.016,.005,.005),CREAM,24,.001)
        else:
            for k in range(6):
                angle=k*math.tau/6
                oval("Queen crown point",(.021*math.cos(angle),.148,.021*math.sin(angle)),(.006,.012,.006),CREAM,24)
    finish("Chess "+piece.lower())

# A felt-topped Reversi table and a narrow hand-carved Kalah tray, not chess reskins.
cube("Reversi table top",(0,.73,0),(.57,.05,.57),WOOD,4,.03)
for x in (-.45,.45):
    for z in (-.45,.45):
        rod("Reversi table leg",(x,.02,z),(x,.71,z),.045,WOOD,4)
cube("Reversi board rim",(0,.79,0),(.43,.012,.43),(.42,.27,.13),6,.012)
cube("Green felt",(0,.804,0),(.40,.002,.40),(.08,.23,.17),6,0)
for line in range(9):
    a=-.4+line*.1
    cube("Reversi grid",(a,.807,0),(.001,.001,.4),(.24,.38,.28),6,0)
    cube("Reversi grid",(0,.807,a),(.4,.001,.001),(.24,.38,.28),6,0)
finish("Reversi table")
rod("Turned Reversi disc",(0,.004,0),(0,.019,0),.039,CREAM,24)
finish("Reversi disc")

cube("Mancala tray",(0,.77,0),(.71,.05,.36),(.43,.27,.12),4,.055)
for x in (-.54,.54):
    for z in (-.25,.25):
        rod("Mancala trestle leg",(x,.02,z),(x,.72,z),.045,WOOD,4)
for row in (-1,1):
    for col in range(6):
        oval("Carved pit",((col-2.5)*.16,.813,row*.15),(.068,.008,.095),(.12,.095,.055),6)
for x in (-.59,.59):
    oval("Carved store",(x,.813,0),(.072,.008,.24),(.12,.095,.055),6)
finish("Mancala table")
oval("River seed",(0,.007,0),(.014,.009,.011),(.54,.62,.44),6)
finish("Mancala stone")

# Export evaluated bevels, text and smooth split normals in the existing validated mesh format.
vertices, indices, ranges = array.array("f"), array.array("I"), []
unique = {}
depsgraph = bpy.context.evaluated_depsgraph_get()
for objects in models:
    start = len(indices)
    for obj in objects:
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        mesh.calc_loop_triangles()
        normal_matrix = obj.matrix_world.to_3x3().inverted().transposed()
        for triangle in mesh.loop_triangles:
            for loop in triangle.loops:
                vertex = mesh.vertices[mesh.loops[loop].vertex_index]
                p = obj.matrix_world @ vertex.co
                n = (normal_matrix @ mesh.corner_normals[loop].vector).normalized()
                if n.length_squared<.5:
                    n = Vector((0,0,1))
                values = tuple(round(v,6) for v in (p.x,p.z,-p.y,n.x,n.z,-n.y,
                               float(obj["festival_bone"]),float(obj["festival_material"]),
                               *obj["festival_color"],1.))
                if values not in unique:
                    unique[values] = len(vertices)//12
                    vertices.extend(values)
                indices.append(unique[values])
        evaluated.to_mesh_clear()
    ranges.append([start,len(indices)-start])
assert len(models)==32 and len(vertices)//12<1000000
assert all(c>0 and c%3==0 for _,c in ranges)
assert all(math.isfinite(v) for v in vertices)
OUTPUT.mkdir(exist_ok=True)
(OUTPUT/"festival.bin").write_bytes(struct.pack("<4I",0x48534D44,1,len(vertices)//12,len(indices))+vertices.tobytes()+indices.tobytes())
(OUTPUT/"festival.json").write_text(json.dumps({"names":names,"ranges":ranges},indent=2)+"\n")
(ROOT/"app/festival_assets.blood").write_text("// Generated by tools/environment/blender_festival.py.\nnamespace bush\n\n"+
    f"pub const FESTIVAL_MODELS: u64 = {len(models)}u64\n"+
    f"pub const FESTIVAL_STARTS: [u32; {len(models)}] = [{', '.join(str(r[0])+'u32' for r in ranges)}]\n"+
    f"pub const FESTIVAL_COUNTS: [u32; {len(models)}] = [{', '.join(str(r[1])+'u32' for r in ranges)}]\n")

# Arrange editable parts into an inspection scene, with a neutral rest pose for the audience.
rest = [Vector(p) for p in [(0,.88,0),(0,1.31,-.03),(0,1.63,-.04),(-.19,.1,-.12),(.19,.1,-.12),
        (-.15,.5,-.20),(.15,.5,-.20),(-.36,1.09,-.07),(.36,1.09,-.07),(-.42,1.21,-.28),(.42,1.21,-.28)]]
def endpoints(bone):
    if bone==1: return rest[0],rest[1]
    if bone==2: return rest[2],rest[2]+Vector((0,1,0))
    side=(bone-3)%2
    if bone<5: return rest[0]+Vector(((-1 if side==0 else 1)*.11,0,0)),rest[5+side]
    if bone<7: return rest[5+side],rest[3+side]
    if bone<9: return rest[1]+Vector(((-1 if side==0 else 1)*.22,-.03,0)),rest[7+side]
    if bone<11: return rest[7+side],rest[9+side]
    return rest[3+side],rest[3+side]+Vector((0,1,0))
for model, objects in enumerate(models):
    offset = Vector((model*18,0,0)) if model<3 else Vector((0,0,0))
    if model in (3,4): offset = Vector((18 if model==3 else 0,0,0))
    elif model==5: offset = Vector((-8,3,6))
    elif 6<=model<10: offset = Vector((12+(model-6)*7,0,11))
    elif 10<=model<18: offset = Vector((-4+(model-10)*1.2,0,8))
    elif model==18: offset = Vector((-14,0,9))
    elif model==19: offset = Vector((-16,0,1))
    elif model==20: offset = Vector((-8,0,9))
    elif model==21: offset = Vector((-5,0,4))
    elif 21<model<28: offset = Vector((-5+(model-24.5)*.10,.80,4))
    elif model==28: offset = Vector((-2,0,4))
    elif model==29: offset = Vector((-2,.81,4))
    elif model==30: offset = Vector((1,0,4))
    elif model==31: offset = Vector((1,.82,4))
    for obj in objects:
        transform = Matrix.Translation(cv(offset))
        bone = obj["festival_bone"]
        if bone:
            a,b = endpoints(bone)
            y = (b-a).normalized()
            x = y.cross(Vector((0,0,1))).normalized()
            z = x.cross(y)
            columns = [cv(x),cv(z)*-1,cv(y)*(b-a).length]
            basis = Matrix([[columns[j][i] for j in range(3)] for i in range(3)]).to_4x4()
            basis.translation = cv(a+offset)
            transform = basis
        obj.matrix_world = transform @ obj.matrix_world
scene.world = bpy.data.worlds.new("Blue hour festival")
scene.world.use_nodes = True
scene.world.node_tree.nodes["Background"].inputs[0].default_value = (.065,.095,.15,1)
scene.world.node_tree.nodes["Background"].inputs[1].default_value = .45
bpy.ops.object.light_add(type="AREA", location=cv((0,12,10)))
key = bpy.context.object
own(key,6,(1,1,1),0)
key.data.energy, key.data.shape, key.data.size = 2500,"DISK",12
key.rotation_euler = (cv((0,2,0))-key.location).to_track_quat("-Z","Y").to_euler()
bpy.ops.object.camera_add(location=cv((15,9,23)))
camera = bpy.context.object
own(camera,6,(1,1,1),0)
camera.name = "Festival inspection"
camera.rotation_euler = (cv((0,3,1))-camera.location).to_track_quat("-Z","Y").to_euler()
camera.data.lens = 40
scene.camera = camera
for name,eye,target,lens in [
    ("Truck inspection",(17,4.4,18),(12,1.65,11),48),
    ("Audience inspection",(0,2.3,4),(0,1,8),50),
    ("Lantern inspection",(-5,4.5,9),(-8,3,6),60),
    ("Lighting inspection",(2.5,5.8,2),(4.5,4.9,-1.4),55),
    ("Camping inspection",(-22,6,-4),(-13,1,6),43),
    ("Chess inspection",(-3.6,1.8,6),(-5,.7,4),48),
    ("Table games inspection",(1.3,2.8,6),(-.5,.65,4),48),
]:
    bpy.ops.object.camera_add(location=cv(eye))
    preview = bpy.context.object
    preview.name = name
    own(preview,6,(1,1,1),0)
    preview.rotation_euler = (cv(target)-preview.location).to_track_quat("-Z","Y").to_euler()
    preview.data.lens = lens
scene.render.engine = "CYCLES"
scene.cycles.samples = 24
scene.render.resolution_x, scene.render.resolution_y = 1440,900
scene.render.resolution_percentage = 100
(ROOT/"art").mkdir(exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/"art/festival.blend"))
print(json.dumps({"models":len(models),"vertices":len(vertices)//12,"bytes":(OUTPUT/"festival.bin").stat().st_size}))
