# 多源事实获取薄节点 (FACT_SOURCE_NODE_STAGE2_3, C0)

Stage `FACT_SOURCE_NODE_STAGE2_3`, immutable sequence `C0 -> R1 -> Codex-owned fixes`; no R2.  This tree is the candidate
implementation of the first gate contract
`1365_FACT_SOURCE_NODE_FIRST_GATE_CONTRACT.md` v1.1.  It is written in the
native documents directory and is **not** part of the repository yet.  After the
Root owner accepts it, the two paths below are the only promotion targets:

| native path | promotion target |
|---|---|
| `ENTRY.py`, `fact_source_node/**`, `tools/**`, `config/**`, `fixtures/**`, `tests/**`, README | same relative paths under `backend/scripts/research/fact_source_node/` |
| `research-fact-source-node-sandbox.sh` | `scripts/research-fact-source-node-sandbox.sh` |

Nothing else in the repository may change.  The shared sandbox
`scripts/research-sandbox.sh`, the package dependencies and the accepted
helpers are used as they are.

## What it does

One thin node acquires facts of three kinds and qualifies them per field:

* **document** – a real HTML announcement and a real PDF standard, extracted
  from the pinned originals, with a page cursor.
* **membership** – a sealed provider frame, decoded with the byte identical
  copy of the accepted decoder.
* **daily** – a JSON or CSV table, with an explicitly declared price basis and
  date constraint.  The shipped tables are **synthetic fixtures**, not market
  data.

The five operations are `describe_capabilities`, `plan`, `resolve`, `qualify`
and `export`.  The requested use is never lowered: a bundle that cannot reach
the requested tier reports `requestSatisfied: false` and keeps the requested
use, and the tier that was actually granted is reported separately.

## The entry points

### Command line

The shape is pinned by the contract:

```sh
python3 -I -B ENTRY.py OP --input /work/request.json \
    --policy /work/config/policy.json \
    --authority /work/anchor/authority.json \
    --state /work/state --output /work/result.json
```

`OP` is one of `describe_capabilities`, `plan`, `resolve`, `qualify`, `export`.

| operation | input payload |
|---|---|
| `describe_capabilities` | may be empty |
| `plan` | `{"request": FactRequest}` |
| `resolve` | `{"request": FactRequest}` |
| `qualify` | `{"request": FactRequest, "bundle": FactBundle, "proofIds": []}` |
| `export` | `{"request": FactRequest, "bundle": FactBundle}` |

Exit codes: `0` success, `2` invalid argument or boundary, `3` partial,
conflicted or unavailable, `75` an execution lease is held by another writer,
`124` timeout.  A cleanup that could not be proven is reported explicitly
inside the result and never as a success.

Every call returns

```json
{"schemaVersion": "...", "op": "...", "outcome": "ok|partial|conflicted|unavailable|already_running|invalid",
 "result": ..., "errors": [...]}
```

The output file is written atomically.

### Python

```python
from fact_source_node.ops import dispatch, NodeContext
from fact_source_node.ops import exit_code_for
envelope = dispatch("resolve", {"request": request}, context)
exit_code = exit_code_for(envelope)
```

`NodeContext` carries at least `policy`, `authority`, `store` (the state root),
`clock` and `transport`.  The command line is only a serializer of the same
`dispatch` function; both return the same envelope.

## Running it offline

All execution happens inside the existing research sandbox.  The wrapper stages
the pinned inputs and the source snapshot, hands them to a fresh unique job
through stdin, runs the sandbox with a 600 second timeout, drains stdout and
stderr with a one mebibyte bound and records the exit code and the scope
terminal state.

```sh
bash research-fact-source-node-sandbox.sh fact-source-node-20261121-<name> -- \
    /usr/bin/python3 -I -B /work/source/tools/run_pipeline.py
```

The job id must be unique; an existing job is never reused and never cleared.
Every failure is kept.

The product wrapper consumes Root's candidate-external `launch-admission.json`,
whose hash is pinned in the stage ledger 1368. It admits the actual reviewed
source set and immutable originals1366/authority1371 before opening inputs or
launching the sandbox. The complete stdin archive is hashed before namespace
extraction. Mutable candidate `input-manifest.json` and `make_input_tar.py`
are not product authorization entry points; their old traces are retained.
Only Root-admitted unique jobs with pre-reserved resource budgets may run.
The current effective resource policy is1382, authorized by1380:72MiB
engineering cumulative,4GiB total,3GiB raw including copies; two bounded
closeout tasks A then conditionally B. Live HTTP/SDK/discovery remain disabled.
No command here grants extra jobs or authorizes the second source gate.

## Identity

* `factId = sha256(canonical({schemaVersion, factType, subject, period, scope, tableContract}))`
* `requestId = sha256(canonical({factId, asOf, requiredFields, requestedUse, policyHash}))`
* `planId = sha256(canonical({requestId, providers, authorityHash}))`

Canonical JSON is NFC strings, sorted keys, UTF-8, no extra whitespace, no
duplicate keys, no NaN and no Infinity.  Identity inputs never contain a float;
amounts and ratios travel as canonical decimal strings.

The identity of a fact does not depend on the provider.  The identity of a
request additionally binds the requested use and the policy.  A result or a
cursor may therefore never be reused for another `asOf`, another
`requiredFields`, another table contract, another policy or another parser
version.

## Qualification

The quality vector is `authority`, `vintage_proof`, `coverage`, `freshness`,
`field_validity`, `independent_families`, `conflicts` and `license`.  `unknown`
is null with a reason, never a zero.

A field is promoted beyond engineering scope only through a Root proof that
names the original roles, their hashes, the anchors and the allowed values.
An editable profile can never promote a field, never re-enable a revoked proof
and never turn a claim into a family.  Two documents of the same issuer family
are one family, never two independent sources.

A conflict quarantines the affected field; the other fields stay consumable.
Numbers are compared with exact decimal arithmetic.  A unit conversion and a
tolerance may only be used when the field declares them in advance in
`comparisonProfile`; a threshold is never chosen after looking at the values.

## Routing, cache, retry, resume

* A complete cache entry that satisfies the request instant, the requested use
  and the TTL is used first; then the providers are tried in configuration
  order, at most four routes and two attempts per route.
* Only the declared transient statuses (429, 500, 502, 503, 504) are retried.
  A forbidden response, a captcha, an authentication or a payment requirement
  is never retried.
* Two consecutive route failures open a breaker for thirty minutes; after the
  cooldown a single half open probe is allowed and only when budget remains.
  A new process and a cooldown never refund the accumulated budget.
* The raw store is content addressed and immutable.  A failed prefix is stored
  apart and is never a complete cache entry.  The attempt log is append only.
* The PDF page cursor is bound to the blob hash, the parser version and the
  request.  A cursor of another blob or another parser version is refused.
  The table pagination cursor and the HTTP byte range resume are **not**
  implemented and are reported as disabled.

## State root and leases

One state root has one writer.  The execution lease is an atomic directory
creation; a second writer is told `already_running`.  An unknown or crashed
holder is never deleted: the state stays unsettled and blocks the next writer
of that root.  The budget of an unsettled attempt stays consumed.

A state tree may only be carried into a new job when the previous scope is
provably inactive, the last checkpoint is settled and no pending lease exists.
The wrapper performs that mechanical check and seals the tree as an immutable
input; it never modifies the old work directory.

## Layout

```
ENTRY.py                              the pinned command line entry
fact_source_node/
  canonical.py                        canonical JSON and the identity hashes
  protocol.py                         the request and bundle protocol
  policy.py                           the policy, the adapter registry, the permissions
  authority.py                        the Root authority and the proofs
  store.py                            the state root, the lease, the raw store, the checkpoints
  router.py                           the routes, the retry, the breaker
  qualify.py                          the per field qualification
  compare.py                          the declared comparison profile
  clock.py                            the injectable clock
  ops.py                              the five operations
  parsers/                            html, pdf and table parsers
  adapters/                           the registered adapters
  sealed/baostock_decode.py           the byte identical copy of the accepted decoder
  inputs/input-manifest.json          the pinned input manifest
config/                               the derived policy, the authority, the requests
fixtures/                             the synthetic fixtures
tests/                                the acceptance matrix and the package controls
tools/                                the packaging and the verification helpers
```

## The derived policy

`config/policy.json` is the frozen source policy 1367 with one `nodeBindings`
block appended.  Every original byte survives: removing exactly the inserted
block reproduces 1367 byte for byte, and `tools/build_config.py` reports
`derivationReproducesSourcePolicy`.  `config/authority.json` is a byte
identical copy of 1371.

## The fixtures are not market data

`fixtures/daily_prices_fixture.json`, `fixtures/daily_prices_fixture.csv`,
`fixtures/daily_prices_percent_fixture.csv` and
`fixtures/daily_prices_conflict_fixture.csv` are synthetic.  Every row carries
`label = SYNTHETIC_FIXTURE`, the entities are `SYN.A` and `SYN.B`, and the
request scope is `synthetic_daily_fixture_scope`.  They are used to exercise
the daily table path and the declared comparison rules.  They are not market
data, not an economic observation and must never be used for performance,
ranking, NAV or any economic claim.

## Known limitations of this candidate

* No live request was made.  The HTTP adapter refuses every request without a
  Root execution ticket that was signed outside the candidate; the first gate
  allows zero HTTP, zero SDK and zero discovery requests.
* No historical point in time evidence was obtained.  `historical_pit` is
  unreachable and is reported as disabled.
* The observed membership table is the provider observed listing scope of one
  captured frame.  It is not a complete A share listing, not a complete
  official industry membership list, not a current snapshot and not an
  independent historical observation.  The complete official membership and
  the peer denominator were not obtained.
* The PDF metadata title of the pinned original is not usable and is never used
  as a fact value; the record is kept as an ineligible observation.
* The table pagination cursor, the HTTP byte range resume, the browser, the
  xlsx reader and the live SDK adapters are not implemented.
* The acceptance matrix and the package controls are the only acceptance that
  was run.  The full FAMS build and the business dependencies were not run.
