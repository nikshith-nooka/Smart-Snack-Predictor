"""Personal taste: what someone saved, logged, looked at or marked "not for me", turned into small weights on
categories, brands and name words. The browser keeps these signals and sends them with a request; the server
keeps nothing. Taste only reorders snacks that already pass every rule (diet, allergies, avoid list, goals).
"""
import re
from collections import defaultdict
from dataclasses import dataclass

import numpy as np

# How much one signal counts. Logging the same snack twice counts twice: that is what "often" means.
KINDS = {"saved": 1.0, "logged": 0.8, "viewed": 0.25, "dismissed": -1.0}
VERBS = {"saved": "saved", "logged": "logged", "viewed": "looked at"}
# One signal's pull on each kind of feature a snack shares with it.
SCALE = {"word": 0.5, "brand": 0.6, "cat": 0.35}
# The most taste can add to (or take from) a 0-1 rank. One grade step is about 0.17 of rank (0.7 x 25 points),
# so a liked snack never jumps a whole grade ahead of a better-graded one.
WEIGHT = 0.1
# Below this bonus a snack is not called personalised.
REASON_MIN = 0.01
GENERIC = {"with", "and", "the", "flavor", "flavored", "flavour", "flavoured", "organic", "natural", "original",
           "classic", "mini", "minis", "snack", "snacks", "pack", "style", "free", "light", "family", "size",
           "made", "real", "premium", "fine", "extra", "little", "value", "brand", "from", "pure", "gluten",
           "recipe", "homemade", "easy", "quick", "bites", "bite", "whole", "pieces", "plain", "shelled", "raw", "halves", "large", "small", "bag", "pouch"}


def stem(w: str) -> str:
    return w[:-1] if w.endswith("s") and len(w) > 4 else w


def words(name: str, brand: str = "") -> set[str]:
    """Name words that say what a snack is ("almond", "salted"): 4+ letters, not generic, not the brand."""
    skip = set(re.findall(r"[a-z]+", brand.lower()))
    return {stem(w) for w in re.findall(r"[a-z]{4,}", name.lower()) if w not in GENERIC and w not in skip}


def brand_key(brand: str) -> str:
    """"Blue Diamond, Blue Diamond Growers" -> "blue diamond"."""
    return brand.split(",")[0].strip().lower()


@dataclass(frozen=True)
class Signal:
    kind: str
    id: str
    name: str
    brand: str = ""
    category: str = ""


def features(name: str, brand: str, category: str, *, own_brand_words: bool = False) -> list[tuple[str, str]]:
    ws = words(name, brand if own_brand_words else "")
    out = [("word", w) for w in sorted(ws)]
    if brand_key(brand):
        out.append(("brand", brand_key(brand)))
    if category:
        out.append(("cat", category))
    return out


class Taste:
    def __init__(self, signals: list[Signal]):
        self.signals = signals
        self.weights: dict[tuple[str, str], float] = defaultdict(float)
        self.sources: dict[tuple[str, str], list[Signal]] = defaultdict(list)  # positive signals only, newest first
        for s in signals:
            for f in features(s.name, s.brand, s.category, own_brand_words=True):
                self.weights[f] += KINDS[s.kind] * SCALE[f[0]]
                if KINDS[s.kind] > 0:
                    self.sources[f].append(s)
        self.dismissed = {s.id for s in signals if s.kind == "dismissed"}

    def __bool__(self) -> bool:
        return bool(self.signals)

    def contributions(self, name: str, brand: str, category: str) -> dict[tuple[str, str], float]:
        return {f: self.weights[f] for f in features(name, brand, category) if self.weights.get(f)}

    def raw(self, name: str, brand: str, category: str) -> float:
        return sum(self.contributions(name, brand, category).values())

    @staticmethod
    def bonus(raw):
        """Raw affinity -> rank bonus in (-WEIGHT, WEIGHT)."""
        return WEIGHT * np.tanh(raw)

    def reason(self, name: str, brand: str, category: str, labels: dict[str, str]) -> str | None:
        """One honest line naming the signal that lifted this snack most, or None if taste did not lift it."""
        c = self.contributions(name, brand, category)
        if not c or self.bonus(sum(c.values())) < REASON_MIN:
            return None
        f = max(c, key=c.get)
        src = self.sources.get(f)
        if c[f] <= 0 or not src:
            return None
        if f[0] == "cat" and len({s.id for s in src}) >= 2:
            return f"You often pick {labels.get(f[1], f[1]).lower()}"
        s = src[0]
        name = s.name if len(s.name) <= 42 else s.name[:40].rstrip() + "…"
        return f"Because you {VERBS[s.kind]} {name[:1].upper()}{name[1:]}"

    def summary(self, labels: dict[str, str]) -> dict:
        """What has been learned, strongest first, for the "Your taste" section."""
        def top(kind: str, positive: bool, n: int):
            fs = [(f, w) for f, w in self.weights.items() if f[0] == kind and (w > 0 if positive else w < 0)]
            fs.sort(key=lambda x: -abs(x[1]))
            out = []
            for f, w in fs[:n]:
                src = self.sources.get(f, []) if positive else [s for s in self.signals if s.kind == "dismissed"
                                                              and f in features(s.name, s.brand, s.category, own_brand_words=True)]
                label = labels.get(f[1], f[1]) if kind == "cat" else next((s.brand.split(",")[0].strip() for s in src if s.brand), f[1]) \
                    if kind == "brand" else f[1]
                out.append({"kind": kind, "key": f[1], "label": label, "weight": round(float(w), 2),
                            "from": list(dict.fromkeys(s.name for s in src))[:3]})
            return out
        return {"categories": top("cat", True, 5), "brands": top("brand", True, 5), "words": top("word", True, 8),
                "fewer": top("cat", False, 3) + top("brand", False, 3),
                "counts": {k: sum(s.kind == k for s in self.signals) for k in KINDS}}
