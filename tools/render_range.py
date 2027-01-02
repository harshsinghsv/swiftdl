"""Draws the landing page's mountain range, in matching forms:

- range-dawn/day/night.webp: the painted range, used as the wallpaper
- range-lines.webp: the same range as a line drawing

Both come from one height map and share one frame, so the page can lay the
painting exactly over the drawing.

    python tools/render_range.py site/assets        (a minute or two)
    python tools/render_range.py some/folder 1200   (a quick, small look)
"""
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from PIL import Image, ImageFilter

OUT = sys.argv[1]
W = int(sys.argv[2]) if len(sys.argv) > 2 else 3840
S = W / 2400  # everything below is measured on a 2400 x 1800 picture
H, ROWS = round(1800 * S), round(5400 * S)
HORIZON, CAMERA, FOCAL = 730 * S, 1.42, 1200 * S
NEAR, FAR = .72, 13


def noise(x, y, seed):
    """Gradient noise, about -1 to 1."""
    rng = np.random.default_rng(seed)
    perm = rng.permutation(512)
    angle = rng.random(512).astype(np.float32) * 2 * np.pi
    cos, sin = np.cos(angle), np.sin(angle)
    xi, yi = np.floor(x).astype(np.int32), np.floor(y).astype(np.int32)
    u, v = (x - xi).astype(np.float32), (y - yi).astype(np.float32)

    def corner(i, j):
        a = perm[(perm[(xi + i) % 512] + yi + j) % 512]
        return cos[a] * (u - i) + sin[a] * (v - j)

    su, sv = u ** 3 * (u * (u * 6 - 15) + 10), v ** 3 * (v * (v * 6 - 15) + 10)
    top = corner(0, 0) * (1 - su) + corner(1, 0) * su
    low = corner(0, 1) * (1 - su) + corner(1, 1) * su
    return (top * (1 - sv) + low * sv) * 1.5


def smooth(a, b, t):
    t = np.clip((t - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def height(x, z):
    """Sharp ridges where the land is high, softer ones where it is low."""
    wx, wz = x + .22 * noise(x * .9, z * .9, 5), z + .22 * noise(x * .9 + 9, z * .9, 6)
    total, weight, amp, freq = 0, 1, .5, .62
    for k in range(10):
        r = (1 - np.abs(noise(wx * freq + k * 7.3, wz * freq + k * 3.1, 20 + k))) ** 2
        # Detail too small to see from here would only flicker into spikes, so
        # it settles at its average instead.
        seen = smooth(2.5, 8, 1 / (freq * z * .0015 / S))
        r = .6 + (r - .6) * seen
        total = total + r * amp * weight
        weight = np.clip(r * 1.7, 0, 1)
        amp, freq = amp * .47, freq * 2.07

    def peak(px, pz, rx, rz, tall):
        return tall * np.exp(-((x - px) / rx) ** 2 - ((z - pz) / rz) ** 2)

    # Two massifs, left and right of the laptop, ranges behind them, and
    # foothills that fall away towards the viewer.
    lift = (.52 + peak(-2.35, 5.0, 1.05, 1.3, 1.85) + peak(2.75, 5.7, 1.15, 1.4, 1.75)
            + peak(-.5, 9.2, 2.8, 1.5, 1.15) + peak(-5.6, 7.4, 1.6, 1.8, 1.45) + peak(6.6, 8.2, 1.9, 1.8, 1.5)
            + peak(-1.3, 2.9, .8, .55, .32) + peak(1.35, 2.5, .7, .5, .28))
    return total * lift


def column(span):
    """What each pixel of some columns shows: how far away it is (40 is sky),
    where that is, how high, and the slopes there, for the light."""
    a, b = max(span[0] - 1, 0), min(span[1] + 1, W)
    depth = np.geomspace(NEAR, FAR, ROWS).astype(np.float32)[:, None]
    worldx = (((np.arange(a, b) + .5) / W - .5) * W / FOCAL).astype(np.float32)[None, :] * depth
    land = height(worldx, np.broadcast_to(depth, worldx.shape))
    dx = np.gradient(land, axis=1) / np.gradient(worldx, axis=1)
    dz = np.gradient(land, axis=0) / np.gradient(depth, axis=0)
    nearest = np.minimum.accumulate(HORIZON + (CAMERA - land) * FOCAL / depth, axis=0)
    out = np.empty((5, H, b - a), np.float32)
    for x in range(b - a):
        row = np.searchsorted(-nearest[:, x], -np.arange(H, dtype=np.float32))
        sky, row = row == ROWS, np.minimum(row, ROWS - 1)
        out[:, :, x] = np.where(sky, 40, depth[row, 0]), worldx[row, x], land[row, x], dx[row, x], dz[row, x]
    return out[:, :, span[0] - a:span[1] - a]


def rgb(h):
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], np.float32)


def ramp(t, stops):
    k = [s[0] for s in stops]
    c = np.array([rgb(s[1]) for s in stops])
    return np.stack([np.interp(t, k, c[:, i]) for i in range(3)], -1).astype(np.float32)


def mix(a, b, t):
    return a + (b - a) * t


def facing(sun):
    l = np.array(sun, np.float32)
    l /= np.linalg.norm(l)
    return (-dx * l[0] + l[1] - dz * l[2]) / long


def blur(a, r):
    return np.asarray(Image.fromarray(np.clip(a, 0, 255).astype("uint8")).filter(ImageFilter.GaussianBlur(r * S))).astype(np.float32)


def paint(name, sky, glow, rock, snow, haze, sun, low, stars=0, snowline=(.5, 1.0), steep=(.36, .62), sizes={"": 2560}):
    """rock and snow are (in shadow, in the sun). low and snowline: between
    which heights the sunlight and the snow begin. At dawn the sun only
    reaches the tops."""
    img = ramp(yy / (1500 * S), sky)
    tint, strength, gx = glow
    d = np.hypot((xx - gx * W) / W, (yy - HORIZON * .96) / (1000 * S))
    img = mix(img, rgb(tint), (np.exp(-(d / .42) ** 2) * strength)[..., None])
    if stars:
        r = np.random.default_rng(3)
        s = np.zeros((H, W))
        for _ in range(stars):
            y, x = int(r.random() ** 1.4 * 720 * S), r.integers(2, W - 2)
            s[y:y + 2, x:x + 2] = r.random() ** 3 * 210 + 30
        img += blur(s, .5)[..., None]
    light = (smooth(.1, .8, facing(sun)) * smooth(low[0], low[1], land))[..., None]
    white = (smooth(*snowline, land + .14 * noise(worldx * 5, depth * 5, 77)) * smooth(*steep, 1 / long))[..., None]
    col = mix(rgb(rock[0]), rgb(rock[1]), light)
    col = mix(col, mix(rgb(snow[0]), rgb(snow[1]), light), white)
    # A little sky light on slopes that face up, so the shade keeps its shape.
    col = col * (.72 + .5 * smooth(.3, 1, 1 / long))[..., None]
    col = mix(col, rgb(haze), .92 * (1 - np.exp(-(np.maximum(depth - 1.6, 0) / 7.5) ** 1.3))[..., None])
    img = np.where(solid[..., None], col, img)
    img += np.random.default_rng(1).normal(0, 1, (H, W, 1))
    full = Image.fromarray(np.clip(img, 0, 255).astype("uint8"))
    for end, wide in sizes.items():
        full.resize((min(W, wide), min(W, wide) * 3 // 4), Image.LANCZOS).save(f"{OUT}/range-{name}{end}.webp", quality=80, method=6)


def draw(name):
    """Thin lines where the land is cut at even steps of distance, so they
    follow its shape, and brighter ones where a slope stands in front of
    something further away."""
    jump = np.zeros((H, W), np.float32)
    for axis in (0, 1):
        gap = np.abs(np.diff(np.log(depth), axis=axis))
        jump = np.maximum(jump, np.pad(smooth(.03, .08, gap), [(0, 1), (0, 0)] if axis == 0 else [(0, 0), (0, 1)]))
    step = np.floor(np.log(depth) / .016)
    cut = solid & ((step != np.roll(step, -1, 0)) | (step != np.roll(step, -1, 1)))
    ink = blur(np.maximum(jump, cut * .5) * 255, .4)
    fade = np.clip(1.3 - depth / 20, .6, 1)
    out = np.zeros((H, W, 4), "uint8")
    out[..., :3] = rgb("#5a9cf0")
    out[..., 3] = np.clip(ink * 1.5 * fade, 0, 255)
    wide = min(W, 2880)
    small = np.asarray(Image.fromarray(out).resize((wide, wide * 3 // 4), Image.LANCZOS)).copy()
    # Eight strengths of one colour pack far smaller than a lossy picture.
    small[..., 3] = np.round(small[..., 3] / 36) * 36
    small[..., :3] = rgb("#5a9cf0")
    Image.fromarray(small).save(f"{OUT}/{name}.webp", lossless=True, method=6)


if __name__ == "__main__":
    cuts = np.linspace(0, W, 25).astype(int)
    with ProcessPoolExecutor(6) as pool:
        depth, worldx, land, dx, dz = np.concatenate(list(pool.map(column, zip(cuts, cuts[1:]))), axis=2)
    solid = depth < 39
    long = np.sqrt(dx ** 2 + dz ** 2 + 1)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    draw("range-lines")
    paint("dawn", [(0, "#16346b"), (.2, "#3f6cab"), (.36, "#9a9fc2"), (.49, "#ffc8a0"), (1, "#ffd9b8")], ("#ffb583", .6, .36),
          ("#1b2747", "#d9774e"), ("#5470a8", "#ffd2ae"), "#b692a4", (-.75, .42, -.35), (.42, .8), sizes={"": 3840, "-s": 1920})
    paint("day", [(0, "#1759ac"), (.25, "#4f97dd"), (.5, "#cfe6f8"), (1, "#e4f1fb")], ("#fff3dc", .35, .62),
          ("#4d6f9c", "#a3b0c0"), ("#9dbbe2", "#fdfeff"), "#bdd6ee", (-.6, .8, -.2), (-.2, .1), snowline=(-.1, .3), steep=(.2, .42))
    paint("night", [(0, "#05080f"), (.25, "#0a152b"), (.5, "#264672"), (1, "#2b4a75")], ("#4b77ad", .3, .6),
          ("#070d1a", "#22395f"), ("#1a2e52", "#86a6d6"), "#22406b", (.6, .6, -.3), (-.1, .5), 420)
