"""Synthetic strings that look like real scoreboard cells."""

from __future__ import annotations

import random
import unicodedata

from charsets import NAME_CHARS, NUMERIC_CHARS

STATUSES = ["NC", "DNF", "DNS", "DSQ", "RET", "OUT", "DQ"]

# Realistic lobby pseudos (some borrowed from the sample screens, mixed with
# common racing-game styles). Kept intentionally diverse: accents, digits,
# separators, tags, symbols.
CURATED_NAMES = [
    "Fadlur",
    "Magnussen Cube",
    "lothevy",
    "Duży Dym",
    "creusator",
    "Wang YENN",
    "tiktok ema2over",
    "Péterminátor",
    "Bunny ▲",
    "Chriss",
    "AdrianShadow",
    "Kryy21",
    "Papa Dime ♥",
    "Lothevy",
    "Zed_",
    "xX_Speedy_Xx",
    "Marco_Rossi46",
    "LeBaronRouge",
    "R4pid-Fox",
    "KuroNeko",
    "Veloce95",
    "Mx_Viper",
    "Slick Rick",
    "The Stig",
    "Jorge L.",
    "Àlex",
    "Błażej",
    "Šimon",
    "Øyvind",
    "François",
    "Giulia",
    "Sébastien",
    "Téo",
    "Räikkö",
    "Dmitri",
    "Andrés",
    "Tiago",
    "Kyrylo",
    "Máté",
    "Łukasz",
    "Zoltán",
    "Gábor",
    "Iñaki",
    "João",
    "Nuno",
    "Baptiste",
    "Cédric",
    "Félix",
    "Hélène",
    "Jérôme",
    "Noémie",
    "Océane",
    "Renée",
    "Søren",
    "Åsa",
    "Bjørn",
    "Jürgen",
    "Müller",
    "Weiß",
    "Szymon",
    "Krzysztof",
    "Wójcik",
    "Tomáš",
    "Jiří",
    "Elif",
    "Çağlar",
    "Ayşe",
    "Dvořák",
    "Aitor",
    "Iker",
    "Unai",
    "Nico",
    "Luca",
    "Matteo",
    "Alessio",
    "Domenico",
    "Piero",
    "Sofia",
    "Ana",
    "Marta",
    "Pablo",
    "Javier",
    "Miguel",
    "Sergio",
    "Alvaro",
    "Iván",
    "Brais",
    "Oli",
    "Sam",
    "Max",
    "Ben",
    "Tom",
    "Leo",
    "Kai",
    "Noah",
    "Mia",
    "Zoe",
    "Eli",
    "Ash",
    "Rex",
    "Ace",
    "Nox",
    "Jinx",
    "Mako",
    "Rin",
    "Yuki",
    "Hiro",
    "Sora",
    "Kenji",
    "Takeshi",
    "Rider_01",
    "Pole Position",
    "Ghost",
    "Blaze",
    "Storm",
    "Frost",
    "Venom",
    "Nitro",
    "Turbo",
    "Drift King",
    "Late Braker",
    "Apex Hunter",
    "Slipstream",
    "Trail Brake",
    "Full Throttle",
    "RaceCraft",
    "Quick Nick",
    "Fast Fred",
    "El Diablo",
    "Mr. Clean",
    "The Doctor",
    "Il Capitano",
    "Le Patron",
    "El Matador",
]

_SYLLABLES = [
    "fa", "dro", "mi", "ka", "zo", "ren", "to", "vi", "lu", "sha", "ne", "ro",
    "dan", "el", "mar", "ko", "ti", "sa", "va", "lo", "bra", "ste", "cal", "tur",
    "bri", "ga", "no", "pex", "rik", "son", "ten", "vy", "max", "jay", "kay",
    "ace", "fox", "neo", "sky", "fly", "red", "jet", "pro", "one", "two", "xx",
]

_TAGS = [
    "o", "x", "X", "xX", "_", "-", ".", "21", "07", "46", "93", "44", "1", "99",
    "88", "23", "10", "64", "77", "00", "FR", "IT", "ES", "PT", "BR", "DE",
    "PL", "TR", "AR", "NL", "BE", "CH", "UK", "US", "JP", "MX",
]

_PUNCT_WEIGHTS = [("-", 3), ("_", 3), (".", 1), (" ", 4), ("'", 1), ("!", 0.5), ("@", 0.5), ("#", 0.5)]


def _weighted_choice(rng: random.Random, pairs):
    total = sum(w for _, w in pairs)
    r = rng.random() * total
    acc = 0.0
    for value, weight in pairs:
        acc += weight
        if r <= acc:
            return value
    return pairs[-1][0]


def _random_word(rng: random.Random, min_syl: int = 1, max_syl: int = 4) -> str:
    n = rng.randint(min_syl, max_syl)
    word = "".join(rng.choice(_SYLLABLES) for _ in range(n))
    style = rng.random()
    if style < 0.2:
        word = word.capitalize()
    elif style < 0.35:
        word = word.upper()
    elif style < 0.45:
        word = word[:1].upper() + word[1:]
    return word


def _maybe_accent(rng: random.Random, word: str) -> str:
    if rng.random() > 0.18:
        return word
    table = {"a": "áàäâãå", "e": "éèëê", "i": "íìïî", "o": "óòöôõø", "u": "úùüû", "c": "çćč", "n": "ñń", "s": "śš", "z": "źż", "l": "ł", "y": "ýÿ"}
    positions = [i for i, ch in enumerate(word.lower()) if ch in table]
    if not positions:
        return word
    idx = rng.choice(positions)
    base = word[idx].lower()
    repl = rng.choice(table[base])
    if word[idx].isupper():
        repl = repl.upper()
    return word[:idx] + repl + word[idx + 1 :]


def random_driver_name(rng: random.Random) -> str:
    if rng.random() < 0.22:
        name = rng.choice(CURATED_NAMES)
        if rng.random() < 0.25:
            name = name + rng.choice(["", " ", "_", "7", "21", "x"])
        return name
    style = rng.random()
    if style < 0.25:
        # two words, e.g. "Marco_Rossi46" / "Papa Dime"
        sep = _weighted_choice(rng, _PUNCT_WEIGHTS)
        name = _random_word(rng, 1, 3) + sep + _random_word(rng, 1, 3)
    elif style < 0.55:
        name = _random_word(rng, 2, 4) + rng.choice(["", "", "_", "-", "."]) + str(rng.randint(1, 99))
    elif style < 0.72:
        tag = rng.choice(_TAGS)
        core = _random_word(rng, 1, 3)
        layout = rng.random()
        if layout < 0.4:
            name = tag[: rng.randint(1, 2)] + core.capitalize() + tag
        elif layout < 0.7:
            name = core + tag
        else:
            name = tag + "_" + core
    elif style < 0.85:
        name = _random_word(rng, 2, 5)
    else:
        name = rng.choice(CURATED_NAMES)
    name = _maybe_accent(rng, name)
    if rng.random() < 0.04:
        name += " ▲"
    elif rng.random() < 0.04:
        name += " ♥"
    name = name.strip()
    # Clamp to the training max width (roughly 22 chars).
    return name[:22]


_time_counter = 0


def random_time(rng: random.Random, min_minutes: int = 0, max_minutes: int = 35) -> str:
    minutes = rng.randint(min_minutes, max_minutes)
    seconds = rng.randint(0, 59)
    millis = rng.randint(0, 999)
    return f"{minutes:02d}:{seconds:02d}.{millis:03d}"


def random_lap_time(rng: random.Random) -> str:
    # Typical MotoGP lap: 1:30 - 2:10
    minutes = rng.choice([1, 1, 1, 2, 2])
    seconds = rng.randint(25, 59) if minutes == 1 else rng.randint(0, 15)
    millis = rng.randint(0, 999)
    return f"{minutes:02d}:{seconds:02d}.{millis:03d}"


def random_gap(rng: random.Random) -> str:
    kind = rng.random()
    if kind < 0.45:
        return f"+{rng.randint(0, 9)}.{rng.randint(0, 999):03d}"
    if kind < 0.8:
        return f"+{rng.randint(10, 59)}.{rng.randint(0, 999):03d}"
    return f"+{rng.randint(1, 2)}:{rng.randint(0, 59):02d}.{rng.randint(0, 999):03d}"


def random_numeric_text(rng: random.Random) -> str:
    r = rng.random()
    if r < 0.24:
        return random_lap_time(rng)
    if r < 0.36:
        return random_time(rng, 8, 45)
    if r < 0.43:
        return f"{rng.randint(1, 2)}:{rng.randint(10, 59):02d}:{rng.randint(0, 59):02d}.{rng.randint(0, 999):03d}"
    if r < 0.68:
        return random_gap(rng)
    if r < 0.79:
        return rng.choice(STATUSES)
    if r < 0.87:
        return rng.choice(["--:--.---", "--.--.---", "-:--.---"])
    if r < 0.93:
        return f"+{rng.randint(1, 3)}LAP"
    if r < 0.97:
        return str(rng.randint(1, 12))
    return str(rng.randint(1, 99))


def charset_coverage_text(chars: str) -> str:
    """A string containing every char (used to guarantee rare glyph coverage)."""
    return "".join(c for c in chars if c != " ")


__all__ = [
    "CURATED_NAMES",
    "STATUSES",
    "NUMERIC_CHARS",
    "NAME_CHARS",
    "random_driver_name",
    "random_lap_time",
    "random_gap",
    "random_numeric_text",
    "random_time",
    "charset_coverage_text",
]
