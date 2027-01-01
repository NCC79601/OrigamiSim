# A pair of material points remains valid after local mesh refinement.
struct BondSample
    nodes::NTuple{6, Int}
    weights::NTuple{6, Float64}
end

include("bond_index.jl")

const BOND_STIFFNESS=500.0
mutable struct BondWork
    samples::Vector{BondSample}
    uv::Vector{PointUV}
    bonds::Vector{FaceBond}
    start::Int
    stiffness::Float64
    patches::Vector{NTuple{2, PatchIndex}}
    spots::BitVector
end

function BondWork()
    BondWork(
        BondSample[], PointUV[], FaceBond[], 1, BOND_STIFFNESS, NTuple{2, PatchIndex}[], BitVector())
end

function _bond_weights(m, tri, at)
    i, j, k=tri
    a, b, c=m.rest_uv[i], m.rest_uv[j], m.rest_uv[k]
    area=_cross2(b-a, c-a)
    t=_cross2(at-a, c-a)/area
    u=_cross2(b-a, at-a)/area
    return (1-t-u, t, u)
end

"""Rebuild the bond stencils in the current material triangulation."""
function bond_work(m, bonds)::BondWork
    work=BondWork(
        BondSample[], m.rest_uv, bonds, 1, BOND_STIFFNESS, NTuple{2, PatchIndex}[], BitVector())
    return _bond_stencils!(m, work)
end

function _bond_stencils!(m, work)
    empty!(work.samples)
    empty!(work.patches)
    empty!(work.spots)
    for bond in work.bonds
        push!(work.patches, (PatchIndex(bond.patchA), PatchIndex(bond.patchB)))
    end
    for bond in work.bonds, (a, b) in bond.samples

        push!(work.spots, bond.site>0)
        ta, tb=_hit_face(m, a), _hit_face(m, b)
        wa, wb=_bond_weights(m, ta, a), _bond_weights(m, tb, b)
        push!(work.samples, BondSample((ta..., tb...), (wa..., -wb[1], -wb[2], -wb[3])))
    end
    return work
end

@inline function _bond_delta(x, s)
    r=zero(Offset3)
    @inbounds for j in 1:6
        r+=s.weights[j]*x[s.nodes[j]]
    end
    return r
end

# Zero-length vector springs resist tangential slip as well as opening.
# The unilateral contact penalty and conservative advancement remain active.
function bond_terms!(g, H, x, work::BondWork)::Float64
    cost=0.0
    @inbounds for (e, s) in pairs(work.samples)
        k=e<work.start ? BOND_STIFFNESS : work.stiffness
        r=_bond_delta(x, s)
        if work.spots[e]
            cost+=_spot_energy!(g, H, s, r)
            continue
        end
        cost+=0.5*k*_normsq(r)
        if g!==nothing
            for i in 1:6
                g[s.nodes[i]]+=(k*s.weights[i])*r
            end
        end
        if H!==nothing
            for j in 1:6, i in 1:6

                h=k*s.weights[i]*s.weights[j]
                for a in 1:3
                    H[3s.nodes[i] - 3 + a, 3s.nodes[j] - 3 + a]+=h
                end
            end
        end
    end
    return cost
end

# A freshly pressed full stroke can partition the footprint before the first
# unfolding. Resolve it privately, without changing anchor or selection rules.
function _bond_cells(b)
    m=b.mesh
    marked=findall(i->m.crease_kinds[i]==FLAT && !iszero(m.rest_angles[i]), eachindex(m.hinge_edges))
    isempty(marked) && return bench_panels(b.scores, m)
    private=deepcopy(m)
    private.crease_kinds[marked].=PRESSED
    return bench_panels(b.scores, private)
end

# Projected overlap can end partway across a triangle. Store its two material
# footprints as oriented triangle fans, so later refinement needs no face IDs.
function _bond_patch!(patch, poly, side, t, uv)
    a=_bond_interp(uv, t, poly[1][side])
    for j in 3:length(poly)
        b=_bond_interp(uv, t, poly[j - 1][side])
        c=_bond_interp(uv, t, poly[j][side])
        area=_cross2(b-a, c-a)
        abs(area)>1e-14 || continue
        area>0 ? push!(patch, a, b, c) : push!(patch, a, c, b)
    end
end

function _in_bond(patch, p, candidates = 3:3:length(patch))
    @inbounds for j in candidates
        a, b, c=patch[j - 2], patch[j - 1], patch[j]
        maximum(max.(min.(a, b, c)-p, p-max.(a, b, c))) > CONTACT_GAP && continue
        _cross2(b-a, p-a)>=-1e-12 && _cross2(c-b, p-b)>=-1e-12 &&
            _cross2(a-c, p-c)>=-1e-12 && return true
        for (u, v) in ((a, b), (b, c), (c, a))
            t=clamp(sum((p-u) .* (v-u))/sum(abs2, v-u), 0.0, 1.0)
            sum(abs2, p-u-t*(v-u))<CONTACT_GAP^2 && return true
        end
    end
    return false
end

const BOND_GAP=0.00018

# The closest contact witness may lie just off the projection at an edge.
# Limit that tolerance to one ordinary contact clearance in material space.
function _bond_contains(face, patch, p, candidates = 3:3:length(patch))
    for i in eachindex(face)
        _pattern_distance(_panel_side(face, i), p)<-CONTACT_GAP && return false
    end
    return _in_bond(patch, p, candidates)
end
function _bond_gap(kind, ids, w, gap, work)
    i, j, k, l=ids
    uv=work.uv
    if kind isa Val{:vf}
        p=uv[i]
        q=-w[2]*uv[j]-w[3]*uv[k]-w[4]*uv[l]
    else
        p=w[1]*uv[i]+w[2]*uv[j]
        q=-w[3]*uv[k]-w[4]*uv[l]
    end
    for (t, bond) in pairs(work.bonds)
        bond.site>0 && continue
        index=work.patches[t]
        if _bond_witness(bond, index, p, q) || _bond_witness(bond, index, q, p)
            return min(gap, BOND_GAP)
        end
    end
    return gap
end

_bond_interp(field, t, w) = w[1]*field[t[1]]+w[2]*field[t[2]]+w[3]*field[t[3]]
function _bond_normal(x, t)
    i, j, k=t
    n=_cross3(x[j]-x[i], x[k]-x[i])
    return n/sqrt(_normsq(n))
end

# Barycentric coordinates of a line's intersection with the triangle plane.
function _bond_project(x, t, p, n)
    i, j, k=t
    a=x[i]
    u, v=x[j]-a, x[k]-a
    den=_dot3(n, _cross3(u, v))
    abs(den)>1e-14 || return nothing
    s=_dot3(n, _cross3(p-a, v))/den
    r=_dot3(n, _cross3(u, p-a))/den
    return Offset3(1-s-r, s, r)
end

# A blocked-layer test clips one overlap against many other triangles.
# Keep two independent pairs of scratch polygons: the first intersection
# must remain intact while checking a possible obstruction in the second.
struct BondClip
    input::Vector{Tuple{Offset3, Offset3}}
    scratch::Vector{Tuple{Offset3, Offset3}}
end
BondClip() = BondClip(Tuple{Offset3, Offset3}[], Tuple{Offset3, Offset3}[])

# Clip two projected triangles by the three barycentric half-planes of
# the second. Each polygon vertex stores weights on both triangles.
function _bond_overlap!(buffers, x, ta, tb, n)
    poly=empty!(buffers.input)
    for j in 1:3
        w=_bond_project(x, tb, x[ta[j]], n)
        isnothing(w) && return empty!(poly)
        push!(poly, (Offset3(j==1, j==2, j==3), w))
    end
    return _clip_bond!(buffers)
end

function _clip_bond!(buffers)
    poly, next=buffers.input, buffers.scratch
    for k in 1:3
        all(p->p[2][k]>=0, poly) && continue
        empty!(next)
        u, v=last(poly)
        for (a, b) in poly
            if (v[k]<0)!=(b[k]<0)
                t=v[k]/(v[k]-b[k])
                push!(next, (u+t*(a-u), v+t*(b-v)))
            end
            b[k]>=0 && push!(next, (a, b))
            u, v=a, b
        end
        length(next)<3 && return empty!(next)
        poly, next=next, poly
    end
    return poly
end

# A curved rim viewed along the average of the two normals can project
# across its neighbour. Only a footprint confined to both material rims
# warrants testing a different projection. No triangle is ever discarded.
function _bond_rim(x, clip, ta, tb, n, uv, pa, pb)
    # Every vertex must be close to the same edge. A larger polygon
    # touching several corners can span the whole panel interior.
    side(p, at) = _panel_side(p, argmin(i->abs(_pattern_distance(_panel_side(p, i), at)), eachindex(p)))
    ca=sum(first, clip)/length(clip)
    cb=_bond_project(x, tb, _bond_interp(x, ta, ca), n)
    isnothing(cb) && return false
    la=side(pa, _bond_interp(uv, ta, ca))
    lb=side(pb, _bond_interp(uv, tb, cb))
    for (wa, _) in clip
        abs(_pattern_distance(la, _bond_interp(uv, ta, wa)))<=SEATED_GAP || return false
        wb=_bond_project(x, tb, _bond_interp(x, ta, wa), n)
        isnothing(wb) && return false
        abs(_pattern_distance(lb, _bond_interp(uv, tb, wb)))<=SEATED_GAP || return false
    end
    return true
end

# On a separated sheet the ordering is constant over each common triangle
# footprint. Test the intersection with each third triangle, including thin
# occluders that would not cover the centroid of either selected triangle.
function _bond_obstruction!(buffers, x, other, poly, ta, tb, n, rim)
    trial=buffers.input
    result=:clear
    for t in other
        empty!(trial)
        for (wa, _) in poly
            w=_bond_project(x, t, _bond_interp(x, ta, wa), n)
            isnothing(w) && break
            push!(trial, (wa, w))
        end
        length(trial)==length(poly) || continue
        clip=_clip_bond!(buffers)
        length(clip)>=3 || continue
        wa=sum(first, clip)/length(clip)
        _bond_fraction(clip, wa)>1e-9 || continue
        p=_bond_interp(x, ta, wa)
        wb=_bond_project(x, tb, p, n)
        isnothing(wb) && continue
        d=_dot3(n, _bond_interp(x, tb, wb)-p)
        h=_dot3(n, _bond_interp(x, t, sum(last, clip)/length(clip))-p)
        if min(0, d)+1e-7 < h < max(0, d)-1e-7
            isnothing(rim) && return :blocked
            _bond_rim(x, clip, ta, tb, n, rim...) || return :blocked
            result=:rim
        end
    end
    return result
end

function _bond_fraction(poly, centre)
    # Determinants in barycentric coordinates give signed area fractions.
    return sum(eachindex(poly)) do i
        j=mod1(i+1, length(poly))
        abs(_dot3(centre, _cross3(poly[i][1], poly[j][1])))
    end
end

function _bond_register(m, pa, pb, a, b)
    pa==pb && throw(ArgumentError("Choose two distinct overlapping faces."))
    x=m.positions
    na, nb=_bond_normal(x, _hit_face(m, a)), _bond_normal(x, _hit_face(m, b))
    dot=_dot3(na, nb)
    abs(dot)>cosd(35.0) || throw(ArgumentError("Press the faces closer to parallel first."))
    n=na+sign(dot)*nb
    n/=sqrt(_normsq(n))
    result=_bond_region(m, pa, pb, a, b, n, 0.035)
    result isa ArgumentError && throw(result)
    return result
end

function _bond_region(m, pa, pb, a, b, n, reach; retry = false, min_area = 1e-5)
    uv, x=m.rest_uv, m.positions
    rim=retry ? (uv, pa, pb) : nothing
    obscured=nothing
    left, right, other=NTuple{3, Int}[], NTuple{3, Int}[], NTuple{3, Int}[]
    for t in m.triangles
        p=(uv[t[1]]+uv[t[2]]+uv[t[3]])/3
        push!(in_panel(pa, p) ? left : in_panel(pb, p) ? right : other, t)
    end
    samples=Tuple{PointUV, PointUV}[]
    lpatch, rpatch=PointUV[], PointUV[]
    area=0.0
    overlap, blocker=BondClip(), BondClip()
    for ta in left, tb in right

        poly=_bond_overlap!(overlap, x, ta, tb, n)
        length(poly)>=3 || continue
        centre=sum(first, poly)/length(poly)
        body=sum(last, poly)/length(poly)
        i, j, k=ta
        twice=abs(_dot3(n, _cross3(x[j]-x[i], x[k]-x[i])))
        fraction=_bond_fraction(poly, centre)
        patch=0.5*twice*fraction
        patch>1e-10 || continue
        area+=patch
        _bond_patch!(lpatch, poly, 1, ta, uv)
        _bond_patch!(rpatch, poly, 2, tb, uv)
        p, q=_bond_interp(x, ta, centre), _bond_interp(x, tb, body)
        hit=_bond_obstruction!(blocker, x, other, poly, ta, tb, n, rim)
        hit==:blocked &&
            return ArgumentError("Another layer lies between the chosen faces.")
        hit==:rim && isnothing(obscured) && (obscured=(ta, tb))
        sqrt(_normsq(p-q)) < reach ||
            return ArgumentError("Press the selected faces closer first.")
        for (wa, wb) in poly
            s, t=_bond_interp(uv, ta, wa), _bond_interp(uv, tb, wb)
            sum(abs2, s-t)<1e-12 && continue
            any(pair->sum(abs2, pair[1]-s)<0.001^2, samples) && continue
            push!(samples, (s, t))
        end
    end
    if !isnothing(obscured)
        # Try the normals at both picks and at the first curved edge.
        # Require an unobstructed registration of essentially the same
        # overlap. Recheck every third triangle, including the rim.
        for t in (_hit_face(m, a), _hit_face(m, b), obscured...)
            dir=_bond_normal(x, t)
            abs(_dot3(dir, n))>=cosd(15.0) || continue
            candidate=_bond_region(
                m, pa, pb, a, b, dir, reach; min_area = max(1e-5, 0.98area))
            candidate isa FaceBond && return candidate
        end
        return ArgumentError("Another layer lies between the chosen faces.")
    end
    area>min_area && length(samples)>=2 ||
        return ArgumentError("The faces do not overlap enough to merge.")
    return FaceBond(a, b, samples, pa, pb, lpatch, rpatch)
end

function _bond_matches(old, a, b)
    old.site==0 || return false
    return (in_panel(old.left, a) && in_panel(old.right, b)) ||
           (in_panel(old.left, b) && in_panel(old.right, a))
end

"""
    apply_bond(b, a, bpoint, motion=nothing)

Register the overlapping material charts and close them on a private copy.
Keep prior restraints and hinge memory intact. Only the newly added springs
ramp up, with all steps going through the same contact-aware line search.
"""
function apply_bond(b, a, bpoint, motion = nothing)
    cells=_bond_cells(b)
    pa=locate_panel(b.scores, a, stock(b.mesh); cells)
    pb=locate_panel(b.scores, bpoint, stock(b.mesh); cells)
    for old in b.bonds
        if _bond_matches(old, a, bpoint)
            throw(ArgumentError("These two faces are already merged."))
        end
    end
    bond=_bond_register(b.mesh, pa, pb, a, bpoint)
    bonds=[b.bonds; bond]
    m=deepcopy(b.mesh)
    w=ShellWork(m, b; bonds)
    work=w.bonds
    work.start=length(work.samples)-length(bond.samples)+1
    isnothing(motion) || sample_motion!(motion, m.positions)
    _close_bonds!(m, w, motion, (2.0, 20.0, 100.0, BOND_STIFFNESS))
    _check_bonds(m, work)
    return m, bonds
end

function _close_bonds!(m, w, motion, stages)
    for k in stages
        w.bonds.stiffness=k
        minimize!(m.positions, w, GrabState(), 48; damping = 0.03, motion)
        _check_edge_strain(m, w)
    end
    return nothing
end

function _bonds_closed(m, work)
    return all(s->_normsq(_bond_delta(m.positions, s))<0.001^2, work.samples)
end
function _check_bonds(m, work)
    _bonds_closed(m, work) ||
        throw(ArgumentError("The faces cannot close. Release conflicting pins or press them closer."))
    return nothing
end

include("spot_links.jl")
include("layer_stack.jl")
