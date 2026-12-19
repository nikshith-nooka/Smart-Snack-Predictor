"""Ledger theme colour checks, shared by every app in the portfolio.

1. Contrast (WCAG 2.x AA, 4.5:1 for normal text): each accent must be readable as text on the page and on cards,
   and carry button text, in light and dark mode. Same for the error colour, also on its own soft fill.
2. Errors look different from every accent: CIEDE2000 colour difference of at least MIN_DELTA_E between the
   error red and the accent, in both modes (about 11+ reads as a different colour, not a shade of the same one).
   Errors also always carry an icon and words, never colour alone.

Run: python3 ledger_contrast.py   (prints the tables; exits 1 if any check fails)"""
import colorsys, math, sys

LIGHT = {"bg": "#F7F7F5", "surface": "#FFFFFF", "on_accent": "#FFFFFF", "danger": "#B42318", "danger_soft": "#FCE9E6"}
DARK = {"bg": "#111317", "surface": "#181B20", "on_accent": "#111317", "danger": "#FF8A7A", "danger_soft": "#401C18"}
MIN_DELTA_E = 12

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

def lab(h):
    r, g, b = (int(h[i:i+2], 16)/255 for i in (1,3,5))
    f = lambda c: c/12.92 if c <= 0.04045 else ((c+0.055)/1.055)**2.4
    r, g, b = f(r), f(g), f(b)
    x = (0.4124*r+0.3576*g+0.1805*b)/0.95047; y = 0.2126*r+0.7152*g+0.0722*b; z = (0.0193*r+0.1192*g+0.9505*b)/1.08883
    t = lambda v: v**(1/3) if v > 0.008856 else 7.787*v+16/116
    return 116*t(y)-16, 500*(t(x)-t(y)), 200*(t(y)-t(z))
def de2000(a, b):
    L1,a1,b1 = lab(a); L2,a2,b2 = lab(b)
    C1, C2 = math.hypot(a1,b1), math.hypot(a2,b2); Cb = (C1+C2)/2
    G = 0.5*(1-math.sqrt(Cb**7/(Cb**7+25**7)))
    a1p, a2p = a1*(1+G), a2*(1+G); C1p, C2p = math.hypot(a1p,b1), math.hypot(a2p,b2)
    h1 = math.degrees(math.atan2(b1,a1p)) % 360; h2 = math.degrees(math.atan2(b2,a2p)) % 360
    dL, dC = L2-L1, C2p-C1p
    dh = h2-h1; dh = dh-360 if dh > 180 else dh+360 if dh < -180 else dh
    dH = 2*math.sqrt(C1p*C2p)*math.sin(math.radians(dh/2))
    Lb, Cbp = (L1+L2)/2, (C1p+C2p)/2
    hb = (h1+h2)/2 if abs(h1-h2) <= 180 else (h1+h2+360)/2
    T = 1-0.17*math.cos(math.radians(hb-30))+0.24*math.cos(math.radians(2*hb))+0.32*math.cos(math.radians(3*hb+6))-0.2*math.cos(math.radians(4*hb-63))
    SL = 1+0.015*(Lb-50)**2/math.sqrt(20+(Lb-50)**2); SC = 1+0.045*Cbp; SH = 1+0.015*Cbp*T
    RT = -2*math.sqrt(Cbp**7/(Cbp**7+25**7))*math.sin(math.radians(60*math.exp(-((hb-275)/25)**2)))
    return math.sqrt((dL/SL)**2+(dC/SC)**2+(dH/SH)**2+RT*(dC/SC)*(dH/SH))


APPS = [  # app, domain, base hue
    ("Portfolio (nikshith.cv + app)", "Ledger's own accent", "#0F6E6A"),
    ("Smart Snack", "food, nutrition", "#2E7D32"),
    ("Fashion Fusion", "fashion (oxblood)", "#8E2C3E"),
    ("GeoSick", "environment, land (olive: brick red was too close to the error red)", "#6B6A12"),
    ("PetGuide", "pets, warmth", "#B4520E"),
    ("GeoTrace", "air, sky", "#1C64C8"),
    ("Marga-Netra", "roads, signals", "#9A5B00"),
    ("Plastivize", "recycling, ocean", "#0B7285"),
    ("MindBalance", "calm, mental health", "#6B4FB3"),
    ("GovReason", "government, evidence", "#3A4AA8"),
    ("GovMed", "clinical", "#A2306B"),
]


def accents():
    """(app, domain, light, dark) with each value nudged until it passes AA."""
    out = []
    for app, domain, base in APPS:
        light = fit(base, LIGHT, -0.01)
        dark = fit(shift(light, 0.22), DARK, 0.01)  # a lighter tint of the same hue for dark mode
        out.append((app, domain, light, dark))
    return out


def main():
    fail = False
    print("| App | Domain | Light accent | text on page / card | button text | Dark accent | text on page / card | button text | difference from error red (light / dark) |")
    print("|---|---|---|---|---|---|---|---|---|")
    for app, domain, light, dark in accents():
        cells = []
        for h, m in ((light, LIGHT), (dark, DARK)):
            a, b, c = ratio(h, m["bg"]), ratio(h, m["surface"]), ratio(h, m["on_accent"])
            fail |= min(a, b, c) < 4.5
            cells += [f"`{h}`", f"{a:.2f} / {b:.2f}", f"{c:.2f}"]
        dl, dd = de2000(light, LIGHT["danger"]), de2000(dark, DARK["danger"])
        fail |= min(dl, dd) < MIN_DELTA_E
        print(f"| {app} | {domain} | " + " | ".join(cells) + f" | {dl:.1f} / {dd:.1f} |")
    for name, m, ink, ink2 in (("light", LIGHT, "#16181D", "#4A4F59"), ("dark", DARK, "#ECEDEF", "#A9AEB8")):
        pairs = {"ink on page": ratio(ink, m["bg"]), "secondary on page": ratio(ink2, m["bg"]), "secondary on card": ratio(ink2, m["surface"]),
                 "error on page": ratio(m["danger"], m["bg"]), "error on card": ratio(m["danger"], m["surface"]), "error on its soft fill": ratio(m["danger"], m["danger_soft"])}
        fail |= min(pairs.values()) < 4.5
        print(f"\n{name}: " + ", ".join(f"{k} {v:.2f}" for k, v in pairs.items()))
    print(f"\nAA needs 4.5; errors need a difference of {MIN_DELTA_E}+ from every accent.", "FAIL" if fail else "All pass.")
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
