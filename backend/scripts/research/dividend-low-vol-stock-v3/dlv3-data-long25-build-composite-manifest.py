#!/usr/bin/env python3
"""Build the cross-segment LONG25 source manifest without running performance."""
from __future__ import annotations
import hashlib,json
from pathlib import Path
from typing import Any
def canon(v:Any)->bytes:return (json.dumps(v,ensure_ascii=False,sort_keys=True,separators=(",",":"))+"\n").encode()
def sha(p:Path)->str:return hashlib.sha256(p.read_bytes()).hexdigest()
def main()->int:
 backend=Path(__file__).resolve().parents[3];workspace=backend.parent;long=backend/"data/research/dividend-low-vol-stock-v3/long25"
 expected={
  "officialPlan":(long/"official-history-acquisition-plan.json","d0c399579cbbac786ee766a3a547bac528da75d748de2c726d8ff57ade0135e1"),
  "officialVerify":(long/"official-history-independent-verification.json","fea793991e83c6a49d4952577d1eec8faf09b2a9b5f40c69a05c50ad862ee0ff"),
  "stage17aPlan":(backend/"data/research/dividend-low-vol-stock-v3/stage17a/2010-2017/physical-acquisition-plan.v3.json","62b4e6fa99b58178b8dfa7f979ebf202b956c32f68553e796471f8e6b1d70c41"),
  "stage11Seal":(backend/"data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE11-R1-CODEX-20261028T180000Z/SHA256SUMS","b492b153bdb78301020ebf135ea733f39de3fa3edde6093396cc59063a44e0cc"),
  "gate7aSeal":(backend/"data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7A-R1-20261027T090841Z-ACCEPTCANDIDATE/SHA256SUMS","95dfbc253ed80416daf525c96c592a44d4deccd17c90efab6c2c685d8db0bc8b"),
  "gapPlan":(long/"composite-gap-2024q4-2025q3/physical-acquisition-plan.json","007efd3a8093719f9e9efd56024219cbd0b146870c9d6fecc673deea52b815a6"),
  "gapVerify":(long/"composite-gap-2024q4-2025q3/independent-verification.json","b5ce1cadceedd2a139212cdd9a14fa942cf90836862a0ec716a8857cbdf4eb72"),
  "stage10Seal":(backend/"data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE10-C0-20261028T000000Z/SHA256SUMS","f3020067dfa62a074cbe069ec088931253e5fc34ccd7ab09001c890b1269142b"),
  "forwardPlan":(backend/"data/research/dividend-low-vol-stock-v3/u2-forward-prep/2026-10-28/physical-acquisition-plan.json","8a6fed93c19d91b9bcc8e1f96b55c58c206beffaa9d8200c40e2c4c5a9913f78"),
 }
 for name,(p,h) in expected.items():
  if sha(p)!=h:raise RuntimeError(f"LONG25_COMPOSITE_SOURCE_DRIFT:{name}")
 s17=json.loads((backend/"data/research/dividend-low-vol-stock-v3/stage17a/2010-2017/physical-acquisition-summary.json").read_text())
 if s17.get("status")!="PHYSICAL_ACQUIRED" or s17.get("completedPartitions")!=33329:raise RuntimeError("LONG25_STAGE17A_INCOMPLETE")
 segments=[
  {"window":"2006-01-01..2009-12-31","identity":"long25_official_gap","status":"verified","partitionCount":9742,"sourceSha256":expected["officialVerify"][1]},
  {"window":"2010-01-01..2017-12-31","identity":"stage17a_physical","status":"sealed_verified","partitionCount":33329,"sourceSha256":expected["stage17aPlan"][1]},
  {"window":"2018-01-01..2020-09-30","identity":"stage11_early_raw_plus_gate7a_pit","status":"sealed_verified","sourceSha256":expected["stage11Seal"][1]},
  {"window":"2020-10-01..2024-09-30","identity":"gate7a_accepted","status":"sealed_verified","sourceSha256":expected["gate7aSeal"][1]},
  {"window":"2024-10-01..2025-09-30","identity":"long25_composite_gap","status":"verified","partitionCount":3526,"sourceSha256":expected["gapVerify"][1]},
  {"window":"2025-10-01..2026-09-30","identity":"stage10_exposed","status":"sealed_exposed_post_research","sourceSha256":expected["stage10Seal"][1]},
  {"window":"2026-10-01..2026-10-28","identity":"u2_forward_prep","status":"sealed_current","partitionCount":1504,"sourceSha256":expected["forwardPlan"][1]},
  {"window":"2026-10-29..2026-10-30","identity":"current_two_day_delta","status":"pending_non_severe_delta","tradingDays":2},
 ]
 out={"schemaVersion":"dlv3.u2-long25-official-history-composite-manifest.v1","status":"OFFICIAL_HISTORY_CORE_VERIFIED_CURRENT_TWO_DAY_DELTA_PENDING","officialCoverage":{"from":"2006-01-01","verifiedThrough":"2026-10-28","requestedThrough":"2026-10-30"},"segments":segments,"appendix":{"window":"2001-01-01..2005-12-31","status":"blocked_reconstruction_appendix","promotionEligible":False},"sealVerification":{"stage11":"4622/4622","gate7a":"29114/29114","stage10":"5315/5315"},"newPhysical":{"partitions":13268,"signalsRecomputed":1942,"findings":0,"mutationsCaught":"16/16"},"counters":{"performanceRuns":0,"productionDatabaseOpens":0,"holdoutReuses":0},"nextGate":"HUMAN_ACCEPTS_OFFICIAL_HISTORY_CORE_AND_TWO_DAY_DELTA_AS_NON_SEVERE_OR_REQUIRES_DELTA_BEFORE_REPLAY"}
 raw=canon(out);(long/"official-history-composite-manifest.json").write_bytes(raw);print(json.dumps({"status":out["status"],"sha256":hashlib.sha256(raw).hexdigest(),"segments":len(segments),"performanceRuns":0},sort_keys=True));return 0
if __name__=="__main__":raise SystemExit(main())
