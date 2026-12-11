"""Root authority: the candidate-external trust anchor.

Contract 1365 v1.1 F2: promotion of a field beyond engineering scope requires
an explicit Root proof that names the original roles, their hashes, the anchor
text and the allowed field values.  A self declared flag is never evidence, an
editable profile can never re-enable a revoked proof, and two documents issued
by the same family are never two independent sources.
"""
from .canonical import loads_strict, sha256_hex
from .errors import BoundaryViolation
from .admission import PINNED_DOCUMENT_SHA256

AUTHORITY_SCHEMA = 'fams.fact-source-node.root-authority.v1'


class Authority:
    def __init__(self, raw_bytes, document):
        self.raw_bytes = raw_bytes
        self.document = document
        self.hash = sha256_hex(raw_bytes)

    @property
    def trusted_raw_roles(self):
        return self.document.get('trustedRawRoles', [])

    def allowed_use(self, role):
        """The use the Root authority grants for a role."""
        item = self.trusted_role(role)
        if not item:
            return 'discovery_only'
        value = item.get('allowedUse', item.get('use', 'discovery_only'))
        return value if value in ('discovery_only', 'engineering_scoped',
                                  'current_verified', 'historical_pit') else 'discovery_only'

    def trusted_role(self, role):
        for item in self.trusted_raw_roles:
            if item.get('role') == role:
                return item
        return None

    @property
    def proofs(self):
        return self.document.get('proofs', [])

    @property
    def revoked_proof_ids(self):
        return list(self.document.get('revokedProofIds', []))

    @property
    def document_anchors(self):
        return self.document.get('documentAnchors', {})

    @property
    def frame_descriptors(self):
        return self.document.get('frameDescriptors', {})

    @property
    def package_fixed_roles(self):
        return self.document.get('packageFixedRoles', {})

    def proof(self, proof_id):
        for item in self.proofs:
            if item.get('id') == proof_id:
                return item
        return None

    def role_family(self, role):
        item = self.trusted_role(role)
        if not item:
            return 'unknown'
        return item.get('verifiedFamily', 'unknown')

    def family_is_verified(self, role, family):
        expected = self.role_family(role)
        return expected != 'unknown' and expected == family


def load_authority(path, expected_sha256=None):
    """Load the Root authority and bind it to the admitted hash.

    R1 correction M2: the runtime authority is bound to the hash the Root
    pinned.  An editable file may not replace the trust anchor.
    """
    try:
        with open(path, 'rb') as handle:
            raw = handle.read()
    except OSError as exc:
        raise BoundaryViolation('authority_unreadable:' + str(exc))
    digest = sha256_hex(raw)
    if expected_sha256 is None:
        expected_sha256 = PINNED_DOCUMENT_SHA256['authority1371']
    if digest != expected_sha256:
        raise BoundaryViolation('authority_hash_does_not_match_the_admitted_anchor')
    try:
        document = loads_strict(raw.decode('utf-8'))
    except Exception as exc:
        raise BoundaryViolation('authority_not_valid_json:' + type(exc).__name__)
    if not isinstance(document, dict):
        raise BoundaryViolation('authority_not_an_object')
    if document.get('schema') != AUTHORITY_SCHEMA:
        raise BoundaryViolation('unsupported_authority_schema:' + str(document.get('schema')))
    if document.get('policyClaimsCannotOverrideAuthority') is not True:
        raise BoundaryViolation('authority_missing_precedence_clause')
    return Authority(raw, document)


def proof_state(authority, proof_id, as_of, sources):
    """Evaluate one proof against the request instant and the observed sources.

    ``sources`` maps a source role to a dict with at least ``sha256`` and
    ``complete``.  The returned dict reports every gate separately so that a
    partial failure can be explained instead of silently downgraded.
    """
    proof = authority.proof(proof_id)
    if proof is None:
        return {'known': False, 'revoked': False, 'inValidityWindow': False,
                'rolesVerified': False, 'anchorsVerified': False,
                'fieldsVerified': False, 'promotable': False,
                'reasons': ['proof_id_unknown:' + str(proof_id)]}
    reasons = []
    revoked = proof_id in authority.revoked_proof_ids
    if revoked:
        reasons.append('proof_revoked')

    in_window = True
    valid_from = proof.get('validFrom')
    expires_at = proof.get('expiresAt')
    if valid_from and as_of < valid_from:
        in_window = False
        reasons.append('as_of_before_valid_from')
    if expires_at and as_of > expires_at:
        in_window = False
        reasons.append('as_of_after_expires_at')

    roles_verified = True
    role_details = []
    for role in proof.get('roles', []):
        trusted = authority.trusted_role(role)
        observed = sources.get(role)
        if trusted is None:
            roles_verified = False
            reasons.append('role_not_trusted:' + str(role))
            role_details.append({'role': role, 'ok': False, 'reason': 'role_not_trusted'})
            continue
        if observed is None:
            roles_verified = False
            reasons.append('role_absent:' + str(role))
            role_details.append({'role': role, 'ok': False, 'reason': 'role_absent'})
            continue
        if observed.get('sha256') != trusted.get('sha256'):
            roles_verified = False
            reasons.append('role_hash_mismatch:' + str(role))
            role_details.append({'role': role, 'ok': False, 'reason': 'role_hash_mismatch'})
            continue
        if trusted.get('complete') is not True or observed.get('complete') is not True:
            roles_verified = False
            reasons.append('role_incomplete:' + str(role))
            role_details.append({'role': role, 'ok': False, 'reason': 'role_incomplete'})
            continue
        role_details.append({'role': role, 'ok': True,
                              'sha256': trusted.get('sha256'),
                              'family': trusted.get('verifiedFamily')})
    return {
        'known': True,
        'revoked': revoked,
        'inValidityWindow': in_window,
        'rolesVerified': roles_verified,
        'anchorsVerified': False,
        'fieldsVerified': False,
        'promotable': False,
        'ruleVersion': proof.get('ruleVersion'),
        'maximumUse': proof.get('maximumUse'),
        'historicalPIT': proof.get('historicalPIT'),
        'independentFamilyCount': proof.get('independentFamilyCount'),
        'family': proof.get('family'),
        'declaredFields': proof.get('fields', {}),
        'roles': role_details,
        'reasons': reasons,
    }


def verify_anchors(authority, proof_id, source_texts):
    """Check that each declared anchor string is present in the extracted text."""
    proof = authority.proof(proof_id)
    if proof is None:
        return False, ['proof_id_unknown:' + str(proof_id)]
    anchors = authority.document_anchors
    reasons = []
    ok = True
    for role in proof.get('roles', []):
        anchor = anchors.get(role)
        if anchor is None:
            ok = False
            reasons.append('no_anchor_declared:' + str(role))
            continue
        text = source_texts.get(role)
        if text is None:
            ok = False
            reasons.append('no_text_for_role:' + str(role))
            continue
        for needle in anchor.get('contains', []):
            if needle not in text:
                ok = False
                reasons.append('anchor_missing:' + str(role) + ':' + needle)
    return ok, reasons


def verify_declared_fields(proof_state_value, observed_values):
    """The observed values must equal the Root declared values exactly."""
    declared = proof_state_value.get('declaredFields', {})
    reasons = []
    ok = True
    for field, expected in declared.items():
        if field not in observed_values:
            ok = False
            reasons.append('field_not_observed:' + field)
            continue
        if observed_values[field] != expected:
            ok = False
            reasons.append('field_value_differs:' + field)
    return ok, reasons
