"""
Sectors the lead finder can search. Add a new sector by copying one entry.

queries       what is typed into Google Maps (each one is searched separately)
keep          Google Maps category must match this (regex, case-insensitive) ...
drop          ... and must not match this one
drop_names    business names to skip (e.g. government bodies, which EOBI does not cover)
generic       words too common to identify a business on their own, used when matching names in CBA
reviews_a/b   Google review counts that suggest priority A (very likely 50+ staff) / B (probably 50+);
              rough rules of thumb, tune them as experience grows
linkedin      look the company up on LinkedIn for a staff count (useful for offices, not for shops)
"""

GOVT = r"\b(govt|government|punjab police|wapda|tehsil|district headquarter|dhq|thq|municipal|cantonment board)\b"

SECTORS = {
    "it": {
        "label": "Software houses & IT companies",
        "queries": ["software house", "software company", "IT company"],
        "keep": r"software|\bIT\b|information technology|web design|website designer|app develop|computer support"
                r"|internet marketing|digital marketing|data (entry|processing|center)|game (company|developer)"
                r"|video game|e-commerce service|web hosting|cloud|cyber ?security|computer consultant|software training",
        "drop": r"computer (store|repair|accessories)|laptop|mobile|phone|electronics|printer|stationery|cctv"
                r"|spa|salon|shopping mall",
        "drop_names": GOVT,
        "generic": ["technologies", "technology", "tech", "solutions", "solution", "software", "softwares", "systems",
                    "system", "services", "service", "labs", "lab", "global", "international", "it", "digital",
                    "house", "studio", "studios", "networks", "network", "ventures", "venture", "apps", "web",
                    "marketing", "cloud", "ai", "io", "media", "innovations", "innovation", "agency", "consultancy",
                    "consultants", "consultant", "dynamics", "dynamic", "informatics", "infotech", "group"],
        "reviews_a": 100, "reviews_b": 30,
        "linkedin": True,
    },
    "bpo": {
        "label": "Call centres & BPO",
        "queries": ["call center", "BPO company", "telemarketing company"],
        "keep": r"call cent|bpo|telemarket|business process|answering service|medical billing|customer service"
                r"|outsourc|telecommunications service|information services|business to business|dispatch",
        "drop": r"spa|salon|mobile phone|phone repair|service center|internet service provider|courier",
        "drop_names": GOVT + r"|ufone|jazz|zong|telenor|ptcl|service centre",
        "generic": ["bpo", "call", "center", "centre", "communications", "communication", "contact", "solutions",
                    "solution", "services", "service", "global", "international", "outsourcing", "connect", "tech",
                    "technologies", "technology", "telecom", "teleservices", "marketing", "group", "support",
                    "dispatch", "dispatchers", "billing"],
        "reviews_a": 60, "reviews_b": 20,
        "linkedin": True,
    },
    "health": {
        "label": "Private hospitals & clinics",
        "queries": ["private hospital", "hospital", "medical center", "diagnostic center", "clinic"],
        "keep": r"hospital|medical cent|clinic|diagnostic|laborator|maternity|dental|eye care|surgical|dialysis"
                r"|physiotherap|rehabilitation|health|medical",
        "drop": r"pharmacy|chemist|veterinar|medical supply|equipment|beauty|spa|salon|ambulance|doctor$",
        "drop_names": GOVT + r"|services hospital|mayo hospital|jinnah hospital|general hospital lahore"
                      r"|ganga ram|children'?s hospital lahore|cmh|combined military",
        "generic": ["hospital", "medical", "complex", "centre", "center", "trust", "teaching", "welfare", "memorial",
                    "international", "foundation", "general", "health", "care", "healthcare", "clinic", "clinics",
                    "diagnostic", "diagnostics", "lab", "labs", "laboratory", "laboratories", "surgical", "maternity",
                    "home", "institute", "specialist", "specialists", "polyclinic"],
        "reviews_a": 300, "reviews_b": 100,
        "linkedin": False,
    },
    "education": {
        "label": "Private schools, colleges & academies",
        "queries": ["private school", "school", "college", "academy"],
        "keep": r"school|college|academy|university|institute|education|tuition|montessori|preschool|campus"
                r"|training|coaching",
        "drop": r"driving school|dance|music school|swimming|martial|beauty|uniform|book ?store|stationery",
        "drop_names": GOVT + r"|\bghs\b|\bgghs\b|\bgcu\b|govt\.",
        "generic": ["school", "schools", "system", "college", "colleges", "academy", "campus", "branch", "institute",
                    "education", "educational", "grammar", "public", "high", "secondary", "elementary", "montessori",
                    "junior", "senior", "girls", "boys", "model", "international", "the", "learning", "centre",
                    "center", "university", "group", "network"],
        "reviews_a": 150, "reviews_b": 50,
        "linkedin": False,
    },
    "hospitality": {
        "label": "Restaurants, hotels & cafés",
        "queries": ["restaurant", "hotel", "cafe", "bakery"],
        "keep": r"restaurant|hotel|cafe|café|coffee|bakery|banquet|catering|food court|guest house|steak|grill"
                r"|pizza|burger|bbq|barbecue|buffet|fast food|tea house|dessert|sweet",
        "drop": r"food delivery|grocery|supermarket|meat shop|butcher|fruit|vegetable",
        "drop_names": GOVT,
        "generic": ["restaurant", "restaurants", "cafe", "café", "hotel", "hotels", "foods", "food", "bakers",
                    "bakery", "sweets", "grill", "kitchen", "house", "bbq", "pizza", "burger", "burgers", "the",
                    "lounge", "point", "corner", "inn", "suites", "banquet", "hall", "catering", "co", "and"],
        "reviews_a": 2000, "reviews_b": 700,
        "linkedin": False,
    },
}

# Words that never identify a business, in any sector
COMMON = {"pvt", "private", "ltd", "limited", "smc", "inc", "llc", "llp", "co", "the", "and", "of", "pk",
          "pakistan", "lahore", "corp", "company", "plc", "m", "s", "td", "&"}


def get(key):
    if key not in SECTORS:
        raise KeyError(f"Unknown sector '{key}'. Choose from: {', '.join(SECTORS)}")
    return SECTORS[key]
