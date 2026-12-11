"""PDF extraction with a page cursor.

Declared rules (version pdf-standard.v1):

R-pdf-text     page text is produced by the accepted pypdf runtime pinned in the
               input manifest and then normalized with the declared chain.
R-pdf-code     a standard code is the token ``JR/T <4 digits>-<4 digits>`` in the
               normalized page text.  A code that is introduced by the marker
               代替 (supersedes) is recorded but is never selected.
R-pdf-title    the title of a code occurrence is the first following line of the
               same page that carries no ASCII letter or digit.
R-pdf-date     the issue/effective pair is the token ``<date>发布 <date>实施``;
               the effective date is the 实施 date.
R-pdf-meta     PDF document metadata is never used as a fact value source.

Page level checkpointing: a caller may hand in the page texts that a previous
settled checkpoint already produced, so that a resumed run does not re-extract
and does not re-publish a page.
"""
import re
import sys

from ..canonical import sha256_hex
from ..errors import Unavailable
from .normalize import NORMALIZATION_VERSION, normalize_text

PARSER_VERSION = 'pdf-standard.v1'

_CODE_RE = re.compile(r'JR/T [0-9]{4}-[0-9]{4}')
_DATE_LINE_RE = re.compile(r'([0-9]{4}-[0-9]{2}-[0-9]{2})发布\s+([0-9]{4}-[0-9]{2}-[0-9]{2})实施')
_SUPERSEDE_MARKER = '代替'
_ASCII_ALNUM_RE = re.compile(r'[A-Za-z0-9]')


def _load_pypdf(pypdf_root):
    if pypdf_root and pypdf_root not in sys.path:
        sys.path.insert(0, pypdf_root)
    try:
        from pypdf import PdfReader  # noqa: WPS433 - pinned accepted runtime
    except Exception as exc:
        raise Unavailable('pypdf_runtime_unavailable:' + type(exc).__name__)
    return PdfReader


def _page_locator(page_text, start, end, page_number):
    return {
        'kind': 'pdf_page',
        'page': page_number,
        'charStart': start,
        'charEnd': end,
        'pageTextSha256': sha256_hex(page_text),
        'normalization': NORMALIZATION_VERSION,
    }


def _title_after(lines, code_line_index):
    for index in range(code_line_index + 1, len(lines)):
        line = lines[index].strip()
        if not line:
            continue
        if line.startswith(_SUPERSEDE_MARKER):
            continue
        if _ASCII_ALNUM_RE.search(line):
            continue
        if len(line) < 4:
            continue
        return line, index
    return None, None


def open_pdf(data, pypdf_root):
    import io
    PdfReader = _load_pypdf(pypdf_root)
    try:
        reader = PdfReader(io.BytesIO(data))
        pages = len(reader.pages)
    except Exception as exc:
        raise Unavailable('pdf_unreadable:' + type(exc).__name__)
    if pages <= 0:
        raise Unavailable('pdf_has_no_pages')
    return reader, pages


def extract_pdf_document(data, pypdf_root, known_pages=None, page_limit=None):
    """Extract the observations of a PDF standard document.

    ``known_pages`` maps a 1-based page number to the page text that an earlier
    settled checkpoint already produced.  Those pages are not re-extracted.
    ``page_limit`` stops the extraction after the given number of pages and
    reports ``partial`` coverage so that a checkpoint can be written.
    """
    known_pages = {str(key): value for key, value in (known_pages or {}).items()}
    reader, page_total = open_pdf(data, pypdf_root)
    page_texts = {}
    page_hashes = {}
    stopped_early = False
    for number in range(1, page_total + 1):
        key = str(number)
        if key in known_pages:
            text = known_pages[key]
        else:
            if page_limit is not None and len(page_texts) >= page_limit:
                stopped_early = True
                break
            try:
                raw_text = reader.pages[number - 1].extract_text()
            except Exception as exc:
                raise Unavailable('pdf_page_extract_failed:%d:%s' % (number, type(exc).__name__))
            # the line structure of the page is kept; only each line is
            # normalized, otherwise the title line could not be located
            text = '\n'.join(line for line in
                              (normalize_text(part) for part in str(raw_text).splitlines())
                              if line)
        page_texts[key] = text
        page_hashes[key] = sha256_hex(text)

    observations = []
    first = page_texts.get('1')
    if first:
        lines = first.split('\n')
        for match in _CODE_RE.finditer(first):
            token = match.group(0)
            locator = _page_locator(first, match.start(), match.end(), 1)
            locator['rawSnippet'] = token
            line_index = first[:match.start()].count('\n')
            superseded = first[:match.start()].rstrip().endswith(_SUPERSEDE_MARKER)
            title, title_line = _title_after(lines, line_index)
            if title is not None:
                title_locator = _page_locator(
                    first, sum(len(part) + 1 for part in lines[:title_line]),
                    sum(len(part) + 1 for part in lines[:title_line]) + len(title), 1)
                title_locator['rawSnippet'] = title
                observations.append({
                    'field': 'title', 'value': title,
                    'method': 'pdf_standard_title_line', 'rawValue': title,
                    'locator': title_locator, 'pairedCode': token,
                })
            observations.append({
                'field': 'standardCode', 'value': token,
                'method': 'pdf_superseded_standard_code' if superseded
                          else 'pdf_standard_code',
                'rawValue': token, 'locator': locator,
                'superseded': bool(superseded),
                'pairedTitle': title,
            })
        for match in _DATE_LINE_RE.finditer(first):
            publish, effective = match.group(1), match.group(2)
            locator = _page_locator(first, match.start(), match.end(), 1)
            locator['rawSnippet'] = match.group(0)
            observations.append({
                'field': 'effectiveDate', 'value': effective,
                'method': 'pdf_issue_and_effective_line', 'rawValue': match.group(0),
                'locator': locator, 'publishDate': publish, 'effectiveDate': effective,
            })
        try:
            metadata_title = reader.metadata.title if reader.metadata else None
        except Exception:
            metadata_title = None
        if metadata_title:
            observations.append({
                'field': 'title', 'value': None,
                'method': 'pdf_metadata_title', 'rawValue': str(metadata_title),
                'locator': {'kind': 'pdf_metadata', 'page': None},
                'eligibleForSelection': False,
            })

    coverage = 'pdf_page_text_for_pages_1_to_%d' % len(page_texts)
    if stopped_early:
        coverage = 'pdf_page_text_partial_pages_1_to_%d_of_%d' % (len(page_texts), page_total)
    

    return {
        'parser': PARSER_VERSION,
        'normalization': NORMALIZATION_VERSION,
        'pageTotal': page_total,
        'pagesExtracted': sorted(int(key) for key in page_texts),
        'pageTextSha256': page_hashes,
        'pageText': page_texts,
        'observations': observations,
        'extractionCoverage': coverage,
        'stoppedEarly': stopped_early,
    }
