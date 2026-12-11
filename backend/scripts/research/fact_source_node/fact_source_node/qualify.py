"""Per field qualification, conflict quarantine and use promotion.

R1 corrections M2, M3 and M4:

* Every field is judged on its own against the requested use.  The minimum of
  a set of tiers is never taken by string order; a field that cannot reach the
  requested use keeps the request unsatisfied and the other fields stay
  consumable.
* A proof is bound to the Root fact, scope and period.  It is applied only to
  the fields it declares, and only when every original the proof depends on
  carries that field with the declared value.  A revoked, expired, missing or
  conflicting dependency downgrades only the affected field.
* The identity, the completeness and the family of a source are rebuilt from
  the admitted state; the caller never supplies them.
* The entity, the date, the basis, the units, the calendar and every required
  cell are checked.  A missing entity column, an empty table, a null cell in a
  required column or a basis that does not match the contract never becomes a
  satisfied request.
"""
from .authority import proof_state, verify_anchors, verify_declared_fields
from .canonical import canonical_bytes
from .compare import compare
from .protocol import (REQUESTED_USES, USE_ORDER, code_key, subject_code_key,
                       use_at_least)

ENGINEERING = 'engineering_scoped'
MAX_TABLE_ROWS_IN_BUNDLE = 50


def _link_of(observation):
    """The standard code an observation is bound to, when it has one."""
    if observation.get('field') == 'standardCode':
        return observation.get('value') or observation.get('pairedCode')
    return observation.get('pairedCode')


def _observation(entry, source):
    return {
        'field': entry.get('field'),
        'value': entry.get('value'),
        'rawValue': entry.get('rawValue'),
        'method': entry.get('method'),
        'locator': entry.get('locator'),
        'pairedCode': entry.get('pairedCode'),
        'pairedTitle': entry.get('pairedTitle'),
        'superseded': entry.get('superseded'),
        'publishDate': entry.get('publishDate'),
        'effectiveDate': entry.get('effectiveDate'),
        'sourceRole': source.role,
        'sourceSha256': source.raw_record.get('sha256'),
        'sourceProviderId': source.provider_id,
        'sourceAdapter': source.adapter,
        'sourceBasis': source.basis,
        'sourceUnits': source.units,
        'sourceCalendar': source.calendar,
        'evidenceKind': source.evidence_kind,
        'family': source.family,
        'familyVerified': bool(source.family_verified),
        'complete': bool(source.raw_record.get('complete')),
    }


def _document_observations(source):
    parsed = source.parsed or {}
    out = []
    for entry in parsed.get('observations', []):
        if entry.get('eligibleForSelection') is False:
            continue
        out.append(_observation(entry, source))
    return out


def _select_subject_matched(observations, request):
    """Only the observations of the requested subject are candidates.

    A field that carries a subject linkage is empty when the document does not
    describe the requested subject; the observations of another document are
    never reused for it.
    """
    key = subject_code_key(request['subject'])
    linked = [item for item in observations if _link_of(item)]
    if not linked:
        return []
    if not key:
        return []
    matched = [item for item in linked if code_key(_link_of(item)) == key]
    return matched


def _document_field_observations(sources, request, field, authority=None):
    collected = []
    requested = subject_code_key(request['subject'])
    for source in sources:
        all_observations = _document_observations(source)
        active_codes = {code_key(o['value']) for o in all_observations
                        if o.get('field') == 'standardCode' and o.get('value')
                        and not o.get('superseded')}
        document_bound = bool(requested and active_codes == {requested})
        # A Root-pinned original may contain a superseded code as well. Its
        # specific subject and first-page/body anchors establish document scope,
        # without treating an arbitrary unlinked date as subject evidence.
        if not document_bound and authority is not None:
            target = authority.document.get('factRequestInitial') or {}
            trusted = authority.trusted_role(source.role) or {}
            anchor = authority.document_anchors.get(source.role) or {}
            parsed = source.parsed or {}
            text = ((parsed.get('pageText') or {}).get(str(anchor['page']), '')
                    if anchor.get('page') is not None else parsed.get('text', ''))
            document_bound = (all(request.get(k) == target.get(k) for k in ('subject','scope','period'))
                              and source.raw_record.get('sha256') == trusted.get('sha256')
                              and bool(anchor.get('contains'))
                              and all(x in text for x in anchor['contains'])
                              and requested in active_codes)
        for observation in all_observations:
            if observation.get('field') != field:
                continue
            if field == 'effectiveDate' and observation.get('method') not in (
                    'html_announcement_signature_date', 'pdf_issue_and_effective_line'):
                continue
            if field == 'effectiveDate':
                value = observation.get('value')
                if not isinstance(value, str) or not (request['period']['start'] <= value <= request['period']['end']) or value > request['asOf'][:10]:
                    continue
            if _link_of(observation):
                if code_key(_link_of(observation)) == requested:
                    collected.append(observation)
            elif document_bound:
                collected.append(observation)
    return collected


def _table_selection(table, request):
    """Select the rows that belong to the requested table contract.

    The contract is checked, not assumed: a declared entity whose column is
    absent makes the table unusable for this request, and a declared date
    column that is absent does the same.
    """
    contract = request.get('tableContract') or {}
    schema = table['schema']
    entity_column = contract.get('entityColumn')
    entity_value = contract.get('entity')
    date_column = contract.get('dateColumn')
    problems = []
    if entity_value is not None:
        if entity_column is None:
            problems.append('entity_column_not_declared')
        elif entity_column not in schema:
            problems.append('entity_column_absent_from_the_schema')
    if date_column is not None and date_column not in schema:
        problems.append('date_column_absent_from_the_schema')
    if date_column is None:
        for candidate in ('date', 'updateDate', 'tradeDate', 'calendar_date'):
            if candidate in schema:
                date_column = candidate
                break
    selected = []
    for index, row in enumerate(table['rows']):
        if date_column is not None:
            cell = row.get(date_column)
            if not cell or cell.get('value') != contract.get('date'):
                continue
        if entity_value is not None and entity_column in schema:
            cell = row.get(entity_column)
            value = cell.get('value') if cell else None
            if value != entity_value:
                continue
        selected.append((index, row))
    return selected, date_column, problems


def _collect_tables(sources, request):
    tables = []
    for source in sources:
        table = (source.parsed or {}).get('table')
        if table is None:
            continue
        selection, date_column, problems = _table_selection(table, request)
        tables.append({'source': source, 'table': table, 'selection': selection,
                       'dateColumn': date_column, 'problems': problems})
    return tables


def _merge_tables(tables, request, policy):
    """Merge the selected rows of every table source and detect cell conflicts.

    A cell conflict is only declared when the same row key carries two
    different values that the declared comparison profile cannot reconcile.
    Every source keeps its own row index; a value that only one source carries
    is never presented as a merged value of all sources.
    """
    contract = request.get('tableContract') or {}
    row_keys = list(contract.get('rowKeys', []))
    schema = []
    order = []
    rows_by_key = {}
    conflicts = []
    applied_by_column = {}
    profile = (policy.document.get('comparisonProfile') or {})
    unit_column = profile.get('unitColumn', 'unit')
    for entry in tables:
        table = entry['table']
        for column in table['schema']:
            if column not in schema:
                schema.append(column)
        for index, row in entry['selection']:
            key_values = []
            for column in row_keys:
                cell = row.get(column)
                key_values.append(cell.get('value') if cell else None)
            key = canonical_bytes([str(value) for value in key_values]).decode('utf-8')
            cells = {}
            unit = None
            if unit_column in table['schema']:
                cell = row.get(unit_column)
                unit = cell.get('value') if cell else None
            for column in table['schema']:
                cell = row.get(column)
                cells[column] = cell.get('value') if cell else None
            if key not in rows_by_key:
                rows_by_key[key] = {'key': key_values, 'cells': cells, 'unit': unit,
                                    'rowIndex': index, 'dateColumn': entry['dateColumn'],
                                    'sources': [entry['source'].role],
                                    'rowIndexBySource': {entry['source'].role: index},
                                    'cellSources': {}}
                order.append(key)
            else:
                existing = rows_by_key[key]
                for column, value in cells.items():
                    current = existing['cells'].get(column)
                    if column == unit_column:
                        if current is None:
                            existing['cells'][column] = value
                        continue
                    if current is not None and value is not None and (current != value or existing.get('unit') != unit):
                        observations = [
                            {'value': current, 'unit': existing.get('unit')},
                            {'value': value, 'unit': unit},
                        ]
                        outcome = compare(column, observations, policy)
                        if not outcome['equal']:
                            conflicts.append({
                                'column': column,
                                'values': [current, value],
                                'rowKey': key_values,
                                'sources': list(existing['sources']) + [entry['source'].role],
                                'action': 'quarantine_field',
                                'reason': 'the_same_row_key_carries_different_cell_values',
                                'comparisonReason': outcome['reason'],
                            })
                        else:
                            existing['cells'][column] = outcome['canonicalValue']
                            for note in outcome['applied']:
                                if note not in applied_by_column.setdefault(column, []):
                                    applied_by_column[column].append(note)
                    elif current is None:
                        existing['cells'][column] = value
                    cell = row.get(column)
                    if cell is not None and cell.get('value') is not None:
                        existing['cellSources'].setdefault(column, []).append(
                            {'role': entry['source'].role, 'rowIndex': index,
                             'value': cell.get('value')})
                existing['sources'].append(entry['source'].role)
                existing['rowIndexBySource'][entry['source'].role] = index
    merged = [rows_by_key[key] for key in order]
    return schema, merged, conflicts, applied_by_column


def _table_field_observations(sources, request, field, schema, merged):
    observations = []
    if field not in schema:
        return observations
    for row in merged:
        value = row['cells'].get(field)
        if value is None:
            continue
        for role in row['sources']:
            source = None
            for candidate in sources:
                if candidate.role == role:
                    source = candidate
                    break
            if source is None:
                continue
            source_table = (source.parsed or {}).get('table', {})
            source_schema = source_table.get('schema', [])
            source_index = row['rowIndexBySource'].get(role)
            source_rows = source_table.get('rows', [])
            if field not in source_schema or not isinstance(source_index, int) or not (0 <= source_index < len(source_rows)):
                continue
            source_value = source_rows[source_index].get(field, {}).get('value')
            if source_value is None:
                continue
            observations.append({
                'value': source_value,
                'rawValue': source_value,
                'unit': source_rows[source_index].get('unit', {}).get('value') or source.units,
                'method': 'table_cell',
                'locator': {'kind': 'table_row',
                            'rowIndex': row['rowIndexBySource'].get(role),
                            'columnIndex': source_schema.index(field), 'column': field,
                            'rowKey': row['key'],
                            'dateColumn': row['dateColumn'],
                            'transformVersion': 'table.v1'},
                'sourceRole': role,
                'sourceSha256': source.raw_record.get('sha256') if source else None,
                'sourceProviderId': source.provider_id if source else None,
                'sourceAdapter': source.adapter if source else None,
                'sourceBasis': source.basis if source else None,
                'sourceUnits': source.units if source else None,
                'sourceCalendar': source.calendar if source else None,
                'evidenceKind': source.evidence_kind if source else None,
                'family': source.family if source else 'unknown',
                'familyVerified': bool(source.family_verified) if source else False,
                'complete': bool(source.raw_record.get('complete')) if source else False,
            })
    return observations


def _distinct(values):
    out = []
    for value in values:
        if value not in out:
            out.append(value)
    return out


def _quality(observations, proof_id, coverage, conflict):
    families = []
    for observation in observations:
        family = observation.get('family')
        if observation.get('familyVerified') and family not in families:
            families.append(family)
    return {
        'authority': ('issuer_original_verified_family' if families else 'unknown'),
        'vintage_proof': ('root_proof:' + proof_id) if proof_id else 'none',
        'coverage': coverage,
        'freshness': ('within_proof_window' if proof_id else 'not_established'),
        'field_validity': ('declared_by_root_proof' if proof_id
                           else 'observed_in_original_not_proof_backed'),
        'independent_families': len(families) if families else 'unknown',
        'conflicts': 'quarantined' if conflict else 'none',
        'license': 'unknown',
    }


def _base_allowed_use(role, authority):
    """The use the admitted state grants for a role."""
    allowed = authority.allowed_use(role)
    return allowed if allowed in REQUESTED_USES else 'discovery_only'


def _proof_binds_request(authority, proof, request):
    """The proof must be bound to the Root fact, scope and period."""
    if proof.get('scope') != request['scope']:
        return False, 'the_proof_scope_does_not_match_the_request_scope'
    target = None
    for name, candidate in (('factRequestPromoted', authority.document.get('factRequestPromoted')),
                            ('factRequestInitial', authority.document.get('factRequestInitial'))):
        if not candidate:
            continue
        if proof.get('maximumUse') == candidate.get('requestedUse'):
            target = candidate
            break
    if target is None:
        return False, 'the_proof_matches_no_root_request'
    for field in ('subject', 'scope'):
        if target.get(field) != request.get(field):
            return False, 'the_proof_subject_does_not_match_the_root_request'
    if target.get('period') != request.get('period'):
        return False, 'the_proof_period_does_not_match_the_root_request'
    return True, 'bound_to_the_root_request'


def build_bundle(request, sources, context, proof_ids=None):
    """Build a FactBundle from the acquired sources."""
    authority = context.authority
    proof_ids = list(proof_ids or [])
    observations_by_field = {}
    table_state = None
    is_table = request['factType'] in ('membership', 'daily')
    table_conflicts = []
    table_problems = []
    basis_problems = []

    if is_table:
        tables = _collect_tables(sources, request)
        if not tables:
            return _empty_bundle(request, context, 'no_table_source')
        for entry in tables:
            table_problems.extend(entry['problems'])
            if entry['table'].get('rejectedRows'):
                table_problems.append('typed_rows_rejected_no_denominator_shrink')
        contract = request.get('tableContract') or {}
        for entry in tables:
            source = entry['source']
            if not source.basis or source.basis != contract.get('basis'):
                basis_problems.append('the_source_basis_does_not_match_the_contract_basis')
            if not source.units or source.units != contract.get('units'):
                basis_problems.append('the_source_units_do_not_match_the_contract_units')
            if not source.calendar or source.calendar != contract.get('calendar'):
                basis_problems.append('the_source_calendar_does_not_match_the_contract_calendar')
        schema, merged, table_conflicts, applied_by_column = _merge_tables(
            tables, request, context.policy)
        table_state = {'tables': tables, 'schema': schema, 'merged': merged,
                       'appliedByColumn': applied_by_column, 'conflicts': table_conflicts}
        for field in request['requiredFields']:
            observations_by_field[field] = _table_field_observations(
                sources, request, field, schema, merged)
    else:
        for source in sources:
            if source.basis and source.basis != request['scope']:
                basis_problems.append('the_source_basis_does_not_match_the_request_scope')
        for field in request['requiredFields']:
            observations_by_field[field] = _document_field_observations(
                sources, request, field, authority)

    # ---------------------------------------------------------------- proof
    proof_reports = {}
    proof_id_used = None
    source_map = {}
    source_texts = {}
    for source in sources:
        source_map[source.role] = {'sha256': source.raw_record.get('sha256'),
                                   'complete': bool(source.raw_record.get('complete'))}
        parsed = source.parsed or {}
        anchor = authority.document_anchors.get(source.role) or {}
        if anchor.get('page') is not None:
            source_texts[source.role] = (parsed.get('pageText') or {}).get(str(anchor['page']), '')
        elif parsed.get('text') is not None:
            source_texts[source.role] = parsed['text']
        elif parsed.get('pageText'):
            source_texts[source.role] = '\n'.join(
                parsed['pageText'][key] for key in sorted(parsed['pageText'], key=int))
    for proof_id in proof_ids:
        report = proof_state(authority, proof_id, request['asOf'], source_map)
        proof = authority.proof(proof_id)
        bound, bind_reason = (False, 'proof_id_unknown')
        if proof is not None:
            bound, bind_reason = _proof_binds_request(authority, proof, request)
        report['boundToRequest'] = bound
        report['bindingReason'] = bind_reason
        anchors_ok, anchor_reasons = verify_anchors(authority, proof_id, source_texts)
        report['anchorsVerified'] = anchors_ok
        report['reasons'].extend(anchor_reasons)
        observed = {}
        per_role = {}
        proof_roles = list(proof.get('roles', [])) if proof else []
        verified_fields = {}
        for field, expected in report.get('declaredFields', {}).items():
            field_obs = observations_by_field.get(field)
            if field_obs is None and not is_table:
                field_obs = _document_field_observations(sources, request, field, authority)
            role_values = {}
            for role in proof_roles:
                vs = _distinct([o.get('value') for o in (field_obs or []) if o.get('sourceRole') == role and o.get('value') is not None])
                role_values[role] = vs[0] if len(vs) == 1 else None
            per_role[field] = role_values
            verified_fields[field] = bool(role_values) and all(v == expected for v in role_values.values())
        report['fieldsVerifiedByName'] = verified_fields
        report['fieldsVerified'] = all(verified_fields.get(f, False) for f in request['requiredFields'] if f in report.get('declaredFields', {}))
        report['perOriginalValues'] = per_role
        report['promotable'] = bool(report.get('known') and not report.get('revoked') and report.get('inValidityWindow') and report.get('rolesVerified') and report.get('anchorsVerified') and any(verified_fields.values()) and report.get('historicalPIT') is not True and bound)
        proof_reports[proof_id] = report
        if report['promotable'] and proof_id_used is None:
            proof_id_used = proof_id

    # -------------------------------------------------------------- fields
    fields = {}
    missing = []
    conflicts = list(table_conflicts)
    for field in request['requiredFields']:
        observations = observations_by_field.get(field, [])
        values = _distinct([o.get('value') for o in observations if o.get('value') is not None])
        coverage = 'unknown'
        for source in sources:
            parsed = source.parsed or {}
            if parsed.get('extractionCoverage'):
                coverage = parsed['extractionCoverage']
                break
        present = True
        conflict = False
        value = None
        value_kind = 'scalar'
        if is_table:
            present = field in table_state['schema']
            column_conflicts = [item for item in table_conflicts
                                if item.get('column') == field]
            conflict = bool(column_conflicts)
            if conflict:
                conflicts.append({
                    'field': field,
                    'values': _distinct([str(value) for item in column_conflicts
                                         for value in item['values']]),
                    'action': 'quarantine_field',
                    'reason': 'the_same_row_key_carries_different_values_in_two_sources',
                    'sources': _distinct([role for item in column_conflicts
                                          for role in item['sources']]),
                })
            value_kind = ('single_row_cell' if len(table_state['merged']) == 1
                          else 'column_set')
            if value_kind == 'single_row_cell' and table_state['merged']:
                value = table_state['merged'][0]['cells'].get(field)
            else:
                value = None
            # every selected row must carry the required cell
            if present and table_state['merged']:
                incomplete = [row for row in table_state['merged']
                              if row['cells'].get(field) is None]
                if incomplete:
                    present = False
                    missing.append(field)
                    missing.append(field + ':cell_absent_in_%d_row' % len(incomplete))
            elif present and not table_state['merged']:
                present = False
                missing.append(field + ':no_row_selected')
            if not present and field not in missing:
                missing.append(field)
            values = [value] if value is not None else []
        else:
            values = _distinct([o.get('value') for o in observations
                                if o.get('value') is not None])
            outcome = compare(field, observations, context.policy)
            conflict = not outcome['equal'] and len(values) > 1
            if conflict:
                conflicts.append({
                    'field': field, 'values': values, 'action': 'quarantine_field',
                    'reason': 'distinct_values_observed_for_the_same_fact',
                    'comparisonReason': outcome['reason'],
                    'sources': _distinct([o.get('sourceRole') for o in observations]),
                })
            value = outcome['canonicalValue'] if outcome['equal'] else (
                values[0] if len(values) == 1 else None)
            value_kind = 'scalar'
            if not values:
                present = False
                missing.append(field)

        granted = ENGINEERING if observations and present else 'discovery_only'
        for observation in observations:
            candidate = _base_allowed_use(observation.get('sourceRole'), authority)
            if USE_ORDER.get(candidate, -1) > USE_ORDER.get(granted, -1):
                granted = candidate
        proof_for_field = None
        if proof_id_used is not None:
            declared = proof_reports[proof_id_used].get('declaredFields', {})
            if field in declared and values and values[0] == declared[field] and proof_reports[proof_id_used].get('fieldsVerifiedByName', {}).get(field):
                proof_for_field = proof_id_used
                maximum = proof_reports[proof_id_used].get('maximumUse', ENGINEERING)
                if USE_ORDER.get(maximum, -1) > USE_ORDER.get(granted, -1):
                    granted = maximum
        if conflict:
            granted = 'discovery_only'

        entry = {
            'value': value,
            'valueKind': value_kind,
            'present': present,
            'comparison': outcome if not is_table else {
                'equal': not conflict,
                'canonicalValue': value,
                'applied': (table_state.get('appliedByColumn') or {}).get(field, []),
                'reason': 'the_same_row_key_was_compared_with_the_declared_profile'},
            'grantedUse': granted,
            'allowedUses': [u for u in REQUESTED_USES if USE_ORDER[u] <= USE_ORDER[granted]],
            'quality': _quality(observations, proof_for_field, coverage, conflict),
            'reasons': [],
            'evidenceRefs': [],
            'observations': observations[:MAX_TABLE_ROWS_IN_BUNDLE],
            'observationsTruncated': len(observations) > MAX_TABLE_ROWS_IN_BUNDLE,
        }
        if not present:
            entry['reasons'].append('field_not_observed_in_any_source')
            entry['value'] = None
        if conflict:
            entry['reasons'].append('field_quarantined_by_conflict')
            entry['value'] = None
        if not use_at_least(granted, request['requestedUse']):
            entry['reasons'].append('granted_use_below_requested_use')
        refs = []
        seen_refs = set()
        for observation in observations:
            key = (observation.get('sourceRole'), observation.get('sourceSha256'))
            if key in seen_refs:
                continue
            seen_refs.add(key)
            refs.append({'kind': 'raw', 'role': observation.get('sourceRole'),
                         'sha256': observation.get('sourceSha256'),
                         'providerId': observation.get('sourceProviderId'),
                         'evidenceKind': observation.get('evidenceKind')})
        entry['evidenceRefs'] = refs
        fields[field] = entry

    # every requested field is judged on its own; no set of tiers is reduced by
    # string order
    request_satisfied = bool(fields)
    for field, entry in fields.items():
        if not entry['present'] or entry['value'] is None and entry['valueKind'] != 'column_set':
            request_satisfied = False
        if not use_at_least(entry['grantedUse'], request['requestedUse']):
            request_satisfied = False
        if any(item.get('field') == field for item in conflicts):
            request_satisfied = False
    if table_problems or basis_problems:
        request_satisfied = False
    if conflicts:
        status = 'conflicted'
    elif not request_satisfied:
        status = 'partial'
    else:
        status = 'success'
    if not sources:
        status = 'unavailable'

    granted_uses = [entry['grantedUse'] for entry in fields.values()]
    min_granted = min(granted_uses, key=lambda use: USE_ORDER.get(use, -1)) if granted_uses else 'discovery_only'
    bundle = {
        'schemaVersion': 'fams.fact-bundle.v1',
        'factId': context.fact_id(request),
        'requestId': context.request_id(request),
        'requestedUse': request['requestedUse'],
        'requestSatisfied': bool(request_satisfied),
        'status': status,
        'scope': request['scope'],
        'fields': fields,
        'missing': _distinct(missing),
        'conflicts': conflicts,
        'policyHash': context.policy.hash,
        'authorityHash': context.authority.hash,
        'provenance': _provenance(request, sources, context),
        'allowedUses': [u for u in REQUESTED_USES if USE_ORDER[u] <= USE_ORDER[min_granted]],
        'evidenceRefs': _evidence_refs(sources),
        'proofs': proof_reports,
        'notes': [],
    }
    if is_table:
        bundle['rows'] = _bundle_rows(table_state, request)
        bundle['tableScope'] = _table_scope_statement(request, table_state)
    if table_problems:
        bundle['notes'].append('the_table_contract_could_not_be_checked:' + ','.join(
            _distinct(table_problems)))
    if basis_problems:
        bundle['notes'].append('the_declared_basis_does_not_match:' + ','.join(
            _distinct(basis_problems)))
    if not request_satisfied and request['requestedUse'] not in bundle['allowedUses']:
        bundle['notes'].append(
            'requested_use_not_reachable_with_the_observed_evidence; '
            'a_lower_tier_result_is_offered_but_the_requested_use_is_never_downgraded')
    return bundle


def _empty_bundle(request, context, reason):
    fields = {field: {'value': None, 'valueKind': 'unknown', 'present': False,
                      'grantedUse': 'discovery_only',
                      'allowedUses': ['discovery_only'],
                      'quality': {'authority': 'unknown', 'vintage_proof': 'none',
                                  'coverage': 'none', 'freshness': 'not_established',
                                  'field_validity': 'unknown', 'independent_families': 'unknown',
                                  'conflicts': 'none', 'license': 'unknown'},
                      'reasons': [reason], 'evidenceRefs': [], 'observations': [],
                      'observationsTruncated': False}
              for field in request['requiredFields']}
    return {
        'schemaVersion': 'fams.fact-bundle.v1',
        'factId': context.fact_id(request),
        'requestId': context.request_id(request),
        'requestedUse': request['requestedUse'],
        'requestSatisfied': False,
        'status': 'unavailable',
        'scope': request['scope'],
        'fields': fields,
        'missing': list(request['requiredFields']),
        'conflicts': [],
        'policyHash': context.policy.hash,
        'authorityHash': context.authority.hash,
        'provenance': {'sources': [], 'asOf': request['asOf']},
        'allowedUses': ['discovery_only'],
        'evidenceRefs': [],
        'proofs': {},
        'notes': [reason],
    }


def _provenance(request, sources, context):
    """The provenance is rebuilt from the admitted state, never from the caller."""
    entries = []
    for source in sources:
        record = context.store.raw_record(source.raw_record.get('sha256')) or {}
        trusted = context.authority.trusted_role(source.role) or {}
        entries.append({
            'role': source.role,
            'providerId': source.provider_id,
            'adapter': source.adapter,
            'evidenceKind': source.evidence_kind,
            'sha256': source.raw_record.get('sha256'),
            'bytes': source.raw_record.get('bytes'),
            'complete': bool(record.get('complete', source.raw_record.get('complete'))),
            'mediaType': source.raw_record.get('mediaType'),
            'frameId': (source.parsed or {}).get('frameId'),
            'basis': source.basis,
            'units': source.units,
            'calendar': source.calendar,
            'family': trusted.get('verifiedFamily', 'unknown'),
            'familyVerified': trusted.get('verifiedFamily', 'unknown') != 'unknown',
            'notes': source.notes,
        })
    return {
        'asOf': request['asOf'],
        'policyHash': context.policy.hash,
        'authorityHash': context.authority.hash,
        'stateRootId': context.store.state_root_id,
        'sources': entries,
    }


def _evidence_refs(sources):
    refs = []
    for source in sources:
        refs.append({'kind': 'raw', 'role': source.role,
                     'sha256': source.raw_record.get('sha256'),
                     'bytes': source.raw_record.get('bytes'),
                     'evidenceKind': source.evidence_kind})
    return refs


def _bundle_rows(table_state, request):
    merged = table_state['merged']
    rows = []
    conflicted_columns = {x.get('column') for x in table_state.get('conflicts', [])}
    for row in merged[:MAX_TABLE_ROWS_IN_BUNDLE]:
        rows.append({
            'rowIndex': row['rowIndex'],
            'rowKey': row['key'],
            'cells': {k: (None if k in conflicted_columns else v) for k, v in row['cells'].items()},
            'sourceRoles': row['sources'],
            'rowIndexBySource': row['rowIndexBySource'],
        })
    return {
        'selectedRowCount': len(merged),
        'rows': rows,
        'rowsTruncated': len(merged) > MAX_TABLE_ROWS_IN_BUNDLE,
        'transformVersion': 'table.v1',
        'dateColumn': merged[0]['dateColumn'] if merged else None,
    }


def _table_scope_statement(request, table_state):
    contract = request.get('tableContract') or {}
    total = sum(int(entry['table'].get('rowCount') or 0) for entry in table_state['tables'])
    return {
        'scope': request['scope'],
        'entity': contract.get('entity'),
        'entityColumn': contract.get('entityColumn'),
        'date': contract.get('date'),
        'dateColumn': contract.get('dateColumn'),
        'basis': contract.get('basis'),
        'units': contract.get('units'),
        'calendar': contract.get('calendar'),
        'coverage': table_state['tables'][0]['table'].get('extractionCoverage'),
        'selectedRowCount': len(table_state['merged']),
        'totalRowsInSources': total,
        'sourceRoles': [entry['source'].role for entry in table_state['tables']],
        'statement': ('the rows are the rows observed in one captured provider frame at the '
                      'requested provider date; this is not a verified complete A share '
                      'listing, not a complete official industry membership list, not a '
                      'current snapshot and not an independent historical observation'),
    }
