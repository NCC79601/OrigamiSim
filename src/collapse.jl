"""
    partial_mesh(mask, line, angle) -> SheetMesh

Insert the chosen subset of the standard A4 waterbomb lines (bits 1, 2, 4)
and fold just the selected member (index 1, 2, 3) by `angle` radians.
"""
function partial_mesh(mask::UInt8, line::UInt8, angle::Float64)::SheetMesh
    1 <= mask <= 7 || throw(ArgumentError("Invalid precrease set"))
    1 <= line <= 3 && !iszero(mask & (1 << (line - 1))) ||
        throw(ArgumentError("Select an existing precrease"))
    abs(angle) <= MAX_ANGLE || throw(ArgumentError("Precrease outside ±175 degrees"))

    layout = Waterbomb(0.087, nothing, line, angle)
    lines = pattern_lines(layout)
    active = lines[line]
    ispow2(mask) && return flex_sheet(active)
    subset = [lines[i] for i in 1:3 if !iszero(mask & (1 << (i - 1)))]
    return _refine_pattern(_pattern_coarse(subset, active))
end

"""
    collapse_mesh(progress) -> SheetMesh

Evaluate the symmetric zero-thickness waterbomb branch from flat (0) to
a 179-degree rotation (1) of the top panel. The extra degree keeps the
two wing tips distinct. This prescribed branch does not model contact.
"""
function collapse_mesh(progress::Float64)::SheetMesh
    0.0 <= progress <= 1.0 || throw(ArgumentError("Collapse progress must be in [0, 1]"))
    layout = Waterbomb(0.087, nothing, 1, 0.0)
    lines = pattern_lines(layout)
    mesh = _pattern_coarse(lines, lines[1])
    iszero(progress) && return _refine_pattern(mesh)

    theta = deg2rad(179.0) * progress
    t = tan(theta/2)
    s, c = sincos(theta)
    center = intersection(layout)
    radius = paper_spec(:a4).width/2

    # In units of the half width the right wing tip M is shared by triangles
    # with radial edges R=(1,-1,0) and T=(1,cos(theta),sin(theta)). The
    # constraints M⋅R=M⋅T=1 and |M|=1 give the inward-moving solution below.
    # All other vertices are obtained by affine subdivision of rigid faces.
    tip_x = inv(1 + 2t^2)
    for (i, p) in pairs(mesh.rest_uv)
        if p == lines[1].a || p == lines[2].a
            mesh.positions[i] = SVector(p[1], center[2] + radius*c, radius*s)
        elseif p == lines[3].a || p == lines[3].b
            side = p == lines[3].a ? -1 : 1
            mesh.positions[i] = SVector(center[1] + side*radius*tip_x,
                center[2] + radius*(tip_x-1), radius*2t*tip_x)
        end
    end

    # The diagonal's half-angle tangent is sqrt(2) times the horizontal's.
    # Set the analytic rest angles independently of the measured dihedrals
    # so the discrete shell residual checks the kinematics.
    diagonal = 2atan(sqrt(2.0)*t)
    for (e, (i, j, _, _)) in pairs(mesh.hinge_edges)
        for (k, line) in pairs(lines)
            if iszero(_pattern_distance(line, mesh.rest_uv[i])) &&
               iszero(_pattern_distance(line, mesh.rest_uv[j]))
                mesh.crease_kinds[e] = k == 3 ? MOUNTAIN : VALLEY
                mesh.rest_angles[e] = k == 3 ? -theta : diagonal
                break
            end
        end
    end
    return _refine_pattern(mesh)
end
