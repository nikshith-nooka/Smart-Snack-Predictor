"""Search: what a typed query means, and how well each snack matches it. Written rules only, no model.

- Words match the start of a word in a snack's name, brand or ingredients ("almond" finds "almonds").
- Every word must match somewhere. A name match counts more than a brand match, and both more than an
  ingredient match (see FIELD).
- Synonyms: crisps = chips, biscuits = cookies, sweets = candy, and a few spellings (SYNONYMS).
- Typos: a word that matches nothing is swapped for the closest word that does exist in the data, if one is
  close enough (difflib ratio >= CLOSE), and the answer says so ("Showing results for chocolate"). A rare word
  that a few product names misspell ("choclate") also gets the common word's matches (RARE, COMMON).
- "without X", "free from X", and "no X" or "X-free" for allergens (FREE_WORDS) are not search words: X goes to the avoid list, which is checked exactly
  like an allergy (name, ingredients, category tags and declared allergens). A misspelt "without" ("witout", "withuot")
  counts too, so "choclate witout sugar" is a spelling fix plus an avoid word, and the answer names both.
"""
import difflib
import re
from collections import Counter
from dataclasses import dataclass, field
from functools import lru_cache

import numpy as np
import pandas as pd
from sklearn.feature_extraction.text import CountVectorizer

# One weight per place a word can match. A typo-corrected word counts 0.9 of this, a synonym 0.95.
FIELD = {"name_word": 1.0, "name_start": 0.85, "brand": 0.75, "ingredients": 0.35}
CORRECTED, SYNONYM = 0.9, 0.95
CLOSE = 0.8  # difflib similarity a typo fix needs (one wrong, missing or swapped letter in a 6-10 letter word)
RARE, COMMON = 50, 20  # a word in fewer than RARE products also gets a fix that is in COMMON times as many
# Words a person types that say nothing about which snack they mean.
STOPWORDS = {"a", "an", "and", "the", "of", "for", "with", "in", "some", "snack", "snacks", "any", "me", "i", "want"}
_SYN = [("crisps", "chips"), ("biscuit", "cookie"), ("biscuits", "cookies"), ("sweets", "candy"), ("sweets", "candies"),
        ("yogurt", "yoghurt"), ("flavour", "flavor"), ("flavoured", "flavored"), ("savoury", "savory"), ("porridge", "oatmeal"),
        ("aubergine", "eggplant"), ("courgette", "zucchini"), ("coriander", "cilantro"), ("lolly", "lollipop"),
        ("lollies", "lollipops"), ("doughnut", "donut"), ("doughnuts", "donuts"), ("liquorice", "licorice")]
SYNONYMS: dict[str, list[str]] = {}
for _a, _b in _SYN:
    SYNONYMS.setdefault(_a, []).append(_b)
    SYNONYMS.setdefault(_b, []).append(_a)
# "X-free" only for allergens and common avoid words: "sugar-free" or "fat-free" are label claims, not ingredients to drop.
# "Gluten-free" is a pack label, so it becomes the Gluten-Free diet filter (an avoid word "gluten" would drop every
# product named "gluten free").
FREE_WORDS = r"(?:nut|peanut|tree nut|dairy|milk|lactose|wheat|egg|soy|soya|sesame|fish|shellfish|palm oil|coconut)"
GLUTEN_FREE = re.compile(r"\bgluten[- ]?free\b|\bno gluten\b|\bwithout gluten\b")
WITHOUT = re.compile(r"\b(?:without|free from|minus)\s+(.+?)(?=\s*(?:\bwithout\b|\bfree from\b|$))")
# "no" only before an allergen word: "no-bake bites" is a recipe, not "leave out bake bites".
FREE = re.compile(rf"\b({FREE_WORDS})s?[- ]free\b|\bno\s+({FREE_WORDS})s?\b")


@dataclass
class Query:
    raw: str
    terms: list[str]
    without: list[str] = field(default_factory=list)
    diets: list[str] = field(default_factory=list)
    corrected: dict[str, str] = field(default_factory=dict)  # misspelt "without" -> "without"


def fix_without(text: str) -> tuple[str, dict[str, str]]:
    """Words a letter or two away from "without" (difflib ratio >= CLOSE), spelt right, so WITHOUT sees them."""
    fixed = {}
    for w in set(re.findall(r"\b[a-z]{5,8}\b", text)):
        if w != "without" and difflib.SequenceMatcher(None, w, "without").ratio() >= CLOSE:
            fixed[w] = "without"
            text = re.sub(rf"\b{w}\b", "without", text)
    return text, fixed


def parse(q: str) -> Query:
    """Split a query into search words and things to leave out: "crisps without palm oil or milk" ->
    terms ["crisps"], without ["palm oil", "milk"]. "nut-free cookies" -> terms ["cookies"], without ["nut"].
    "gluten free crackers" -> terms ["crackers"], diets ["Gluten-Free"]."""
    text, corrected = fix_without(q.lower().strip())
    diets = ["Gluten-Free"] if GLUTEN_FREE.search(text) else []
    text = GLUTEN_FREE.sub(" ", text)
    without = []
    for m in FREE.finditer(text):
        without.append(m.group(1) or m.group(2))
    text = FREE.sub(" ", text)
    for m in WITHOUT.finditer(text):
        without += [w.strip() for w in re.split(r",|\band\b|\bor\b|&|/", m.group(1)) if w.strip()]
    text = WITHOUT.sub(" ", text)
    terms = [t for t in re.findall(r"[a-z0-9]+", text) if t not in STOPWORDS]
    # An avoid word is bounded like an allergy (40 characters), and a query names at most 5 of them.
    without = [w[:40] for w in dict.fromkeys(re.sub(r"[^a-z0-9 '-]", "", w).strip() for w in without) if w][:5]
    return Query(q, list(dict.fromkeys(terms)), without, diets, corrected)


class TextIndex:
    """Which rows contain a substring, answered from a word index instead of scanning every row's text.

    Each row's text is split into maximal runs of word characters. A substring made only of word characters
    occurs in a text exactly when it occurs inside one of its words, so those answers come straight from the
    index. A substring with spaces or punctuation ("palm oil", "ei-") first narrows to rows that have each of its
    pieces in the right place in a word, then checks those few rows' text. Answers equal str.contains(word)."""

    def __init__(self, texts: pd.Series):
        vec = CountVectorizer(token_pattern=r"\w+", lowercase=False, binary=True, dtype=np.uint8)
        try:
            self.X = vec.fit_transform(texts).tocsc()
            self.vocab = pd.Series(vec.get_feature_names_out())
        except ValueError:  # no words at all (an empty brand column)
            self.X, self.vocab = None, pd.Series([], dtype=str)
        self.texts = texts.to_numpy()

    @lru_cache(maxsize=2048)
    def _rows(self, piece: str, start: bool, end: bool) -> np.ndarray:
        """Rows with a word that equals piece (start and end), starts with it (start), ends with it (end) or contains it."""
        if self.X is None:
            return np.zeros(len(self.texts), dtype=bool)
        v = self.vocab
        hit = (v == piece) if start and end else v.str.startswith(piece) if start else v.str.endswith(piece) if end \
            else v.str.contains(piece, regex=False)
        return np.asarray(self.X[:, np.flatnonzero(hit.to_numpy())].sum(axis=1)).ravel() > 0

    def word(self, w: str) -> np.ndarray:
        """Rows with this exact word, or its plural."""
        return self._rows(w, True, True) | self._rows(w + "s", True, True) | self._rows(w + "es", True, True)

    def prefix(self, w: str) -> np.ndarray:
        """Rows with a word starting with w."""
        return self._rows(w, True, False)

    def contains(self, word: str) -> np.ndarray:
        pieces = list(re.finditer(r"\w+", word))
        if not pieces:  # punctuation only: nothing to look up
            return np.array([word in t for t in self.texts])
        rows = np.ones(len(self.texts), dtype=bool)
        for m in pieces:
            # A piece followed by more of the word must end its text word; one preceded by more must start it.
            rows &= self._rows(m.group(), m.start() > 0, m.end() < len(word))
        if len(pieces) == 1 and pieces[0].group() == word:
            return rows
        idx = np.flatnonzero(rows)
        rows[idx] = [word in t for t in self.texts[idx]]
        return rows


class Matcher:
    """Match scores (0-1, 0 = no match) for one set of rows: their names, brands and ingredient text."""

    def __init__(self, names: pd.Series, brands: pd.Series | None, ingredients: pd.Series):
        self.name = TextIndex(names.str.lower())
        self.brand = TextIndex(brands.str.lower()) if brands is not None else None
        self.ingredients = TextIndex(ingredients.str.lower())
        self.n = len(names)
        # Words a typo can be corrected to: anything in a name or brand, and ingredient words seen 3+ times.
        counts = Counter(w for t in self.name.texts for w in set(re.findall(r"[a-z]{3,}", t)))
        if self.brand is not None:
            counts.update(w for t in self.brand.texts for w in set(re.findall(r"[a-z]{3,}", t)))
        ing = Counter(w for t in self.ingredients.texts for w in set(re.findall(r"[a-z]{3,}", t)))
        counts.update({w: c for w, c in ing.items() if c >= 3})
        self.freq = counts
        self.by_len: dict[int, list[str]] = {}
        for w in counts:
            self.by_len.setdefault(len(w), []).append(w)

    def correct(self, term: str) -> str | None:
        """The closest word in the data to a word that matches nothing; ties go to the more common word."""
        if len(term) < 4 or not term.isalpha():
            return None
        cands = [w for n in range(len(term) - 2, len(term) + 3) for w in self.by_len.get(n, [])]
        close = [w for w in difflib.get_close_matches(term, cands, n=6, cutoff=CLOSE) if w != term]
        if not close:
            return None
        return max(close, key=lambda w: (round(difflib.SequenceMatcher(None, term, w).ratio(), 2), self.freq[w]))

    def term_score(self, term: str) -> np.ndarray:
        s = np.maximum(FIELD["name_word"] * self.name.word(term), FIELD["name_start"] * self.name.prefix(term))
        if self.brand is not None:
            s = np.maximum(s, FIELD["brand"] * self.brand.prefix(term))
        return np.maximum(s, FIELD["ingredients"] * self.ingredients.prefix(term))

    def match(self, terms: list[str]) -> tuple[np.ndarray, dict]:
        """Mean over the words of each word's best match (name, brand, ingredients, synonym or typo fix);
        0 for a row that misses any word. Also says which words were corrected and which synonyms were used."""
        notes = {"corrected": {}, "synonyms": {}}
        if not terms:
            return np.ones(self.n), notes
        total, ok = np.zeros(self.n), np.ones(self.n, dtype=bool)
        for t in terms:
            s = self.term_score(t)
            for syn in SYNONYMS.get(t, []):
                extra = SYNONYM * self.term_score(syn)
                if extra.any():
                    notes["synonyms"].setdefault(t, []).append(syn)
                s = np.maximum(s, extra)
            # A word that matches nothing is replaced by its fix; a rare spelling that a few products use ("choclate")
            # keeps its own matches and adds the much more common word's.
            missing, rare = not s.any(), self.freq.get(t, 0) < RARE
            if (missing or rare) and (fix := self.correct(t)) and (missing or self.freq[fix] >= COMMON * max(1, self.freq.get(t, 0))):
                s = np.maximum(s, CORRECTED * self.term_score(fix))
                for syn in SYNONYMS.get(fix, []):  # a typo and a synonym in one word: "biscits" -> biscuits -> cookies
                    extra = CORRECTED * SYNONYM * self.term_score(syn)
                    if extra.any():
                        notes["synonyms"].setdefault(fix, []).append(syn)
                    s = np.maximum(s, extra)
                notes["corrected"][t] = fix
            total += s
            ok &= s > 0
        return np.where(ok, total / len(terms), 0.0), notes


def relevance(match: np.ndarray, health_score: np.ndarray) -> np.ndarray:
    """"Best match" order: 75 % how well the words match, 25 % the health grade's score. A name match beats an
    ingredient-only match whatever the grades; among equal matches the better grade comes first."""
    return 0.75 * match + 0.25 * np.asarray(health_score, dtype=float) / 100
