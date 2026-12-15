# 程式產生「武術家」人物 Lin Zhenwu（MPFB 人體 + 程式產生的道服）→ 遊戲用 GLB
# 輸出：src/model/characters/martial_artist.glb（main.js 的 characters）
#
# 需要：Blender 5.3 + MPFB 擴充（extensions.blender.org 的 mpfb）+ MakeHuman 系統素材包
#   （makehuman_system_assets_cc0.zip，解壓到 MPFB 的使用者資料夾 .../extensions/.user/blender_org/mpfb/data）
# 用法：blender -b --python martial_artist.py -- ../../src/model/characters/martial_artist.glb [--blend 檢查用.blend]
# 預覽：blender -b 檢查用.blend --python render.py -- 圖片前綴（SHOTS=front,face,chest,back 只渲染部分）
#
# 道服的做法：複製身體網格 → 只留要做衣服的頂點 → 沿法線往外推 → 平滑、加皺褶、加厚
# 頂點來自身體，骨頭權重完全相同，動作時不容易穿模；被衣服蓋住的皮膚刪掉
# 骨架是 MPFB 的 Mixamo 骨架（mixamorig:*），遊戲用世界空間重定向套動作，A 字姿勢沒關係
# Blender 座標：+Z 往上、臉朝 -Y、人物的左邊 = +X；匯出 glTF 時自動轉成 +Y 往上
import bpy, bmesh, os, sys, math, json, struct
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from bl_ext.blender_org.mpfb.services.humanservice import HumanService
from bl_ext.blender_org.mpfb.services.targetservice import TargetService
from bl_ext.blender_org.mpfb.services.locationservice import LocationService
from bl_ext.blender_org.mpfb.services.exportservice import ExportService

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = os.path.abspath(argv[0]) if argv else os.path.abspath('martial_artist.glb')
BLEND = os.path.abspath(argv[argv.index('--blend') + 1]) if '--blend' in argv else None
P = 'mixamorig:'

# ================= 外觀設定 =================
MACRO = {'gender': 1.0, 'age': 0.5, 'muscle': 0.85, 'weight': 0.5, 'proportions': 0.85, 'height': 0.62,
         'race': {'asian': 0.85, 'caucasian': 0.15, 'african': 0.0}}
FACE = {  # MPFB 細部調整（targets/<分類>/<名稱>.target.gz → 權重）
    'head/head-square': 0.35, 'head/head-fat-decr': 0.3, 'chin/chin-prominent-incr': 0.3, 'chin/chin-width-incr': 0.25,
    'chin/chin-bones-incr': 0.3, 'cheek/l-cheek-bones-incr': 0.3, 'cheek/r-cheek-bones-incr': 0.3,
    'nose/nose-scale-horiz-decr': 0.1, 'nose/nose-point-width-decr': 0.2, 'eyebrows/eyebrows-trans-down': 0.25,
    'eyebrows/eyebrows-angle-down': 0.25, 'neck/neck-scale-horiz-incr': 0.35, 'mouth/mouth-scale-horiz-decr': 0.1,
}
SKIN = 'skins/young_asian_male/young_asian_male.mhmat'
EYES, EYE_MAT = 'eyes/low-poly/low-poly.mhclo', 'brown'
ASSETS = [('eyebrows/eyebrow003/eyebrow003.mhclo', 'Eyebrows'), ('eyelashes/eyelashes02/eyelashes02.mhclo', 'Eyelashes'),
          ('hair/short02/short02.mhclo', 'Hair')]
COLORS = {  # glTF 材質（顏色倍率，貼圖 × 倍率）
    'skin': (0.98, 0.86, 0.76), 'hair': (0.16, 0.13, 0.11), 'brows': (0.25, 0.2, 0.17),
    'gi': (0.93, 0.91, 0.86), 'lapel': (0.9, 0.88, 0.83), 'belt': (0.05, 0.05, 0.055), 'wrap': (0.78, 0.72, 0.62),
}
LAPEL_WIDTH = 0.045


# ================= MPFB 人體 =================
def build_human():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    macro = TargetService.get_default_macro_info_dict()
    macro.update(MACRO)
    body = HumanService.create_human(macro_detail_dict=macro)
    targets = LocationService.get_mpfb_data('targets')
    for name, v in FACE.items():
        path = os.path.join(targets, name + '.target.gz')
        if os.path.exists(path):
            TargetService.load_target(body, path, weight=v)
        else:
            print('[略過] 找不到 target', name)
    user = LocationService.get_user_data()
    HumanService.set_character_skin(os.path.join(user, SKIN), body, skin_type='GAMEENGINE')
    HumanService.add_builtin_rig(body, 'mixamo')
    eyes = HumanService.add_mhclo_asset(os.path.join(user, EYES), body, asset_type='Eyes', subdiv_levels=0, material_type='GAMEENGINE')
    for path, kind in ASSETS:
        HumanService.add_mhclo_asset(os.path.join(user, path), body, asset_type=kind, subdiv_levels=0, material_type='GAMEENGINE')
    ExportService.bake_modifiers_remove_helpers(body, bake_masks=True, bake_subdiv=False, remove_helpers=True)
    rig = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    for o in bpy.data.objects:
        if o.type == 'MESH':
            apply_shape_keys(o)
    return body, rig, os.path.join(user, 'eyes/materials', EYE_MAT + '_eye.png')


def apply_shape_keys(obj):
    """把形狀鍵（體型、臉型）套用進網格"""
    if not obj.data.shape_keys:
        return
    activate(obj)
    bpy.ops.object.shape_key_remove(all=True, apply_mix=True)


def activate(obj):
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)


# ================= 骨頭資訊 =================
class Rig:
    def __init__(self, rig):
        self.obj = rig
        self.bones = {b.name[len(P):]: (rig.matrix_world @ b.head_local, rig.matrix_world @ b.tail_local) for b in rig.data.bones}

    def head(self, name):
        return self.bones[name][0]

    def along(self, name, co):
        """co 投影在骨頭上的位置：0 = 骨頭頭、1 = 骨頭尾"""
        h, t = self.bones[name]
        d = t - h
        return (co - h).dot(d) / d.length_squared


def dominant_bones(obj):
    """每個頂點權重最大的骨頭（不含前綴）"""
    names = {g.index: g.name[len(P):] for g in obj.vertex_groups if g.name.startswith(P)}
    out = []
    for v in obj.data.vertices:
        best, w = None, 0
        for g in v.groups:
            if g.group in names and g.weight > w:
                best, w = names[g.group], g.weight
        out.append(best)
    return out


def side(name):
    return name.replace('Left', '').replace('Right', '') if name else None


# ================= 從身體表面長出衣服 =================
def body_part(body, name, keep, offset, smooth=4, wrinkle=0.0, thickness=0.004, cut=None):
    """複製身體 → 只留 keep(i) 為真的頂點 → 沿法線往外推 offset(i) 公尺 → 平滑 → 加皺褶 → 加厚
    頂點是身體的複製，權重完全相同，動作時衣服跟著身體走
    cut(bm)：平滑後用平面把邊緣切整齊（例如 V 領）"""
    part = body.copy()
    part.data = body.data.copy()
    part.name = name
    part.data.name = name
    bpy.context.scene.collection.objects.link(part)
    part.modifiers.clear()

    me = part.data
    me.materials.clear()
    normals = [v.normal.copy() for v in me.vertices]
    shift = [offset(i) for i in range(len(me.vertices))]
    for i, v in enumerate(me.vertices):
        v.co += normals[i] * shift[i]

    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not keep(v.index)], context='VERTS')
    bm.to_mesh(me)
    bm.free()

    activate(part)
    if smooth:
        m = part.modifiers.new('smooth', 'LAPLACIANSMOOTH')
        m.iterations = smooth
        m.lambda_factor = 0.6
        m.use_volume_preserve = True
        m.use_normalized = True
        bpy.ops.object.modifier_apply(modifier=m.name)
    if wrinkle:
        tex = bpy.data.textures.new(name + '_wrinkle', 'CLOUDS')
        tex.noise_scale = 0.06
        tex.noise_depth = 2
        m = part.modifiers.new('wrinkle', 'DISPLACE')
        m.texture = tex
        m.texture_coords = 'GLOBAL'
        m.strength = wrinkle
        m.mid_level = 0.5
        bpy.ops.object.modifier_apply(modifier=m.name)
    if cut:
        bm = bmesh.new()
        bm.from_mesh(part.data)
        cut(bm)
        bm.to_mesh(part.data)
        bm.free()
    if thickness:
        m = part.modifiers.new('solid', 'SOLIDIFY')
        m.thickness = thickness
        m.offset = -1
        m.use_rim = True
        bpy.ops.object.modifier_apply(modifier=m.name)
    add_armature(part)
    for p in part.data.polygons:
        p.use_smooth = True
    return part


def add_armature(obj):
    obj.modifiers.clear()
    rig = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    obj.parent = rig
    m = obj.modifiers.new('Armature', 'ARMATURE')
    m.object = rig


def grow(neighbors, seed, steps):
    """從 seed 頂點沿網格往外擴 steps 圈"""
    out = set(seed)
    edge = set(seed)
    for _ in range(steps):
        edge = {n for i in edge for n in neighbors[i]} - out
        out |= edge
    return out


def build_gi(body, rig):
    me = body.data
    co = [v.co.copy() for v in me.vertices]
    dom = dominant_bones(body)
    neighbors = [[] for _ in co]
    for e in me.edges:
        a, b = e.vertices
        neighbors[a].append(b)
        neighbors[b].append(a)

    hips = rig.head('Hips')
    belt_z = hips.z + 0.035          # 腰帶高度
    crotch_z = rig.head('LeftUpLeg').z - 0.09
    pants_hem_z = rig.head('LeftFoot').z + 0.06
    neck = rig.head('Neck')
    front_y = rig.head('Spine2').y - 0.02  # 比這裡前面 = 前身
    collar_z = neck.z - 0.035          # 領口高度（後頸）
    neck_rx, neck_ry = 0.068, 0.06     # 領口橢圓
    arc_end = 0.85                     # 領口橢圓繞到前面的角度（0 = 正前方）
    v_top = (math.sin(arc_end) * neck_rx, collar_z)   # V 領上端（左邊；右邊 x 相反）
    v_cross = (0.0, neck.z - 0.21)                    # 兩片衣襟交叉點（V 領最低點）

    def above_line(c, top):
        """c 在 V 線（top → 交叉點）的內側（V 領開口裡）"""
        (tx, tz), (bx, bz) = top, v_cross
        dx, dz = bx - tx, bz - tz
        return (c.x - tx) * dz - (c.z - tz) * dx < 0 if tx > 0 else (c.x - tx) * dz - (c.z - tz) * dx > 0

    def in_v(c):
        if c.y > front_y or c.z < v_cross[1]:
            return False
        top = v_top if c.x >= 0 else (-v_top[0], v_top[1])
        return above_line(c, top)

    deleting = False  # True = 判斷要刪的皮膚（比衣服範圍小一點）

    def is_torso(i):
        b = side(dom[i])
        if b in ('Spine', 'Spine1', 'Spine2', 'Shoulder', 'Arm'):
            return True
        if b == 'Hips':
            return co[i].z > belt_z - 0.035
        if b == 'ForeArm':
            # 七分袖：多留一點，袖口再用平面切在前臂一半；刪皮膚時只刪到袖口內側
            return rig.along(dom[i], co[i]) < (0.4 if deleting else 0.62)
        return False

    def is_jacket(i):
        return is_torso(i) and dom[i] not in ('Neck', 'Head')

    def cut_neckline(bm):
        """V 領：前身沿兩條 V 線切掉；領口：脖子附近切掉高於領口的部分"""
        def faces(test):
            return [f for f in bm.faces if test(f.calc_center_median())]
        geom = lambda fs: list({v for f in fs for v in f.verts}) + list({e for f in fs for e in f.edges}) + fs
        front = lambda c: c.y < front_y and c.z > v_cross[1] - 0.02
        bmesh.ops.bisect_plane(bm, geom=geom(faces(front)), plane_co=(0, 0, 0), plane_no=(1, 0, 0))
        for sign in (1, -1):
            tx, tz = v_top[0] * sign, v_top[1]
            bx, bz = v_cross
            no = Vector((bz - tz, 0, -(bx - tx))).normalized()
            if no.dot(Vector((0, 0, collar_z)) - Vector((tx, 0, tz))) < 0:
                no = -no
            fs = faces(lambda c: front(c) and c.x * sign >= 0)
            bmesh.ops.bisect_plane(bm, geom=geom(fs), plane_co=(tx, 0, tz), plane_no=no, clear_outer=True)
        fs = faces(lambda c: abs(c.x) < 0.13)
        bmesh.ops.bisect_plane(bm, geom=geom(fs), plane_co=(0, 0, collar_z + 0.012), plane_no=(0, 0, 1), clear_outer=True)
        # 袖口：垂直前臂切齊
        for arm in ('Left', 'Right'):
            h, t = rig.bones[arm + 'ForeArm']
            d = (t - h).normalized()
            fs = faces(lambda c: c.x * (1 if arm == 'Left' else -1) > 0.2)
            bmesh.ops.bisect_plane(bm, geom=geom(fs), plane_co=h.lerp(t, 0.5), plane_no=d, clear_outer=True)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')

    def flat_cut(z_top=None, z_bottom=None):
        """水平切齊：切掉高於 z_top、低於 z_bottom 的部分"""
        def cut(bm):
            for z, no in ((z_top, (0, 0, 1)), (z_bottom, (0, 0, -1))):
                if z is not None:
                    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
                    bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, z), plane_no=no, clear_outer=True)
            bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
        return cut

    def is_pants(i):
        b = side(dom[i])
        if b == 'Hips':
            return co[i].z < belt_z + 0.04
        if b == 'UpLeg':
            return True
        if b == 'Leg':
            return rig.along(dom[i], co[i]) < 0.97 and (not deleting or co[i].z > pants_hem_z + 0.05)
        return False

    def is_belt(i):
        return abs(co[i].z - belt_z) < 0.045 and side(dom[i]) in ('Hips', 'Spine', 'UpLeg')

    def is_wrap(i):
        b = dom[i]
        if side(b) == 'ForeArm':
            return rig.along(b, co[i]) > 0.86
        if side(b) == 'Hand':
            return (co[i] - rig.head(b)).length < 0.06
        return False

    def sleeve_t(i):
        """袖子從肩膀（0）到袖口（1）"""
        b = side(dom[i])
        if b == 'Arm':
            return 0.5 * max(0, min(1, rig.along(dom[i], co[i])))
        if b == 'ForeArm':
            return 0.5 + rig.along(dom[i], co[i])
        return 0

    def jacket_offset(i):
        t = sleeve_t(i)
        if t:
            return 0.016 + 0.03 * t
        return 0.02 if co[i].y < 0 and co[i].z > belt_z + 0.1 else 0.016

    def pants_offset(i):
        k = max(0, min(1, (crotch_z - co[i].z) / (crotch_z - 0.1)))
        return 0.014 + 0.035 * k ** 0.8

    neckline = dict(center=Vector((neck.x, neck.y, collar_z)), rx=neck_rx, ry=neck_ry, arc_end=arc_end,
                    v_cross=v_cross, belt_z=belt_z)
    parts = [
        body_part(body, 'GiJacket', is_jacket, jacket_offset, smooth=5, wrinkle=0.006, cut=cut_neckline),
        build_lapel(body, 'GiLapelL', neckline, 1),
        build_lapel(body, 'GiLapelR', neckline, -1),
        body_part(body, 'GiPants', is_pants, pants_offset, smooth=5, wrinkle=0.007, cut=flat_cut(z_bottom=pants_hem_z)),
        body_part(body, 'GiBelt', is_belt, lambda i: 0.05, smooth=6, thickness=0.006, cut=flat_cut(belt_z + 0.022, belt_z - 0.022)),
        body_part(body, 'HandWraps', is_wrap, lambda i: 0.004, smooth=1, thickness=0),
        build_skirt(body, rig, belt_z, crotch_z),
        build_knot(rig, belt_z, body),
    ]
    materials = {'GiJacket': 'gi', 'GiLapelL': 'lapel', 'GiLapelR': 'lapel', 'GiPants': 'gi', 'GiSkirt': 'gi', 'GiBelt': 'belt', 'GiKnot': 'belt', 'HandWraps': 'wrap'}
    for p in parts:
        p.data.materials.clear()
        p.data.materials.append(make_material(materials[p.name]))
    jacket = [i for i in range(len(co)) if is_jacket(i)]

    # 被衣服完全蓋住的皮膚刪掉，免得動作時從衣服底下穿出來（保留邊緣 2 圈）
    deleting = True
    upper_chest = lambda c: c.y < front_y + 0.03 and c.z > v_cross[1] - 0.06  # V 領附近：保留皮膚
    covered = set(i for i in range(len(co)) if (is_jacket(i) and not upper_chest(co[i]) and co[i].z < collar_z) or is_pants(i) or is_belt(i))
    edge = grow(neighbors, set(range(len(co))) - covered, 2)
    hidden = covered - edge
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in hidden], context='VERTS')
    bm.to_mesh(me)
    bm.free()
    print(f'[道服] 上衣 {len(jacket)} 個頂點；刪掉被蓋住的皮膚 {len(hidden)} 個頂點')


def build_lapel(body, name, nl, sign):
    """衣襟（道服的領子）：從後頸中央繞過脖子（sign 1 = 左邊），沿 V 線往下
    左襟（sign 1）蓋在上面，一路斜到右腰；右襟到交叉點就收進左襟底下"""
    bvh = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())
    c = nl['center']
    # 1. 路徑（x, z）與投射方向
    path = []
    for k in range(18):
        th = math.pi - (math.pi - nl['arc_end']) * k / 17
        path.append(('arc', th))
    top = Vector((math.sin(nl['arc_end']) * nl['rx'] * sign, nl['center'].z))
    cross = Vector(nl['v_cross'])
    end = Vector((-0.13 * sign, nl['belt_z'])) if sign > 0 else cross + (cross - top).normalized() * 0.04
    for a, b, n in ((top, cross, 18), (cross, end, 14 if sign > 0 else 3)):
        for k in range(1, n + 1):
            path.append(('front', a.lerp(b, k / n)))

    pts, nors = [], []
    for kind, v in path:
        if kind == 'arc':
            d = Vector((math.sin(v) * sign * nl['rx'], -math.cos(v) * nl['ry'], 0))
            target = c + d
            origin = c + d.normalized() * 0.4
            direction = (target - origin).normalized()
        else:
            origin = Vector((v.x, -0.6, v.y))
            direction = Vector((0, 1, 0))
        hit, normal, _, _ = bvh.ray_cast(origin, direction, 1.0)
        if hit is None:
            continue
        pts.append(hit)
        nors.append(normal)
    # 2. 平滑路徑與法線
    for _ in range(3):
        pts = [pts[0]] + [(pts[i - 1] + pts[i] * 2 + pts[i + 1]) / 4 for i in range(1, len(pts) - 1)] + [pts[-1]]
        nors = [nors[0]] + [(nors[i - 1] + nors[i] * 2 + nors[i + 1]).normalized() for i in range(1, len(nors) - 1)] + [nors[-1]]
    # 3. 帶狀網格：往外側（肩膀 / 往下）長出 LAPEL_WIDTH
    pref = Vector((0.7 * sign, 0, -0.7))
    verts, weights = [], []
    kd = body_kdtree(body)
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        n = nors[i]
        s = n.cross(t).normalized()
        if s.dot(pref) < 0:
            s = -s
        lift = n * (0.03 if p.y < c.y - 0.03 else 0.024)
        for u, bump in ((-0.006, 0), (LAPEL_WIDTH * 0.5, 0.003), (LAPEL_WIDTH, 0)):
            q = p + lift + s * u + n * bump
            verts.append(tuple(q))
            weights.append(nearest_weights(body, kd, p))
    faces = [(i * 3 + j, i * 3 + j + 1, (i + 1) * 3 + j + 1, (i + 1) * 3 + j) for i in range(len(pts) - 1) for j in range(2)]
    if sign < 0:
        faces = [f[::-1] for f in faces]
    return mesh_object(name, verts, faces, weights, thickness=0.006, smooth=0, flip_check=True)


def body_kdtree(body):
    from mathutils.kdtree import KDTree
    kd = KDTree(len(body.data.vertices))
    for v in body.data.vertices:
        kd.insert(body.matrix_world @ v.co, v.index)
    kd.balance()
    return kd


def nearest_weights(body, kd, p):
    """最近的身體頂點的骨頭權重"""
    _, index, _ = kd.find(p)
    names = {g.index: g.name[len(P):] for g in body.vertex_groups if g.name.startswith(P)}
    return {names[g.group]: g.weight for g in body.data.vertices[index].groups if g.group in names and g.weight > 0.01}


def build_skirt(body, rig, belt_z, crotch_z):
    """上衣下擺：腰帶到大腿的一圈布，前面開衩；每一層用身體切面的凸包決定半徑"""
    rows, cols = 10, 56
    hem_z = crotch_z - 0.13
    pts = [body.matrix_world @ v.co for v in body.data.vertices]
    center = rig.head('Hips')

    def hull_radius(z, theta):
        # 這一層（含上下 1.5 公分）身體頂點在 theta 方向的最遠距離（凸包近似）
        dx, dy = math.sin(theta), -math.cos(theta)  # theta 0 = 正前方（-Y）
        best = 0
        for p in slab(z):
            r = (p.x - center.x) * dx + (p.y - center.y) * dy
            if r > best:
                # 只取方向角附近 ±35° 的點，才是這個方向的外輪廓
                ang = math.atan2(p.x - center.x, -(p.y - center.y))
                if abs((ang - theta + math.pi) % (2 * math.pi) - math.pi) < 0.35:
                    best = r
        return best

    cache = {}

    def slab(z):
        k = round(z, 3)
        if k not in cache:
            cache[k] = [p for p in pts if abs(p.z - z) < 0.015 and abs(p.x - center.x) < 0.35]
        return cache[k]

    verts, weights = [], []
    for r in range(rows + 1):
        t = r / rows
        z = belt_z + (hem_z - belt_z) * t
        slit = 0.03 + 0.32 * t ** 1.5  # 前開衩半角（弧度）
        for c in range(cols + 1):
            theta = slit + (2 * math.pi - 2 * slit) * c / cols
            rad = hull_radius(z, theta) + 0.014 + 0.045 * t
            x = center.x + math.sin(theta) * rad
            y = center.y - math.cos(theta) * rad
            verts.append((x, y, z))
            # 越往下越跟著大腿走
            depth = 0.6 * t ** 1.2
            left = max(0, min(1, 0.5 + math.sin(theta) * 1.5))
            weights.append({'Hips': 1 - depth, 'LeftUpLeg': depth * left, 'RightUpLeg': depth * (1 - left)})
    faces = [(r * (cols + 1) + c, r * (cols + 1) + c + 1, (r + 1) * (cols + 1) + c + 1, (r + 1) * (cols + 1) + c)
             for r in range(rows) for c in range(cols)]
    return mesh_object('GiSkirt', verts, faces, weights, thickness=0.005, smooth=2)


def build_knot(rig, belt_z, body):
    """腰帶結 + 兩條垂下的帶尾"""
    hips = rig.head('Hips')
    front_y = min(v.co.y for v in body.data.vertices if abs(v.co.z - belt_z) < 0.02 and abs(v.co.x) < 0.05) - 0.07
    verts, faces, weights = [], [], []

    def box(cx, cz, w, h, d, tilt=0.0):
        base = len(verts)
        for dx in (-w, w):
            for dz in (-h, h):
                for dy in (-d, d):
                    verts.append((cx + dx + dz * tilt, front_y + dy, cz + dz))
                    weights.append({'Hips': 1})
        faces.extend([(base + a, base + b, base + c, base + d_) for a, b, c, d_ in
                      [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]])

    box(hips.x, belt_z, 0.03, 0.022, 0.012)
    box(hips.x - 0.035, belt_z - 0.11, 0.019, 0.09, 0.006, tilt=0.25)
    box(hips.x + 0.035, belt_z - 0.12, 0.019, 0.1, 0.006, tilt=-0.2)
    obj = mesh_object('GiKnot', verts, faces, weights, thickness=0, smooth=0, subdiv=1)
    return obj


def mesh_object(name, verts, faces, weights, thickness=0.0, smooth=0, subdiv=0, flip_check=False):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    groups = {}
    for i, w in enumerate(weights):
        for bone, value in w.items():
            if value <= 0:
                continue
            if bone not in groups:
                groups[bone] = obj.vertex_groups.new(name=P + bone)
            groups[bone].add([i], value, 'REPLACE')
    activate(obj)
    if smooth:
        m = obj.modifiers.new('smooth', 'LAPLACIANSMOOTH')
        m.iterations = smooth
        m.lambda_factor = 0.5
        bpy.ops.object.modifier_apply(modifier=m.name)
    if subdiv:
        m = obj.modifiers.new('sub', 'SUBSURF')
        m.levels = subdiv
        bpy.ops.object.modifier_apply(modifier=m.name)
    if thickness:
        m = obj.modifiers.new('solid', 'SOLIDIFY')
        m.thickness = thickness
        m.offset = -1
        bpy.ops.object.modifier_apply(modifier=m.name)
    if flip_check:
        # 法線要朝外（離開身體中心軸）
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
    for p in me.polygons:
        p.use_smooth = True
    add_armature(obj)
    return obj


# ================= 材質 =================
MATERIALS = {}


def make_material(kind, image=None, alpha=False):
    """glTF 用的簡單材質：Principled BSDF（貼圖 × 顏色），同一種只建一次"""
    if kind in MATERIALS:
        return MATERIALS[kind]
    mat = bpy.data.materials.new(kind)
    MATERIALS[kind] = mat
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    bsdf = nodes['Principled BSDF']
    bsdf.inputs['Roughness'].default_value = {'gi': 0.95, 'lapel': 0.9, 'belt': 0.8, 'wrap': 0.9}.get(kind, 0.6)
    bsdf.inputs['Metallic'].default_value = 0
    if image:
        tex = nodes.new('ShaderNodeTexImage')
        tex.image = image
        if kind in COLORS:
            mix = nodes.new('ShaderNodeMix')
            mix.data_type = 'RGBA'
            mix.blend_type = 'MULTIPLY'
            mix.inputs['Factor'].default_value = 1
            mix.inputs['B'].default_value = (*COLORS[kind], 1)
            mat.node_tree.links.new(tex.outputs['Color'], mix.inputs['A'])
            mat.node_tree.links.new(mix.outputs['Result'], bsdf.inputs['Base Color'])
        else:
            mat.node_tree.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
        if alpha:
            mat.node_tree.links.new(tex.outputs['Alpha'], bsdf.inputs['Alpha'])
            mat.blend_method = 'CLIP' if hasattr(mat, 'blend_method') else None
    else:
        bsdf.inputs['Base Color'].default_value = (*COLORS[kind], 1)
    mat['kind'] = kind
    return mat


def first_image(obj):
    for slot in obj.material_slots:
        if slot.material and slot.material.node_tree:
            for n in slot.material.node_tree.nodes:
                if n.type == 'TEX_IMAGE' and n.image:
                    return n.image
    return None


def fix_human_materials(eye_png):
    for o in [o for o in bpy.data.objects if o.type == 'MESH' and o.name.startswith('Human')]:
        n = o.name.lower()
        if 'eyebrow' in n:
            kind, alpha = 'brows', True
        elif 'eyelash' in n:
            kind, alpha = 'lashes', True
        elif 'short' in n or 'hair' in n:
            kind, alpha = 'hair', True
        elif 'poly' in n:
            kind, alpha = 'eyes', False
        else:
            kind, alpha = 'skin', False
        image = dark_brown_eyes(eye_png) if kind == 'eyes' else first_image(o)
        o.data.materials.clear()
        o.data.materials.append(make_material(kind, image, alpha))


def dark_brown_eyes(path):
    """素材的棕眼偏紅：虹膜（飽和度高的紅色）改成深棕，眼白去掉粉紅"""
    import numpy as np
    img = bpy.data.images.load(path)
    w, h = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(-1, 4)
    r, g, b = px[:, 0], px[:, 1], px[:, 2]
    mx, mn = px[:, :3].max(1), px[:, :3].min(1)
    sat = (mx - mn) / np.maximum(mx, 1e-4)
    iris = np.clip((sat - 0.35) / 0.25, 0, 1) * (r > g)
    lum = 0.3 * r + 0.59 * g + 0.11 * b
    brown = np.stack([lum * 1.5 + 0.02, lum * 0.95 + 0.01, lum * 0.5], 1)
    px[:, :3] = px[:, :3] * (1 - iris[:, None]) + brown * iris[:, None]
    white = (sat < 0.2) & (lum > 0.45)
    px[white, :3] = (px[white, :3] * 0.5 + lum[white, None] * 0.5) * 1.08
    out = bpy.data.images.new('eyes_dark_brown', w, h)
    out.pixels = px.ravel().tolist()
    out.pack()
    return out


def add_head_top(rig, body):
    """遊戲的身體框長到 HeadTop_End（頭頂）"""
    activate(rig)
    bpy.ops.object.mode_set(mode='EDIT')
    edit = rig.data.edit_bones
    head = edit[P + 'Head']
    top_z = max((o.matrix_world @ v.co).z for o in bpy.data.objects if o.type == 'MESH' and o.name == body.name for v in o.data.vertices)
    top = edit.new(P + 'HeadTop_End')
    top.head = (head.head.x, head.head.y, top_z)
    top.tail = (head.head.x, head.head.y, top_z + 0.04)
    top.parent = head
    top.use_deform = False
    bpy.ops.object.mode_set(mode='OBJECT')


# ================= GLB 後處理 =================
def patch_glb(path):
    """貼圖 × 顏色倍率、睫毛眉毛頭髮用 alphaTest（MASK）"""
    data = open(path, 'rb').read()
    jlen = struct.unpack_from('<I', data, 12)[0]
    gltf = json.loads(data[20:20 + jlen])
    rest = data[20 + jlen:]
    for m in gltf.get('materials', []):
        kind = m.get('name', '').split('.')[0]
        pbr = m.setdefault('pbrMetallicRoughness', {})
        if kind in COLORS and 'baseColorTexture' in pbr:
            pbr['baseColorFactor'] = [*COLORS[kind], 1]
        if kind in ('brows', 'lashes', 'hair'):
            m['alphaMode'] = 'MASK'
            m['alphaCutoff'] = 0.35 if kind == 'hair' else 0.5
            m['doubleSided'] = True
    js = json.dumps(gltf, separators=(',', ':')).encode()
    js += b' ' * ((4 - len(js) % 4) % 4)
    total = 12 + 8 + len(js) + len(rest)
    out = struct.pack('<III', 0x46546C67, 2, total) + struct.pack('<II', len(js), 0x4E4F534A) + js + rest
    open(path, 'wb').write(out)


def main():
    body, rig_obj, eye_png = build_human()
    rig = Rig(rig_obj)
    fix_human_materials(eye_png)
    build_gi(body, rig)
    add_head_top(rig_obj, body)

    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in meshes)
    print(f'[人物] {len(meshes)} 個網格、{tris} 個三角形、{len(rig_obj.data.bones)} 根骨頭')
    if BLEND:
        bpy.ops.file.pack_all()
        bpy.ops.wm.save_as_mainfile(filepath=BLEND)
    bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_animations=False, export_image_format='WEBP',
                              export_morph=False, export_def_bones=False)
    patch_glb(OUT)
    print(f'[匯出] {OUT}：{os.path.getsize(OUT) / 1e6:.2f} MB')


main()
