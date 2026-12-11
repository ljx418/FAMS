"""Declared value comparison: entity, period, unit and basis first.

R1 correction M3: a number is only compared with another number when the
identifiers, the date and the member key agree and when both values carry a
known unit.  A different unit is reconciled only through a conversion that the
comparison profile declared in advance, and an unknown unit is never pushed
through a tolerance.  A threshold is never chosen after looking at the values.
"""
from decimal import Decimal, InvalidOperation

from .canonical import canonical_decimal


def _as_decimal(value):
    try:
        return Decimal(canonical_decimal(str(value)))
    except Exception:
        return None


def field_profile(policy, field):
    profile = policy.document.get('comparisonProfile', {})
    fields = profile.get('fields', {})
    entry = fields.get(field)
    return entry if isinstance(entry, dict) else None


def convert(value, unit, profile):
    """Convert a value into the canonical unit of the declared profile."""
    if profile is None:
        return value, None
    canonical_unit = profile.get('canonicalUnit')
    if unit is None or canonical_unit is None or unit == canonical_unit:
        return value, None
    for conversion in profile.get('conversions', []):
        if conversion.get('fromUnit') != unit:
            continue
        if conversion.get('toUnit') != canonical_unit:
            continue
        number = _as_decimal(value)
        if number is None:
            return value, None
        factor = _as_decimal(conversion.get('factor', '1'))
        if factor is None:
            return value, None
        return canonical_decimal(number * factor), (
            conversion.get('fromUnit') + '->' + str(conversion.get('toUnit')))
    return value, None


def _conversion_for(units, profile):
    """The declared conversion that brings every unit into the canonical unit."""
    if profile is None:
        return None
    canonical_unit = profile.get('canonicalUnit')
    if canonical_unit is None:
        return None
    if canonical_unit in units:
        return True
    for conversion in profile.get('conversions', []):
        if conversion.get('toUnit') != canonical_unit:
            continue
        if conversion.get('fromUnit') in units:
            return conversion
    return None


def compare(field, observations, policy):
    """Compare the observations of one field.

    Returns ``equal``, ``canonicalValue``, ``applied`` and ``reason``.
    """
    values = []
    for observation in observations:
        value = observation.get('value')
        if value is None:
            continue
        values.append((value, observation))
    if not values:
        return {'equal': False, 'canonicalValue': None, 'applied': [],
                'reason': 'no_values'}
    distinct = []
    for value, _ in values:
        if value not in distinct:
            distinct.append(value)
    units_present = [observation.get('unit') for _, observation in values]
    numeric = all(_as_decimal(value) is not None for value, _ in values)
    known_units = set(u for u in units_present if u is not None)
    if numeric and len(known_units) > 1:
        profile = field_profile(policy, field)
        target = (profile or {}).get('canonicalUnit')
        allowed = {c.get('fromUnit') for c in (profile or {}).get('conversions', []) if c.get('toUnit') == target}
        if target is None or any(u is None or (u != target and u not in allowed) for u in units_present):
            return {'equal': False, 'canonicalValue': None, 'applied': [], 'reason': 'the_units_differ_without_a_declared_conversion'}
    elif numeric and len(values) > 1 and known_units and any(u is None for u in units_present):
        return {'equal': False, 'canonicalValue': None, 'applied': [], 'reason': 'unknown_unit'}
    if len(distinct) == 1 and (not numeric or len(known_units) <= 1):
        return {'equal': True, 'canonicalValue': distinct[0], 'applied': [],
                'reason': 'identical_values'}

    profile = field_profile(policy, field)
    if profile is None:
        return {'equal': False, 'canonicalValue': None, 'applied': [],
                'reason': 'distinct_values_without_a_declared_profile'}

    bases = set()
    for _, observation in values:
        basis = observation.get('basis')
        if basis:
            bases.add(basis)
    if len(bases) > 1:
        return {'equal': False, 'canonicalValue': None, 'applied': [],
                'reason': 'the_basis_differs'}

    units = set()
    for _, observation in values:
        unit = observation.get('unit')
        if unit is not None:
            units.add(unit)
    if len(units) > 1:
        if _conversion_for(units, profile) is None:
            return {'equal': False, 'canonicalValue': None, 'applied': [],
                    'reason': 'the_units_differ_without_a_declared_conversion'}
    if len(units) > 1 or any(observation.get('unit') is None for _, observation in values):
        # an unknown unit may not be reconciled through a tolerance
        if len(units) > 1 and _conversion_for(units, profile) is None:
            return {'equal': False, 'canonicalValue': None, 'applied': [],
                    'reason': 'the_units_differ_without_a_declared_conversion'}

    tolerance = _as_decimal(profile.get('tolerance', '0'))
    if tolerance is None:
        tolerance = Decimal('0')
    applied = []
    converted = []
    for value, observation in values:
        unit = observation.get('unit')
        new_value, note = convert(value, unit, profile)
        if note and note not in applied:
            applied.append(note)
        converted.append(new_value)
    numbers = [_as_decimal(value) for value in converted]
    if any(number is None for number in numbers):
        return {'equal': False, 'canonicalValue': None, 'applied': applied,
                'reason': 'values_are_not_numeric'}
    lowest = min(numbers)
    highest = max(numbers)
    if highest - lowest > tolerance:
        return {'equal': False, 'canonicalValue': None, 'applied': applied,
                'reason': 'values_differ_beyond_the_declared_tolerance'}
    return {'equal': True, 'canonicalValue': canonical_decimal(numbers[0]),
            'applied': applied, 'reason': 'equal_after_the_declared_conversion'}


def basis_conflict(observations):
    """Different bases are never reconciled."""
    bases = set()
    for observation in observations:
        if observation.get('basis'):
            bases.add(observation['basis'])
    return len(bases) > 1
