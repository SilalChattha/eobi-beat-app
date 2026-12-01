"""Rough size estimate -> priority A (very likely 50+ staff), B (probably 50+), C (small or unknown)."""
import re

LOCAL = r"lahore|karachi|islamabad|rawalpindi|faisalabad|punjab|sindh|pakistan|\bpb\b"


def band_low(band):
    m = re.match(r"([\d,]+)", band or "")
    return int(m.group(1).replace(",", "")) if m else 0


def band_high(band):
    m = re.match(r"[\d,]+-([\d,]+)", band or "")
    return int(m.group(1).replace(",", "")) if m else (10 ** 6 if band else 0)


def num(s):
    try:
        return int(str(s).replace(",", ""))
    except ValueError:
        return 0


def priority(place, sector):
    """Returns (priority, reason)."""
    reviews = place.get("reviews") or 0
    li = place.get("linkedin") or {}
    a, b = sector["reviews_a"], sector["reviews_b"]
    if li.get("confident") and li.get("size"):
        low, high, members = band_low(li["size"]), band_high(li["size"]), num(li.get("members"))
        local = bool(re.search(LOCAL, li.get("hq", ""), re.I))
        if high <= 10:
            return "C", f"LinkedIn {li['size']}"
        if high <= 50 and members < 30:
            return ("B" if reviews >= a else "C"), f"LinkedIn {li['size']}, {members} members"
        if local:
            if (low >= 51 and members >= 30) or members >= 80 or (low >= 201 and members >= 15):
                return "A", f"LinkedIn {li['size']}, {members} members"
            if low >= 51 or members >= 30:
                return "B", f"LinkedIn {li['size']}, {members} members"
        elif (low >= 51 and members >= 20) or low >= 201 or members >= 50:
            return "B", f"LinkedIn {li['size']} worldwide (HQ {li.get('hq') or 'abroad'})"
    if reviews >= a:
        return "A", f"{reviews} Google reviews"
    if reviews >= b:
        return "B", f"{reviews} Google reviews"
    return "C", f"{reviews} Google reviews" if reviews else "no size signal"
