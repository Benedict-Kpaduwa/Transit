"""
Builds the map's 3D bus and CTrain models from code.

    blender --background --python scripts/build_vehicle_models.py [-- preview_dir]

Writes frontend/public/models/{bus,train}.glb and scripts/vehicles.blend (for
looking at or editing by hand). Everything is in metres, faces +Y and stands
on z = 0. Meshes have at most four materials, because the map may draw hundreds
of them. The bus is one mesh. The train is three, all placed relative to the
joint in the middle of a car, so the map can bend it round curves: TrainEnd
(half a car; the other half is the same turned around), TrainJoint and
TrainPantograph.

    Body    everything matt; its colours are stored per vertex
    Glass   windows
    Lights  head, tail and sign lights, which stay bright at night
    Livery  (bus only) the app repaints this in the route's colour
"""

import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parent.parent

# name: (sRGB colour, final material)
PAINT = {
    "white": ("F4F5F6", "Body"),
    "offwhite": ("D9DDE0", "Body"),
    "grey": ("9AA1A8", "Body"),
    "steel": ("6A7178", "Body"),
    "dark": ("2B2F34", "Body"),
    "black": ("131518", "Body"),
    "red": ("D3122E", "Body"),
    "glass": ("1D2B38", "Glass"),
    "screen": ("2A3D4E", "Glass"),
    "head": ("FFF6DC", "Lights"),
    "tail": ("FF2A1F", "Lights"),
    "amber": ("FFA21A", "Lights"),
    "livery": ("22C55E", "Livery"),
}
NAMES = list(PAINT)


def linear(hex_colour):
    channels = [int(hex_colour[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    return [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]


def to_object(bm, name):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for paint in NAMES:
        mesh.materials.append(bpy.data.materials[paint])
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


# ---- parts ------------------------------------------------------------


def box(size, at, paint, bevel=0.03, taper=0.0):
    """A bevelled box; `taper` pulls the top in, for roof pods."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co = Vector(v.co[i] * size[i] for i in range(3))
        if v.co.z > 0 and taper:
            v.co.x -= math.copysign(taper, v.co.x)
            v.co.y -= math.copysign(taper, v.co.y)
    if bevel:
        bmesh.ops.bevel(
            bm, geom=bm.edges[:], offset=min(bevel, min(size) * 0.4), segments=2,
            affect="EDGES", profile=0.5,
        )
    bmesh.ops.translate(bm, verts=bm.verts, vec=at)
    for f in bm.faces:
        f.material_index = NAMES.index(paint)
    return to_object(bm, "box")


def cylinder(radius, depth, at, paint, axis="X", segments=24):
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=True, segments=segments, radius1=radius, radius2=radius, depth=depth
    )
    for f in bm.faces:
        f.material_index = NAMES.index(paint)
    if axis == "X":
        bmesh.ops.rotate(bm, verts=bm.verts, matrix=Matrix.Rotation(math.pi / 2, 3, "Y"))
    elif axis == "Y":
        bmesh.ops.rotate(bm, verts=bm.verts, matrix=Matrix.Rotation(math.pi / 2, 3, "X"))
    bmesh.ops.translate(bm, verts=bm.verts, vec=at)
    return to_object(bm, "cylinder")


def rod(a, b, radius, paint):
    a, b = Vector(a), Vector(b)
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=True, segments=8, radius1=radius, radius2=radius, depth=(b - a).length
    )
    turn = (b - a).to_track_quat("Z", "Y").to_matrix()
    bmesh.ops.rotate(bm, verts=bm.verts, matrix=turn)
    bmesh.ops.translate(bm, verts=bm.verts, vec=(a + b) / 2)
    for f in bm.faces:
        f.material_index = NAMES.index(paint)
    return to_object(bm, "rod")


def wheel(x, y, radius, width):
    """Tyre, rim and hub, with the outside at x."""
    side = math.copysign(1, x)
    centre = x - side * width / 2
    return [
        cylinder(radius, width, (centre, y, radius), "black", segments=32),
        cylinder(radius * 0.62, 0.03, (x + side * 0.005, y, radius), "offwhite", segments=28),
        cylinder(radius * 0.46, 0.03, (x + side * 0.014, y, radius), "steel", segments=24),
        cylinder(radius * 0.2, 0.08, (x + side * 0.02, y, radius), "offwhite", segments=12),
    ]


# ---- body shell -------------------------------------------------------


def shell(half_width, rear, front, levels, right, left, paint_cell, *,
          corner=0.25, rear_corner=None, bulge=0.08, rear_bulge=0.0, nose=1.5,
          front_points=4, slant=None):
    """
    A vehicle body as a stack of rounded-rectangle outlines.

    levels      [(z, side inset, front shift, rear shift)], bottom to top
    right/left  y positions, rear to front, where a side is cut into panels
    paint_cell  (side, panel, level) -> (paint, group). Neighbouring cells of
                one group become one recessed pane, e.g. a window or a door.
                `side` is R, F, L or B, with corners counted as F or B.
    slant       {y: metres} leans that cut along the body, per metre of height
    """
    rear_corner = corner if rear_corner is None else rear_corner
    slant = slant or {}
    ring = []  # (x, y, side of the segment that starts here, panel, lean)
    arc = 5

    def add_arc(cx, cy, r, start, side, base):
        for k in range(arc):
            a = start + (math.pi / 2) * k / arc
            ring.append((cx + r * math.cos(a), cy + r * math.sin(a), side, base + k, 0))

    for i, y in enumerate(right[:-1]):
        ring.append((half_width, y, "R", i, slant.get(y, 0)))
    add_arc(half_width - corner, front - corner, corner, 0, "F", 0)
    span = half_width - corner
    for k in range(front_points):
        ring.append((span - 2 * span * k / front_points, front, "F", arc + k, 0))
    add_arc(-half_width + corner, front - corner, corner, math.pi / 2, "F", arc + front_points)
    down = left[::-1]
    for i, y in enumerate(down[:-1]):
        ring.append((-half_width, y, "L", len(down) - 2 - i, slant.get(y, 0)))
    add_arc(-half_width + rear_corner, rear + rear_corner, rear_corner, math.pi, "B", 0)
    span = half_width - rear_corner
    for k in range(front_points):
        ring.append((-span + 2 * span * k / front_points, rear, "B", arc + k, 0))
    add_arc(half_width - rear_corner, rear + rear_corner, rear_corner, 1.5 * math.pi,
            "B", arc + front_points)

    bm = bmesh.new()
    rows = []
    for z, inset, front_shift, rear_shift in levels:
        row = []
        for x, y, _, _, lean in ring:
            across = x / half_width
            if y >= front - corner - 1e-6:
                y += bulge * (1 - across * across)
            if y <= rear + rear_corner + 1e-6:
                y -= rear_bulge * (1 - across * across)
            ahead = max(0.0, min(1.0, (y - (front - nose)) / nose))
            behind = max(0.0, min(1.0, ((rear + nose) - y) / nose))
            y += front_shift * ahead + rear_shift * behind + lean * (z - levels[0][0])
            row.append(bm.verts.new((x * (half_width - inset) / half_width, y, z)))
        rows.append(row)

    groups = {}
    n = len(ring)
    for level in range(len(rows) - 1):
        for i in range(n):
            j = (i + 1) % n
            face = bm.faces.new(
                (rows[level][i], rows[level][j], rows[level + 1][j], rows[level + 1][i])
            )
            paint, group = paint_cell(ring[i][2], ring[i][3], level)
            face.material_index = NAMES.index(paint)
            if group is not None:
                groups.setdefault(group, []).append(face)
    roof = bm.faces.new(rows[-1])
    roof.material_index = NAMES.index(paint_cell("T", 0, len(rows) - 1)[0])
    floor = bm.faces.new(rows[0][::-1])
    floor.material_index = NAMES.index("black")

    # Recess each pane behind a black seal.
    for faces in groups.values():
        rim = bmesh.ops.inset_region(bm, faces=faces, thickness=0.045, depth=-0.03)
        for face in rim["faces"]:
            face.material_index = NAMES.index("black")
    bmesh.ops.triangulate(bm, faces=[roof, floor])
    return to_object(bm, "shell")


def cut_wheel_arches(body, positions, radius, half_width):
    for x, y in positions:
        side = math.copysign(1, x)
        cutter = cylinder(radius, 0.6, (side * (half_width - 0.2), y, radius * 0.86), "black",
                          segments=36)
        cut = body.modifiers.new("arch", "BOOLEAN")
        cut.operation, cut.object, cut.solver = "DIFFERENCE", cutter, "EXACT"
        bpy.context.view_layer.objects.active = body
        bpy.ops.object.modifier_apply(modifier=cut.name)
        bpy.data.objects.remove(cutter)


# ---- finishing --------------------------------------------------------


def finish(parts, name):
    """Join the parts, bake paint into vertex colours, smooth the curves."""
    bpy.ops.object.select_all(action="DESELECT")
    for part in parts:
        part.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = obj.data.name = name
    mesh = obj.data

    paints = [mesh.materials[p.material_index].name.split(".")[0] for p in mesh.polygons]
    finals = []
    for paint in paints:
        if PAINT[paint][1] not in finals:
            finals.append(PAINT[paint][1])
    colours = mesh.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
    for polygon, paint in zip(mesh.polygons, paints):
        final = PAINT[paint][1]
        rgb = [1, 1, 1] if final == "Livery" else linear(PAINT[paint][0])
        for corner in polygon.loop_indices:
            colours.data[corner].color = (*rgb, 1)
    mesh.materials.clear()
    for final in finals:
        mesh.materials.append(bpy.data.materials[final])
    for polygon, paint in zip(mesh.polygons, paints):
        polygon.material_index = finals.index(PAINT[paint][1])

    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for face in bm.faces:
        face.smooth = True
    for edge in bm.edges:
        edge.smooth = len(edge.link_faces) == 2 and edge.calc_face_angle(0) < math.radians(32)
    bm.to_mesh(mesh)
    bm.free()
    return obj


def make_materials():
    for paint in NAMES:
        bpy.data.materials.new(paint)
    looks = {"Body": (0.55, 0.0), "Glass": (0.12, 0.0), "Lights": (0.4, 0.0), "Livery": (0.5, 0.0)}
    for name, (roughness, metallic) in looks.items():
        material = bpy.data.materials.new(name)
        material.use_nodes = True
        tree = material.node_tree
        shader = tree.nodes["Principled BSDF"]
        shader.inputs["Roughness"].default_value = roughness
        shader.inputs["Metallic"].default_value = metallic
        if name == "Livery":
            colour = (*linear(PAINT["livery"][0]), 1)
            shader.inputs["Base Color"].default_value = colour
            continue
        attribute = tree.nodes.new("ShaderNodeVertexColor")
        attribute.layer_name = "Color"
        tree.links.new(attribute.outputs["Color"], shader.inputs["Base Color"])


# ---- the bus ----------------------------------------------------------


def build_bus():
    """A 40-foot low-floor city bus. The kerb side, with the doors, is +X."""
    W, REAR, FRONT = 1.29, -6.1, 6.1
    levels = [
        (0.30, 0.03, 0.00, 0.00),
        (0.42, 0.00, 0.00, 0.00),
        (0.92, 0.00, 0.00, 0.00),
        (1.18, 0.00, 0.00, 0.00),
        (2.42, 0.02, -0.16, 0.03),
        (2.74, 0.05, -0.24, 0.05),
        (2.88, 0.10, -0.30, 0.10),
        (2.96, 0.22, -0.42, 0.22),
        (2.99, 0.42, -0.62, 0.42),
    ]
    TOP = 5  # levels from here up are roof
    right = [REAR + 0.25, -4.45, -2.35, -1.2, -0.55, 0.1, 1.65, 3.2, 4.3, 4.88, 5.46, FRONT - 0.3]
    left = [REAR + 0.25, -4.45, -2.35, -0.8, 0.75, 2.3, 3.85, 5.35, FRONT - 0.3]
    doors = {3: "mid", 4: "mid2", 8: "front", 9: "front2"}

    def paint(side, panel, level):
        if level >= TOP:
            return ("livery", None) if level == TOP else ("white", None)
        if level == 4:  # above the windows
            if side == "F":
                return "black", None
            return "livery", None
        if side == "R" and panel in doors and 1 <= level <= 3:
            return "glass", ("door", panel)
        if side in "RL" and level == 3:
            last = (len(right) if side == "R" else len(left)) - 2
            if panel == 0:
                return "livery", None
            if panel == last:
                return "black", None
            return "glass", (side, panel)
        if side == "F":
            if level == 3:
                return ("screen", "windscreen") if 2 <= panel <= 11 else ("black", None)
            if level == 2:
                return "black", None
            return ("dark", None) if level == 0 else ("white", None)
        if side == "B":
            if level == 3:
                return "livery", None
            return ("dark", None) if level == 0 else ("livery", None)
        if level == 0:
            return "dark", None
        if panel == 0:
            return "livery", None
        return ("livery", None) if level == 1 else ("white", None)

    body = shell(W, REAR, FRONT, levels, right, left, paint, corner=0.3, rear_corner=0.22,
                 bulge=0.14, nose=0.9, slant={-4.45: -0.18})
    axles = [3.42, -3.4]  # wheel centres
    arches = [(s * W, y) for y in axles for s in (1, -1)]
    cut_wheel_arches(body, arches, 0.6, W)
    parts = [body]
    for x, y in arches:
        parts += wheel(math.copysign(W - 0.03, x), y, 0.48, 0.3)

    # Front: destination sign, headlights, bumper, wipers, mirrors.
    parts += [
        box((1.3, 0.09, 0.2), (0, 6.03, 2.585), "amber", 0.01),
        box((2.3, 0.16, 0.2), (0, 6.16, 0.44), "dark", 0.05),
        rod((-0.1, 6.27, 1.2), (-0.75, 6.12, 1.85), 0.014, "black"),
        rod((0.1, 6.27, 1.2), (0.75, 6.12, 1.85), 0.014, "black"),
    ]
    for s in (1, -1):
        parts += [
            box((0.3, 0.06, 0.13), (s * 0.86, 6.15, 0.76), "head", 0.03),
            box((0.14, 0.05, 0.06), (s * 0.86, 6.17, 0.63), "amber", 0.015),
            rod((s * 1.12, 6.0, 2.5), (s * 1.42, 6.3, 2.35), 0.022, "black"),
            box((0.2, 0.09, 0.42), (s * 1.44, 6.31, 2.1), "black", 0.03),
        ]
    # Folded bike rack.
    for z in (0.62, 1.02):
        parts.append(rod((-0.8, 6.33, z), (0.8, 6.33, z), 0.018, "steel"))
    for x in (-0.8, -0.27, 0.27, 0.8):
        parts.append(rod((x, 6.33, 0.5), (x, 6.33, 1.04), 0.018, "steel"))

    # Rear: engine door, lights, sign.
    parts += [
        box((1.7, 0.05, 0.85), (0, REAR - 0.01, 1.02), "dark", 0.03),
        box((0.9, 0.05, 0.17), (0, REAR + 0.02, 2.5), "amber", 0.01),
        box((2.2, 0.14, 0.18), (0, REAR - 0.04, 0.42), "dark", 0.04),
    ]
    for z in (0.7, 0.85, 1.0, 1.15, 1.3):
        parts.append(box((1.5, 0.03, 0.035), (0, REAR - 0.045, z), "steel", 0.008))
    for s in (1, -1):
        parts += [
            box((0.15, 0.05, 0.5), (s * 1.0, REAR + 0.0, 1.05), "tail", 0.03),
            box((0.12, 0.05, 0.12), (s * 1.0, REAR + 0.01, 1.42), "amber", 0.03),
            box((0.12, 0.05, 0.12), (s * 1.0, REAR + 0.02, 2.5), "tail", 0.03),
        ]

    # Roof: gas-tank fairing, air conditioning, hatches.
    parts += [
        box((1.75, 4.3, 0.34), (0, 2.1, 3.12), "white", 0.1, taper=0.1),
        box((1.7, 2.2, 0.28), (0, -3.9, 3.1), "offwhite", 0.08, taper=0.07),
        box((0.7, 0.7, 0.07), (0, -1.4, 3.02), "grey", 0.03),
    ]
    for y in (-4.45, -3.9, -3.35):
        parts.append(cylinder(0.21, 0.05, (0, y, 3.25), "dark", axis="Z", segments=20))
    for y in (0.7, 2.1, 3.5):
        parts.append(box((1.5, 0.03, 0.02), (0, y, 3.29), "grey", 0))
    return finish(parts, "Bus")


# ---- the train --------------------------------------------------------


def build_train():
    """The parts of one articulated light-rail car, the same at both ends."""
    W, END, JOINT = 1.33, 12.9, 0.42
    levels = [
        (0.42, 0.06, -0.30, 0),
        (0.62, 0.00, -0.06, 0),
        (1.12, 0.00, 0.00, 0),
        (1.72, 0.00, -0.05, 0),
        (2.88, 0.03, -0.62, 0),
        (3.18, 0.07, -0.88, 0),
        (3.40, 0.17, -1.12, 0),
        (3.52, 0.34, -1.35, 0),
        (3.56, 0.60, -1.65, 0),
    ]
    #        joint | window | door | windows | door | window | cab door, cab
    cuts = [JOINT + 0.08, 1.5, 2.95, 3.6, 4.25, 5.75, 7.25, 7.9, 8.55, 9.9, 10.7, END - 1.0]
    doors = {2: 1, 3: 2, 6: 3, 7: 4}

    def paint(side, panel, level):
        if level >= 5:
            if side == "F":
                return ("red", None) if level < 7 else ("white", None)
            return ("red", None) if level == 5 else ("offwhite", None)
        if level == 0:
            return "dark", None
        if side == "B":
            return "dark", None
        if side in "RL":
            if panel in doors and level <= 3:
                return ("glass", (side, "door", panel)) if level >= 2 else ("red", None)
            if level == 3:
                if panel == 9:
                    return "glass", (side, "cab")
                if panel == 10:
                    return "black", None
                return "glass", (side, panel)
            if level == 4:
                return "black" if panel < 10 else "red", None
            if panel >= 9:
                return "red", None
            return ("red", None) if level == 1 else ("white", None)
        # The face: a black mask with a wide windscreen, in a red hood.
        middle = 2 <= panel <= 11
        if level == 3:
            return ("screen", "windscreen") if middle else ("black", None)
        if level == 4:
            return ("black", None) if middle else ("red", None)
        if level == 2:
            return ("black", None) if middle else ("red", None)
        return ("white", None) if middle else ("red", None)

    def half():
        body = shell(W, JOINT, END, levels, cuts, cuts, paint, corner=0.55, rear_corner=0.08,
                     bulge=0.5, nose=2.6, slant={9.9: -0.12})
        parts = [body]
        for s in (1, -1):
            # Headlights set into the mask, tail lights beneath them.
            lamp = box((0.34, 0.1, 0.12), (0, 0, 0), "head", 0.03)
            lamp.rotation_euler.z = -s * 0.42
            lamp.location = (s * 0.72, 13.2, 1.45)
            tail = box((0.26, 0.1, 0.07), (0, 0, 0), "tail", 0.02)
            tail.rotation_euler.z = -s * 0.42
            tail.location = (s * 0.74, 13.2, 1.28)
            parts += [lamp, tail]
            # Door edges.
            for y in (3.6, 7.9):
                parts.append(box((0.02, 0.03, 2.25), (s * (W - 0.002), y, 1.76), "black", 0))
            parts.append(rod((s * 1.24, 11.3, 2.85), (s * 1.6, 11.55, 2.75), 0.02, "black"))
            parts.append(box((0.1, 0.12, 0.34), (s * 1.6, 11.57, 2.55), "black", 0.03))
        parts += [
            box((1.05, 0.05, 0.17), (0, 12.71, 3.0), "amber", 0.01),
            rod((0, 13.38, 1.76), (0.45, 13.09, 2.3), 0.018, "black"),
            box((0.4, 0.7, 0.24), (0, 13.05, 0.55), "dark", 0.06),  # coupler
            # Roof equipment.
            box((1.6, 2.6, 0.34), (0, 8.4, 3.7), "offwhite", 0.08, taper=0.08),
            box((1.5, 1.7, 0.26), (0, 5.4, 3.66), "grey", 0.06, taper=0.05),
        ]
        for y in (7.6, 8.4, 9.2):
            parts.append(cylinder(0.26, 0.05, (0, y, 3.88), "dark", axis="Z", segments=20))
        parts += bogie(9.2)
        bpy.context.view_layer.update()
        return parts

    def bogie(y):
        parts = [
            box((1.9, 2.6, 0.3), (0, y, 0.5), "black", 0.05),
            box((2.3, 2.9, 0.16), (0, y, 0.36), "dark", 0.05),
        ]
        for dy in (-0.95, 0.95):
            for s in (1, -1):
                parts.append(cylinder(0.34, 0.14, (s * 0.76, y + dy, 0.34), "steel"))
                parts.append(cylinder(0.13, 0.12, (s * 1.12, y + dy, 0.36), "steel", segments=14))
        return parts

    end = finish(half(), "TrainEnd")
    parts = bogie(0)

    # Bellows over the middle bogie.
    for i in range(7):
        y = -0.42 + i * 0.14
        w = 2.42 if i % 2 else 2.24
        parts.append(box((w, 0.14, 2.75), (0, y, 2.0), "dark" if i % 2 else "black", 0.03))

    joint = finish(parts, "TrainJoint")
    parts = []

    # Pantograph, raised.
    base, knee, top = (1.75, 3.62), (2.75, 4.2), (1.95, 4.85)
    parts.append(box((1.2, 1.3, 0.1), (0, 2.2, 3.62), "steel", 0.03))
    for s in (1, -1):
        parts += [
            rod((s * 0.45, *base), (s * 0.3, *knee), 0.035, "dark"),
            rod((s * 0.3, *knee), (s * 0.18, *top), 0.028, "dark"),
        ]
    for dy in (-0.14, 0.14):
        parts.append(rod((-0.8, top[0] + dy, top[1]), (0.8, top[0] + dy, top[1]), 0.03, "black"))
    parts.append(rod((-0.3, *knee), (0.3, *knee), 0.028, "dark"))
    return [end, joint, finish(parts, "TrainPantograph")]


# ---- output -----------------------------------------------------------


def export(objects, path):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=str(path), export_format="GLB", use_selection=True, export_yup=True,
        export_apply=True, export_texcoords=False, export_animations=False,
        export_vertex_color="ACTIVE",
    )
    print(f"MODEL {path.name}: {path.stat().st_size // 1024} KB")
    for obj in objects:
        size = obj.dimensions
        triangles = sum(len(p.vertices) - 2 for p in obj.data.polygons)
        print(f"MODEL   {obj.name}: {triangles} triangles, "
              f"{size.x:.2f} x {size.y:.2f} x {size.z:.2f} m, "
              f"{[m.name for m in obj.data.materials]}")


def assemble_car(parts):
    """A whole car to look at; the exported file holds only its parts."""
    end, joint, pantograph = parts
    rear = bpy.data.objects.new("TrainEnd (rear)", end.data)
    rear.rotation_euler.z = math.pi
    bpy.context.collection.objects.link(rear)
    car = bpy.data.objects.new("CTrain", None)
    bpy.context.collection.objects.link(car)
    for part in (end, rear, joint, pantograph):
        part.parent = car
    return car


def preview(objects, folder):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x, scene.render.resolution_y = 1500, 850
    scene.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("Sky")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.62, 0.7, 0.8, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.8
    scene.world = world
    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
    sun.data.energy, sun.rotation_euler = 3, (0.7, 0.25, 0.6)
    camera = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
    camera.data.lens = 55
    for extra in (sun, camera):
        scene.collection.objects.link(extra)
    scene.camera = camera
    for obj, reach in objects:
        for other, _ in objects:
            for part in (other, *other.children):
                part.hide_render = other is not obj
        views = {
            "front": (0.75, 1.15, 0.45), "rear": (-0.75, -1.15, 0.5),
            "side": (1.75, 0.0, 0.12), "top": (0.35, -0.6, 1.5),
        }
        for name, direction in views.items():
            target = Vector((0, 0, 1.6))
            camera.location = target + Vector(direction) * reach
            camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
            scene.render.filepath = str(Path(folder) / f"{obj.name}-{name}.png")
            bpy.ops.render.render(write_still=True)
    for obj, _ in objects:
        for part in (obj, *obj.children):
            part.hide_render = False


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    make_materials()
    bus, train = build_bus(), build_train()
    models = ROOT / "frontend/public/models"
    export([bus], models / "bus.glb")
    export(train, models / "train.glb")
    car = assemble_car(train)
    extra = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if extra:
        preview([(bus, 12.6), (car, 26.8)], extra[0])
    bus.location.x, car.location.x = 3, -3  # side by side when opened
    bpy.ops.outliner.orphans_purge(do_recursive=True)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / "scripts/vehicles.blend"))


main()
