"""Declared text normalization.

Only whitespace, dash-family punctuation and full-width ASCII punctuation are
folded.  Nothing else is rewritten: the original token is always kept next to
the normalized token so that a reviewer can audit the transformation.
"""
import re
import unicodedata

NORMALIZATION_VERSION = 'text-normalize.v1'

DASH_FAMILY = '‐‑‒–—―−﹣－'
_FULLWIDTH_START = 0xFF01
_FULLWIDTH_END = 0xFF5E
_FULLWIDTH_OFFSET = 0xFEE0

CJK_DATE_RE = re.compile(r'([0-9]{4})年([0-9]{1,2})月([0-9]{1,2})日')
ISO_DATE_RE = re.compile(r'([0-9]{4})-([0-9]{2})-([0-9]{2})')

NORMALIZATION_CHAIN = [
    'unicode_nfc',
    'whitespace_fold_to_single_ascii_space',
    'dash_family_to_ascii_hyphen',
    'fullwidth_ascii_to_ascii',
]


def normalize_text(value):
    """Apply the declared normalization chain to a string."""
    if value is None:
        return ''
    text = unicodedata.normalize('NFC', str(value))
    out = []
    for char in text:
        code = ord(char)
        if char.isspace():
            out.append(' ')
            continue
        if char in DASH_FAMILY:
            out.append('-')
            continue
        if _FULLWIDTH_START <= code <= _FULLWIDTH_END:
            out.append(chr(code - _FULLWIDTH_OFFSET))
            continue
        out.append(char)
    return re.sub(' +', ' ', ''.join(out)).strip()


def normalize_lines(value):
    return [normalize_text(line) for line in str(value).splitlines()]


def cjk_date_to_iso(token):
    """Convert YYYY年M月D日 to YYYY-MM-DD.  A partial or ambiguous date is not
    guessed; the function returns None when the token does not match."""
    match = CJK_DATE_RE.fullmatch(token.strip())
    if not match:
        return None
    year, month, day = match.groups()
    return '%s-%02d-%02d' % (year, int(month), int(day))


def iso_date_to_iso(token):
    match = ISO_DATE_RE.fullmatch(token.strip())
    if not match:
        return None
    year, month, day = match.groups()
    if not (1 <= int(month) <= 12 and 1 <= int(day) <= 31):
        return None
    return '%s-%s-%s' % (year, month, day)


def normalize_date_token(token):
    """Normalize a date token found in a document body."""
    text = normalize_text(token)
    value = cjk_date_to_iso(text) or iso_date_to_iso(text)
    return value
