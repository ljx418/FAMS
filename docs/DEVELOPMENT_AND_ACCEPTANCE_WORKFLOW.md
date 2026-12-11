# Financial Asset Manager — development and acceptance workflow

**Version:** 1.12  
**Effective date:** 2026-12-04  
**Status:** Approved process  
**Applies to:** strategy research, data pipelines, shadow execution, migrations and production operations

2026-12-07 单人运维：普通受控维护遵循
[生产研发边界第 3 节](FAMS_PRODUCTION_DEVELOPMENT_BOUNDARIES.md#3-两工作流常设授权与职责)。
独立审查验证代码和证据，不要求第二名生产执行者或签发服务。
保留发布追溯、运行身份、数据恢复及防重放检查；已冻结批次不得原地改守卫。

FAMS 本次待审顺序：原 S-B/S-C/S-D 可独立并行，先验真实本地 Agent 工作流和逐策略证据，
再在 S-F 验完整网页体验。最小现役确认/风险/读回不延期。每次验收注明平台/策略/生产分别是否成立；
同花顺三策略只管核心仓，原波动流程仅参与账户共享约束，不转移 writer。
唯一实施／验收表见统一总计划首页现行基线；本条为文档评审，不激活阶段。

2026-12-04 meaningful maintenance invariants: verify the origin and stability of
health fields before treating them as identity. A wall-clock-derived process
start estimate must not replace kernel generation/boot/net/listener ownership.
Keep the latter, scoped database health and task quiescence strict, and preserve
diagnostic samples without retroactively inventing a cause. Backups are real
effects: a backup-complete/pre-install interruption needs evidence-preserving
same-batch reuse, not the zero-effect retry or a second full copy. Inspect the
actual publisher's backup and profile-SHA checks together with adapter changes;
state any execution-tool identity compatibility separately from the unchanged
approved code plan. These corrections do not waive business expiry, production
data authority, exact provenance, code CAS or financial conservation.

2026-12-04 rollout-recovery completeness: before reusing a production maintenance
entry, include its no-effect failure and evidence-preserving continuation in the
same frozen contract. An occupied observation directory is not proof of code/DB
effects or a reason to ask for the same approval, but it must never be erased or
escaped by renaming the run. A same-batch resume must bind the exact prior journal,
prove no backup/service/code effects and released ownership, fresh-check original
bytes and identity, and append evidence without modifying the original failure.
Unknown/partial effects require their actual recovery path. Record typed transport,
HTTP/JSON and protocol/identity failures rather than merging all into a generic
message or retroactively explaining a failure from a later successful probe.
Keep the actual controller/production guards and original attempts. Consolidate
diagnostic and resume seams, then do focused nonfinancial controls and one stable
review; do not rerun accepted account/research journeys to repair tooling.

2026-12-04 maintenance compatibility: before an approved code installation,
review the maintenance tool's real dependency closure against current production
isolation, including canonical physical root, explicit production environment,
backup destination/manifest and failure-service recovery. A passing code CAS
does not validate those call sites. Pin updates require semantic review and
affected nonfinancial positive/negative controls, not accepting arbitrary current
bytes or disabling identity guards. Freeze the corrected tool and obtain one
independent read-only review; then continue the same approved code plan/run
without another user gate. Do not create backup copies to diagnose this seam,
rebuild accepted product candidates or reset original attempts.

2026-12-04 telemetry lesson: logger-shape unit fixtures are not end-to-end proof
that the actual launchServer call emits a log. Review the selected public entry
through its ProgressController/onCallLog hookup, not only a nearby logger helper.
Preserve a failed diagnostic assertion separately from passed product assertions.
Reuse accepted unchanged functionality; a missing optional telemetry channel must
not force full business reruns or block independent work with complete original
safety/closure evidence. Record a genuine dependency correction once before the
continuation. Do not relabel absent stderr as observed, weaken financial or visual
assertions, or bypass a real resource/dump/identity/cleanup failure.

2026-12-04 UI-driver correction: a test may be stricter about safety than the UI,
but its interaction preconditions must match the actual component. Check all
related remaining single/multiple selections, accessible value nodes, chart hover
and geometry/real-event assumptions together. A multi-select's dismissal belongs
before its hidden wait; a hover's changed pixel cannot invalidate an otherwise
freshly reverified real pointer point by itself. Keep precise value/tooltip/action
assertions. Two failures in one seam require a minimal reproducer before another
large affected run, not another full research/type/build cycle for each small edit.
Reuse accepted unchanged evidence; do not repair correct product behavior to fit
an invented test assumption. Hypothetical future control placements are local risks,
not new mandatory scenes or gates for the current frozen workflow.

An outer execution interruption without inner receipts is neither functional
acceptance nor a proved resource incident. Retain the consumed job and unknown
counts/closure states, verify owned scope/process/mount retirement, then use a
bounded transport/signal control before supported recovery. Future interruption
receipts must stop subsequent dispatch and preserve the current failure/last-live
sample; they do not justify continuing after a signal or killing foreign processes.
Independent permitted work remains independent. No new stage, run allowance,
human approval, global launcher modification or production scope follows.

2026-12-03 capacity-estimation correction: accepted emergency cleanup reaching
20GiB is an observed outcome, not a perpetual whole-host launch quota. Independent
FAMS verification uses current available space and a documented per-mode physical
peak; do not conflate unswappable tmpfs/RAM capacity with disk actually persisted,
or repeatedly extend cleanup because another project writes a few MiB. Preserve
the original aggregate4GiB accounting including C cold sources and all isolation,
resource/dump stops, test assertions, protected objects and production boundaries.

2026-12-03 report delivery correction: long Task transcript bodies remain clipped
even with worker-read --full/agent read in this runtime. For text-only reviewers,
return the original once in numbered Orca message bodies <=3500 characters before
worker_done; L0 reads those known messages with inbox --full, verifies the part
count/declared text length and persists using apply_patch. A successful Task or a
summary is not a complete report. No system-tool search, temporary transport
scripts, repeated audit or extra human gate is needed. Preserve actual prior
transport-only follow-ups/deviations; they create no new C0/R1 or review round.

2026-12-03 Orca routing correction: sending to a completed ancestor Dispatch may
route into its active descendant rather than create a follow-up Task. Verify the
actual recipient and Task receipt. For a different independent package with an
active descendant chain, use explicit worker-start in the existing workspace.
A misrouted message transfers no writer: retract its extra scope, prove no work
or obtain release, then grant the intended mutation scope. Independent read-only
preflight may proceed meanwhile; this is internal ownership coordination, not a
new human approval, stage, candidate or resource allowance.

## 1. Objective

2026-12-04 resource amendment: the user approves the pending S-B aggregate
engineering disk limit of 4.5GiB instead of 4GiB. Keep all old accounted roots,
both C cold-source archives, attempts and failures; this is not an exclusion,
new accounting window, RAM increase or another lane's resource expansion.
CPU2/RAM4GiB/zero swap/tasks/time and first-event stops remain. The exact
decision and affected controls are in
[the disk amendment](audits/platform-productization-2026-11-21/SB_ENGINEERING_DISK_CAPACITY_AMENDMENT_20261204.md).
Earlier 4GiB S-B launch wording is superseded only for this approved delta.

Before a major new feature/data batch/full database copy, large dependency,
workspace duplication or substantial validation workload, record capacity in
the existing stage/Task: real volumes, persistent delta, temporary and parallel
peak, logs/evidence/backups, archive and restore costs, measured versus estimated
values, reuse and retention owner. Check currently available capacity and the
approved aggregate. Within-budget ordinary work proceeds without extra user
approval; exceeded scope is reported once with options, while unrelated work
continues. Compare estimates with actual retention/peak at stage exit. Do not
create another quota ledger, micro Goal, automatic age-based disposal or a
perpetual whole-host free-space gate.

2026-12-03 Orca transport/workspace correction: L0 handles routine project
workspace creation/reuse and supported task recovery without another human setup
gate. Existing engineering/research spaces are reused; the production staging
checkout is not the live runtime. In this environment orca-ide delegates file
reading to Windows orca.exe: convert --body-file/--spec-file paths to Windows or
WSL UNC using wslpath -w, verify the same file is visible there, and leave worker
cwd/output paths inside the task as their real Linux paths. Do not modify the
global Orca bridge or duplicate source/data to work around ENOENT. The failed
send is preserved; after the user's explicit continuation the corrected send
reopened the original dispatch successfully. Follow actual receipts and lifecycle
rules; no replacement identity, candidate reset or new resource/production grant.

2026-12-03 production/development separation and workflow autonomy supersedes the
older recovery-only delegation for ordinary workflow maintenance. Apply the
[boundary decision](FAMS_PRODUCTION_DEVELOPMENT_BOUNDARIES.md): position/volatility
owners independently develop, verify, publish accepted scoped maintenance patches
and troubleshoot existing services under standing user authorization. L0 owns
shared interfaces/conflicts and final stage acceptance, not per-file/PID approvals.
Normal healthy runs/startup need no fresh full backup. The shared production ledger
stays behind FAMS use cases; development/research DBs are separate. Mainline
unaccepted candidates are not installed during development. This policy does not
claim the planned runtime migration/guards are already implemented; destructive
data recovery, actual lock safety, research and trading boundaries remain.

2026-12-03 workflow recovery delegation: the user permits user-triggered position
and volatility workflows to start/recover the existing FAMS services under
[the fixed recovery rule](workflows/WORKFLOW-service-start-recovery.md). Its
user statement and exact plan/authorization bound the action; this is not a new
software publication, arbitrary database repair/SQL, research or trading grant.
Reuse healthy services and retain one recovery executor. An active launcher
lock, backup or maintenance owner blocks competing startup, not unrelated
isolated engineering. Stale-lock handling requires proved ownership/inactivity;
DB writer-lock archival additionally needs the exact authorized object/hash,
verified recoverable backup and final holder/CAS check. Never remove a live lock,
WAL/SHM or required recovery point. Use the existing reviewed lifecycle, verify
real health/scoped API access and then separately check workflow data freshness.
Within one exact approved recovery plan do not seek repeated per-step approval;
changed targets/actions still require their applicable scope. Record the actual
executor, backup, lock disposition, outcome and rollback evidence privately.
L0 owns shared normative files; workflow owners retain their own scoped files.
Recording this rule is not evidence that services are up or new code deployed.

2026-12-03 post-review approval: the user approves complete S-B and independent
S-C/S-D parallel work. The latest request first executes the exact user storage
selection and prepares a continuation Goal. Earlier DOCUMENT_PLANNING_ONLY
statements refer to the completed planning Tasks; they do not require another
blanket stage approval. Exact writer handoffs, original attempts, data/research/
production/trading scopes and stage human gates remain. Resource or transport
blocks affect their dependent operations only; do not infer an absent worker
exited or reset accumulated disk/trial accounting by changing paths or identities.

2026-12-02 browser resource incident correction: the platform audit report
SC_BROWSER_RESOURCE_INCIDENT_20261202.md owns the failed fixture and containment facts.
Treat a cgroup fork rejection as an environment/resource failure, not a reason to keep trying
browser flags or loosen all isolation. Resolve profile/task/thread compatibility statically
before another attempt, and preserve the same failures and candidate state. In WSL, inspect
the actual core_pattern and host-dump destination: ulimit -c 0 and empty Linux core folders
did not prevent this incident's piped host capture. Known failed profiles stay suspended while
independent pure engineering continues. Do not change global crash/WSL settings or stop foreign
processes; do not launch intentional-crash controls without a bounded owned-resource and dump
handling path. This is an evidence-based stop rule, not a new human approval or run quota.
Metadata-only storage assignments must not read/hash entire backups or scan beyond their
declared roots. Byte-identical data alone does not prove path references or recovery copies
are disposable. L0 must verify actual worker commands and intervene on scope/resource drift,
not rely only on an active status or final return summary.

2026-12-02 development-lead amendment: the user designates the current Codex as sole FAMS
development coordinator with authority to manage project workers/workspaces, delegate/revoke
bounded development file/use permissions and adjust the workflow. Remove repeated development
entry/dispatch qualification and permission gates; research qualification is not a prerequisite
for independent integration/display/offline engineering. Keep real result/use restrictions and
the financial/account/ownership/transaction/isolation invariants; do not delete correctness
checks just to pass tests. The user's approval also accepts the pending exact request c5af399a
as recorded in SC_CONTROLLED_INTEGRATION_AUTHORIZATION_20261202.md under the platform audit root.
No per-file/PID approval is needed inside that package. Its exact preflight, backup and recovery
remain mandatory. This is not arbitrary production, new economic trials, protected data, financial
mutation, new MCP or trading permission. Current stage names, attempts and acceptance evidence remain.

2026-12-01 FAMS storage amendment: the user authorizes coordinated disposal of verified
obsolete development/research artifacts and redundant retired databases/backups, provided no
production, in-research or in-use database is affected. Follow FAMS_STORAGE_CLEANUP_PLAN_2026-12-01.md
inside existing S-A. Consolidate exact owner/reference/liveness/recovery evidence, classify
SAFE_DELETE/ARCHIVE_KEEP/KEEP/UNVERIFIED, execute non-overlapping approved batches and measure
actual space plus preserved dependencies. This supersedes a blanket prohibition on deleting
any old backup only for proved disposable objects; required recovery points remain protected.
No per-file human approval is added. Unknowns block only their disposal; no DB repair, lock
removal, broad shared-cache purge, production restart or WSL/VHDX operation is authorized.

2026-12-01 research-coordination correction: platform engineering and five-strategy research
are concurrent delivery lanes, not a choice between engineering-only and waiting for all strategies
to qualify. Section 2 defines the mandatory scheduling rule. This amendment changes execution
discipline, not the existing S-A..S-F roadmap, research contracts or authorization boundaries.

2026-11-30 FAMS functional-acceptance/scheduling amendment: the user's statement accepts the
functionality actually experienced, while current interaction quality remains not accepted.
Record this once in the existing checkpoint/SB_RESULT; do not reopen unchanged functional human
acceptance or expand it to untested financial flows or strategy qualification. Prioritize remaining
functions in the existing S-A..S-F roadmap; consolidate interaction polish inside S-F after its
functional integration and before the final UX human gate. No new numbered stage or candidate reset.
Appearance, density and non-blocking interaction friction may be deferred; incorrect account/scope,
missing material confirmations, inaccessible essential actions, disappearing results, duplicate
writes, timeouts and unavailable workflows remain immediate functional defects. Deterministic
tests, actual served checks and required human gates for materially new outcomes remain; cosmetic
pending is neither a functional failure nor permission to claim final product acceptance.
This changes scheduling/acceptance scope, not data, research, production, trading or writer authority.

2026-11-29 execution clarification: a frozen development contract is not a requirement to freeze
the user's personal holdings or future transaction plan. Platform engineering continues without a
complete personal plan. Real-data checks bind an authorized as-of snapshot; subsequent facts, role
allocations and policies are versioned inputs, not a reason to rerun accepted historical research or
the whole stage. Require the minimum relevant current facts only when executing/accepting an
operation that depends on them, including its shared cash and aggregate risk coverage. Report that
operation's unknowns separately from engineering completion and the existing human exit. A missing
agent reply/transport wake is not proof that rules do not exist or a global platform prerequisite.
This clarifies the already-approved local-blocking rule; it grants no new data/research/production
or trading authority and does not auto-complete or resume a Goal.

2026-11-28 FAMS platform acceptance amendment: the user approved independent platform capability
acceptance and per-strategy activation. See SB_PLATFORM_STRATEGY_ACCEPTANCE_AMENDMENT_20261128.md
under audits/platform-productization-2026-11-21. A strategy's missing qualification blocks its own
precision-advice activation, not unrelated account/ownership/budget/fact/reconciliation/UX delivery.
Preserve the original qualified positives as pending activation evidence; do not delete tests or
turn negative/blocked results into passes. Real platform flows, actual served self-checks and the
existing human exit remain mandatory. This changes neither production authority nor C0/R1.

2026-11-24 user decision (S-B option C): ordinary in-scope engineering has no cumulative-hour
entry gate, in addition to having no numeric launch quota. Keep append-only effort/run records,
resource isolation, stage human acceptance and separate data/research/production/trading scopes.
Old S-B 8-hour balance and requested 60-hour extensions are superseded, not new approval tasks.

Deliver coherent, independently verifiable stages without repeated prompt/rework loops. Safety
comes from freezing the contract before implementation, isolating production actions, and testing
the highest-risk claims directly—not from continuously adding protocol layers after each review.

This document is normative for every repository agent. A stage-specific prompt is executable only
when the current checkpoint names it and grants the stated owner, scope and budget. A stale prompt
is evidence, not authority.

2026-12-02 Node resource follow-up: a whole-backend TypeScript check traverses a large type
graph and is a heavy verification step even when called "static". A fixed V8 heap/virtual
memory failure can invoke WSL host capture for Node or its wrapper, not only Chromium.
Freeze the smallest deciding check and use an already fitting isolated profile; after a
failure, preserve it and stop the affected large path. Do not quietly raise limits, rerun
the same graph or use host application imports as a shortcut. Pure parser/guard controls
and source completion remain independent; a dump filename alone never grants disposal.

The four-view workflow index in [`workflows/REGISTRY.md`](workflows/REGISTRY.md) is updated whenever
a workflow, owner, state or handoff changes.

For the user-requested three-level coordination of strategy windows, also follow
[`FAMS_RESEARCH_DEVELOPMENT_ORCHESTRATION.md`](FAMS_RESEARCH_DEVELOPMENT_ORCHESTRATION.md).
That organizational supplement v1.4 retains the user's 2026-11-22 delegation of all five strategy
programs and adds the 2026-11-27 delegation-first execution amendment. Existing QQQ/leader/dividend owners remain module L1 agents after
their current-state handoff is confirmed. Research and platform engineering use separate
ownership/workspaces; no takeover resets trials, C0/R1 or grants data/production authority.
Each managing Codex's Claude pool is capped at five, not five across independent child Codex pools. Exact stage
contracts, result-consumption scope and applicable human gates remain mandatory.

For new Campaigns under that supplement, each development stage also ends at a human acceptance
gate; technical acceptance alone does not activate dependent work. A user may explicitly approve
one outcome-sized development stage combining several unstarted planned work packages, with one
human exit for that outcome; do not silently remove existing gates or reset consumed attempts.
Critical route/cost changes require a human decision before execution. This adds no retroactive
gate to accepted historical work. Section 11A defines the outcome/reuse rules.

## 2. Roles

2026-12-03 two-workspace amendment: L0 owns global architecture, cross-lane
interfaces/priorities/resources, consolidated correction and final acceptance.
One engineering lead Codex owns platform design/delegation/integration/self-check;
one research lead Codex owns the five strategy programs, scoped research
delegation/validation and fixed result handoffs. They may each dispatch child
Codex/Claude packages autonomously inside an approved outcome and exact file/use
scope. This is delegation, not another approval layer or a new stage sequence.
The current user request is DOCUMENT_PLANNING_ONLY until the user reviews the
revised goals and approves each existing S outcome. No implementation, economic
trial, acquisition or publication follows from creating a lead/workspace.
See orchestration specification v1.5 section 0 and the master plan section 5.

L1/module checks feed one stable affected regression and one independent review;
L0 inspects actual code/high-risk evidence/PRD and issues the consolidated verdict.
All levels share the original C0/available R1; no per-level R1, repeated whole
suite for each small defect, or reset from moving workspaces. Each Codex-managed
Claude pool is at most five active windows; independent child Codex pools are
not a project-wide five-window cap. Heavy workloads still serialize under the
existing resource contracts. Accepted unchanged work is reused.

Both lane queues stay in the current checkpoint; lane leads return updates via
Task and L0 merges that shared board. Missing research inputs block only their
dependent operations. A valid negative research result is a terminal conclusion,
not a reason to run indefinitely or falsely claim qualification. Scope, broker,
business-data and production boundaries remain unchanged.

### Three autonomous delivery lanes (2026-12-08)

This execution rule applies inside already approved outcomes and supersedes
single-package lead dispatch and the historical planning-only wording for those
outcomes. Keep the existing Run, workspaces, S stages and checkpoint. The
production operations, platform engineering and strategy research leads each own
an outcome-sized assignment and its local queue. L0 owns the shared contracts,
cross-lane conflicts and critical resources, the consolidated user decisions and
final acceptance. L0 is not a required predecessor of routine lane work.

- Before starting, each lead identifies its current deliverable, its next
  substantive ready package (if one exists), sole writers, observable acceptance
  and actual dependencies. Use the existing Orca Task receipts and checkpoint;
  do not add a board or formal acceptance for every package. Completed child
  work updates the lane, not the lane outcome. On `worker_done`, `escalation` or
  new evidence, the lead validates the affected result and starts the next
  authorized ready package in the same turn without waiting for L0. Release
  settled child windows. Use ClaudeCode for suitable concrete work; each Codex
  has at most five active Claude windows, not a minimum. Avoid duplicate work.
- If a package is blocked, record only the affected operation, its owner and
  an observable resume event. Move past it in the queue. In production, position
  and volatility progress separately; only shared-service mutation serializes.
  Engineering runs against isolated contracts/fixtures, not the live service.
  Research continues eligible branches without waiting for deployment or other
  strategies. A missing authorized source blocks its empirical trial, not
  another lane; no rescans, simulated qualification or filler work. Serialize
  actual shared writer and heavy resource use, not entire queues.
- On a stage completion, interruption or blocker, the domain lead reports the
  exact affected action, result and evidence, unfinished scope, owner, resume
  condition and independent next work in its existing Task. On receipt, L0
  updates the canonical checkpoint and regenerates and checks the delivery
  overview in the same turn; reconcile all three lanes before a deliberate
  stop. Mark unverified returns as such and preserve original evidence dates.
  The current roadmap highlight is priority, not execution or acceptance.
  Publication is not a new gate for authorized lane work, and it does not
  edit the frozen architecture base.
- **Strategy ownership (2026-12-09).** The strategy research workspace has
  one domain lead and five named strategy owners: Permanent Portfolio, China
  industry ETF, dividend low volatility, China industry leaders, and QQQ. L0
  launches these six as peer Orca terminals in the same workspace with
  `worker-start --keep-open`; reuse the retained terminal for new tasks, with
  no routine release of these six seats. L0 assigns outcomes to the domain
  lead; the lead routes work to retained strategy owners and delegates without
  a routine L0 handoff. Settling a Task leaves its seat idle, not polling or
  running a job. Temporary delegates may still be released.
  The domain lead owns the per-strategy queue, maintains the shared
  research contract, sequences data and heavy workloads, and validates the five
  returns. Each strategy owner is accountable for its strategy from intake and
  inquiry through experiment, independent checks, reproducible evidence,
  limitations and the recommendation or next resume event. It may delegate
  bounded work without transferring accountability. Record owner, Dispatch,
  first executed action, evidence and the exact resume event in the existing
  Task receipts/checkpoint. A reviewer is not a second owner. The lead resolves
  overlapping writer scope before dispatch; L0 does not issue competing
  same-scope work. Before a new strategy execution plan is frozen, the lead
  brings each owner's evidence, target gap and options to individual user review.
  Supplier inquiry is an optional owner task, not the research queue. This adds no experiment, acquisition,
  publication or trading authority and does not reopen accepted research.
- A lead settles its outcome only when the scoped result is delivered or there
  is no remaining substantive permitted package. For an external wait, return
  the precise event and the existing dispatch to re-open when it arrives. Do not
  keep an empty worker running. Only shared-contract changes, new authority,
  stage exit and unresolved cross-lane conflicts come back to L0 for a decision;
  other ready work proceeds while waiting. A failed or stalled CLI/agent gets
  supported bounded recovery; keep its evidence and never duplicate a writer.
- Orca messages wake the relevant coordinator; no polling loop or always-on
  model call. Child replies return to the owning lead, with L0 involved for
  decisions or consolidated outcomes, not each receipt. Before ending an L0
  turn, actionable work must have an actual owner/dispatch or a stated reason
  it cannot run. Long-Goal status and terminal readiness are not proof of work.

Delegation trigger: if a permitted change, test or research check has an
exclusive write scope (or is read-only), named inputs and an observable exit,
the lead may delegate it immediately. Prefer ClaudeCode for implementation and
local verification, a different reviewer for the stable candidate, and Codex
for concurrent module ownership or as the fallback when ClaudeCode is not
available. Do not wait for L0, a fully elaborated stage plan, or an unrelated
approval. If Orca rejects nested terminal placement, use the existing named
owner in the same workspace via the supported delivery route, or let the lead
execute; do not loop on the rejected command. A timed-out decision request is
not denial or approval. Preserve the request and reopen the original lane by
event with the actual decision instead of requiring the worker to remain live.

Repeated blocker rule: a second report of the same prerequisite with no new
evidence changes the next task, not the approval count. Separate implementation
from the external dependency, reuse the accepted checks, and prepare at most one
consolidated decision for the next real operation. For a scoped recovery, that
plan includes the named input/authority, actual entrypoint and changed files,
reversible boundary, acceptance evidence and any genuinely uncovered action.
Do not request a separate decision for every probe or build an isolated route
that cannot be composed with the current runtime. For research, identify the
exact artifact and custodian or the missing custody event; do not assign another
search of the same archive or an economic trial without the required inputs.
Report decisions and verifiable changes only; receipt collection is not a new
test loop. Automatic Goal continuations are not Orca background work. When a
lane has no runnable work, settle its Task and release temporary delegates.
Keep standing domain and strategy seats available for reuse without polling.
Resume from the precise event; do not create no-op tasks.

2026-12-03 read-only bootstrap correction: inspect the existing frozen request contract
before imposing a GET-only verifier. The mainline presentation contract section 5 and LIVE-01
already authorize the empty-body same-origin research-history/session POST, with an ephemeral
research-history read identity and no DB/account/financial mutation. Its normal use is not a
new production or user-credential gate. Bound the exact method/path/origin/body and session
count, never log the cookie, and do not bootstrap an actual-account grant. A verifier-created
blocker is an implementation/contract defect to correct, not missing user material or strategy
qualification. Preserve failed observations and the actual account-positive acceptance gap.

2026-12-03 bounded-review correction: give workers an exact workspace root and explicit
artifact paths, not just a basename. Read the named paths first. A missing file is a local
path/identity issue, not authority to run `find /`, search unrelated projects or use a prior
deployed bundle as the current candidate. Check the working root and bounded task paths,
then report any remaining exact gap. L0 must inspect actual commands and correct scope
drift before relying on a review. This is execution discipline, not another approval,
qualification certificate, mandatory full scan or repeated evidence-validation gate.

A read-only reviewer without the required patch tool returns its complete findings through
the same Task. L0 preserves that authored text and publishes it with apply_patch, identifying
the reviewer and storage operator separately. Do not search the filesystem for a patch tool,
fall back to shell writes, or invent another approval gate for report storage. Preserve any
actual tool/scope deviation instead of claiming the entire review stayed within bounds.

2026-11-27 user tool-recovery amendment: L0 autonomously diagnoses and recovers ordinary
launch/resume/routing/transport failures for exact coordinator-owned tasks; no repeated human
permission is needed. Preserve the same Task and original failure ledger; use supported guarded
stop/release/retry and prove predecessor exit before replacement. Custody/identity/circuit-breaker
refusals remain binding. Do not change credentials/account security, touch unrelated agents or
production, or expand data/research/trading scopes. Only unavoidable external secrets/MFA or
material authority/cost changes require a consolidated human decision.

| Role | Owns | Does not own |
|---|---|---|
| L0 Codex coordinator | architecture, frozen acceptance contract, difficult cross-module root causes, consolidated findings, final acceptance | default routine implementation of every package |
| L1 platform/strategy Codex | module design, package dispatch, integration and module acceptance recommendation | changing shared contracts or issuing a second layer of C0/R1 |
| L2 ClaudeCode | bounded implementation/local tests contributing to the single stage candidate and optional consolidated R1 | changing scope, redefining acceptance, approving its own candidate, production authorization |
| Independent reviewer | one final evidence-based review against the frozen contract | implementation, iterative redesign, production mutation |
| Human operator | actions outside standing or exact authorization; see section 8 for scoped production authority | routine authorized workflow runs, reversible maintenance inside existing scope, ordinary approved development |

Only one implementation owner may modify a given component during a stage. Parallel agents may
inspect, but they must not edit overlapping files or operate on the same database.

### Delegation-first execution (2026-11-27)

2026-12-02 integration scheduling lesson: do not freeze an unfinished same-scope integration
behind an intermediate independent review when the known next package must change those files.
Preserve the exact tested source and findings, finish the coherent package, then review its
stable affected delta once. An interrupted review is not accepted and does not reset attempts.
If an already-started owned review is superseded, use supported stop and prove exit before
releasing its assignment; preserve its report and original Task. This never waives the final
independent review, stage human gate or production boundary. Do not repeatedly report the
same interim wait as progress, or create another stage/reviewer to route around the old attempt.

2026-12-02 local transport lesson: the managed WSL orca-ide launcher currently forwards
to a Windows CLI. For --body-file/--spec-file, use the existing file's concrete Windows
drive/UNC path; a native /home path may yield ENOENT before dispatch, and stdin '-' can be
rejected by this PowerShell bridge. Do not modify global launcher/security settings or
change task identity to solve a message-file path problem. Preserve failed receipts and
unchanged task text, diagnose the supported path once, and record the actual successful
Task/Dispatch before marking a worker ready. This does not override identity/custody refusals.

2026-12-02 dispatch-threshold correction: an authorized complete module with an explicit interface,
non-overlapping actual files and local acceptance is ready to delegate. Do not wait for a complete
whole-stage design, unrelated maintenance, economic qualification or another human dispatch approval.
Prefer ClaudeCode for unstarted permitted implementation, Codex for module design/integration and
Codex-owned post-R1 fixes, and an uninvolved reviewer for independent review. Serialize the actual
shared boundary, not the whole project. At resumption/handoff, record actionable independent packages
or exact reasons none are ready in the existing checkpoint. No worker-count target, new ledger,
candidate reset, financial-guard removal or quota-filling follows from this correction.

2026-12-01 execution correction: apply the complete-package rule to actual module delivery,
not just review. Keep an explicit file ownership/dependency board in the existing checkpoint.
Codex-owned post-R1 work can transfer to a named L1 Codex after exact writer release without
resetting attempts; it cannot be relabeled as another Claude implementation correction.
Use the native engineering overlay as the integration source, never rebuild the mixed production
root. Independent modules may progress while a policy/qualification/maintenance gate blocks only
its dependent operation. Reuse a reviewed publication/recovery path, and review any necessary
tool delta with the stable product delta instead of serially inventing per-bug installers.
Workspace cleanup requires proven inactivity, preserved unique work and recovery; automatic worker
release is not evidence that its dirty source workspace is disposable. See the 2026-12-01 parallel
delivery review; S-A..S-F, human gates and research/data/production boundaries remain unchanged.

- L0 Codex owns architecture, shared contracts, dependency/resource decisions, consolidated findings
  and final acceptance. It is not the default routine implementer. L1 platform/strategy Codex owns
  module design, bounded delivery and integration; L2 ClaudeCode owns exclusive implementation files
  and local verification. Independent reviewers do not implement the candidate they review.
- Default to ClaudeCode for concrete work within an approved scope: implementation, fixture and test
  execution, evidence collection, and bounded research analysis. Delegate these packages to ClaudeCode
  as well as independent reviews; do not reserve it for review alone. L0 uses concise receipts and
  spot checks to supervise and accept work; L1 manages exact writers, integration and execution order.
  Keep work with Codex when it requires a shared-contract decision, an active sole writer, or a scope
  that ClaudeCode cannot take. Promptly record the concrete exception on the existing task board.
- Five active Claude workers per managing Codex pool is a maximum, not a project-wide cap, a minimum,
  or an assumed 1-3 worker operating limit. Start independent packages in parallel when useful;
  do not make redundant tasks to fill slots or change heavy-run and research authorization limits.
- At each approved stage handoff, dispatch an available independent package as soon as its inputs and
  output are clear. A focused, independently verifiable implementation or a read-only review of stable
  inputs is enough; do not require a large patch, a final candidate or a separate approval. Early review
  informs integration; only the final review of the actual release candidate counts for acceptance.
  Record the actual dispatch or the concrete reason to keep it local on the existing task board.
- Assign actual files, not merely frontend/backend labels. Shared types, routes, integration files
  and mutable databases retain one writer each. L0/L1 must stop editing a delegated file set until
  its writer returns or a confirmed handoff is recorded. Parallelize independent design, metadata
  handoff and read-only review; serialize heavy runs under the existing resource contract.
- All workers contribute to the same stage C0 and optional consolidated R1. Partial package returns
  are internal inputs, not competing formal candidates. Do not issue an R1 per worker or layer.
- Each worker runs targeted local tests and returns changes, evidence and limitations. The integration
  owner assembles one stable candidate and runs one complete affected regression; reuse unchanged
  accepted evidence. L0 consolidates independent and module findings once before any R1.
- Keep a small task board in the existing checkpoint: package, owner/actual handle, state, next
  artifact, blocker and next action. Planned/unbound/started/returned/accepted/blocked must reflect
  actual receipts. No additional scheduler, duplicate ledger or new micro-Goal is required.
- Specify output files with absolute paths in the task body. The spec-file's own directory is
  not the worker's cwd; "this directory" and bare filenames are insufficient across workspaces.
  If a returned artifact is misplaced, preserve its original bytes/hash and completion receipt,
  bind the actual location and correct the existing handoff. Do not recreate an independent
  review just because its report was not where the coordinator first looked.
- A failed dispatch is local evidence, not proof that all delegation is unavailable. Use supported
  recovery without bypassing tool refusals or replacing identities; continue independent authorized
  work. Existing stage-specific ownership, Claude bans and correction consumption still prevail.

For the current S-B, this amendment does not transfer the frozen sole writer, authorize another
Claude correction or resume the paused Goal. Delegate read-only review and input handoff first;
any later implementation handoff must explicitly name exact files, confirm writer release and
preserve the same contract invariants and attempt ledger before the new writer starts.

### Dual-track research and engineering delivery (2026-12-01)

- At outcome planning, resumption and handoff, L0 must cover both the platform lane and each of
  the five strategy programs under existing S-D. Use the existing master plan section 6 and
  checkpoint, not a second roadmap or scheduler. An engineering-only next Goal is insufficient
  when independent, authorized substantive research work remains available.
- For each program record the actual owner/handle or UNBOUND, current accepted result, next
  substantive artifact, permitted action, exact blocked operation, independent work and next action.
  Bind a runnable complete package to its L1 before claiming it started. Resolve missing ownership
  through the existing handoff/recovery procedure; never infer writer exit from silence.
- Dispatch useful independent research design, evidence analysis and implementation alongside
  disjoint platform modules. Resource isolation still serializes heavy runs. Five strategies do
  not require five simultaneous computations or a minimum window count. Each Codex retains the
  maximum of five active Claude workers in its managed pool; independent child Codex pools
  are not aggregated into a project cap. Engineering post-R1 ownership and research trial
  ledgers are separate constraints, neither resets the other.
- Research progress means a delivered method/implementation, resolved evidence gap, executed
  authorized study or defensible research decision. A status inquiry, repeated audit, queued
  window or reformatted report is coordination work, not a new study or qualification result.
  Reuse accepted history and negative results; do not commission duplicate status reviews.
- A pending human review, policy choice, source permission or strategy qualification blocks its
  dependent operation only. Continue permitted independent work without asking again for blanket
  coordination approval. If nothing substantive is permitted, report that exact boundary and one
  consolidated decision with alternatives/costs; do not generate optional paperwork to simulate
  progress or remove the real gate.
- Organizational delegation does not authorize new alpha trials, protected input consumption,
  network acquisition, production or trading. Scope those actions against each original contract.
  Never retune exposed samples, reset cumulative trials, promise five qualified strategies or
  equate an accepted negative research result with capital eligibility. ETF's 756-session proposal
  is unapproved: it is neither a mandatory waiting period nor permission to lower evidence standards.
- Before stopping, distinguish coordination, research, engineering, deployment and human outcomes;
  name any lane left unassigned and why. Apply the existing stop report and stage human gates.
  This adds no daily reporting ceremony, numeric run/hour quota, new stage or approval layer.
- Resource-failure lesson from this amendment: check the destination filesystem before native
  writes/heavy tasks. If space is exhausted, stop affected writes, preserve available preimages
  on a healthy filesystem and recover only scoped, reversible caches; never delete research,
  backups, business locks or another project's work to make room. Verify edited files remain
  nonempty and structurally complete. A reconstructed canonical entry is not a byte-identical
  historical restoration; disclose missing history. ENOSPC blocks the affected resource path,
  not unrelated work, and must not become repeated product rework or another approval quota.

## 3. Work classification

Every new fact is classified before anyone changes code:

| Class | Meaning | Action |
|---|---|---|
| `implementation_defect` | Code violates an already frozen contract | Fix inside the current stage |
| `contract_gap` | Required behavior was not specified | Codex revises the contract once, before more implementation |
| `external_blocker` | Market data, credentials, upstream provider or clock state is unavailable | Record blocker; continue unrelated work; do not rewrite correct code |
| `production_incident` | Production state is corrupt, unavailable or unsafe to inspect | Freeze the affected production path and enter incident workflow |
| `new_scope` | Useful work not required by the current acceptance contract | Create a new stage; do not smuggle it into rework |

An external blocker or incident is never counted as an implementation failure. A blocked production
suite is reported as blocked, never as passed and never as a reason to weaken a test.

## 4. Stage workflow

### State A — Discovery

Codex inspects the actual entry points, data sources, persistence tables, locks, migrations,
schedulers and existing tests. The output is a short risk register, not code.

Exit condition:

- intended outcome and affected components are known;
- production/external dependencies are identified;
- assumptions that cannot be verified are listed.

### State B — Contract freeze

Codex produces one build-ready stage contract containing:

- objective and explicit non-objectives;
- allowed files/components and forbidden production actions;
- economic/data invariants that must not change;
- happy path and failure branches;
- exact acceptance tests, including the smallest decisive negative controls;
- evidence fields required in the return;
- rollback/cleanup behavior;
- the precise terminal gate.

A Reality Checker reviews the contract once before implementation. Findings are incorporated now,
not discovered through repeated post-implementation prompts. After freeze, acceptance criteria do
not change unless a genuine `contract_gap` is declared.

The freeze record also assigns an immutable stage identity and attempt ledger:

```text
C0 = the one initial implementation candidate
R1 = the optional one consolidated ClaudeCode correction
CODEX_FIX = Codex-owned root-cause repair after R1
```

Changing run IDs, publishing/withdrawing a directory, producing a blocked scratch, switching
agents, or clearing an external blocker does not reset this ledger.

### State C — Single implementation candidate

The designated implementation workers implement the complete frozen slice continuously, in
non-overlapping packages forming one stage candidate. Each may repair ordinary test failures
within the same run. It must not stop for routine choices or create a sequence of partial
"deliveries."

Required behavior:

- use disposable databases for mutating tests;
- keep production actions disabled unless the contract explicitly contains a human-authorized
  production step;
- run targeted tests during development;
- run affected regressions and builds once when the candidate is stable;
- return one candidate with changed files, evidence, failures and known limitations.

### Execution efficiency — build a vertical slice before scale

2026-11-22 user amendment: do not impose numeric launch quotas on ordinary in-scope engineering
builds/tests or request permission for each rerun. Record every run without using its count as an
entry gate. The 2026-11-24 option C also removes ordinary engineering cumulative-hour gates.
Resource/isolation limits, separately authorised paid acquisition and material-risk escalation remain;
candidate/correction counts and economic research/search budgets are separate and unchanged.

These rules control execution order; they do not waive a frozen invariant, isolation boundary,
resource budget or candidate/correction limit.

- Before implementation, name the next user-observable artifact and list accepted components to
  reuse. A new stage implements only the required delta; accepted source/artifacts stay immutable.
- First run the smallest end-to-end fixture through the real new boundaries, including failure,
  output persistence and independent readback. Do not start a large fixture merely to discover
  argument, path, schema, ownership, output-drain or serialization mistakes.
- Use three test levels: cheap static/no-output checks; targeted component/contract checks;
  then one complete affected acceptance run on stable source. Repeat only checks invalidated by
  a change. A mandatory final publication/readback still runs on the exact final bytes.
- When an accepted toolchain/input can be reused under the frozen contract, avoid reinstalling,
  recopying or rebuilding it for every edit. Prefer one disposable development session with
  append-only source/build revisions. Never reuse mutable production resources, bypass a paid
  writer, overwrite a sealed result, or silently change a contract to obtain this speedup.
- Collect independent failures in a bounded report when safe. If two large runs expose the same
  failure class, stop large reruns and build a small decisive reproducer; fix the whole known
  class before returning to scale. Fail closed throughout; do not hide incomplete results.
- Long tasks must emit bounded progress and preserve complete stdout/stderr. Report the last
  completed artifact, current operation and remaining blocker; elapsed time or test counts alone
  are not product/research progress. Investigate an unexplained stall before launching a duplicate.
- For authorized data acquisition, capture a small subset of the already frozen request set first,
  then resume that same ledger for the remainder. This is scheduling, not permission to shrink the
  denominator, add probes, reset budgets, promote partial data or bypass the exact live receipt.
- Stop optimization when the frozen gate passes. More generic frameworks, providers, audit layers
  and optional robustness are later scope unless they close a documented current invariant.

### State D — Codex acceptance

Codex performs one consolidated review:

1. Inspect implementation, not only the return report.
2. Verify the contract's highest-risk claims with targeted negative controls.
3. Run affected regressions in proportion to risk.
4. Request one independent read-only review.
5. Publish one complete finding list—no drip-fed defects.

Possible outcomes:

| Outcome | Meaning | Next action |
|---|---|---|
| `ACCEPTED` | Contract satisfied | Advance to the next stage or human gate |
| `CORRECTIVE_R1` | Bounded implementation defects remain | One consolidated ClaudeCode correction |
| `BLOCKED_EXTERNAL` | Code is acceptable; required external state is absent | Wait/monitor while unrelated work continues |
| `INCIDENT` | Production safety or integrity is uncertain | Enter incident workflow; no feature rework |
| `REJECTED` | Candidate is structurally unsuitable | Codex redesigns as a new stage, not endless rework |

### State E — Single corrective round

ClaudeCode receives one consolidated R1 prompt containing only verified deviations from the frozen
contract. R1 must preserve accepted behavior and add a negative control for each corrected defect.

There is no automatic R2/R3 loop. If R1 fails:

- Codex directly diagnoses and applies the minimal root-cause fix; or
- Codex rejects the stage and redesigns it as new work.

The same defect is never delegated back and forth again.

If R1 ends in `BLOCKED_EXTERNAL`, R1 still counts as used. Clearing the blocker resumes the same
stage; it does not create R2. Any remaining implementation work is completed by Codex or the stage
is rejected/redesigned.

### State F — Final acceptance

Codex verifies only:

- R1/root-cause deltas;
- affected regressions;
- frozen invariants;
- production boundary.

Previously accepted evidence is not rerun unless the changed dependency can invalidate it. Full
multi-hour suites run once per final candidate, not after every small edit.

### Canonical state machine

```text
DISCOVERY
  -> CONTRACT_FROZEN
  -> C0_IMPLEMENTING
  -> C0_CANDIDATE
  -> CODEX_REVIEW
       -> ACCEPTED
       -> BLOCKED_EXTERNAL --(blocker clears)--> same owner/state, budgets unchanged
       -> INCIDENT -------->(separate production workflow)
       -> REJECTED -------->(new stage only after redesign)
       -> CORRECTIVE_R1
            -> R1_IMPLEMENTING
            -> R1_RESULT
                 -> ACCEPTED
                 -> BLOCKED_EXTERNAL --(clears)--> CODEX_FIX
                 -> CODEX_FIX
                      -> FINAL_CANDIDATE
                      -> FINAL_ACCEPTANCE
```

Forbidden transitions:

- `R1_RESULT -> CORRECTIVE_R2`
- `BLOCKED_EXTERNAL -> reset attempt counter`
- `withdraw candidate -> restore candidate budget`
- `development passed -> production authorized`
- `new runId -> new stage` without a materially new objective/contract

## 5. Handoff contracts

Every implementation or acceptance handoff must contain this minimum payload:

| Field | Required meaning |
|---|---|
| `stageId` / `attempt` | Stable stage identity and `C0`, `R1`, or `CODEX_FIX` |
| `owner` | The only agent allowed to edit the component set |
| `contract` | Version/hash and the exact acceptance matrix |
| `allowedComponents` | Files/services/data partitions that may change |
| `forbiddenActions` | Production, hold-out, credentials, cleanup and downstream boundaries |
| `inputIdentity` | Upstream run IDs, hashes, schema/canonicalization versions |
| `terminalStates` | `passed`, `failed`, `blocked_external`, `incident`, `rejected` |
| `budgets` | Remaining Claude corrections and formal candidates |
| `evidence` | Changed files, commands, exit codes, persisted counts/hashes and limitations |

Handoff validation fails closed when any required identity, owner, budget or boundary is missing or
stale. Timeout, provider unavailability and missing credentials return `blocked_external`; they are
not converted to implementation failures or passing evidence.

## 6. Test strategy

2026-12-04 browser-transport compatibility correction: when an affected checker
moves from local launch to launchServer/connect or another remote transport,
inspect its local-only APIs together, especially Download.path. Use supported
saveAs/stream reads into exact owned evidence paths; preserve byte/hash/length,
deadline and lifecycle assertions. A small negative control must reproduce the
old transport error before the next affected browser journey; it is not itself
a real-browser pass. Include control fixtures in the actual strict compilation
scope rather than relying on transpile or widening lib/legacy diagnostic rules.
Reuse accepted product builds and unrelated tests where the existing entry
supports it; do not invent a cache framework or an additional approval/stage to
avoid a short required bootstrap. This is the existing affected-review rule,
not a blanket ban on valid local APIs or authority to resume suspended profiles.

2026-12-03 frontend verification-order correction: for changed TS/TSX, include
every changed page and its actual consumer in the affected strict type-check
entry set before another browser regression. Single-file transpile and Vite
build success are not semantic type evidence. Missing imports or shared button
name/selector assumptions must be consolidated across the affected callers;
do not discover them one by one through repeated full browser runs. Keep
accessible names explicit for icon actions, and handle only the UI library's
documented presentation spacing in test locators, never force clicks or remove
confirmation/scope/expiry assertions. This orders existing checks, not another
approval, stage, run quota or a reason to rerun accepted backend evidence.

Use four layers with explicit ownership:

1. **Pure contract tests** — hashes, identity, predicates and state transitions.
2. **Component tests** — service/database behavior on disposable fixtures.
3. **Affected integration tests** — REST/MCP/scheduler/UI parity only where changed.
4. **Final regression** — one stable candidate, one complete run.

Every critical invariant needs one positive and one falsifying test. Test quantity is not a quality
metric; duplicated assertions and tests that merely restate implementation are removed.

Time-dependent tests use injected clocks and relative fixtures. Network-dependent tests are
reported separately from deterministic regressions. Production-dependent tests may not be used as
development fixtures.

2026-12-01 execution clarification: isolated deterministic/component tests on disposable databases
and injected providers depend on their own frozen source, toolchain, resource capacity and cleanup,
not production service recovery, production locks or a production backup. Do not serially gate
offline verification behind a live maintenance action. Measure the smallest deciding test's peak
and reuse accepted read-only dependency mappings; do not recopy the whole repository per test.
Capacity failure blocks that profile, not all code/design work; report required/available/difference
instead of treating a free-space reading as a universal ban. Actual acquisition, deployment and
served business workflows retain their separate exact production/data gates. A green injected
provider test is not a real-provider or real-account positive. No limits or authority are expanded.

## 7. Evidence contract

A candidate return must include:

- exact changed-file list;
- frozen contract version;
- test/build commands and truthful outcomes;
- production/external tests listed separately as passed, failed or blocked;
- relevant counts, hashes and identities read back from persisted state;
- known limitations and next gate;
- confirmation of forbidden actions not performed.

`passed` means every mandatory deterministic acceptance condition passed. If one required suite is
blocked, the overall status is not `passed`; use `development_passed_production_blocked` or the
appropriate explicit state.

Candidate and review reports must distinguish:

- implementation defects found against the frozen contract;
- contract gaps requiring a one-time Codex amendment;
- external blockers with the unavailable dependency and resume condition;
- production incidents with containment state;
- new scope deferred to a named later stage.

### Program-scoped progress reporting

User-facing progress belongs to the active research program only. Reusing another program’s
workflow or handoff does not inherit its reporting coordinates, gates, percentages or execution
authority. DLV3 coordinates apply only to DLV3 work. QQQ reports QQQ deliverables, current stage
and next gate; no percentage is reported without a QQQ-specific frozen roadmap. Include other
program progress only when the user explicitly requests a cross-program report.

#### Structured Stop Report (User Requirement, 2026-11-27)

Every deliberate task stop or final handoff must return the following structured conclusion.
This is a reporting rule, not a new development stage, acceptance gate, Goal or authorization.

1. Current progress: separate research evidence, engineering, current-account readiness,
   deployment and human acceptance. Name the evidence date; an old receipt is not live worker status.
2. Complete plan and GAP: use the existing master outcome stages, show accepted artifacts and
   remaining requirements against the actual baseline, and identify the next useful deliverable.
   Do not replace the overall plan with the last bug, hash, screenshot or document task.
3. Blockers and decisions: identify the exact dependency, affected scope, impact and resume condition;
   distinguish contract gaps, implementation defects, external blockers and authority/human gates.
   Give alternatives with work, cost, risk and capability tradeoffs. Unknown costs remain unknown.
4. Next action: if there is no blocker, provide a long-running Goal prompt for the existing next
   outcome stage, with scope, reuse, acceptance and stop boundaries. If blockers exist, do not offer
   an unconditional run-to-green prompt; identify authorized independent work and the decision
   required only for the blocked branch. A prompt does not activate execution.
5. Human work: state whether human acceptance is actually ready. When needed, give concrete review
   points, full Windows document paths and ordered steps. Do not request repeated acceptance of
   unchanged work or live-page acceptance before target-environment self-check.
6. Anti-loop retrospective: when repeated work has not produced a usable outcome, identify the root
   cause, reusable work and exact workflow/plan adjustment. Do not create another micro-stage,
   repeat full regressions or disguise missing input/qualification as implementation churn.

End with the actual stopping reason. Keep the report compact but do not omit a required category;
explicitly say not applicable or not verified rather than inventing evidence or permissions.

On every verified stage completion, interruption or blocker, the affected domain lead
records the result, evidence, remaining scope and exact next action in the existing receipts.
L0 refreshes the overview when processing that event and before every deliberate stop or final
handoff; an unexpected interruption is reconciled on the next turn. Reconcile the three domain receipts into
the structured snapshot in the existing checkpoint, including the reason for stopping,
independent ready work and exact resume events. With no delta, update L0's check time, not
the underlying evidence dates. Run `node docs/development/architecture/build-development-overview.mjs`
and again with `--check`; link the local overview in the stop report. If interrupted, reconcile
on the next turn. Failure leaves the previous HTML usable and is reported as stale; it never
stops authorized independent work. The original architecture and its sources are frozen until
the user explicitly confirms an architecture change. The overview is a snapshot, not approval,
dispatch, or live runtime evidence.

Use the overview as the human review entry for architecture, delivery plans and agent ownership.
Follow the `architecture-delivery-map` skill for diagram, shell and snapshot conventions where
available; this repository's recorded authority and acceptance requirements remain controlling.

2026-12-01 user reaffirmation: this rule also applies when closing a small cleanup batch or
processing orchestration messages. A local pass plus "the rest continues" is not a complete
stop report. Present all six categories explicitly and connect the local artifact to the
complete existing S-A..S-F outline and actual remaining work. State no new research or not
ready for human acceptance when applicable. Costs without evidence stay unknown. Do not
invent a blocker to justify stopping, promise a background task is running without its handle,
or offer an unconditional run-to-green Goal while a required dependency remains blocked.
Independent authorized actions may continue despite a local blocker; explain that distinction.
This changes reporting completeness, not stage scope, execution authority or acceptance gates.

### Target-environment self-check before human UI acceptance

Before returning a UI or API feature for human inspection, the implementation owner must verify the
environment the human will actually open, not only an isolated candidate:

- the served HTML references the intended built assets;
- the live API exposes the required route and identity;
- the critical interaction works against that live API;
- required responsive widths and overflow checks pass;
- stale process/deployment skew is ruled out.

If a production deploy or restart is still separately gated, the valid terminal state is
`DEVELOPMENT_COMPLETE_DEPLOYMENT_AUTHORIZATION_REQUIRED`. It is forbidden to call the live page
ready or ask the human to perform visual acceptance until deployment and the post-deploy self-check
have completed.

The report must also show the immutable attempt ledger. Omitting prior attempts, changing run IDs,
or calling a corrective candidate a new initial candidate is an acceptance failure.

## 8. Production workflow

2026-11-30 user data-access policy: business queries/corrections use user -> coordinator ->
FAMS scoped API/use case -> actual database. Reuse existing permission, CAS, confirmation,
transaction and audit behavior; do not add an arbitrary SQL/table editing endpoint or import
host Prisma to edit business data. Exact separately approved physical backup/service/lock
maintenance is recorded with pre/post identity, private recovery evidence and outcome. Keep
maintenance and Agent request logs distinct from business audit; never claim all SQL/query
coverage without evidence. Review actual reads/writes and their necessity once at stage exit.
Logs support diagnosis/reconciliation; code rollback does not authorize overwriting newer
financial facts with an older database. Use reviewed compensating business operations where needed.

Development acceptance never implies production authorization.

Production changes require an applicable release/maintenance gate with:

- exact target identity;
- risk-appropriate recovery: pinned prior code/config for code-only changes;
  applicable verified DB recovery point for operations risking data or recovery;
- quiescence/holder evidence where relevant;
- immutable mutation plan and expected row/schema effects;
- rollback and post-change verification;
- applicable human authorization. The 2026-12-03 standing delegation covers each
  owner's accepted mature-workflow maintenance and normal service troubleshooting;
  no repeated per-file, PID or step approval from the user/L0 inside that scope.

Routine workflow requests, healthy reuse and ordinary unblocked startup do not
require a new full backup. Production owns the scheduled backup cadence; maintenance
owners first assess existing recovery points, share a single maintenance executor
and create one additional backup only when the actual risk requires it. An older
copy does not prove current-state recovery. Do not cancel active backups or weaken
the ongoing exact recovery plan retroactively. Follow
[the boundary decision](FAMS_PRODUCTION_DEVELOPMENT_BOUNDARIES.md) for the authority
matrix, actual configuration findings, risk-based backup rules and pending work.
Schema/destructive changes, financial fact correction/restore, cross-workflow
invariants and trading are not inferred from ordinary publication authority.

Engineering candidates remain in isolated development/test services and disposable
DBs until their contracted scope is accepted, including existing human gates.
Publish compatible accepted code/config and explicit migrations; never merge or
restore a development DB over the authoritative production ledger. The two mature
workflows may share that production ledger transactionally, not mutable test DBs.
Shared runtime maintenance is serialized; their normal API use and independent
module development must not wait behind an unrelated platform stage.

Production incidents suspend all nonessential reads and writes on the affected database. The
incident workflow is:

```text
DETECTED
  -> CONTAIN (preserve files and stop authorised writers)
  -> CAPTURE (stable backup and forensic identities)
  -> CLASSIFY (full check on the backup)
  -> DECIDE (repair, restore, or escalate)
  -> AUTHORISE (separate human gate)
  -> EXECUTE
  -> VERIFY
  -> RECOVER SERVICE
  -> POST-MORTEM
```

Code development and incident recovery remain separate workstreams. A new guardrail discovered
during an incident may be developed in isolation, but it cannot reinterpret old evidence as a new
production authorization.

## 9. Efficiency controls

### Outcome-sized stages, human gates and test invalidation

The concrete rules are in sections 13–14 of
[`FAMS_RESEARCH_DEVELOPMENT_ORCHESTRATION.md`](FAMS_RESEARCH_DEVELOPMENT_ORCHESTRATION.md),
with the next-stage outline in
[`FAMS_NEXT_STAGE_GATED_CAMPAIGN_PLAN.md`](FAMS_NEXT_STAGE_GATED_CAMPAIGN_PLAN.md).

- Freeze one user-observable outcome and end artifact per stage; normally use 3–5 internal work
  packages. A tiny bug, schema, readback or interrupted run is not a new Goal or candidate budget.
- Validate the real highest-risk vertical slice inside C0 before scale; stop for a route decision
  when its budget is exhausted. Do not create a platform before proving the required integration.
- Record changed symbols, invalidated tests/artifacts and reused hash-pinned evidence for each fix.
  Rerun only invalidated coverage; broaden when shared economic, permission or runtime boundaries
  change. Never skip a mandatory condition or assert a full-suite pass from unrelated cached results.
- Two consecutive artifact checkpoints without usable progress, 80% of the engineering budget
  without a working main path, or a forecast overrun above 25% triggers a consolidated human
  cost/route decision. These thresholds do not grant extra research/network/financial attempts.
- For the new coordinated Campaign, every stage has one human exit and material route choices
  have a prior human decision. Independent already-approved work may continue; dependent work may
  not consume an unaccepted outcome. Waiting for a person is not an active implementation loop.

- Work in one coherent stage at a time; limit work in progress to one implementation candidate.
- Freeze acceptance before coding; never redesign via test failures.
- One independent review per candidate, delivered as one consolidated report.
- One ClaudeCode corrective round maximum.
- Codex directly owns difficult root causes after R1.
- No repeated full-suite execution when only an isolated pure function changed.
- No production fingerprinting/hash of multi-gigabyte changing files during normal development.
- Do not add a new schema, flag or evidence layer unless it closes a stated threat that cannot be
  closed with an existing primitive.
- Preserve accepted artifacts; supersede them explicitly instead of rewriting history.
- Review completeness is measured by risk coverage, not finding count. Codex must consolidate all
  currently discoverable defects before issuing R1; defects missed by that pass become Codex-owned.
- External data acquisition, implementation correction and production recovery remain separate
  branches with separate terminal states and authorizations.

### Program-level research controls

Stage-level C0/R1 limits do not by themselves prevent research from looping through newly named
Stages. Every strategy-research program therefore also has a cumulative campaign ledger:

- record every inspected arm, parameterization, risk wrapper and acceptance result, including
  negative and withdrawn trials;
- freeze a finite hypothesis-family budget before opening values; a new Stage name does not reset
  that budget or the multiple-testing denominator;
- after two consecutive economically negative or baseline-only Stages on one development sample,
  stop new alpha search on that sample until a genuinely independent data domain is frozen;
- do not design a repair for the last observed failed gate and then use the same observations as
  promotion evidence;
- distinguish `TECHNICALLY_VERIFIED`, `ECONOMICALLY_SUPPORTED`, `SHADOW_READY`,
  `MICRO_PRODUCTION_AUTHORIZED` and `SCALED_PRODUCTION_AUTHORIZED`; no status implies the next;
- a short forward shadow proves operational behavior, not durable alpha. Capital remains zero until
  a separate production authorization names the account, amount, rollback and kill switches;
- strategy aging is handled by continuous health states and versioned challengers, not by silently
  retuning the active release.

When the same-sample budget is exhausted, valid next work is limited to evidence preservation,
implementation reuse, one preregistered independent validation, or a forward observation program.
Creating another historical strategy family is not valid progress.

## 10. Current project applications

### FSI-6A

- REWORK1 and REWORK2 are historical corrective rounds; no further ClaudeCode rework is authorised.
- The prepared REWORK3 prompt is retained as diagnostic input, not an execution authorization.
- The development-only root-cause changes were accepted on 2026-10-26; current recovery work
  is distinct and no old corrective prompt is active.
- Historical production incident status is superseded by the current 2026-11-05 diagnosis:
  `DATABASE_HEALTH_VERIFIED_SERVICE_RECOVERY_GATE`. The user-authorized current backup passed
  full integrity/FK checks and ten protected tables matched. Current evidence and the exact
  remaining lock-archival/service-start plan live under
  `docs/audits/production-incidents/DB-20261105-HEALTH/`.
- No repair is indicated by that evidence. Service start and lock disposition remain separately
  gated; do not execute an old H1-B plan or describe service as already restored.
- H1-A may begin only after explicit human authorization to stop writers and capture a quiescent
  backup.
- H1-B may be requested only if the new backup proves an exact, repairable defect.

### Research/business runtime separation

All new offline research/backtest/development execution uses the resource-bounded namespace
entry in [`RESEARCH_RUNTIME_ISOLATION.md`](RESEARCH_RUNTIME_ISOLATION.md). Production database,
normal volatility/position workflows and their mutable queues/schedulers are not test resources.
Network collectors and live integration need their own isolated contract, not a host fallback.

### DLV3 Gate 5

- Gate 5 is accepted at `P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z` after C0, the sole
  ClaudeCode R1 and Codex-owned root-cause/replacement work.
- All Gate 5 correction and replacement budgets are consumed. Old R2/raw-open prompts are retained
  only as historical diagnostics and cannot be executed.
- Gate 5 bytes and interpretation are frozen; current authority comes only from the post-Gate-6
  checkpoint.

## 11. Success measures

### DLV3 after Gate 6

- Gate 6 is accepted and sealed; post-Gate 6 work is new productization scope, not a corrective
  continuation of P4-RUN.
- The sequence is Stage 7A development-only physical data, Stage 7B research/version/artifact
  backend, Stage 8 UI, Stage 9A code-ready forward shadow, Gate 9B separately authorized production
  shadow, then Stage 10 one-time final hold-out.
- Stage approval is not transitive. By default, accepting one stage does not authorize the next,
  production, hold-out, MCP, broker or order creation. A user may instead explicitly authorize a
  hash-pinned serial development Campaign: each named Stage receives a dormant scoped authorization
  that activates only after the previous Stage has an immutable Codex `ACCEPTED` receipt. This does not
  authorize an acceptance result and never includes production or hold-out.
- Time sensitivity and robustness are pre-registered diagnostics. They cannot modify the accepted
  release in place; a changed center is a new StrategyRelease and a new validation cycle.
- Strategy UI and downloads must read one immutable artifact; frontends do not recompute core
  metrics or silently omit failed windows.

- Median corrective rounds per stage: at most one.
- No acceptance criterion introduced after implementation unless recorded as a contract gap.
- No production action inferred from development completion.
- No external blocker converted into code churn.
- Every final decision maps to one frozen invariant and one piece of persisted evidence.
- No stage uses `R2`, `R3` or a renamed run to bypass the immutable C0/R1 attempt ledger.

## 11A. Outcome delivery, accepted evidence reuse and bounded process

These rules address the 2026-11-22 legacy-history integration retrospective. They amend the
development process, not a research qualification, stage implementation authority or run budget.

### Acceptance has separate meanings

Keep four decisions separate: faithful historical import, original research qualification,
current-account planning readiness, and production authorization. An accepted historical reader
does not qualify a strategy for current advice; missing original research attestation does not
invalidate an already accepted faithful reader. Preserve unknown fields and limitations rather
than repeatedly trying to manufacture the missing identity through new backtests or paperwork.

An external missing input blocks its dependent acceptance case, not every independent authorized
work package. A frozen dependency cannot be waived by the agent: propose the exact dependency
change once and obtain approval. For example, an independent account-development branch can
reuse accepted software without consuming unqualified historical results as advice authority.
Correct `insufficient` behavior is a safety result, not a real positive advice result.

### Reuse by default; rerun only invalidated claims

Before a rerun, record in the existing stage log: changed component/input/meaning, invalidated
invariant, and smallest test that can decide it. Reuse the accepted receipt when none changed.
One bounded identity check may establish reuse; do not rerun a research producer, every historical
test, full-file fresh-copy ceremony, screenshot set or human acceptance just because a session,
path, report, reviewer, date or run name changed. New evidence of corruption, an actual integrity
dependency, or an explicit mandatory freshness requirement can invalidate a prior claim.

Historical acceptance records remain immutable. A later real user acceptance is one additive
receipt plus current checkpoint update; old `PENDING` snapshots need not all be redrawn. A local
reader/UI correction triggers its affected tests, not a new economic qualification campaign.
Once accepted, stop optional polishing. Do not turn a new hash, audit page or test count into
claimed product progress.

### One useful outcome, not a chain of approval-sized chores

Default to 3-5 internal work packages, one complete candidate, one consolidated review, at most
one ClaudeCode R1, and one final human experience gate. A failed local test can be fixed inside
the same candidate. Do not split a field addition, parser fix, receipt, chart redraw, source-copy
check or routine confirmation into a new Goal. Scope/cost/ownership decisions still stop the
affected path. The original objective and acceptance matrix stay visible throughout.

A user-approved future stage may combine unstarted P2/P3/P4-style packages; record what prior
planned gates are replaced and retain every historical attempt/budget. Such a proposal is not
active until approved. This cannot rename or refund consumed P1/research attempts.

One implementation authorization may cover coding and later mechanical activation of that
candidate within named components, inputs, resources and isolation. Codex pins final source and
toolchain hashes after writing, before execution; final code hashes need not exist before coding
is allowed. Do not ask again for ordinary builds, job identifiers or fixes within that approval.
New input rights, larger budgets and production actions still require their applicable authority.

### Match safeguards and documents to the actual requirement

For the local platform, follow [FAMS_LOCAL_CONFIRMATION_POLICY.md](FAMS_LOCAL_CONFIRMATION_POLICY.md):
trusted single-user/agent cooperation, one batch confirmation, existing audit records, scope,
version/CAS, idempotency, conservation and atomicity. Do not reintroduce an independent approval
issuer, device signature or guarantee against an all-powerful same-host agent without a new user
requirement. Ordinary confirmation is not a new infrastructure project.

Use the existing contract, checkpoint and acceptance matrix. Default final delivery is one
readable report/HTML where useful, one result manifest and references to reused evidence. Add a
document only when a concrete unanswered decision or different audience requires it; do not
duplicate frozen inputs or create new schemas merely to prove that another audit occurred.

### Bounded execution and truthful completion

Prove the smallest end-to-end slice before bulk work (normally within 15% of the engineering
budget). Two large failures of the same class require a small reproducer. Pause for a route/cost
decision if 80% is spent without the main journey, or forecast exceeds the cap by 25%; do not
restart the budget or redefine success as a smaller chore. These are escalation limits, not new
mandatory stage reports or reasons to stop accepted work early.

Track accepted user outcomes, number of new human interruptions, physical jobs consumed, and
tests reused versus invalidated in the existing final report. Targets: no repeated acceptance
of unchanged accepted work; no routine intermediate approval inside a bundled stage; no full
regression after every small fix; one consolidated independent review. Do not build a separate
metrics subsystem. A required blocked real-data case remains `BLOCKED_EXTERNAL`; synthetic
controls never substitute for it. Distinguish engineering complete, functional acceptance,
deployment readiness and user acceptance in the same report.

## 12. Revision log

| Version | Date | Change |
|---|---|---|
| 1.11 | 2026-12-03 | Separate accepted production releases from engineering/research DBs; standing scoped maintenance/deployment/troubleshooting authority for position/volatility owners; risk-based backup reuse rather than per-workflow full copies; retain shared-runtime single maintenance owner and destructive/data/trading boundaries |
| 1.0 | 2026-10-25 | Initial repository-wide candidate/review/corrective workflow |
| 1.1 | 2026-10-25 | Added immutable attempt ledger, blocked-state semantics, forbidden transitions, handoff contract, stale-prompt rule and DLV3 Gate 5 Codex takeover |
| 1.2 | 2026-10-26 | Added post-Gate 6 staged productization, immutable strategy releases, unified study artifacts, UI gate, production-shadow split and one-time hold-out gate |
| 1.3 | 2026-10-26 | Added hash-pinned serial development Campaigns, per-Stage acceptance receipts, automatic advance only after Codex acceptance, owner leases and hard stops before production/hold-out |
| 1.4 | 2026-10-26 | Added mandatory DLV3 overall-plan coordinates to every final return and stage transition; progress changes only on accepted gates |
| 1.5 | 2026-10-29 | Added program-level research trial budgets, same-sample stop rules, explicit readiness levels and staged forward/micro-production boundaries |
| 1.6 | 2026-11-08 | Require a minimal real vertical slice before scale, accepted-component reuse, tiered tests, consolidated diagnostics, explicit stall handling and artifact-based progress; preserve frozen safety/candidate budgets |
| 1.7 | 2026-11-17 | Correct Claude cap to five per Codex; outcome-sized stages, explicit cost stop lines, test invalidation/reuse and per-stage human acceptance plus critical-route decisions for new coordinated Campaigns |
| 1.8 | 2026-11-22 | Separate historical import/research/account/production acceptance; reuse unchanged accepted evidence; allow explicitly approved outcome-sized bundles and one coding/execution authorization; remove confirmation infrastructure and repetitive review/report loops |
| 1.10 | 2026-12-03 | Two child-workspace leads own lane design/delegation/integration/self-verification; L0 owns cross-lane architecture/resources and final acceptance; planning-only until user stage approval; clarify independent Codex Claude pools and shared C0/R1 |
