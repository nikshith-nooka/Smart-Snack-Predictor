"""Ledger accents: one per app, light and dark values, WCAG 2.x contrast checked (AA: 4.5:1 for normal text).
Each accent must be readable as text on the page background and on cards, and carry button text, in both modes.
Run: python3 accents.py   (prints the table; exits 1 if any check fails)"""
import colorsys, sys

LIGHT = {"bg": "#F7F7F5", "surface": "#FFFFFF", "on_accent": "#FFFFFF"}
DARK = {"bg": "#111317", "surface": "#181B20", "on_accent": "#111317"}

def lum(h):
    r, g, b = (int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))
    f = lambda c: c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)

def ratio(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)

def shift(h, dl):
    r, g, b = (int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))
    hh, l, s = colorsys.rgb_to_hls(r, g, b)
    r, g, b = colorsys.hls_to_rgb(hh, min(1, max(0, l + dl)), s)
    return "#%02X%02X%02X" % (round(r * 255), round(g * 255), round(b * 255))

def worst(h, mode):
    return min(ratio(h, mode["bg"]), ratio(h, mode["surface"]), ratio(h, mode["on_accent"]))

def fit(h, mode, step):
    """Nudge lightness until every check passes (darker for light mode, lighter for dark mode)."""
    for _ in range(100):
        if worst(h, mode) >= 4.5: return h
        h = shift(h, step)
    raise SystemExit(f"no AA value near {h}")

APPS = [  # app, domain, base hue
    ("Portfolio (nikshith.cv + app)", "Ledger's own accent", "#0F6E6A"),
    ("Smart Snack", "food, nutrition", "#2E7D32"),
    ("Fashion Fusion", "fashion (oxblood)", "#8E2C3E"),
    ("GeoSick", "environmental health", "#B23A2E"),
    ("PetGuide", "pets, warmth", "#B4520E"),
    ("GeoTrace", "air, sky", "#1C64C8"),
    ("Marga-Netra", "roads, signals", "#9A5B00"),
    ("Plastivize", "recycling, ocean", "#0B7285"),
    ("MindBalance", "calm, mental health", "#6B4FB3"),
    ("GovReason", "government, evidence", "#3A4AA8"),
    ("GovMed", "clinical", "#A2306B"),
]
fail = False
print("| App | Domain | Light accent | text on bg / card | button text | Dark accent | text on bg / card | button text |")
print("|---|---|---|---|---|---|---|---|")
for app, domain, base in APPS:
    l = fit(base, LIGHT, -0.01)
    # Dark mode: a lighter tint of the same hue, so the button text (near-black) and the text on dark both pass.
    d = fit(shift(l, 0.22), DARK, 0.01)
    rows = [(l, LIGHT), (d, DARK)]
    cells = []
    for h, m in rows:
        a, b, c = ratio(h, m["bg"]), ratio(h, m["surface"]), ratio(h, m["on_accent"])
        fail |= min(a, b, c) < 4.5
        cells += [f"`{h}`", f"{a:.2f} / {b:.2f}", f"{c:.2f}"]
    print(f"| {app} | {domain} | " + " | ".join(cells) + " |")
# The neutrals themselves
for name, m, ink, ink2 in [("light", LIGHT, "#16181D", "#4A4F59"), ("dark", DARK, "#ECEDEF", "#A9AEB8")]:
    print(f"\nneutrals {name}: ink on bg {ratio(ink, m['bg']):.2f}, secondary ink on bg {ratio(ink2, m['bg']):.2f}, on card {ratio(ink2, m['surface']):.2f}")
    fail |= min(ratio(ink2, m["bg"]), ratio(ink2, m["surface"])) < 4.5
sys.exit(1 if fail else 0)
