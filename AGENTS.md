# Repository agent workflow

Use the stable [Agent operating model](docs/development/AGENT_OPERATING_MODEL.md)
for role, memory and handoff decisions. Dated entries document their exact
applicable incidents or batches, not standing work authorization. The shared
workflow defines durable rules; the checkpoint owns current task and status.

2026-12-09 latest owner hierarchy: L0 coordinates three domain leads:
production operations, platform engineering and strategy research. Each lead
owns its work queue, delegates to its own domain agents, verifies their results
and reports decisions or evidence to L0. Production has named position and
volatility owners and one shared-service writer; engineering delegates as needed;
research has five named strategy owners. Research keeps the six established
windows visible and reuses them. Their original L0 creation is not a requirement
for L0 to dispatch routine work directly. Keep the established resource, data,
publication and trading boundaries.

Research now starts with an owner-led update per strategy: actual progress,
target versus evidence, remaining gaps, prioritized options, inputs/costs and
acceptance. The research lead consolidates and sequences these proposals for
individual user review. Only then freeze each specific research execution plan
and run within its approved scope. Do not make supplier emails the main queue,
resend drafts or start unapproved acquisitions or economic trials.

Production: newest user direction is to attempt both workflows from the latest
existing FAMS facts, unchanged as reported by the user. This supersedes opening
the previously approved Tonghuashun manual intake window. Reuse the formally
supported run entry; no screenshot/confirmation repetition, direct DB access,
protection bypass, replay or trading. Expose a real refusal as such. Alipay and
Tonghuashun remain local single-user with fixed channel accounts.

Permanent Portfolio: user approved only review of the current transition rules,
actual net settlement and rebalancing conditions. Do not rerun the classic
portfolio backtest or infer production values from historical evidence.

2026-12-08 standing coordination and storage order: follow the three autonomous
delivery lanes in `docs/DEVELOPMENT_AND_ACCEPTANCE_WORKFLOW.md` and the active
dispatches in `docs/FAMS_PLATFORM_COORDINATION_CHECKPOINT.md`. Operations,
engineering and research leads own their queues and receive their own child
receipts. On completion, unblock or failure, act in the same turn: verify the
affected result, start the next permitted disjoint package, or state the exact
resume event and owner. Do not wait for routine L0 approval. Delegate a scoped
package immediately once its owner, inputs, write scope and acceptance are
clear; prefer ClaudeCode for concrete work, at most five active Claude windows
per Codex, and Codex as fallback. Use Orca event wakeups, not background model
polling or idle agents. L0 handles cross-lane conflicts, new authority, repeated
rework and stage acceptance. A blocked package must not stall other queues.

For research storage, complete the first approved cold-migration batch before
adding any research data. First candidate: frozen permanent-portfolio-exclusive
data, only after checking that production, live readers, shared dependencies
and current engineering/research do not use it. Keep active research payloads
on C; keep small manifests and required production/recovery materials in their
original authorized locations. Move frozen domains one at a time to the exact
verified removable J volume. Inventory aggregate research DB allocation across
drives, destination and temporary peak; relocation is not new project capacity.
Copy, verify a destination readback and restore test, switch verified references,
then release only approved source paths. Retain C-side migration/restore mapping;
use a link only if offline behavior fails clearly without creating an empty DB.
J offline or full blocks only migration and dependent acquisition. Submit one
exact plan for user approval before copy, source release or new acquisition;
after approval follow its manifest without per-file approvals. No current-sample
ETF work, isolated engineering or scoped production recovery needs to wait for J
if it adds no research database allocation.

2026-12-07 single-operator production rule: the user designated this window
to coordinate operations, engineering and strategy. Follow the current
single-operator policy in `docs/FAMS_PRODUCTION_DEVELOPMENT_BOUNDARIES.md`
section 3. Do not require a second operator, an independent release signer or
a new signing service for ordinary scoped recovery. Keep exact scope, target
identity, queue no-replay, lock ownership, recoverability and audit checks.
A frozen tool that explicitly requires external signing is not compatible
with this operating model; retain its evidence and validate a supported
replacement in isolation instead of bypassing it in production.

2026-12-04 controller transport lesson: repeated pre-stop TRANSPORT failures need
a small transport reproducer before another maintenance/backup readback. L0's
bounded readonly probe reproduced pooled fetch TypeError/UND_ERR_SOCKET after
synchronous waiting, while a fresh connection returned 200 to the same PID.
This proves a failure class, not the missing historical cause. Retained controller
probe recovery uses a narrowly reviewed single fresh connection; no blind retry,
larger deadline, weaker protocol identity or global dispatcher change. Reuse
accepted publisher/account tests and the existing unique backup. Keep raw safe
error/cause codes and old failures, not another generic category-only report.

2026-12-04 backed-maintenance lesson: FAMS health.startedAt is recomputed from
wall time minus process uptime, not an immutable kernel process identity. Do not
infer a restart solely from a small timestamp delta across a long backup. Keep
PID/startTime, boot/net, listener, config/DB and quiescence checks authoritative,
retain actual clock samples and report unknown historical causes truthfully.
After the approved unique backup has succeeded, recovery is no longer zero-effect:
preserve its manifest/payload and journal, reuse it through an explicitly reviewed
same-batch publisher path, and do not duplicate/move it to satisfy an empty-path
assertion. Review real publisher and adapter together. Any tooling profile SHA
change needs a disclosed exact compatibility proof, not silent modification of
the approved product plan. Business validity/expiry and financial checks remain.

2026-12-04 zero-effect maintenance recovery lesson: a completed pre-backup
WAIT_QUIESCENCE may leave an immutable observation directory without any backup,
code or service effect. Do not rename the run, erase logs, repeat --execute into
an occupied path or reuse a historical resume command that does not support it.
Use a reviewed same-batch continuation that proves the exact prior zero-effect
journal, released custody, fresh original code/service identity and unchanged
authorization before appending new observations. Unknown/partial effects reject
that path. Controller transport, response and identity failures must retain typed
technical causes; a later successful GET does not explain the earlier failure.
This adds no user gate, new stage, trial reset or authority to modify controller,
production facts or database state. Repair known recovery seams together before
the next stable review, not one full business rerun per small tool failure.

2026-12-04 maintenance dependency-closure lesson: an unchanged code release plan
does not prove the production maintenance adapter still matches its environment.
After production boundary changes, review exact transitive pins and the actual
canonical-root/launchEnvironment path for preflight, backup, launch and failure
recovery together. Do not merely copy current hashes or remove production guards.
The approved 881/095 code batch remains approved; its first preflight installed
nothing. Codex repairs the native adapter with nonfinancial positive/negative
controls and one stable independent review before the same-run continuation.
This is ordinary tool recovery, not new strategy/data/production authority or
a repeated human gate. Preserve the first failure and immutable release plan.

2026-12-04 exact production approval: user replied "- 批准该批受控接入"
to the pending 881 backend / 095 frontend package. The local conversation receipt
is SB_EXACT_PREIMAGE_AUTHORIZATION_20261204.json in the platform audit root.
It authorizes only the fixed plan ff4f3ea601dfb9a5cd20a50cd570ffd2896dac40967693f0f810f8ff15ce2f38:
fresh preflight, one verified FAMS backup, 25 backend + 61 frontend scope rows,
necessary original service graceful restart, immediate owned-code/service failure
recovery and static served self-check. Retain 15 unverified preimage origins.
No repeated same-batch approval is needed; active tasks defer maintenance.
No financial facts/policy/trading writes, SQL/DDL, controller/config/client change,
new MCP registration, database restore or whole-stage acceptance is granted.
The original PREPARED_NOT_AUTHORIZED proposal remains historical, not current authority.

2026-12-04 actual-launch telemetry correction: matching synthetic logger lines
does not prove the real launchServer path emits them. Follow the actual pinned
ProgressController/onCallLog wiring; DEBUG=pw:browser is not a browser-process
stderr guarantee. Preserve 889's original blocked diagnostic verdict and disclose
the missing prefix, but reuse its separately proved eight UI groups, normal
browser/HTTP/Prisma closure and clean resource receipts. Do not rerun that full
journey just to manufacture optional logger records. Independent 886 may continue
under the same approved WSL profile after exact 889 receipts and fresh vacancy,
identity/capacity/first-event checks. This is not a waiver of its CSV assertions,
visual gate or resource stop, nor production/account/strategy qualification.

2026-12-04 user recovery decision A: the user approved continuing targeted
diagnosis on the original WSL path after disclosure of possible further host
crash dumps. This supersedes the pending route choice, not the first-event stop.
Reuse the original S-B Goal/attempts and add bounded owned-process identity and
real-time technical stderr receipts before resuming the remaining UI checks.
No requirement for a universal zero-dump guarantee is added. Do not deliberately
crash, change browser flags/global WSL settings, read dump memory, delete unknown
dumps, alter production or expand research/trading. Capacity and exact execution
binding are in SB_BROWSER_WSL_ROUTE_A_TASK_20261204.md and the current checkpoint.

2026-12-04 S-B888 resource stop: the fixed run detected
NEW_RELATED_HOST_DUMP_UNATTRIBUTED and stopped its owned scope. Do not retry that
browser path or vary flags. See the current checkpoint and
SB_UI_LOCATOR_VISUAL_20261204_RETURN_V4.md; the exact 526880768-byte dump is
metadata-only, ownership and cause unverified. Preserve it and the failed job;
do not read/hash/delete its memory payload. Static attribution/containment design
continues in the existing Task. S-C098's completed limited acceptance remains
valid; it is not permission to repeat the failed S-B profile. No production or
other-project process is implicated or may be stopped on this evidence alone.

2026-12-04 interaction-driver lesson: freeze test preconditions against the actual
component, not assumptions about a similar control. An AntD multi-select does not
auto-close; dismiss it before waiting for hidden. Select the visible value, not its
ARIA live-region twin. Chart hover can change the sampled pixel: a proven real
pointer point may be reused only after fresh canvas/geometry/date/viewport/hit
checks; preserve the actual tooltip and click assertions. After repeated failures
in the same seam, reproduce the exact driver assumption in a small control and
inspect all related remaining actions before another affected run. Do not change
correct product code or rerun accepted research to fix a test assumption.

2026-12-04 interrupted-verification lesson: outer-session exit143 with no inner
receipt is unknown termination, not proof of OOM, a product failure, normal browser
closure or zero resource events. Preserve the claimed job and partial evidence;
prove owned process/scope retirement before replacement. Use a minimal same-session
transport check and bounded signal receipts/owned-scope cleanup for supported
recovery; do not ignore interruption, stop foreign processes, change global Orca
settings or silently repeat a consumed identity. Independent work continues. These
are evidence rules, not new run quotas, human gates or a new stage.

2026-12-04 remote-browser lesson: migrating an active checker to
launchServer/connect also requires reviewing local-only APIs such as
Download.path. Use bounded saveAs/stream reads at owned evidence paths and keep
byte/hash/length and cleanup assertions. Reproduce the old transport failure in
a small control; do not mistake that for browser acceptance, broaden TypeScript
lib/legacy exceptions, or resume suspended profiles. Include control fixtures
in affected strict compilation. Follow workflow section 6; no new stage/gate.

2026-12-04 approved resource amendment: the user approves the pending S-B
aggregate engineering disk increase from 4GiB to 4.5GiB (4,831,838,208 bytes).
Implement and verify this exact delta before related heavy runs. Keep the same
accounting roots, both C cold-source archives, old attempts and failed runs;
no hot/cold reclassification or quota reset. CPU2, RAM4GiB, zero swap, task/time
limits, serial heavy resources, first-event stops and all data/research/
production/trading scopes remain. Mainline and research limits do not inherit
this S-B-only disk amendment. Earlier 4GiB text is historical in this scope.
Before major new modules/data batches/full DB copies/dependencies/workspaces or
large validation, record volume placement, persistent delta, temporary/parallel
peak, backup/archive/restore cost and retirement owner in the existing plan/Task.
Use measured capacity and legal reuse; ordinary in-budget changes need no new
per-run approval. See SB_ENGINEERING_DISK_CAPACITY_AMENDMENT_20261204.md in the
platform audit root and workflow section 1 for the full amendment.

2026-12-03 frontend regression lesson: affected strict type checking must include
all changed pages before the next browser run; transpile/Vite is not type proof.
Consolidate missing imports and shared icon-button naming/selector issues across
the actual callers. Preserve scope/confirmation/expiry assertions and original
failures; reuse accepted backend checks. See workflow section 6; no new gate.

2026-12-03 L0 scheduling correction after accepted emergency cleanup: 20GiB
was the conservative cleanup outcome target, not an additional perpetual global
launch quota. The four recovery transfers and second source batch achieved their
observed cleanup outcomes; other projects' subsequent writes cannot be controlled
by repeatedly stopping independent FAMS engineering or extending deletion. Plan
from current available capacity and the actual per-mode peak, record before/after
observations, and defer genuinely capacity-heavy work when needed. The original
4GiB aggregate (including C cold sources), 2CPU/4GiB memory/0swap/tasks/timeouts,
first resource/dump-event stops, protected objects and all authority boundaries
remain unchanged. Do not weaken acceptance tests or claim a constant free-space
guarantee. This supersedes older operational wording below that made every small
test wait for permanent 20GiB-plus-full-tmpfs/log-reserve headroom.

2026-12-03 bounded report transport: worker-read --full and agent read can still
clip a long report body; neither flag proves original text arrived. A worker
without apply_patch should return the original in bounded Orca message bodies
(at most 3500 characters per part, numbered once) before worker_done; L0 takes
the known messages with inbox --full and persists them with apply_patch. Verify
part count/declared characters, not just a summary. Do not reopen a completed
review or rerun tests to recover text, search system tools, or write temporary
transport scripts. The one actual transport-only follow-up and its temporary
file deviation remain disclosed in the current findings, not another audit.

2026-12-03 second retired-source batch: within standing intermediate-cleanup
authority, only the fixed 200 pure-source candidates are being assessed for
retained C cold storage, not a fifth backup or blanket deletion. The frozen
152 SAFE plan SHA f6f69852d922dd2082e52aab94cce2f9e3e75bdafcaac29735f00d3bf990ecc4
has L0 internal release msg_cd1d7ef36e1b; 47 unknowns and the referenced KEEP
source stay in place. New cold allocation must join original 4GiB accounting
before product execution; current dataframe/source/test identity remains in
the checkpoint. Do not repeat the four completed database transfers.

All agents working in this repository must follow
[`docs/DEVELOPMENT_AND_ACCEPTANCE_WORKFLOW.md`](docs/DEVELOPMENT_AND_ACCEPTANCE_WORKFLOW.md).
The authoritative workflow index is
[`docs/workflows/REGISTRY.md`](docs/workflows/REGISTRY.md).
The rules below are the mandatory short form.

## 0. Startup, precedence and stale handoffs

- Orca ancestor-routing correction 2026-12-03: a send addressed to an old
  completed Dispatch can be forwarded to its current active descendant instead
  of creating a new Task. Check the actual recipient/Task receipt, not just the
  requested ancestor or messageId. Different independent work packages should
  use an explicit worker-start in the existing workspace when that chain has an
  active descendant. A misrouted spec does not transfer its writer; retract the
  exact extra scope, obtain actual no-work/release evidence, and only then grant
  that mutating scope to the intended worker. Do not repeatedly send/start the
  same payload or claim a planned storage operation has begun from delivery.

- Renewed headroom shortfall 2026-12-03: after the completed three-object batch,
  WSL available fell from the verified 21.15 GiB to about 16.09 GiB. The user's
  standing 20G priority and the original exact four-item fallback plan now apply
  to its still-unprocessed fourth item only: VOL-20261127/current.db. Follow
  SA_WSL_20G_FALLBACK_TASK_20261203.md for retained, fully verified cold transfer;
  do not replay the first three or alter their receipts. This amends the earlier
  operational instruction to leave the fourth in place while headroom sufficed,
  not the KEEP-content protection or any production/data authority. No fifth
  object or automatic repeated cleanup follows. Actual source release, current
  df and other-project activity remain distinct; heavy tests still need capacity.

- Emergency-space outcome accepted 2026-12-03: the exact three-backup retention
  transfer is complete; L0 independently measured 21.1477 GiB WSL free and checked
  source absence, archive sizes/restore-manifest hashes and 18 protected recovery
  identities. Stop this batch; do not replay deletion/compression. The fourth
  backup stays in place. See the checkpoint and SA_WSL_20G_20261203_RETURN.md for
  the restore index. Before new FAMS disk-heavy work, account for its peak while
  preserving this 20 GiB headroom for other projects; do not control other projects
  or claim constant host free space. This closes the emergency priority below,
  not the separate S-B workset, product acceptance or production gates.

- Emergency WSL-space priority 2026-12-03: the user now requires at least 20G
  free before nonessential development verification. Use 20 GiB as the deciding
  df threshold. The exact historical-backup plan SA_WSL_20G_PRIORITY_TASK_20261203.md
  preserves the contents of three old recovery copies (Nov5/9/23, Nov27 only if
  still needed) through verified private cold archives before releasing their
  WSL payloads. This is bounded relocation of retained historical evidence, not
  destruction or blanket disposal of earlier KEEP objects. Preserve the current
  Dec3 recovery point, current platform recovery points, production DB/sidecars/
  locks and every unlisted object in place. Do not claim these November copies
  are older than a month, or source-space release is VHDX shrinkage. Keep exact
  original hashes/receipts, complete decoded readback, CAS/holder checks and
  restore mapping. Do not start product heavy runs while this priority is open.

- User WSL-cleanup continuation 2026-12-03: actively clean verified retired
  development/verification intermediates alongside project delivery, under the
  existing S-A storage contract. This latest request permits newly verified waste
  beyond the earlier export batch; it does not revoke explicit KEEP selections
  or protection of production/in-use/in-research databases, unique evidence and
  recovery points. Do not repeat completed deletions. Preserve replayable source
  bytes by verified cold archival where needed, with metadata CAS, exact owner/
  retirement/reference checks and explicit restore mapping. Unknowns stay put;
  source/financial content access, global cache purge, VHDX compaction, active
  locks and production operations are not granted by cleanup. Report real source
  allocation reduction separately from df changes and Windows host VHDX size.

- Production workflow handoff completion 2026-12-03: both position and volatility
  now have named successor owners in the existing fams-production operations
  workspace. The checkpoint and their fixed handoffs own exact handles/release
  receipts. This workspace is an API-client/operations surface, not the old
  checkout's installed runtime; do not build/start that stale base or move the
  authoritative C-drive database. Original evidence/conversations are preserved;
  a new session is not transparent identity migration. Organization/historical
  handoff acceptance is not current-account workflow success. Latest assets may
  arrive later; retain real as-of/confirmation/order expiry and do not fabricate
  current facts to pass freshness gates. Older staging-only/unassigned notes
  below describe history, not a reason to repeat the completed handoffs.

- API evidence correction 2026-12-03: HTTP GET or a preflight is not necessarily
  database-read-only. The installed allocation getCurrentPlan upserts a derived
  PortfolioExposureSnapshot, and its input hash includes the as-of date, values
  and fund snapshot identity. Record "no direct host DB access/account fact edit"
  separately from "no database writes"; do not claim the latter from HTTP method.
  Date/valuation drift may invalidate a plan without trades, but do not invent
  this as the unique cause of a particular hash change. Use scoped FAMS preview/
  regeneration and distinguish it from choosing a new policy. This observation
  grants no arbitrary write permission and requires no per-request full backup.

- Recovery execution lesson 2026-12-03: injected fixture success is not proof of
  the real CLI/child authorization handshake. bootIdentity is a structured
  {bootId, network} object; compare validated contents across JSON/IPC, never
  object references. The first native recovery child failed this check before
  calling the installed SQLite backup use case (empty target, no resource event).
  Preserve that failed child/attempt, bind any exact preflight-only continuation
  to its original identities, and count actual backup entry separately. Never
  delete an attempt or rerun an already-entered/unknown backup as "transport
  recovery". A minimal real transport/structured-value control replaces more
  fake-only assurance; it is not a new human gate, stage or run quota.

- User continuation 2026-12-03: L0 owns routine Orca workspace creation/reuse,
  task delivery and ordinary transport recovery; do not turn these into repeated
  human setup/approval requests. Reuse the existing engineering/research spaces;
  production remains at the original canonical root, with the separate production
  checkout explicitly staging only. This does not lift the S-B workset gate or
  data/research/production/trading boundaries. The proved ENOENT cause was passing
  a Linux literal to a Windows CLI file reader: this session's orca-ide bridges to
  Windows orca.exe and forwards --body-file unchanged. Convert CLI-read file paths
  with wslpath -w (including UNC for native WSL files); keep actual worker roots
  inside the spec as Linux absolute paths. Confirm the same technical file exists
  on the reader's host before dispatch. Do not edit Orca's global launcher, clone
  payloads or replace task identities to solve a path mismatch. The user-directed
  corrected send succeeded as ctx_b112415abec5/task_00faf69879b3; original failed
  send and all prior candidate/attempt history remain. A ready receipt is delivery,
  not proof the worker's implementation or production execution has passed.

- Latest user path clarification 2026-12-03: keep the existing production root
  /mnt/c/workSpace/financial-asset-manager, its authoritative DB and the two original
  position/volatility sessions in place. Develop/test in the native engineering
  and research spaces, with separate DBs. The newly created fams-production
  checkout is unassigned/staging, not a DB destination or accepted runtime.
  Workspace grouping does not prove data isolation; never force two Git worktrees
  onto the same directory or claim transparent session movement without support.
  The initial isolation candidate was rejected on reproducible guards/install-test
  defects and corrected by the same Codex. Installed guards and the later real
  backup/lock recovery/service startup have since passed; current business
  preflight blocks and the still-unfinished UI session regrouping remain separate,
  as recorded in the latest checkpoint. Pure code installation
  uses code recovery, not an unconditional fresh whole-DB backup. Subsequent
  actual DB-risk or exact stale-lock recovery retains its applicable protection.

- User implementation authorization 2026-12-03: complete the bounded production
  isolation, database/runtime separation and sibling production workspace, then
  transfer/resume the position and volatility agents there and supervise one run
  each using their latest facts plus the user's unchanged-assets confirmation.
  See docs/audits/platform-productization-2026-11-21/PRODUCTION_ISOLATION_EXECUTION_20261203.md.
  This supersedes the previous turn's documentation-only/no-migration boundary
  for this package. Freeze actual targets/manifests and recoverability, obtain
  workflow-owner releases and serialize live maintenance before execution; do not
  repeat ordinary permission requests. No trade, silent financial overwrite,
  new research domain, unrelated cleanup or S-B resource expansion follows.
  Use supported Orca workspace/session operations; a fresh agent is not the old
  session, and no transparent move is claimed without actual evidence.

- User production/development separation and workflow autonomy 2026-12-03:
  follow [the current boundary decision](docs/FAMS_PRODUCTION_DEVELOPMENT_BOUNDARIES.md).
  Position and volatility owners have standing authority to develop their own
  modules, verify and publish accepted scoped maintenance patches, and diagnose/
  recover existing production services without repeated L0/per-file/PID approval.
  Respect existing writers and stage human gates; coordinate shared code, financial
  invariants and the single shared-service maintenance executor. Mainline candidates
  stay in isolated development until their promised scope is accepted, then publish
  compatible code/config/migrations, never development databases over production.
  The two workflows share one authoritative production ledger through FAMS use cases,
  not separate copies to merge later. Healthy runs, scoped business requests and
  ordinary unblocked startup do not require a fresh full backup. Code-only changes
  need code/config rollback, not an automatic database copy. Data-risk actions need
  a matching recoverable plan; reuse applicable existing recovery points instead
  of one backup per owner. This supersedes recovery-only delegation and repetitive
  exact-action approval for ordinary scoped workflow maintenance, not destructive
  DB recovery, active-lock removal, new account/data/research/trading permission.
  Current production paths/configuration are historically mixed; this policy is
  not evidence that physical/runtime separation or new guards are deployed.

- User workflow-recovery delegation 2026-12-03: position/volatility workflows
  may recover the existing FAMS services when the user triggers those workflows,
  within [the scoped recovery rule](docs/workflows/WORKFLOW-service-start-recovery.md).
  The user's words and the exact volatility plan/authorization are fixed there;
  this is not permission for arbitrary deployment, SQL/repair, research or trading.
  Reuse healthy services. One recovery owner only: an active launcher lock,
  backup or maintenance holder means WAIT_OTHER_OWNER, never lock stealing or
  concurrent startup. A stale service-start lock needs actual identity/holder
  proof; a DB writer lock additionally needs its exact authorized plan/hash,
  recoverable verified backup and final CAS. Archive only that proved stale
  object, not live locks or WAL/SHM. Use the existing reviewed lifecycle and
  health/scoped API checks, preserve failed recovery evidence, and do not infer
  data freshness or workflow acceptance from startup. L0 remains sole writer
  of shared AGENTS/workflow/REGISTRY; owners may update their scoped documents.
  This rule records authorization, not completed recovery or deployed new code.

- User approval after plan review 2026-12-03: S-B complete delivery and independent
  S-C/S-D parallel work are approved. This turn first executes the exact exported
  storage selections and prepares the long-running Goal, not a new product run.
  See the current checkpoint and FAMS_ROUTE_A_OUTCOME_GOALS.md's approved S-B
  continuation. Old DOCUMENT_PLANNING_ONLY statements below describe the earlier
  lead planning Tasks, not a reason to re-request this stage approval. New
  economic inputs/trials, production changes and trading retain their exact scopes.
  Storage scope now follows the user's Downloads selection JSON (12 KEEP,
  18 DELETE), with production/in-use/unique required evidence protections and
  metadata CAS. Unselected objects are not newly disposable. The approved batch's
  safe deletions and deferred objects are in SA_USER_SELECTION_DISPOSITION_20261203.md
  under the existing platform storage audit directory. Do not repeat deletion.

- User two-workspace direction 2026-12-03: L0 coordinates architecture, final
  acceptance/correction, resources and cross-lane queues; a dedicated engineering
  lead Codex in native `fams-platform-g1` and research lead Codex in sibling
  `fams-strategy-research` own detailed design, bounded child Codex/Claude
  delegation, implementation/research and self-verification after approval.
  CURRENT REQUEST IS DOCUMENT_PLANNING_ONLY: create/reuse workspaces and prepare
  revised plans/Goals for user review, then activate each existing S stage only
  on its approval. Do not start new product code/economic trials from the lead
  planning Task. See orchestration v1.5 section 0 and master plan section 5.
  Inside an approved outcome no per-dispatch human gate is added. Each managing
  Codex has at most five active Claude windows; independent child Codex pools
  are not summed into a project-wide cap. Preserve original attempts/exposure,
  single-writer ownership, serial heavy resources and data/production boundaries.
  Queues remain in the existing checkpoint; no new stage numbering, duplicated
  ledgers, large directory migration or implementation by L0 as the default.

- User storage-review clarification 2026-12-03: the current storage task is inventory and one
  self-contained HTML for the user's review only. Do not delete, compress or transfer further
  payloads under this task. Cover newly discovered FAMS-exclusive recovery/source/workspace
  roots and the current J archive; explain shared/reparse coverage limits. User review choices
  are local report data, not automatic filesystem execution. Earlier completed moves remain
  historical facts; do not repeat them or imply this request authorizes another batch.

- User browser-resource amendment 2026-12-03: controlled S-B/S-F browser verification may use
  TasksMax=192 instead of 96. Keep 2 CPU, 4GiB memory, zero swap, the existing per-entry timeout,
  disk/isolation limits, owned-scope identity and first-resource/dump-event stop rules unchanged.
  This does not raise non-browser engineering/research limits or authorize production, data,
  strategy qualification or trading actions. Preserve failed 862 and all original attempts.

- Existing read-only bootstrap correction 2026-12-03: do not equate read-only with GET-only
  when the frozen presentation contract already permits the exact local session bootstrap.
  Integration contract section 5 and LIVE-01 allow same-origin empty-body research-history/session
  POST for a short-lived, nonfinancial read identity; it does not access the business DB or grant
  actual-account scope. Reuse that authorization rather than inventing a new credential/user
  approval gate. Preserve strict origin, request bounds, scope and no-financial-write checks;
  do not generalize this exception to arbitrary POSTs, account grants, research runs or trading.

- Bounded-review execution correction 2026-12-03: task specs must name the exact working
  root and artifact paths. Read those paths first; a missing file is not permission to run
  `find /`, scan other projects or substitute an old deployed bundle for a development
  candidate. Resolve root/path discrepancies within the assigned roots or report the exact
  missing item. L0 supervises actual commands and corrects drift before accepting a review;
  this adds no approval gate, run quota or requirement to rescan unchanged evidence.
  If a read-only reviewer lacks the required patch tool, return the complete review text
  through its existing Task; L0 preserves the original text and persists it with apply_patch.
  Do not search the system for a tool, silently use shell redirection, or turn report storage
  into another review/permission gate. Record actual scope/editing deviations truthfully.

- Integration-review scheduling correction 2026-12-02: finish known same-scope wiring before
  freezing a stable package for independent review. Preserve tested source/failures, not an
  artificial whole-project wait behind an intermediate review of files that still must change.
  Superseding an owned review requires supported stop and proven exit; an interrupted review
  is not accepted, and neither attempts nor final review/human/production gates are reset.
  Current exact handoff and writer board remain in the platform checkpoint.

- Browser resource incident 2026-12-02: read SC_BROWSER_RESOURCE_INCIDENT_20261202.md in the
  platform audit root before resuming browser verification. The seven failed timeout fixtures
  and unfinished native delta are not an accepted candidate. Piped WSL crash capture produced
  host dumps despite ulimit -c 0; do not infer no host effect from empty Linux core directories.
  Do not rerun the failed profile or keep varying flags after cgroup fork rejection. First
  statically resolve task/thread/profile compatibility and host-dump containment; use pure
  controls meanwhile. No global core_pattern/WSL setting, VHDX compaction or foreign-process
  stop is implied. Cleanup/hash tasks may consume only their exact allowed object metadata;
  do not hash entire backups or expand disk scans when a task forbids those reads.
  Follow-up: whole-backend TypeScript checking is a heavy type-graph workload, not a pure
  syntax probe. Node/Prisma/compilers and unshare can also trigger WSL host dumps on heap or
  virtual-memory failure. Use a proven fitting profile and stable affected scope; preserve
  failures and stop that path instead of repeating it or silently raising limits. Dump
  detection does not prove disposal ownership; source review may continue independently.

- User development-lead authorization 2026-12-02: this Codex is the sole FAMS development
  coordinator and may create/recover/reclaim project workers and workspaces, grant/revoke
  bounded development file/use permissions, and adjust development workflow without repeated
  per-dispatch approval or an extra agent/research-qualification certificate. Remove redundant
  development-entry gates; incomplete research qualification must not block independent
  integration, display or offline engineering. Keep truthful research/use labels, account scope,
  conservation, CAS/idempotency, writer ownership, isolation and actual acceptance evidence.
  The user's "I have approved" accepts the immediately pending exact controlled integration
  request c5af399a, not arbitrary production actions. See
  docs/audits/platform-productization-2026-11-21/SC_CONTROLLED_INTEGRATION_AUTHORIZATION_20261202.md.
  Its preflight/backup/98-row install/legacy handoff/recovery/limited display/live checks need no
  further per-file/PID approval. Do not turn this into alpha qualification, new protected inputs,
  financial mutation, arbitrary SQL/DDL, new MCP registration, credentials or broker/trading authority.
  The initial authorization turn requested a progress report and next prompt only; that was a
  historical turn boundary. The user subsequently activated the continuing Goal, which now
  authorizes execution of this same approved integration/recovery package. Follow the latest
  checkpoint and live Goal, not that old report-only boundary. Reuse S-A..S-F and original
  attempts; no new stage, repeated same-scope approval or blanket guard removal.

- User storage-cleanup authorization 2026-12-01: coordinate FAMS research/development owners
  to remove verified abandoned/obsolete artifacts and redundant retired databases/backups on WSL
  and Windows. Apply docs/FAMS_STORAGE_CLEANUP_PLAN_2026-12-01.md inside existing S-A, not a new
  stage. Exact owner, references, writer inactivity and recovery purpose must be established;
  age, failed status or no open handle alone never proves disposal is safe. Protect every
  production/in-research/in-use database, sidecar, lock, unique evidence and required recovery
  point. Unknown objects stay untouched while independent safe batches proceed. Consolidate
  exact deletion/archival lists and record actual freed space; no repeated per-file human gate
  for verified in-scope waste. No bulk glob/git-clean, live DB maintenance, shared-cache purge,
  WSL shutdown/VHDX compaction or production restart follows from cleanup permission.

- User research-coordination correction 2026-12-01: actively advance five-strategy research
  alongside platform engineering in the existing S-A..S-F roadmap. Every outcome plan and
  checkpoint must name both lanes, actual owners/handles (or UNBOUND), the next substantive
  artifact, the exact blocked operation and independent permitted work. Status checks, messages
  and reviews are not new research results. Apply workflow section 2's dual-track rule and
  orchestration section 5.2; the master plan section 6 owns the research inventory. A local human,
  data or qualification gate must not stop unrelated research preparation or engineering.
  Reuse existing coordination authority; do not repeatedly request blanket delegation approval.
  New economic trials, protected inputs, acquisition and production still need their exact scope;
  no same-sample retuning, C0/R1 reset or qualification promise. ETF's 756-session proposal is
  unapproved, not an automatic mandatory project wait. Research isolation serializes heavy runs,
  not all design/module work. Do not add worker targets, run/hour quotas or another stage/ledger.

- User parallel-delivery review 2026-12-01: implement delegation in actual bounded packages,
  not only reviewer windows. Use the existing native platform integration workspace; its old
  `fams-platform-g1` path is not a retired stage or permission to delete its dirty overlay.
  The current file/owner/dependency board is in the platform checkpoint and the 2026-12-01
  parallel delivery review. Codex-owned post-R1 fixes may be handed to a named L1 Codex only
  after exact writer release; this never authorizes another Claude correction. Use Claude for
  unstarted authorized implementation packages or independent read-only review, not quota-filling.
  Parallelize disjoint complete modules and research-status handoffs; serialize shared routes,
  stable affected regression and publication. Reuse reviewed publication/recovery tools instead
  of copying an installer for each bug. Retired workers are reclaimed by verified lifecycle;
  delete no workspace with active ownership, unique changes or unpreserved evidence. Keep S-A..S-F
  and original attempts; policy or strategy qualification waits block dependent actions only.

- User acceptance/scheduling amendment 2026-11-30: the user accepts the functionality they
  experienced, but explicitly rejects the current interaction quality. Reuse that functional
  acceptance; do not ask for the same unchanged sign-off again or infer untested account branches,
  strategy qualification or whole-PRD completion. Prioritize remaining S-B/S-C/S-E functionality
  and authorized S-D work; finish S-F functional integration/performance data paths before its
  consolidated interaction-polish package and final human UX gate. No new stage/Goal numbering.
  Cosmetic/density/navigation presentation and perceived-loading polish remain an open S-F backlog,
  not a reason to stall independent functions. Wrong-account context, hidden confirmation/risk,
  inaccessible essential actions, lost results, duplicate writes, timeouts and workflow failures
  are functional defects to fix now, even if found in the UI. Preserve original evidence/attempts,
  actual served checks and all data/research/production/trading boundaries. The canonical UX
  backlog and final journeys are in FAMS_MAINLINE_UX_DEVELOPMENT_ACCEPTANCE_PLAN_2026-11-23.md §0.

- User data-access amendment 2026-11-30: business reads/corrections follow user -> Codex ->
  FAMS scoped API/use case -> database. Do not use host Prisma/direct SQL for business edits or
  add an arbitrary SQL/table-write endpoint. Existing scope, CAS, confirmation, transactions and
  financial audit remain. Record maintenance/Agent requests and outcomes privately and review
  data-access necessity at stage exit; do not claim every system SQL is audited by that log.
  User explicitly authorized preservation then removal of the exact stale writer lock pinned
  a802430751a1eedf8f8e3acdae8a9c7a53967515e9b3a37b568e9d4521d2651d and restarting original
  FAMS read/write services after safe preflight/backup. This is not authority to clear other
  locks, bypass active writers, restore an old database over new facts or expand research/trading.

- User direction 2026-11-29: known accounts default to transition management; deliver a dynamic
  current-to-target migration plan within original S-B, not just transition labels. PRD owns the
  semantics; docs/FAMS_ACCOUNT_TRANSITION_PLAN.md contract 5.1 is frozen and implementation is active.
  Read the current checkpoint and SB_TRANSITION_PLANNING_IMPLEMENTATION_BINDING_20261129.md. Preserve
  existing holdings/role/strategy identities, cost/losses and old acceptances. Settlement precedes
  funding; cross-account transfer intentions are not destination cash. Transition policy is not
  alpha qualification or a sixth strategy. Freeze/review this contract gap before product edits;
  no new stage/C0/R1, implicit production write, automatic transfer, order or trading permission.

- Execution clarification 2026-11-29: platform engineering must not require the user's complete
  personal holdings plan or fixed future trades. Freeze interfaces/invariants/acceptance contracts,
  not evolving personal investment decisions. Use authorized as-of snapshots for reproducible real
  checks; version later facts/policies/roles and invalidate only affected advice/tests. Missing facts
  block the operation that needs them (including relevant shared-cash/risk coverage), not unrelated
  engineering. Pending business choices, stage human acceptance, strategy qualification and agent
  transport are separate states. Do not invent choices or waive the existing human/production gate.

- User decision 2026-11-28: accept platform capabilities separately from strategy activation.
  Continue original S-B; do not require PP/ETF economic qualification to finish independent account,
  ownership, budget, fact/reconciliation and platform UX work. Preserve original SB-09 qualified
  positives as pending strategy-activation evidence under existing S-D/S-E; never mark them passed
  from correct blocking behavior. Read the approved acceptance amendment in the control root:
  docs/audits/platform-productization-2026-11-21/SB_PLATFORM_STRATEGY_ACCEPTANCE_AMENDMENT_20261128.md.
  Real platform data/required flows, financial invariants, actual served checks, human exit and all
  existing data/research/production/trading scopes remain. No new stage or C0/R1 reset. The current
  S-B prompt is in FAMS_ROUTE_A_OUTCOME_GOALS.md; old all-strategies-positive exit dependencies are superseded only in this scope.

- User direction 2026-11-27, budget option A: PRD sections 3.1/3.2/5.1 own the account,
  strategy, core/swing role, management-state and unified-plan semantics. Core plus swing exposure
  shares one strategy ceiling, including confirmed budget attribution of legacy transition slices;
  budget attribution is not research qualification or management acceptance. Do not invent a sixth
  strategy, another stage, parallel ledger or per-role capital allowance. Existing volatility
  workflow remains with its owner until an explicit handoff. The initial approval was documentation
  only; the user subsequently resumed the original S-B Goal. Read the newest checkpoint: freeze
  the approved contract-gap delta before implementation, preserve the original writer/C0/R1,
  and do not infer new research, data-consumption, production or trading authority.

- User tool-recovery authorization 2026-11-27: autonomously diagnose and recover ordinary
  Orca/Codex/Claude launch, resume, routing and transport faults affecting exact coordinator-owned
  tasks; do not request repeated recovery permission. Use supported same-Task stop/retry/release,
  prove predecessor exit before replacement, and preserve original failure/candidate/research ledgers.
  Do not bypass custody, identity or circuit-breaker refusals, change account/security credentials,
  stop unrelated/user-owned agents or production, or infer data/research/trading authority.
  Escalate only unavoidable external secrets/MFA or material authority/cost changes.

- User process amendment 2026-11-27: delegate complete bounded work packages by default.
  L0 coordinates architecture, interfaces, dependencies and final acceptance; L1 owns module
  delivery/integration; L2 ClaudeCode implements exclusive file sets and local tests. One writer
  per component does not mean one executor for the entire project. See workflow 1.9 section 2
  and orchestration specification v1.4 section 5.1. This documentation update does not resume
  the paused S-B Goal, transfer its existing writer or reset C0/R1.

- User decision 2026-11-24, option C: continue the complete S-B outcome without an
  ordinary engineering cumulative-hour entry gate. Preserve historical effort and run ledgers;
  unknown past effort is not zero, but it no longer blocks ordinary in-scope implementation/tests.
  Serial resource isolation, stage human acceptance, C0/R1, research/data/production/trading
  boundaries remain. This supersedes the old S-B 8-hour balance and pending 60-hour request.

- User route approval 2026-11-24: master plan v1.4 section 5 owns the approved outline,
  outcome Goals and conditional estimates. S-B first, S-C remaining consumption and S-D
  research decisions independently, qualified S-E adapters, then S-F integrated UX/acceptance.
  Use the current S-stage prompts in FAMS_ROUTE_A_OUTCOME_GOALS.md, not historical G prompts.
  Estimates are not run quotas or automatic resets of prior cost, C0/R1 or research authority.
  Bind the exact contract/input/writer in the checkpoint before implementation; no per-test approval.

- User priority 2026-11-24: prioritize the minimal complete account/strategy/manual-planning
  workflow and five-strategy research over frontend polishing. Defer the reported invisible
  workflow edges to the consolidated UX backlog; confirmed-position strategy editing is a
  core S-B workflow defect, not cosmetic. Keep the original failed/pending UI acceptance.
  User confirmed all five amounts (permanent 400k, QQQ 30k, ETF 20k, dividend 20k, leader 10k)
  are RMB final target ceilings, phased rather than immediate purchases, not account facts or
  capital authority. The accepted legacy-holdings transition belongs to the existing master plan:
  preserve original holdings/cost/losses, separate research candidates from qualified strategy
  assignments, count existing market value against ceilings, and keep unassigned/excess holdings
  in total risk. Do not force liquidation or promise recovery. Missing security codes stay unknown;
  the planning approval does not authorize portfolio writes, research scope expansion or trading.

- User delegation 2026-11-22: the FAMS coordinator may coordinate and receive handoffs from all
  five strategy programs, including the existing QQQ, leader and dividend Codex windows.
  Confirm current owner/stage/active writers before new dispatch. This supersedes the old
  organizational ban on contacting those three, not their research/data/production boundaries
  or the current two-strategy stage allowlist. See the orchestration specification v1.4.
- Read this file before planning, editing, delegating or running mutating commands.
- Then read the full workflow, the current stage checkpoint and the stage's frozen contract.
- For FAMS platform coordination, also read the Outcome Compass (section 0) in
  `docs/FAMS_COORDINATED_RESEARCH_ENGINEERING_PLAN_2026-11-22.md`. Keep each task attached to
  its complete user outcome and next tangible artifact. The plan owns sequence/responsibilities;
  the checkpoint owns actual state/authority. Do not replace the overall objective with a parser,
  hash, screenshot or small bug Goal; reuse accepted work and stop polishing after acceptance.
- User consolidation 2026-11-23: `S-A` through `S-F` in the coordinated master plan are the only
  platform outcome stages. `G` labels are historical prompts; the former `W` sequence is retired
  as a separate roadmap. Module documents specify implementation/tests, not a new stage order.
  Keep account, research, advice, MCP and unresolved acceptance work in the master inventory;
  amend that plan explicitly before any genuinely new outcome stage. Never reset original attempts.
- A prompt file is not an authorization by itself. The current checkpoint must name the prompt,
  implementation owner, allowed scope and remaining candidate/correction budget.
- A later checkpoint supersedes an earlier prompt or authorization. Never execute a stale handoff.
- Renaming a run, moving work between `scratch/` and `runs/`, changing agents, or discovering an
  external blocker does not create a new stage or reset its correction count.

## 1. Separate work by type before changing code

Classify every finding as exactly one of:

- `implementation_defect`: code violates the frozen contract; fix in the current stage.
- `contract_gap`: required behavior was never specified; Codex updates the contract once before
  implementation continues.
- `external_blocker`: market data, credentials, provider or clock state is unavailable; report it
  and continue unrelated work. Do not rewrite correct code.
- `production_incident`: production integrity or availability is uncertain; freeze affected
  production activity and follow the incident workflow.
- `new_scope`: useful but not required for the current gate; create a later stage.

Never turn an external blocker or production incident into repeated code rework.

Keep historical import correctness, research qualification, current-account readiness and
production authority separate. Missing original attestation does not reopen accepted reader
work or block unrelated authorized engineering. Changing a frozen dependency still needs an
explicit approved scope change; never claim a missing qualification passed.

## 2. Freeze the contract before implementation

Every stage must define before coding:

- objective and non-objectives;
- allowed components and forbidden actions;
- invariants that must not change;
- happy path, failures, concurrency and cleanup behavior;
- exact acceptance tests and required evidence;
- terminal development or human gate.

After freeze, do not expand acceptance criteria unless Codex explicitly records a genuine
`contract_gap`.

## 3. One candidate, one correction maximum

- ClaudeCode produces one complete implementation candidate, not multiple partial deliveries.
- Codex inspects the code and returns one consolidated acceptance decision.
- ClaudeCode may receive at most one consolidated corrective round (`R1`).
- If R1 still fails, Codex owns the root-cause fix or redesigns the work as a new stage.
- Do not create automatic R2/R3/R4 loops or pass the same defect repeatedly between agents.
- The immutable attempt sequence is `C0 -> review -> optional R1 -> final review`. Scratch packages,
  withdrawn publications, blocked profiles and replacement run IDs remain part of that sequence.
- `BLOCKED_EXTERNAL` pauses work; it does not refund C0 or R1. When the blocker clears, the current
  owner resumes at the same state. If R1 has already been used, Codex remains the implementation
  owner.
- A new stage is valid only when its objective or frozen contract materially changes. It must not
  be used to relabel unresolved defects from the previous stage.

## 4. Clear ownership and safe parallelism

- Task output paths must be explicit absolute paths, not "this directory" or a bare filename.
  A spec-file's location does not change the worker cwd. Preserve a misplaced returned original
  and its hash; bind its actual path before acceptance instead of declaring the report missing
  or reopening an already completed review. Correct the next handoff path within the same Task.

- Dispatch authorized complete independent modules as soon as interface, actual file ownership
  and local acceptance are clear; do not wait for whole-stage design, unrelated maintenance,
  economic qualification or another human dispatch gate. Use Claude for unstarted permitted
  implementation and independent review, Codex for integration/post-R1 fixes. Record real
  packages or exact blocked reasons in the existing board; no window-count target or reset.
- Only one implementation owner may edit a component during a stage.
- Delegate a complete multi-step package with clear interfaces and non-overlapping actual files;
  record a brief reason for direct L0 implementation of a tiny task or difficult cross-module fix.
  Do not add a per-dispatch human approval or a worker-count target. Typically use 1-3 useful
  Claude tasks; each managing Codex may have at most five active Claude workers,
  including Claude-spawned Claude children in that same pool. Independent module
  Codex pools are not aggregated into a project-wide cap.
- Workers share the stage's single C0 and optional consolidated R1; changing workers creates
  neither another candidate nor a correction allowance. Existing stage-specific owner and
  Claude restrictions prevail until a valid explicit ownership/scope amendment is recorded.
- Parallelize independent design, handoff and read-only review; serialize resource-heavy runs
  under their existing limits. Workers run local tests; the integration owner runs the final
  affected regression once on stable bytes, not once per worker or small edit.
- Record actual handles, state, artifact, blocker and next action in the existing checkpoint.
  A planned worker is not a started worker. Recover tool failures through supported paths;
  do not bypass dispatch refusals with replacement identities or stop unrelated authorized work.
- Other agents may perform read-only review, but must not modify overlapping files.
- Never let parallel agents operate on the same mutable database.
- Preserve unrelated dirty worktree changes; do not reset, clean, stash or overwrite them.

## 5. Test efficiently and truthfully

- User decisions 2026-11-22/24: ordinary in-scope engineering has neither a numeric launch
  quota nor a cumulative-hour entry gate and needs no per-run permission. Keep an append-only
  effort/run ledger, serial resource limits and evidence-based stop rules. This does not
  reset candidate/correction counts, strategy-search trials, paid/network or production authority.
- During implementation, run targeted pure/component tests on disposable databases.
- Run affected integration tests only for changed boundaries.
- Run the full regression once on the final candidate, not after every edit.
- Each critical invariant needs one positive test and one falsifying test.
- Use injected clocks and relative fixtures for time-dependent behavior.
- Report network and production-dependent checks separately from deterministic regressions.
- `passed` means every mandatory deterministic condition passed. A blocked required suite must be
  reported as blocked, never passed.
- Do not weaken assertions or change economic behavior just to make a test green.
- Follow the execution-efficiency rules in the full workflow: prove a minimal end-to-end slice
  before scale; reuse accepted components and run only tests invalidated by the current change.
- If two large runs expose the same failure class, build a small reproducer before another large
  run. Consolidate known failures, keep reports bounded, and preserve complete stdout/stderr.
- Count progress by accepted data/research/product artifacts, not elapsed time or test totals.
  Stop optimization after acceptance; optional frameworks and extra checks are later scope.
- Reuse unchanged accepted artifacts and user acceptances. Before rerunning, name the changed
  input/component/meaning, invalidated invariant and smallest deciding test in the existing log.
  Session/path/report changes alone do not justify full historical reruns or repeated signatures.
- Deliver one useful user outcome with internal work packages, not a new Goal for each parser,
  hash, chart or audit. An explicitly approved bundle may combine unstarted planned packages;
  never silently remove an existing human gate or refund consumed attempts. See workflow 11A.
- Follow `docs/FAMS_LOCAL_CONFIRMATION_POLICY.md`: trusted local cooperation and one batch
  confirmation. Do not add independent issuers or anti-agent signature guarantees the user
  removed. Scope, CAS, financial conservation, idempotency and transactions still apply.

## 6. Acceptance responsibilities

Codex acceptance consists of one pass:

1. inspect implementation rather than trusting the return report;
2. verify the highest-risk claims with targeted negative controls;
3. run risk-proportional affected regressions;
4. obtain one independent read-only review;
5. publish one complete finding list.

Valid outcomes are: `ACCEPTED`, `CORRECTIVE_R1`, `BLOCKED_EXTERNAL`, `INCIDENT`, or `REJECTED`.

Before returning `CORRECTIVE_R1`, Codex must publish the complete known finding set. A later defect
that should have been found in that consolidated review is Codex-owned; it does not authorize a
second ClaudeCode correction.

Every handoff must state:

- stage and immutable attempt number;
- implementation owner and read-only reviewers;
- frozen contract and changed-component allowlist;
- input identities/hashes and forbidden data boundaries;
- success, failure, timeout and blocked terminal states;
- exact remaining correction and formal-candidate budgets.

## 7. Production is a separate authorization boundary

- User amendment 2026-11-24: the coordinator may repair frontend pages within the already
  approved feature outcome without asking for per-file permission. This includes the DailyReviews
  explicit-preflight fix. Record exact affected files and tests in the current checkpoint;
  do not expand backend, database, research, MCP, trading or engineering-cost authority.

Development completion never authorizes a production action. Production mutation requires an
applicable human authorization (including the standing scoped workflow-maintenance
grant above), not another approval for each already-covered action, plus:

- exact target identity;
- risk-appropriate recovery: exact code/config rollback for code-only maintenance;
  applicable verified database recovery point for data-risk operations, not a new
  full database copy for every routine run/start/publication;
- quiescence/holder evidence where applicable;
- immutable mutation plan and expected effects;
- rollback and post-change verification.

For FAMS frontend operations, the user granted continuing authorization on 2026-11-21;
see [`669_FAMS_FRONTEND_CONTINUING_AUTHORIZATION.md`](docs/audits/qqq-research/669_FAMS_FRONTEND_CONTINUING_AUTHORIZATION.md).
Within a user-requested feature and the current stage scope, frontend publication, stop/start,
self-check and necessary rollback do not require repeated permission. Freeze each exact plan,
verify backup/ownership and test the actual served result, then remind the user to perform human
acceptance after each execution. This does not authorize backend, database, research-unit, trading
or unrelated research actions, or waive a stage component boundary.

During a production incident:

- stop nonessential scans and writes to the affected database;
- preserve main/WAL/SHM/lock files;
- do not delete or rename locks or sidecars;
- contain, capture, classify and decide before requesting repair authorization;
- never promote old diagnostic evidence into a current production authorization.

## 8. Required candidate return

User stop-report requirement 2026-11-27: every deliberate stop must follow the Structured Stop
Report in workflow section 7: current research/engineering/account/deployment/human status,
complete existing plan and actual GAP, blockers/impact/alternatives/costs, a long-running next
outcome prompt only when unblocked, concrete Windows review paths/steps when human work is ready,
anti-loop root cause and plan correction when needed, and the actual stopping reason.
Do not turn this reporting format into new stages, repeated acceptance or execution authority.

User reaffirmation 2026-12-01: apply this to small accepted batches and orchestration-message
close-outs too, not only major handoffs. Do not end with only a local pass or "continue the plan".
Keep all six report categories visible; say no new research, not ready for human acceptance,
or cost unknown when that is the evidence. Show the complete S-A..S-F outline compactly and
connect the local result to the remaining GAP. Local blockers must not become global stops;
never give an unconditional run-to-green Goal when required dependencies remain blocked.

When returning a local review document (especially HTML or Draw.io), always provide its concrete
Windows absolute path in a plain code block, not only a Markdown link or WSL `/mnt/c/...` path.
Resolve the actual mapping when needed; this repository is under `C:\workspace\financial-asset-manager`.

Every implementation candidate must report:

- frozen contract version and exact changed files;
- commands run and truthful pass/fail/blocked outcomes;
- persisted counts, hashes or identities supporting critical claims;
- known limitations and the next gate;
- forbidden actions that were not performed.

Do not append DLV3 coordinates or roadmap-completion percentages to user-facing responses.
When status matters, state the actual evidence delivered, unresolved blocker and next decision in
plain language. Historical coordinates may remain in sealed records but are not current progress.
Progress reporting is scoped to the active research program; include cross-program status only
when explicitly requested.

User file-path preference (2026-11-22): when returning local reports, HTML pages or acceptance
materials, always include a copyable, complete Windows file path. Do not rely only on WSL/Linux
paths or clickable Markdown links, because the user cannot reliably open those from the Codex
terminal. For files on native WSL storage, provide the correct Windows UNC path for this distro.

Before asking a human to inspect a current page, run a target-environment self-check of the actual
served bundle, real API, critical interactions and required responsive widths. An isolated green
candidate is not a live acceptance candidate. If deployment or restart needs separate authority,
report `DEVELOPMENT_COMPLETE_DEPLOYMENT_AUTHORIZATION_REQUIRED` and do not claim that the current
page is ready for human inspection.

## 9. FSI-6A boundary and current database recovery state

- Do not send another FSI-6A rework to ClaudeCode automatically.
- FSI-6A development was accepted on 2026-10-26; no historical repair/rework prompt is active.
  Codex owns the current recovery diagnosis, not an automatic new repair attempt.
- Historical `INCIDENT` reports are not a current corruption diagnosis. On 2026-11-05 the user's
  recovery request authorized fresh containment/capture: the stable online backup passed full
  integrity and foreign-key checks, and ten protected workflow tables matched the source.
  See `docs/audits/production-incidents/DB-20261105-HEALTH/` and the current incident report.
- Current state: `DATABASE_HEALTH_VERIFIED_SERVICE_RECOVERY_GATE`; the exact remaining lock
  archival/service-start plan is `06-service-recovery-plan.json` in that evidence directory.
  Until separately authorized, do not rename/delete the lock, start production services, or
  convert the old incident into a repair action. No current database repair is indicated.
- Future H1-A (stop writers, preserve evidence, quiescent backup) requires human authorization.
- H1-B (`REINDEX` or another repair) requires another authorization based only on fresh H1-A
  evidence.

## 10. Historical DLV3 Gate 5 boundary

- Gate 5 is accepted at `P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z`; all C0/R1/Codex-fix and
  replacement budgets are consumed historical records.
- Do not execute any old Gate 5 R2, raw-open or replacement prompt. They are diagnostic evidence,
  not authority.
- Gate 5 accepted bytes and interpretation are immutable. Later work begins from Gate 6 and the
  current post-Gate-6 checkpoint.

## 11. Current DLV3 post-Gate 6 boundary

- Gate 6 is accepted at `P4-RUN-G6-CODEX-20261026T080500Z`; its bytes and interpretation are frozen.
- The post-Gate 6 productization contracts are frozen under
  `docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/`.
- Stage 7A (`DLV3-800`) is the next unauthorized gate: it may only build a development-only physical
  data candidate. Stage 7B (`DLV3-801..803`) stays blocked until Gate 7A is accepted and its exact
  input hashes are pinned. A prompt file alone is not authorization.
- Stage 7A/7B keep frontend, MCP, production scheduler, production DB, broker and order creation
  closed. Stage 7A also forbids performance; Stage 7B forbids network acquisition and schema changes.
- The final hold-out `2025-10-01..2026-09-30` remains unread. It requires a separate Stage 10 human
  authorization after releases, research, UI and shadow contracts are frozen.
- Stage 7, Stage 8 and Stage 9A each use one C0 and at most one ClaudeCode R1. There is no R2; after
  R1, Codex owns any remaining root-cause correction.
- “Realtime” means forward-shadow/manual-planning until a separate Gate 9B production authorization;
  it never implies order transmission or auto trading.
- A user may explicitly authorize a hash-pinned serial development Campaign covering Stage 7A/7B/8/9A.
  This is a bundle of dormant, stage-scoped authorizations, not transitive acceptance. Each Stage still
  needs one candidate, consolidated Codex review, immutable acceptance receipt and an `ACCEPTED` verdict
  before the next authorization activates.
- Serial Campaigns stop on partial/blocked/incident/rejected/cancelled, owner overlap, hash drift or an
  exhausted R1 with remaining defects. Gate 9B, Stage 10, production, hold-out, MCP, broker and order
  capabilities can never be inherited from a development Campaign.

## 12. DLV3 research stop rules and Stage 17 boundary

- Gate 16 closes Stage 16 as a technically valid negative research result. U2 remains the immutable
  primary research baseline; X2 is the only qualification challenger; X3 remains descriptive only.
- Technical verification is not economic acceptance. A negative or baseline-only result closes its
  Stage and does not create an automatic right to invent another alpha family.
- The same development sample has no remaining strategy-search budget. A later Stage may not tune a
  threshold, factor, weight or overlay against the observed Stage 10..16 failures and then use that
  same sample as promotion evidence.
- Every research campaign must keep one cumulative trial ledger across Stage names. Renaming a
  hypothesis, risk wrapper or run does not reset multiple-testing or correction counts.
- Stage 17 is production qualification, not a new alpha search. It freezes the X2 score/rank bytes and
  may add only the preregistered diversification wrapper. Historical qualification may use exactly one
  previously unopened physical window; forward qualification may use only facts after 2026-09-30.
- Stage 17A and 17B require separate checkpoint authorization. The frozen plan does not authorize
  network acquisition, implementation, shadow service start, scheduler start, production database,
  MCP, broker, order creation or capital allocation.
- A 20-trading-day shadow can establish operational readiness only. It cannot establish alpha. Any
  micro-capital pilot is a separate Stage 18 production authorization with exact account, capital,
  backup, rollback and kill switches.
- If the one Stage 17 challenger fails independent history or forward hard breakers, it is retired.
  Do not create a replacement challenger on the same evidence.

## 13. Research must not affect volatility and position workflows

- Follow `docs/RESEARCH_RUNTIME_ISOLATION.md`. New offline research, backtests and research
  development commands must use `bash scripts/research-sandbox.sh JOB_ID -- COMMAND ...`.
- Production Prisma, business database/sidecars/locks, business queues/schedulers and mutable
  workflow caches are not research fixtures. Never import application modules on the host and
  attempt to isolate them afterwards by changing DATABASE_URL.
- Keep the main project view read-only for research; write artifacts, disposable databases,
  builds and caches only to the task's native Linux `/work` directory. Preserve unrelated work.
- Network acquisition requires its own provider-bound isolated contract; never bypass the
  offline sandbox with host commands or use the live business API to unblock research.
- Research pages/APIs read sealed results. Long computations run outside the normal API process;
  they must not mutate the position/volatility workflow tables, rules or execution state.
- Integration, deployment and database recovery remain distinct scopes. Do not start/stop
  production services or silently alter normal workflow settings during research acceptance.
