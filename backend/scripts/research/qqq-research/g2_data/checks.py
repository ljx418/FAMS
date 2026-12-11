"""Small physical composition fixture and invalid, re-signed package controls."""
import copy,io,json,csv,zipfile
import build,verify

def manifest(files):
 return build.encode({'schema':'fams.qqq.g2.physical.v1','files':{n:{'bytes':len(b),'sha256':build.sha(b)} for n,b in files.items()},'QQQ1Accepted':False,'QQQ2Activated':False})
def signed(files):
 f=dict(files);f.pop('manifest.json',None);f['manifest.json']=manifest(f);return f

def fixture():
 dates=['1999-03-10','2003-09-09','2003-09-10','2004-12-01','2011-03-22','2011-03-23','2014-01-02','2015-12-31'];raws={};parents={};legacyfiles={}
 for sym in ('QQQ','SPY'):
  for provider in ('LEAN','SINA'):
   use=[d for d in dates if not(sym=='QQQ' and provider=='LEAN' and '2004-12-01'<=d<='2011-03-22')];rows=[{'date':d,'open':'10','close':'10','high':'11','low':'9','volume':'1'} for d in use];key=sym+'.'+provider+'.development.json';raws[key]=build.encode({'symbol':sym,'provider':provider,'nominalExecutionQualified':False,'rows':rows});legacyfiles[key]={'bytes':len(raws[key]),'sha256':build.sha(raws[key])};parents[('L' if provider=='LEAN' else 'S')+sym]={'source':'SYNTHETIC','sha256':'SYNTHETIC'}
 raws['legacy-manifest.json']=build.encode({'files':legacyfiles,'inputs':parents});buf=io.BytesIO()
 with zipfile.ZipFile(buf,'w') as z:
  for sym in ('QQQ','SPY'):
   body=io.StringIO();w=csv.DictWriter(body,fieldnames=['date','open','high','low','close','volume']);w.writeheader();w.writerows({'date':d,'open':'10','high':'11','low':'0' if d=='2004-12-01' else '9','close':'10','volume':'1'} for d in dates if d>='2003-09-10');z.writestr(sym+'_day_none_2003-09-10_2015-12-31.csv',body.getvalue())
 raws['prices.zip']=buf.getvalue();raws['calendar.jsonl']=build.lines([{'date':d,'earlyClose':False} for d in dates]);raws['split-receipt.json']=build.encode({'ledgerApplicationAllowed':False,'synthetic':True});event={'symbol':'SPY','exDate':'2004-12-01','amount':'1','paymentDate':None,'recordDate':None,'fieldSources':{},'conflicts':[]};raws['actions.json']=build.encode({'rows':[event],'parents':{},'knownEventsOnlyNotCompletenessProof':True,'QQQ1Accepted':False})
 for n in ('348','350','357','381','385','391','397','398','400'):raws['evidence-'+n+'_fixture']=b'{}'
 ids={n:{'bytes':len(b),'sha256':build.sha(b)} for n,b in raws.items()};f=signed(build.assemble(raws,ids));verify.verify(raws,ids,f);passed=['synthetic_full_boundary_positive']
 def test(name,ok):
  if not ok:raise ValueError('FIXTURE_'+name)
  passed.append(name)
 sources=build.project_sources(raws,ids);ix={k:{r['date']:r for r in v} for k,v in sources.items()}
 test('A_cutover_fixed',build.route('A','QQQ','2003-09-09',ix)[0]=='LEAN' and build.route('A','QQQ','2003-09-10',ix)[0]=='MARILUX')
 test('B_alias_gap_only',build.route('B','QQQ','2004-12-01',ix)[0]=='MARILUX' and build.route('B','SPY','2004-12-01',ix)[0]=='LEAN')
 ix['QQQ.LEAN'].pop('2014-01-02');test('B_no_other_fallback',build.route('B','QQQ','2014-01-02',ix)==('LEAN',None))
 test('bad_OC_retained',build.quality({'open':'0','close':'1','low':'0','high':'2','volume':'1'})==['INVALID_OPEN','INVALID_LOW'])
 test('HLV_flag_not_OC_correction',any('INVALID_LOW' in r['quality_flags'] and r['open']=='10' for r in sources['QQQ.MARILUX']))
 test('unknown_pay_retained',json.loads(f['actions/catalog.jsonl'])['source_record']['paymentDate'] is None)
 test('short_month_expiry',build.target_month('2000-02-29',12)=='2001-02-28')
 a=[json.loads(x) for x in f['accounts/preflight.jsonl'].splitlines()];test('censored_not_shortened',any(r['state']=='CENSORED' and r['end'] is None for r in a));test('S_H_not_invented',all('BLOCKED_WARMUP' in r['reasons'] for r in a if r['config']=='S0' and r['state']!='CENSORED'))
 test('units_never_promoted',all(not x['researchRPassed'] for x in json.loads(f['chains/decisions.json']).values()))
 changed=dict(raws);v=json.loads(raws['actions.json']);v['rows']*=2;changed['actions.json']=build.encode(v);changed_ids=copy.deepcopy(ids);changed_ids['actions.json']={'bytes':len(changed['actions.json']),'sha256':build.sha(changed['actions.json'])}
 try:build.assemble(changed,changed_ids)
 except ValueError as e:test('duplicate_action_rejected',str(e)=='DUPLICATE_ACTION')
 else:raise ValueError('DUPLICATE_ACCEPTED')
 changed=dict(raws);v=json.loads(raws['actions.json']);v['rows'][0]['exDate']=None;changed['actions.json']=build.encode(v);changed_ids=copy.deepcopy(ids);changed_ids['actions.json']={'bytes':len(changed['actions.json']),'sha256':build.sha(changed['actions.json'])};unknown_files=signed(build.assemble(changed,changed_ids));verify.verify(changed,changed_ids,unknown_files);test('missing_ex_preserved_blocked',json.loads(unknown_files['actions/catalog.jsonl'])['field_status']['exDate']=='BLOCKED_UNKNOWN_EX')
 changed=dict(raws);v=json.loads(raws['QQQ.LEAN.development.json']);v['rows'][0]['open']='NaN';changed['QQQ.LEAN.development.json']=build.encode(v);changed_ids=copy.deepcopy(ids);changed_ids['QQQ.LEAN.development.json']={'bytes':len(changed['QQQ.LEAN.development.json']),'sha256':build.sha(changed['QQQ.LEAN.development.json'])};m=json.loads(raws['legacy-manifest.json']);m['files']['QQQ.LEAN.development.json']=changed_ids['QQQ.LEAN.development.json'];changed['legacy-manifest.json']=build.encode(m);changed_ids['legacy-manifest.json']={'bytes':len(changed['legacy-manifest.json']),'sha256':build.sha(changed['legacy-manifest.json'])};invalid_files=signed(build.assemble(changed,changed_ids));verify.verify(changed,changed_ids,invalid_files);test('nonfinite_OC_preserved_and_compared_as_blocked',json.loads(invalid_files['sources/QQQ.LEAN.oc.jsonl'].splitlines()[0])['oc_status']=='INVALID_OC')
 controls=negatives(raws,ids,f);return {'verdict':'MINIMAL_PHYSICAL_E2E_AND_NEGATIVES_PASSED','controls':passed,'packageNegatives':controls,'syntheticOnly':True}

def negatives(raws,ids,files):
 passed=[]
 for name,file,kind in [('oc_leaf_changed','sources/QQQ.LEAN.oc.jsonl','oc'),('deleted_catalog_event','actions/catalog.jsonl','delete'),('forged_action_blocklist','actions/catalog.jsonl','blocks'),('route_wrong_source','chains/A.QQQ.routing.jsonl','route'),('deleted_account','accounts/preflight.jsonl','delete'),('unknown_unit_promoted','chains/decisions.json','promote'),('RF_falsely_passed','qualification/R_F_matrix.json','rf'),('report_false_conclusion','report.md','md')]:
  ff=dict(files)
  if kind in ('oc','delete','route','blocks'):
   rows=[json.loads(x) for x in ff[file].splitlines()]
   if kind=='delete':rows.pop(0)
   elif kind=='oc':rows[0]['open']='999999'
   elif kind=='blocks':rows[0]['known_input_blocks']=['FORGED_BLOCK_NOT_IN_RAW']
   else:rows[0]['provider']='SINA'
   ff[file]=build.lines(rows)
  elif kind=='promote':
   v=json.loads(ff[file]);v['A.QQQ']['researchRPassed']=True;ff[file]=build.encode(v)
  elif kind=='rf':
   v=json.loads(ff[file]);v['formalFReceiptSigned']=True;ff[file]=build.encode(v)
  else:ff[file]+=b'\nFalse formal qualification'
  ff=signed(ff)
  try:verify.verify(raws,ids,ff)
  except ValueError as e:passed.append({'name':name,'rejection':str(e),'newManifestSHA256':build.sha(ff['manifest.json'])})
  else:raise ValueError('INVALID_SELF_SIGNED_PACKAGE_ACCEPTED_'+name)
 bad=dict(raws);bad['actions.json']+=b' '
 try:verify.verify(bad,ids,files)
 except ValueError as e:passed.append({'name':'raw_hash_drift','rejection':str(e)})
 else:raise ValueError('RAW_DRIFT_ACCEPTED')
 return {'verdict':'RESIGNED_INVALID_PACKAGES_REJECTED','controls':passed,'newEconomicProfiles':0}
