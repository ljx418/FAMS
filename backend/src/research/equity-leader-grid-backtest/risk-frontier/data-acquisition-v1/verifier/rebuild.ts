/** Independent, exact-set, streaming third reconstruction. */
import {createHash} from 'node:crypto';
import {readdirSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {expectedRows,lines,thirdFrame} from './third-stream.js';
import {phase31cCanonicalJson} from '../contracts.js';
export {thirdFrame as phase31cThirdParseFrame};
export interface Phase31cRebuildResult {
 readonly ok:boolean;readonly producerRows:number;readonly verifierRows:number;
 readonly producerBytes:number;readonly verifierBytes:number;readonly producerDigest:string;readonly verifierDigest:string;
 readonly rootsAreIdentical:boolean;readonly rederivedSessions:number;readonly rederivedBars:number;readonly rederivedActions:number;
 readonly identityMismatches:readonly string[];readonly fieldMismatches:readonly string[];readonly findings:readonly string[];
}
function* stream(root:string):Generator<string>{
 const directory=lstatSync(root,{bigint:true});if(!directory.isDirectory()||directory.isSymbolicLink())throw new Error('third_root_alias');
 const names=readdirSync(root).sort();if(!names.length)throw new Error('third_empty_root');
 for(const name of names){if(!/^shard-\d{5}\.jsonl$/.test(name))throw new Error('third_unlisted_root_entry');const path=join(root,name),st=lstatSync(path,{bigint:true});if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1n||st.size>67108864n)throw new Error('third_invalid_shard');for(const line of lines(path)){if(!line)throw new Error('third_empty_line');yield line;}}
}
export function phase31cThirdRebuild(input:{readonly producerRoot:string;readonly verifierRoot:string;readonly evidenceRoot:string;readonly planPath:string;readonly sealedSupportRoot?:string}):Phase31cRebuildResult {
 let count=0,bytesA=0,bytesB=0,n=0,a=0,bars=0;const failures:string[]=[];
 const hashA=createHash('sha256'),hashB=createHash('sha256');
 const one=stream(input.producerRoot),two=stream(input.verifierRoot);
 try {
  const da=lstatSync(input.producerRoot,{bigint:true}),db=lstatSync(input.verifierRoot,{bigint:true});if(da.dev===db.dev&&da.ino===db.ino)throw new Error('third_roots_not_independent');
  for(const expected of expectedRows(input.evidenceRoot,input.planPath,input.sealedSupportRoot)){
   const left=one.next(),right=two.next();if(left.done||right.done)throw new Error('third_expected_row_missing_at_'+count);
   const canonical=phase31cCanonicalJson(expected);
   if(left.value!==canonical||right.value!==canonical)throw new Error('third_full_field_or_identity_mismatch_at_'+count+':'+expected.axis+':'+expected.symbol+':'+expected.sessionDate);
   hashA.update(left.value+'\n');hashB.update(right.value+'\n');bytesA+=Buffer.byteLength(left.value)+1;bytesB+=Buffer.byteLength(right.value)+1;count++;
   if(expected.axis==='trading_calendar')n++;if(expected.axis==='company_actions')a++;if(['raw_daily_bars','qfq_daily_bars'].includes(expected.axis)&&expected.valueKind==='OBSERVED')bars++;
   if(count%1024===0&&process.memoryUsage().rss>512*1024*1024)throw new Error('third_RSS_exceeds_512MiB');
  }
  if(!one.next().done||!two.next().done)throw new Error('third_unexpected_extra_row');
  if(count!==1104*n+a||n===0)throw new Error('third_complete_denominator_mismatch');
 }catch(error){failures.push(String(error instanceof Error?error.message:error));}
 finally{one.return(undefined);two.return(undefined);}
 const digestA=hashA.digest('hex'),digestB=hashB.digest('hex');
 return {ok:failures.length===0,producerRows:count,verifierRows:count,producerBytes:bytesA,verifierBytes:bytesB,producerDigest:digestA,verifierDigest:digestB,rootsAreIdentical:failures.length===0&&digestA===digestB,rederivedSessions:n,rederivedActions:a,rederivedBars:bars,identityMismatches:failures,fieldMismatches:failures,findings:failures};
}
