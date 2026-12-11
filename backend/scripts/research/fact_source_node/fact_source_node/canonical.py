"""Canonical JSON, canonical decimal strings and identity hashing.

Contract 1365 v1.1 F1: canonical JSON is NFC strings, sorted keys, UTF-8, no
extra whitespace, no duplicate keys, no NaN/Infinity.  Identity inputs do not
accept float; amounts/ratios/Decimals travel as canonical decimal strings.
"""
import hashlib
import json
import re
import unicodedata
from decimal import Decimal, InvalidOperation

__all__ = [
    'CanonicalError', 'canonical_bytes', 'canonical_text', 'canonical_decimal',
    'sha256_hex', 'loads_strict', 'nfc', 'is_canonical_decimal_string',
]


class CanonicalError(ValueError):
    """Raised when a value cannot be represented in canonical form."""


def nfc(value):
    return unicodedata.normalize('NFC', value)


def _reject_duplicate_keys(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise CanonicalError('duplicate_json_key:' + str(key))
        out[key] = value
    return out


def _reject_constant(token):
    raise CanonicalError('nonfinite_json:' + str(token))


def loads_strict(text):
    """Parse JSON rejecting duplicate keys and NaN/Infinity constants."""
    if isinstance(text, (bytes, bytearray)):
        text = bytes(text).decode('utf-8')
    return json.loads(text, object_pairs_hook=_reject_duplicate_keys,
                      parse_constant=_reject_constant)


def _canon_value(value, path):
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        raise CanonicalError('float_not_allowed:' + path)
    if isinstance(value, Decimal):
        return canonical_decimal(value)
    if isinstance(value, str):
        return nfc(value)
    if isinstance(value, (list, tuple)):
        return [_canon_value(item, path + '[' + str(i) + ']') for i, item in enumerate(value)]
    if isinstance(value, dict):
        out = {}
        for key, item in value.items():
            if not isinstance(key, str):
                raise CanonicalError('non_string_key:' + path)
            nkey = nfc(key)
            if nkey in out:
                raise CanonicalError('duplicate_json_key:' + nkey)
            out[nkey] = _canon_value(item, path + '.' + nkey)
        return out
    raise CanonicalError('unsupported_type:' + path + ':' + type(value).__name__)


def canonical_bytes(value):
    """Return canonical UTF-8 bytes for an identity-safe value."""
    return json.dumps(_canon_value(value, '$'), ensure_ascii=False,
                      sort_keys=True, separators=(',', ':'),
                      allow_nan=False).encode('utf-8')


def canonical_text(value):
    return canonical_bytes(value).decode('utf-8')


def sha256_hex(data):
    if isinstance(data, str):
        data = data.encode('utf-8')
    return hashlib.sha256(data).hexdigest()


_DECIMAL_RE = re.compile(r'^-?(0|[1-9][0-9]*)(\.[0-9]+)?$')


def canonical_decimal(value):
    """Return a canonical decimal string: no exponent, no plus, no trailing zeros."""
    if isinstance(value, str):
        text = value.strip()
        if not _DECIMAL_RE.match(text):
            raise CanonicalError('not_a_plain_decimal:' + text)
        try:
            dec = Decimal(text)
        except InvalidOperation:
            raise CanonicalError('not_a_plain_decimal:' + text)
    elif isinstance(value, Decimal):
        dec = value
    elif isinstance(value, int) and not isinstance(value, bool):
        dec = Decimal(value)
    else:
        raise CanonicalError('unsupported_decimal:' + type(value).__name__)
    if dec.is_nan() or dec.is_infinite():
        raise CanonicalError('nonfinite_decimal')
    sign, digits, exponent = dec.as_tuple()
    if exponent < 0:
        # Expand to plain notation.
        dec = dec.quantize(Decimal(1)) if exponent == -dec.as_tuple().exponent else dec
        sign, digits, exponent = dec.as_tuple()
        if exponent < 0:
            quantum = Decimal(1).scaleb(exponent)
            dec = (dec / quantum).quantize(Decimal(1)) * quantum
            sign, digits, exponent = dec.as_tuple()
    text = format(dec, 'f')
    if '.' in text:
        text = text.rstrip('0').rstrip('.')
        if text in ('', '-'):
            text = '0'
    if text == '-0':
        text = '0'
    return text


def is_canonical_decimal_string(text):
    if not isinstance(text, str) or not _DECIMAL_RE.match(text):
        return False
    try:
        return canonical_decimal(text) == text
    except CanonicalError:
        return False
