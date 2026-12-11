"""JSON and CSV table extraction.

R1 correction M3: every cell is checked against the type the source declares
for its column.  An empty string is not a value, a CSV row with more cells
than the header is refused instead of silently truncated, and a cell that does
not match the declared type rejects its row instead of being passed on as if
it were a number.  Nothing about the upstream basis is invented here.
"""
import csv
import io
import re

from ..canonical import canonical_decimal, loads_strict
from ..errors import Unavailable

PARSER_VERSION = 'table.v1'
ISO_DATE_RE = re.compile(r'^[0-9]{4}-[0-9]{2}-[0-9]{2}$')


def _check_type(value, kind):
    """Return (value, reason).  A reason means the cell is not usable."""
    if value is None:
        return None, 'cell_absent'
    if isinstance(value, str) and value.strip() == '':
        return None, 'cell_empty'
    if kind in (None, 'string'):
        return str(value), None
    if kind == 'decimal':
        try:
            return canonical_decimal(str(value)), None
        except Exception:
            return None, 'cell_is_not_a_decimal'
    if kind == 'date':
        text = str(value)
        if ISO_DATE_RE.match(text):
            return text, None
        return None, 'cell_is_not_an_iso_date'
    if kind == 'integer':
        try:
            return str(int(str(value))), None
        except ValueError:
            return None, 'cell_is_not_an_integer'
    return None, 'cell_type_is_not_declared'


def _cell(value, kind=None):
    text, reason = _check_type(value, kind)
    if reason is not None:
        return {'value': None, 'reason': reason}
    return {'value': text, 'kind': kind or 'string'}


def _finish(schema, rows, rejected):
    for index, row in enumerate(rows):
        for column in schema:
            if column not in row:
                row[column] = {'value': None, 'reason': 'column_absent'}
    return {
        'parser': PARSER_VERSION,
        'schema': list(schema),
        'rows': rows,
        'rowCount': len(rows),
        'rejectedRows': rejected,
        'extractionCoverage': 'all_rows_and_all_declared_columns',
    }


def parse_json_table(data, column_types=None):
    column_types = column_types or {}
    try:
        document = loads_strict(data.decode('utf-8'))
    except UnicodeDecodeError:
        raise Unavailable('json_table_not_utf8')
    except Exception as exc:
        raise Unavailable('json_table_invalid:' + type(exc).__name__)
    if isinstance(document, dict) and isinstance(document.get('rows'), list):
        document = document['rows']
    if not isinstance(document, list):
        raise Unavailable('json_table_not_a_row_array')
    schema = []
    records = []
    for item in document:
        if not isinstance(item, dict):
            raise Unavailable('json_table_row_not_an_object')
        for key in item:
            if key not in schema:
                schema.append(key)
        records.append(item)
    rows = []
    rejected = []
    for index, item in enumerate(records):
        cells = {}
        invalid = None
        for column in schema:
            cell = _cell(item.get(column), column_types.get(column))
            if cell.get('value') is None and cell.get('reason') not in (
                    'cell_absent', 'column_absent'):
                invalid = {'rowIndex': index, 'column': column,
                           'reason': cell.get('reason')}
            cells[column] = cell
        if invalid is not None:
            rejected.append(invalid)
            continue
        rows.append(cells)
    return _finish(schema, rows, rejected)


def parse_csv_table(data, column_types=None):
    column_types = column_types or {}
    try:
        text = data.decode('utf-8')
    except UnicodeDecodeError:
        raise Unavailable('csv_table_not_utf8')
    if text.strip() == '':
        raise Unavailable('csv_table_empty')
    reader = csv.reader(io.StringIO(text))
    records = [row for row in reader if row and any(cell.strip() for cell in row)]
    if not records:
        raise Unavailable('csv_table_empty')
    schema = [cell.strip() for cell in records[0]]
    if not any(schema):
        raise Unavailable('csv_table_header_empty')
    if len(set(schema)) != len(schema):
        raise Unavailable('csv_table_header_is_ambiguous')
    rows = []
    rejected = []
    for index, record in enumerate(records[1:]):
        if len(record) > len(schema):
            raise Unavailable('csv_table_row_has_more_cells_than_the_header')
        cells = {}
        invalid = None
        for position, column in enumerate(schema):
            raw = record[position] if position < len(record) else None
            cell = _cell(raw, column_types.get(column))
            if cell.get('value') is None and cell.get('reason') not in (
                    'cell_absent', 'column_absent'):
                invalid = {'rowIndex': index, 'column': column,
                           'reason': cell.get('reason')}
            cells[column] = cell
        if invalid is not None:
            rejected.append(invalid)
            continue
        rows.append(cells)
    return _finish(schema, rows, rejected)


def column_summary(table, column):
    values = []
    for row in table['rows']:
        cell = row.get(column)
        if cell and cell.get('value') is not None:
            values.append(cell['value'])
    distinct = []
    for value in values:
        if value not in distinct:
            distinct.append(value)
    return {
        'rowCount': len(table['rows']),
        'nonEmpty': len(values),
        'distinct': len(distinct),
        'sample': distinct[:5],
    }
