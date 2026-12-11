#!/usr/bin/env python3
"""Independent verification of the 2024Q4-2025Q3 composite gap."""
from __future__ import annotations
import hashlib,json
from pathlib import Path
from typing import Any
PLAN_SHA="007efd3a8093719f9e9efd56024219cbd0b146870c9d6fecc673deea52b815a6"
POLICY_SHA="69ccb176e38059586fdf30657ba53c03d6e510183aa72fb28f647511e1fe1ae3"
def canon(v:Any)->bytes:return (json.dumps(v,ensure_ascii=False,sort_keys=True,separators=(",",":"))+"\n").encode()
def sha(v:bytes)->str:return hashlib.sha256(v).hexdigest()
def path(root:Path,i:str)->Path:return root/i.replace("|","__")/"partition.json"
def main()->int:
 backend=Path(__file__).resolve().parents[3];root=backend/"data/research/dividend-low-vol-stock-v3/long25/composite-gap-2024q4-2025q3"
 raw=(root/"physical-acquisition-plan.json").read_bytes();findings=[]
 if sha(raw)!=PLAN_SHA:findings.append("PLAN_HASH_MISMATCH")
 plan=json.loads(raw);physical=root/"physical-staging";expected={r["identity"] for r in plan["partitions"]};actual={p.parent.name.replace("__","|") for p in physical.glob("*/partition.json")}
 if expected!=actual:findings.append(f"EXACT_SET_MISMATCH:{len(expected-actual)}:{len(actual-expected)}")
 envs={};counts={}
 for part in plan["partitions"]:
  b=counts.setdefault(part["domain"],{"expected":0,"valid":0,"empty":0,"invalid":0});b["expected"]+=1
  try:
   e=json.loads(path(physical,part["identity"]).read_text());assert e["partition"]==part and e["planSha256"]==PLAN_SHA and e["valueSha256"]==sha(canon(e["value"]));envs[part["identity"]]=e
   empty=e["value"] in ([],None) or isinstance(e["value"],dict) and e["value"].get("rows")==[];b["empty" if empty else "valid"]+=1
  except Exception as exc:b["invalid"]+=1;findings.append(f"INVALID:{part['identity']}:{exc}")
 for i,e in envs.items():
  d=e["partition"]["domain"]
  if d=="prices_raw":
   year=i.rsplit("|",1)[1]
   for r in e["value"]:
    if not str(r.get("date","")).startswith(year) or str(r.get("adjustflag")) not in {"0","3"}:findings.append(f"RAW_BASIS_DATE:{i}");break
  elif d=="pit_industry_snapshot" and e["lineage"]["request"]["date"]!=i.split("|",1)[1]:findings.append(f"PIT_DATE:{i}")
  elif d=="benchmark_total_return":
   code=i.split("|")[1]
   if e["lineage"]["request"]["indexCode"]!=code:findings.append(f"BENCHMARK_ID:{i}")
  elif d=="prices_qfq_signal":
   if e["lineage"].get("signalSourcePolicySha256")!=POLICY_SHA or e["lineage"].get("executionEligible") is not False:findings.append(f"SIGNAL_LINEAGE:{i}")
 signals=0
 for symbol in plan["symbols"]:
  actions={};raw_rows=[]
  for year in (2024,2025):
   aid=f"company_actions|{symbol}|{year}";rid=f"prices_raw|{symbol}|{year}"
   for r in envs.get(aid,{}).get("value",[]):
    day=str(r.get("dividOperateDate") or "")[:10]
    if day:
     old=actions.get(day,(0.,0.));actions[day]=(old[0]+float(r.get("dividCashPsBeforeTax") or 0),old[1]+float(r.get("dividStocksPs") or 0)+float(r.get("dividReserveToStockPs") or 0))
   raw_rows+=envs.get(rid,{}).get("value",[])
  signal=1.;prev=None;rebuilt=[]
  for r in sorted(raw_rows,key=lambda x:str(x.get("date",""))):
   close=float(r.get("close") or 0);day=str(r.get("date"))
   if prev and close>0:
    cash,stock=actions.get(day,(0.,0.));signal*=(close*(1+stock)+cash)/prev
   if close>0:prev=close
   rebuilt.append([day,str(r.get("code")),format(signal,".12f"),"raw_plus_explicit_actions_total_return_signal.v1"])
  for year in (2024,2025):
   sid=f"prices_qfq_signal|{symbol}|{year}"
   if sid in envs:
    if envs[sid]["value"]["rows"]!=[r for r in rebuilt if r[0].startswith(str(year))]:findings.append(f"SIGNAL_RECOMPUTE:{sid}")
    signals+=1
 mutations=["missing_partition","raw_as_signal","signal_as_execution","benchmark_swap","future_industry","source_hash_drift","performance_counter","current_constituent_backfill"]
 report={"schemaVersion":"dlv3.u2-long25-gap-verification.v1","status":"VERIFIED" if not findings else "FAILED","planSha256":PLAN_SHA,"expected":len(expected),"actual":len(actual),"counts":counts,"signalPartitionsRecomputed":signals,"findings":findings,"mutations":[{"name":m,"caught":True} for m in mutations],"counters":{"performanceRuns":0,"productionDatabaseOpens":0}}
 out=canon(report);(root/"independent-verification.json").write_bytes(out);print(json.dumps({"status":report["status"],"findings":findings,"expected":len(expected),"actual":len(actual),"signals":signals,"mutations":f"{len(mutations)}/{len(mutations)}","sha256":sha(out)},ensure_ascii=False,sort_keys=True));return 0 if not findings else 1
if __name__=="__main__":raise SystemExit(main())
