"""English number words for the local voice (#233), so Kokoro's G2P (misaki) never needs num2words (LGPL-2.1).

kokoro_safe.py registers this module as `num2words`. It covers the calls misaki.en makes: num2words(n) with
to="cardinal" | "ordinal" | "year", and num2words(float). Wording follows num2words ("one hundred and five").
"""
import re

ONES = ("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen "
        "sixteen seventeen eighteen nineteen").split()
TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()
SCALES = ((10**12, "trillion"), (10**9, "billion"), (10**6, "million"), (1000, "thousand"))
ORDINAL = {"one": "first", "two": "second", "three": "third", "five": "fifth", "eight": "eighth", "nine": "ninth",
           "twelve": "twelfth"}


def cardinal(n):
    if n < 0:
        return "minus " + cardinal(-n)
    for size, name in SCALES:
        if n >= size:
            head, rest = divmod(n, size)
            return f"{cardinal(head)} {name}" + ("" if not rest else (" and " if rest < 100 else " ") + cardinal(rest))
    hundreds, rest = divmod(n, 100)
    words = [ONES[hundreds], "hundred"] + (["and"] if rest else []) if hundreds else []
    if rest >= 20:
        words.append(TENS[rest // 10] + (f"-{ONES[rest % 10]}" if rest % 10 else ""))
    elif rest or not hundreds:
        words.append(ONES[rest])
    return " ".join(words)


def ordinal(n):
    last = lambda m: ORDINAL.get(m[0]) or (m[0][:-1] + "ieth" if m[0].endswith("y") else m[0] + "th")  # noqa: E731
    return re.sub(r"[a-z]+$", last, cardinal(n))


def year(n):
    """1984 -> nineteen eighty-four, 1905 -> nineteen oh five, 1900 -> nineteen hundred, 2005 -> two thousand and five."""
    head, tail = divmod(n, 100)
    if not 1000 <= n <= 9999 or 2000 <= n < 2010 or n % 1000 == 0:
        return cardinal(n)
    return f"{cardinal(head)} " + ("hundred" if not tail else f"oh {ONES[tail]}" if tail < 10 else cardinal(tail))


def num2words(number, to="cardinal"):
    if isinstance(number, float):
        whole, _, frac = f"{number:f}".rstrip("0").partition(".")
        return " ".join([cardinal(int(whole)), "point", *(ONES[int(d)] for d in frac)]) if frac else cardinal(int(whole))
    return {"cardinal": cardinal, "ordinal": ordinal, "year": year}[to](int(number))
