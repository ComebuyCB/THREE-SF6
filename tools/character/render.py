# 預覽：開 martial_artist.py 存的 .blend → 正面、斜側、臉、胸口、背面（環境變數 SHOTS 選擇要哪幾張）
import bpy, os, sys, math
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = argv[0]

scene = bpy.context.scene
for o in bpy.data.objects:
    if o.type == 'ARMATURE':
        print('BONES', len(o.data.bones), [b.name for b in o.data.bones][:12])
        for n in ['mixamorig:Hips', 'mixamorig:Head', 'mixamorig:LeftArm', 'mixamorig:LeftForeArm', 'mixamorig:LeftHand', 'mixamorig:LeftFoot']:
            b = o.data.bones.get(n)
            if b: print('BONE', n, tuple(round(v, 3) for v in (o.matrix_world @ b.head_local)))

meshes = [o for o in bpy.data.objects if o.type == 'MESH']
lo = Vector((1e9,) * 3); hi = Vector((-1e9,) * 3)
for o in meshes:
    for c in o.bound_box:
        w = o.matrix_world @ Vector(c)
        lo = Vector(map(min, lo, w)); hi = Vector(map(max, hi, w))
print('BBOX', tuple(round(v, 3) for v in lo), tuple(round(v, 3) for v in hi))
H = hi.z

scene.render.engine = 'BLENDER_EEVEE'
scene.render.resolution_x = 900
scene.render.resolution_y = 1200
scene.render.film_transparent = False
world = bpy.data.worlds.new('w'); scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (0.35, 0.37, 0.42, 1)
world.node_tree.nodes['Background'].inputs[1].default_value = 0.6

def light(name, kind, loc, energy, size=1.0):
    d = bpy.data.lights.new(name, kind); d.energy = energy
    if kind == 'AREA': d.size = size
    o = bpy.data.objects.new(name, d); o.location = loc
    o.rotation_euler = (Vector((0, 0, H * 0.6)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(o)
light('key', 'AREA', (-2, -3, 2.4), 500, 2)
light('fill', 'AREA', (2.5, -2, 1.5), 180, 2)
light('rim', 'AREA', (0.5, 3, 2.5), 300, 2)

cam_d = bpy.data.cameras.new('cam'); cam = bpy.data.objects.new('cam', cam_d)
scene.collection.objects.link(cam); scene.camera = cam

def shot(name, eye, target, lens):
    cam.location = eye
    cam.rotation_euler = (Vector(target) - Vector(eye)).to_track_quat('-Z', 'Y').to_euler()
    cam_d.lens = lens
    scene.render.filepath = OUT + '_' + name + '.png'
    bpy.ops.render.render(write_still=True)

# MPFB 是 -Y 朝前（Blender 座標），臉朝 -Y
ONLY = os.environ.get('SHOTS')
_shot = shot
def shot(name, *a):
    if not ONLY or name in ONLY.split(','): _shot(name, *a)
shot('front', (0, -5.2, H * 0.55), (0, 0, H * 0.52), 50)
shot('side', (3.6, -3.6, H * 0.6), (0, 0, H * 0.5), 50)
shot('face', (0.25, -0.9, H * 0.93), (0, 0, H * 0.92), 85)
shot('chest', (0.3, -1.6, H * 0.72), (0, 0, H * 0.68), 60)
shot('back', (-1.2, 2.6, H * 0.7), (0, 0, H * 0.6), 50)
