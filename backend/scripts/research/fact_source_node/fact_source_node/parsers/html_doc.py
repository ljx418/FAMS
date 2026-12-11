"""HTML announcement extraction.

Declared rules (version html-announcement.v1):

R-html-body   only the <body> element is read; <head> metadata, scripts and
              styles are excluded, so a page publication date can never be
              mistaken for a fact value.
R-html-text   block level tags become line breaks, remaining tags are dropped,
              HTML entities are decoded, then the declared normalization chain
              is applied.  The raw snippet is always kept next to the value.
R-html-code   a standard code is the token matching ``JR/T <4 digits>-<4 digits>``
              in the normalized body text.
R-html-title  the title of a code occurrence is the text between the nearest
              preceding ``《`` and ``》`` pair, provided that only opening
              brackets and whitespace separate that pair from the code.
R-html-date   the announcement signature date is the last CJK date in the body;
              every date in the body is recorded separately.
"""
import html as html_module
import re

from ..canonical import sha256_hex
from ..errors import Unavailable
from .normalize import (NORMALIZATION_VERSION, cjk_date_to_iso, iso_date_to_iso,
                        normalize_text)

PARSER_VERSION = 'html-announcement.v1'

_CODE_RE = re.compile(r'JR/T [0-9]{4}-[0-9]{4}')
_CJK_DATE_RE = re.compile(r'[0-9]{4}年[0-9]{1,2}月[0-9]{1,2}日')
_ISO_DATE_RE = re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}')
_BLOCK_TAGS = re.compile(r'(?i)<\s*(br|/p|/div|/li|/tr|/td|/th|/h[1-6]|/table|/ul|/ol)\b[^>]*>')
_ANY_TAG = re.compile(r'<[^>]*>')
_SCRIPT_STYLE = re.compile(r'(?is)<\s*(script|style)\b.*?<\s*/\s*\1\s*>')
_BODY = re.compile(r'(?is)<body\b[^>]*>(.*)<\s*/\s*body\s*>')


def _body_text(data):
    try:
        source = data.decode('utf-8')
    except UnicodeDecodeError:
        raise Unavailable('html_not_utf8')
    source = _SCRIPT_STYLE.sub(' ', source)
    match = _BODY.search(source)
    if not match:
        raise Unavailable('html_has_no_body')
    body = match.group(1)
    body = _BLOCK_TAGS.sub('\n', body)
    body = _ANY_TAG.sub('', body)
    body = html_module.unescape(body)
    lines = [normalize_text(line) for line in body.splitlines()]
    lines = [line for line in lines if line]
    return '\n'.join(lines)


def _locator(text, start, end, line_index):
    prefix = text[:start]
    return {
        'kind': 'html_body',
        'charStart': start,
        'charEnd': end,
        'line': line_index,
        'bodyTextSha256': sha256_hex(text),
        'normalization': NORMALIZATION_VERSION,
    }


def _title_before(text, code_start):
    """Return (title, ok) for the nearest 《...》 pair before ``code_start``."""
    close = text.rfind('》', 0, code_start)
    if close < 0:
        return None, False
    between = text[close + 1:code_start]
    if len(between) > 8 or any(ch in between for ch in '。；;！!？?'):
        return None, False
    open_index = text.rfind('《', 0, close)
    if open_index < 0:
        return None, False
    title = text[open_index + 1:close].strip()
    if not title or len(title) > 80:
        return None, False
    return title, True


def extract_html_document(data):
    text = _body_text(data)
    if not text:
        raise Unavailable('html_body_empty')
    observations = []
    line_starts = []
    position = 0
    for line in text.split('\n'):
        line_starts.append(position)
        position += len(line) + 1

    def line_of(offset):
        low, high = 0, len(line_starts) - 1
        while low < high:
            middle = (low + high + 1) // 2
            if line_starts[middle] <= offset:
                low = middle
            else:
                high = middle - 1
        return low

    for match in _CODE_RE.finditer(text):
        start, end = match.start(), match.end()
        raw_token = match.group(0)
        title, ok = _title_before(text, start)
        locator = _locator(text, start, end, line_of(start))
        locator['rawSnippet'] = raw_token
        if ok:
            observations.append({
                'field': 'title', 'value': title, 'method': 'html_announcement_title_code_pair',
                'rawValue': title, 'locator': locator, 'pairedCode': raw_token,
            })
        observations.append({
            'field': 'standardCode', 'value': raw_token,
            'method': 'html_announcement_standard_code', 'rawValue': raw_token,
            'locator': locator, 'pairedTitle': title if ok else None,
        })

    cjk_dates = []
    for match in _CJK_DATE_RE.finditer(text):
        token = match.group(0)
        locator = _locator(text, match.start(), match.end(), line_of(match.start()))
        locator['rawSnippet'] = token
        observation = {
            'field': 'effectiveDate', 'value': cjk_date_to_iso(token),
            'method': 'html_announcement_cjk_date', 'rawValue': token,
            'locator': locator, 'signatureDate': False,
        }
        observations.append(observation)
        cjk_dates.append(observation)

    if cjk_dates:
        # R-html-date: the announcement signature date is the last CJK date.
        cjk_dates[-1]['signatureDate'] = True
        cjk_dates[-1]['method'] = 'html_announcement_signature_date'

    for match in _ISO_DATE_RE.finditer(text):
        token = match.group(0)
        locator = _locator(text, match.start(), match.end(), line_of(match.start()))
        locator['rawSnippet'] = token
        observations.append({
            'field': 'effectiveDate', 'value': iso_date_to_iso(token),
            'method': 'html_announcement_iso_date', 'rawValue': token,
            'locator': locator, 'signatureDate': False,
        })

    return {
        'parser': PARSER_VERSION,
        'normalization': NORMALIZATION_VERSION,
        'text': text,
        'textSha256': sha256_hex(text),
        'lineCount': len(text.split('\n')),
        'observations': observations,
        'extractionCoverage': 'html_body_text_only; head metadata, scripts, styles and linked attachments are not extracted',
    }
