"""Shared constants and text/geo helpers for the KajCall ML service.

Every checkpoint in ``models/`` was trained on the same six canonical trade
labels (alphabetical LabelEncoder order). The frontend uses display names
(Electrician, Plumber, ...), so we translate at the API boundary only.
"""
from __future__ import annotations

import math
import re
from typing import Iterable

# Canonical label order == LabelEncoder order used by every checkpoint.
TRADES: list[str] = [
    "carpentry",
    "electrical",
    "general_labor",
    "masonry",
    "painting",
    "plumbing",
]
TRADE_CODE: dict[str, int] = {t: i for i, t in enumerate(TRADES)}

TRADE_DISPLAY: dict[str, str] = {
    "carpentry": "Carpenter",
    "electrical": "Electrician",
    "general_labor": "General Labor",
    "masonry": "Mason",
    "painting": "Painter",
    "plumbing": "Plumber",
}
# Mirrors frontend TRADE_ACCENTS so probability bars keep their colours.
TRADE_COLOR: dict[str, str] = {
    "carpentry": "#CA8A04",
    "electrical": "#D97706",
    "general_labor": "#EA580C",
    "masonry": "#059669",
    "painting": "#7C3AED",
    "plumbing": "#0284C7",
}

# Explicit trade-name mentions. If the predicted trade is NOT named
# explicitly, the prediction came from implicit cues ("spark", "leak", ...).
EXPLICIT_TRADE_TERMS: dict[str, list[str]] = {
    "carpentry": ["carpenter", "carpentry", "kathmistri", "kath mistri", "কাঠমিস্ত্রি", "কাঠ মিস্ত্রি", "ছুতার"],
    "electrical": ["electrician", "electric mistri", "ইলেকট্রিশিয়ান", "ইলেক্ট্রিশিয়ান", "বিদ্যুৎ মিস্ত্রি"],
    "general_labor": ["labor", "labour", "laborer", "helper", "kuli", "লেবার", "হেল্পার", "কুলি", "শ্রমিক"],
    "masonry": ["mason", "rajmistri", "raj mistri", "রাজমিস্ত্রি", "রাজ মিস্ত্রি"],
    "painting": ["painter", "rong mistri", "rongmistri", "পেইন্টার", "রং মিস্ত্রি"],
    "plumbing": ["plumber", "plumbing", "প্লাম্বার", "প্লাম্বিং"],
}

# Advance-fee / mobile-money scam cues used for the has_scam_keyword feature.
SCAM_KEYWORDS: list[str] = [
    "advance", "agrim", "অগ্রিম", "registration fee", "reg fee", "joining fee",
    "processing fee", "security money", "jamanat", "জামানত", "deposit",
    "bkash first", "bkash age", "আগে বিকাশ", "send money first", "pay first",
    "otp", "pin number", "pin code", "পিন", "lottery", "লটারি", "visa",
    "abroad", "bidesh", "বিদেশ", "commission first", "ফি দিতে হবে", "taka pathan",
]

BANGLISH_MARKERS = {
    "bhai", "vai", "apa", "lagbe", "lage", "kortese", "kortesi", "korte", "hoye", "hoise",
    "geche", "gese", "ache", "ase", "nai", "nei", "pathan", "pathao", "basa", "basay",
    "amar", "amader", "ekta", "dibo", "debo", "hobe", "joruri", "jorury", "taratari",
    "kaj", "mistri", "pani", "kharap", "noshto", "thik", "koren", "korben", "dorkar",
}

DHAKA_BOUNDS = {"lat_min": 23.60, "lat_max": 23.95, "lon_min": 90.25, "lon_max": 90.55}

_BN_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
_NUM_RE = re.compile(r"[0-9০-৯][0-9০-৯,\.]*")
_PUNCT_RE = re.compile(r"[^\w\s<>ঀ-৿]+", re.UNICODE)
_WS_RE = re.compile(r"\s+")
_BENGALI_RE = re.compile(r"[ঀ-৿]")
_LATIN_RE = re.compile(r"[A-Za-z]")


def normalize_trade(raw: str | None) -> str:
    """Accept canonical labels, frontend display names or loose strings."""
    val = (raw or "").strip().lower().replace(" ", "_")
    if val in TRADE_CODE:
        return val
    if "carp" in val or "kath" in val or "wood" in val:
        return "carpentry"
    if "electr" in val:
        return "electrical"
    if "plumb" in val:
        return "plumbing"
    if "paint" in val:
        return "painting"
    if "mason" in val or "rajmistri" in val:
        return "masonry"
    return "general_labor"


def clean_text(text: str) -> str:
    """Match the training-time normalisation seen in pool_df.clean_text:
    lower-case, numbers -> <num>, punctuation stripped, whitespace collapsed."""
    t = (text or "").lower()
    t = _NUM_RE.sub(" <num> ", t)
    t = t.replace("।", " ")
    t = _PUNCT_RE.sub(" ", t)
    return _WS_RE.sub(" ", t).strip()


def extract_wage_bdt(text: str) -> float | None:
    """Pull a plausible daily wage (BDT) out of free text, if any."""
    t = (text or "").translate(_BN_DIGITS)
    candidates: list[float] = []
    for m in re.finditer(r"(\d[\d,]*)", t):
        try:
            v = float(m.group(1).replace(",", ""))
        except ValueError:
            continue
        if 150 <= v <= 20000:
            candidates.append(v)
    return candidates[0] if candidates else None


def detect_language(text: str) -> str:
    """Return 'Bangla', 'Banglish' or 'English' from script + lexicon cues."""
    bn = len(_BENGALI_RE.findall(text or ""))
    la = len(_LATIN_RE.findall(text or ""))
    if bn > 0 and bn >= la:
        return "Bangla"
    words = {w.strip(".,!?").lower() for w in (text or "").split()}
    if words & BANGLISH_MARKERS or bn > 0:
        return "Banglish"
    return "English"


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def in_dhaka_bounds(lat: float | None, lon: float | None) -> int:
    if lat is None or lon is None:
        return 1
    b = DHAKA_BOUNDS
    return int(b["lat_min"] <= lat <= b["lat_max"] and b["lon_min"] <= lon <= b["lon_max"])


def commute_minutes(distance_km: float) -> float:
    # Training data: est_commute_min ≈ 4.29 × distance_km (≈14 km/h Dhaka traffic).
    return round(distance_km * 4.29, 1)


def wage_per_km(wage: float, distance_km: float) -> float:
    return round(wage / (distance_km + 0.5), 2)


def contains_any(text: str, terms: Iterable[str]) -> list[str]:
    low = (text or "").lower()
    return [t for t in terms if t in low]
