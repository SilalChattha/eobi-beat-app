"""Location helpers: read a pin from text, measure distances, split a circle into map tiles."""
import math
import re
from urllib.parse import unquote

EARTH_M = 6371000.0


def parse_location(text):
    """Return (lat, lng) from any of:
        31.5167, 74.3511                      plain coordinates
        31°30'60.0"N 74°21'04.0"E             degrees / minutes / seconds (as Google shows a dropped pin)
        https://www.google.com/maps/...@31.5167,74.3511,16z
        https://www.google.com/maps/place/.../data=...!3d31.5126!4d74.3424
        https://maps.google.com/?q=31.5167,74.3511   (also ll= / query= / destination=)
    Raises ValueError if nothing usable is found.
    """
    s = unquote((text or "").strip())
    if not s:
        raise ValueError("No location given")
    # most precise first: a place's own pin, then a dropped pin (DMS), then query params, then the view centre
    m = re.search(r"!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)", s)
    if m:
        return _check(float(m.group(1)), float(m.group(2)))
    dms = re.findall(r"(\d+)°\s*(\d+)['′]\s*([\d.]+)[\"″]?\s*([NSEW])", s, re.I)
    if len(dms) == 2:
        vals = []
        for d, mi, se, h in dms:
            v = int(d) + int(mi) / 60 + float(se) / 3600
            vals.append(-v if h.upper() in "SW" else v)
        if dms[0][3].upper() in "EW":
            vals.reverse()
        return _check(*vals)
    for p in (r"[?&](?:q|ll|query|destination|center)=(-?\d+\.\d+),\s*(-?\d+\.\d+)",
              r"@(-?\d+\.\d+),(-?\d+\.\d+)",
              r"^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$"):
        m = re.search(p, s)
        if m:
            return _check(float(m.group(1)), float(m.group(2)))
    raise ValueError(f"Could not read a location from: {text[:80]}")


def _check(lat, lng):
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        raise ValueError(f"Coordinates out of range: {lat}, {lng}")
    return round(lat, 7), round(lng, 7)


def distance_m(a, b):
    lat1, lng1 = map(math.radians, a)
    lat2, lng2 = map(math.radians, b)
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    return 2 * EARTH_M * math.asin(math.sqrt(h))


def offset(point, north_m, east_m):
    lat, lng = point
    dlat = north_m / EARTH_M
    dlng = east_m / (EARTH_M * math.cos(math.radians(lat)))
    return lat + math.degrees(dlat), lng + math.degrees(dlng)


def zoom_for_radius(lat, radius_m, map_px=900):
    """Google Maps zoom at which a map_px-wide view shows about 2 x radius."""
    m_per_px_z0 = 156543.03392 * math.cos(math.radians(lat))
    z = math.log2(m_per_px_z0 * map_px / (2 * max(radius_m, 50)))
    return max(12, min(19, int(round(z))))


def quadrants(center, radius_m):
    """Four sub-circles that together cover the circle (center, radius_m)."""
    r2 = radius_m / 2
    d = radius_m / 2
    return [(offset(center, dn, de), r2 * 1.45) for dn, de in ((d, -d), (d, d), (-d, -d), (-d, d))]


def grid(center, radius_m, tile_r):
    """Centres of tiles (each a circle of tile_r) that together cover the circle (center, radius_m).

    Tiles sit on a square grid whose squares fit inside the tile circles, so there are no gaps.
    """
    if tile_r >= radius_m:
        return [center]
    step = tile_r * math.sqrt(2)
    n = int(math.ceil(radius_m / step))
    out = []
    for i in range(-n, n + 1):
        for j in range(-n, n + 1):
            c = offset(center, i * step, j * step)
            if distance_m(center, c) <= radius_m + step / math.sqrt(2):
                out.append(c)
    return out


def place_coords(url):
    m = re.search(r"!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)", url or "")
    return (float(m.group(1)), float(m.group(2))) if m else None


def place_id(url):
    """Stable id of a Google Maps place: the ChIJ... place id, or the 0x...:0x... feature id."""
    m = re.search(r"!19s(ChIJ[\w-]+)", url or "") or re.search(r"!1s(0x[0-9a-f]+:0x[0-9a-f]+)", url or "")
    return m.group(1) if m else None
