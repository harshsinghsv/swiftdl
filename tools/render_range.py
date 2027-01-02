"""Draws the landing page's mountain range, in two matching forms:

- range-dawn/day/night.webp: the painted range, used as the wallpaper
- range-lines.svg and range-peaks.webp: the same range as a drawing. The cloud
  is 32 lines, one per connection, with light running along them towards the
  middle, and the peaks are outlined and hatched

Both come from one height map and share one frame, so the page can lay the
painting exactly over the drawing.

    python tools/render_range.py site/assets
"""
import sys

import numpy as np
from PIL import Image, ImageFilter

OUT = sys.argv[1]
W, H = 2400, 1800
ROWS, LINES = 1100, 32
HORIZON, CAMERA, FOCAL = 750, 1.10, 1200


def noise(x, y, seed):
    """Gradient noise, about -1 to 1."""
    rng = np.random.default_rng(seed)
    perm = rng.permutation(512)
    angle = rng.random(512) * 2 * np.pi
    xi, yi = np.floor(x).astype(int), np.floor(y).astype(int)
    u, v = x - xi, y - yi

    def corner(i, j):
        a = angle[perm[(perm[(xi + i) % 512] + yi + j) % 512]]
        return np.cos(a) * (u - i) + np.sin(a) * (v - j)

    su, sv = u ** 3 * (u * (u * 6 - 15) + 10), v ** 3 * (v * (v * 6 - 15) + 10)
    top = corner(0, 0) * (1 - su) + corner(1, 0) * su
    low = corner(0, 1) * (1 - su) + corner(1, 1) * su
    return (top * (1 - sv) + low * sv) * 1.5


def height(x, z):
    """Sharp ridges where the land is high, soft hills where it is low."""
    wx, wz = x + .22 * noise(x * .9, z * .9, 5), z + .22 * noise(x * .9 + 9, z * .9, 6)
    total, weight, amp, freq = 0, 1, .5, .62
    for k in range(8):
        r = (1 - np.abs(noise(wx * freq + k * 7.3, wz * freq + k * 3.1, 20 + k))) ** 2
        total = total + r * amp * weight
        weight = np.clip(r * 1.7, 0, 1)
        amp, freq = amp * .47, freq * 2.07

    def peak(px, pz, rx, rz, tall):
        return tall * np.exp(-((x - px) / rx) ** 2 - ((z - pz) / rz) ** 2)

    # Two massifs, left and right of the laptop, and a range far behind it.
    lift = (.16 + peak(-2.35, 5.0, .95, 1.3, 2.15) + peak(2.75, 5.7, 1.1, 1.4, 1.95)
            + peak(-.5, 9.2, 2.6, 1.5, 1.0) + peak(-5.6, 7.4, 1.5, 1.8, 1.5) + peak(6.6, 8.2, 1.8, 1.8, 1.6)
            + peak(-.95, 3.3, .5, .6, .55) + peak(1.9, 3.1, .45, .5, .5))
    return total * lift


depth = np.geomspace(.62, 12, ROWS)[:, None]
screen = ((np.arange(W) + .5) / W - .5)[None, :]
worldx = screen * W / FOCAL * depth
land = height(worldx, np.broadcast_to(depth, worldx.shape))

# A sea of cloud fills the valleys, and the peaks stand out of it.
swell = noise(worldx * .55 + 3, depth * 1.1, 91) + .45 * noise(worldx * 1.5, depth * 2.9, 92) + .2 * noise(worldx * 3.6, depth * 6.5, 93)
cloud = .47 + .075 * swell
over = land - cloud
land = np.maximum(land, cloud)
rowy = HORIZON + (CAMERA - land) * FOCAL / depth
nearest = np.minimum.accumulate(rowy, axis=0)


def rgb(h):
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], float)


def ramp(t, stops):
    k = [s[0] for s in stops]
    c = np.array([rgb(s[1]) for s in stops])
    return np.stack([np.interp(t, k, c[:, i]) for i in range(3)], -1)


def smooth(a, b, t):
    t = np.clip((t - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# Slopes, for the light. Averaged a little so far rows don't shimmer.
dx = np.gradient(land, axis=1) / np.gradient(worldx, axis=1)
dz = np.gradient(land, axis=0) / np.gradient(depth, axis=0)
long = np.sqrt(dx ** 2 + dz ** 2 + 1)
which = np.full((H, W), -1, np.int32)
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
for y in range(H):
    hit = nearest <= y
    which[y] = np.where(hit.any(0), hit.argmax(0), -1)
solid = which >= 0
pick = np.where(solid, which, 0), np.broadcast_to(np.arange(W), (H, W))


def paint(name, sky, sun, lit, shade, snow, haze, fog, sun_from, glow, glowx, stars=0):
    """snow and fog are (in shadow, in the sun)."""
    img = ramp(yy / 1500, sky)
    d = np.hypot((xx - glowx * W) / W, (yy - HORIZON * .96) / 1000)
    img += (rgb(glow) - img) * (np.exp(-(d / .42) ** 2) * sun)[..., None]
    if stars:
        r = np.random.default_rng(3)
        s = np.zeros((H, W))
        s[(r.random(stars) ** 1.4 * 750).astype(int), r.integers(0, W, stars)] = r.random(stars) ** 3 * 230 + 25
        img += np.asarray(Image.fromarray(np.clip(s, 0, 255).astype("uint8")).filter(ImageFilter.GaussianBlur(.9))).astype(float)[..., None] * 2.1
    l = np.array(sun_from, float)
    l /= np.linalg.norm(l)
    face = (-dx * l[0] + l[1] - dz * l[2]) / long
    light = smooth(.05, .85, face)[..., None]
    steep = 1 / long
    white = smooth(.62, 1.15, land + .12 * noise(worldx * 5, depth * 5, 77)) * smooth(.34, .6, steep)
    white = white[..., None]
    col = rgb(shade) + (rgb(lit) - rgb(shade)) * light
    col = col + (rgb(snow[0]) + (rgb(snow[1]) - rgb(snow[0])) * light - col) * white
    far = (1 - np.exp(-(np.maximum(depth - 1.5, 0) / 7.2) ** 1.25))[..., None]
    col = col + (rgb(haze) - col) * far
    puff = smooth(.25, .72, .5 + .3 * swell + .55 * (face - l[1] / 1.02))[..., None]
    sea = rgb(fog[0]) + (rgb(fog[1]) - rgb(fog[0])) * puff
    sea = sea + (rgb(haze) - sea) * far * .75
    col = col + (sea - col) * smooth(.15 + .05 * swell, 0, over)[..., None]
    img = np.where(solid[..., None], col[pick], img)
    img += np.random.default_rng(1).normal(0, 1.2, (H, W, 1))
    im = Image.fromarray(np.clip(img, 0, 255).astype("uint8")).filter(ImageFilter.GaussianBlur(.7))
    im.save(f"{OUT}/range-{name}.webp", quality=82, method=6)


def draw(name):
    """The visible part of 32 evenly spaced rows. A row behind a nearer one
    is hidden, as in the painting, and so is one inside a peak."""
    step = 6
    rows = np.unique(np.searchsorted(depth[:, 0], np.geomspace(.8, 9, LINES)))
    assert len(rows) == LINES
    thin, light = [], []
    for n, r in enumerate(rows):
        hidden = (rowy[r] > nearest[r - 1] - .4) | (over[r] > 0)
        y = rowy[r]
        runs, run = [], []
        for x in range(0, W, step):
            if hidden[x] or y[x] > H:
                if len(run) > 3:
                    runs.append(run)
                run = []
            else:
                run.append((x, y[x]))
        if len(run) > 3:
            runs.append(run)
        fade = .95 - .55 * n / LINES
        for run in runs:
            pts = f"M{run[0][0]} {run[0][1]:.0f}l" + " ".join(
                f"{b[0] - a[0]} {round(b[1]) - round(a[1])}" for a, b in zip(run, run[1:]))
            thin.append(f'<path opacity="{fade:.2f}" d="{pts}"/>')
        big = max(runs, key=len, default=[])
        if len(big) > 60:
            mid = (big[0][0] + big[-1][0]) / 2
            # Always towards the laptop in the middle.
            path = big if mid < W / 2 else big[::-1]
            pts = f"M{path[0][0]} {path[0][1]:.0f}l" + " ".join(
                f"{b[0] - a[0]} {round(b[1]) - round(a[1])}" for a, b in zip(path, path[1:]))
            light.append(f'<path pathLength="100" style="animation-delay:-{(n * 2.37) % 7:.1f}s;animation-duration:{5 + n * 1.3 % 4:.1f}s" d="{pts}"/>')
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" fill="none" stroke-linejoin="round" stroke-linecap="round">
<style>.l path{{stroke-dasharray:5 105;stroke-dashoffset:5;animation:run 7s linear infinite}}@keyframes run{{to{{stroke-dashoffset:-105}}}}@media(prefers-reduced-motion:reduce){{.l{{display:none}}}}</style>
<g stroke="#3f7fd0" stroke-width="1.7">{"".join(thin)}</g>
<g class="l" stroke="#7cc0ff" stroke-width="2.6">{"".join(light)}</g>
</svg>'''
    open(f"{OUT}/{name}.svg", "w", newline="\n").write(svg)


def peaks(name):
    """Outlines where a peak stands in front of something further away, a
    thinner line where light meets shadow, and upright hatching in the shade."""
    d = np.where(solid, depth[:, 0][which], 40)
    rock = solid & (np.where(solid, over[pick], -1) > .012)
    jump = np.zeros((H, W))
    for axis in (0, 1):
        gap = np.abs(np.diff(np.log(d), axis=axis)) > .055
        near = np.take(rock, range(1, rock.shape[axis]), axis) | np.take(rock, range(rock.shape[axis] - 1), axis)
        pad = [(0, 1), (0, 0)] if axis == 0 else [(0, 0), (0, 1)]
        jump = np.maximum(jump, np.pad(gap & near, pad))
    l = np.array((-.75, .42, -.35)) / np.linalg.norm((-.75, .42, -.35))
    face = ((-dx * l[0] + l[1] - dz * l[2]) / long)[pick]
    soft = np.asarray(Image.fromarray(np.clip(face * 127 + 128, 0, 255).astype("uint8")).filter(ImageFilter.GaussianBlur(3)))
    shade = rock & (soft < 156)
    edge = (shade ^ np.roll(shade, 1, 0)) | (shade ^ np.roll(shade, 1, 1))
    hatch = shade & (np.arange(W) % 9 < 2)[None, :]
    ink = np.maximum.reduce([jump * 1.0, (edge & rock) * .5, hatch * .3])
    ink = np.asarray(Image.fromarray((ink * 255).astype("uint8")).filter(ImageFilter.GaussianBlur(.75))).astype(float)
    fade = np.clip(1.25 - d / 16, .45, 1)
    a = np.clip(ink * 1.55 * fade, 0, 255).astype("uint8")
    flat = np.zeros((H, W, 4), "uint8")
    flat[..., :3] = rgb("#4a8fe6")
    flat[..., 3] = a
    Image.fromarray(flat).save(f"{OUT}/{name}.webp", quality=70, alpha_quality=70, method=6)


draw("range-lines")
peaks("range-peaks")
paint("dawn", [(0, "#16346b"), (.2, "#3f6cab"), (.36, "#9a9fc2"), (.49, "#ffc8a0"), (1, "#ffd9b8")], .6,
      "#dd7d55", "#22375f", ("#5f7fb8", "#ffcaa2"), "#dda99f", ("#4f6798", "#f6b797"), (-.75, .42, -.35), "#ffb583", .36)
paint("day", [(0, "#1759ac"), (.25, "#4f97dd"), (.5, "#cfe6f8"), (1, "#e4f1fb")], .35,
      "#8b8f96", "#2b4260", ("#8fb2dc", "#ffffff"), "#b5d2ec", ("#8db4dd", "#fbfdff"), (-.6, .7, -.3), "#fff3dc", .62)
paint("night", [(0, "#05080f"), (.25, "#0a152b"), (.5, "#264672"), (1, "#2b4a75")], .3,
      "#243d66", "#070d1a", ("#1a2e52", "#86a6d6"), "#25426d", ("#12233f", "#3f659a"), (.6, .6, -.3), "#4b77ad", .6, 620)
