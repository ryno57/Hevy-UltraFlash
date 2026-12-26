"""Character sets shared by training and inference.

The exported model manifest embeds these exact strings, so the TypeScript
decoder never has to guess the alphabet.
"""

NUMERIC_CHARS = "0123456789:+-.ABCDEFGHIJKLMNOPQRSTUVWXYZ"

# Latin names as seen in racing lobbies: ASCII, common accents, a few symbols.
_NAME_PARTS = [
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    "abcdefghijklmnopqrstuvwxyz",
    "0123456789",
    " ",
    "-_.'!?@#&+()/",
    "ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞß",
    "àáâãäåæçèéêëìíîïðñòóôõöøùúûüýþÿ",
    "ĀāĂăĄąĆćČčĎďĐđĒēĖėĘęĚěĞğĪīĮįİıŁłŃńŇňŌōŐőŒœŘřŚśŞşŠšŢţŤťŪūŮůŰűŲųŹźŻżŽž",
    "♥▲",
]


def _unique(chars: str) -> str:
    seen: set[str] = set()
    out: list[str] = []
    for ch in chars:
        if ch not in seen:
            seen.add(ch)
            out.append(ch)
    return "".join(out)


NAME_CHARS = _unique("".join(_NAME_PARTS))

CHARSETS: dict[str, str] = {
    "numeric": NUMERIC_CHARS,
    "names": NAME_CHARS,
}

TASKS = ("numeric", "names")

if __name__ == "__main__":
    for task, chars in CHARSETS.items():
        print(f"{task}: {len(chars)} chars")
