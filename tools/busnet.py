#!/usr/bin/env python3
import json, math, os, sys
from collections import defaultdict

TILE = 0.05
Q = 100000

def read_line(map_, name):
    path = os.path.join(map_, name)
    return json.load(open(path, encoding="utf-8"))

def line_files(map_):
    names = sorted(os.listdir(map_))
    gesplitst = defaultdict(list)
    for n in names:
        if not n.endswith(".json"):
            continue
        parts = n[:-5].split(".")
        if len(parts) == 2 and parts[1].startswith("s") and parts[1][1:].isdigit():
            gesplitst[parts[0]].append((int(parts[1][1:]), n))
        else:
            yield json.load(open(os.path.join(map_, n), encoding="utf-8"))
    for id_, pieces in gesplitst.items():
        text = "".join(open(os.path.join(map_, n), encoding="utf-8").read() for _, n in sorted(pieces))
        yield json.loads(text)

def is_bus(t):
    try:
        t = int(t)
    except (TypeError, ValueError):
        return False
    return t == 3 or 700 <= t <= 799

def meter(a, b):
    la = math.radians((a[0] + b[0]) / 2)
    return math.hypot((b[0] - a[0]) * 111320, (b[1] - a[1]) * 111320 * math.cos(la))

def distance_until_line(p, a, b):
    la = math.cos(math.radians(p[0]))
    ax, ay, bx, by, px, py = a[1] * la, a[0], b[1] * la, b[0], p[1] * la, p[0]
    dx, dy = bx - ax, by - ay
    l2 = dx * dx + dy * dy
    t = 0 if l2 == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / l2))
    return math.hypot(px - ax - t * dx, py - ay - t * dy) * 111320

def vereenvoudig(pts, tol=3.0):
    if len(pts) < 3:
        return pts
    houd = [False] * len(pts)
    houd[0] = houd[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        best, bi = 0, -1
        for k in range(i + 1, j):
            d = distance_until_line(pts[k], pts[i], pts[j])
            if d > best:
                best, bi = d, k
        if best > tol:
            houd[bi] = True
            stack += [(i, bi), (bi, j)]
    return [p for p, h in zip(pts, houd) if h]

def main(source, target):
    vormen = set()
    for sub in ("gtfs", "tec", "mivb"):
        map_ = os.path.join(source, sub, "l")
        if not os.path.isdir(map_):
            continue
        for line in line_files(map_):
            if not is_bus(line.get("type")):
                continue
            for d in line.get("directions") or []:
                for v in d.get("variants") or []:
                    pts = v.get("pts") or []
                    if len(pts) >= 2:
                        vormen.add(tuple((round(p[0] * Q), round(p[1] * Q)) for p in pts))
    print(f"{len(vormen)} unieke busvormen")
    seen = set()
    tiles = defaultdict(list)
    for shape in vormen:
        pts = vereenvoudig([(a / Q, b / Q) for a, b in shape])
        q = [(round(a * Q), round(b * Q)) for a, b in pts]
        run, run_tile = [], None
        def close():
            if len(run) >= 2:
                tiles[run_tile].append(list(run))
        for a, b in zip(q, q[1:]):
            if a == b or (a, b) in seen:
                close(); run, run_tile = [], None
                continue
            seen.add((a, b))
            t = (math.floor(a[0] / Q / TILE), math.floor(a[1] / Q / TILE))
            if run and run_tile == t and run[-1] == a:
                run.append(b)
            else:
                close(); run, run_tile = [a, b], t
        close()
    os.makedirs(target, exist_ok=True)
    for old in os.listdir(target):
        if old.endswith(".json"):
            os.remove(os.path.join(target, old))
    total = 0
    for (tx, ty), lines in tiles.items():
        out = []
        for l in lines:
            flat = [l[0][0], l[0][1]]
            for (a0, b0), (a1, b1) in zip(l, l[1:]):
                flat += [a1 - a0, b1 - b0]
            out.append(flat)
        text = json.dumps({"l": out}, separators=(",", ":"))
        total += len(text)
        open(os.path.join(target, f"{tx}_{ty}.json"), "w").write(text)
    json.dump({"tegel": TILE, "q": Q, "tegels": sorted(f"{tx}_{ty}" for tx, ty in tiles)},
              open(os.path.join(target, "index.json"), "w"), separators=(",", ":"))
    print(f"{len(tiles)} tegels, {total / 1e6:.1f} MB")

if __name__ == "__main__":
    source = sys.argv[1] if len(sys.argv) > 1 else "../lijnkijker/public"
    main(source, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "busnet"))
