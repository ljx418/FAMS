/** 188 conformance only. No network, application imports or economic computation. */
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {phase31cParseProviderResponse} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/envelope.js';
import {phase31cVerifierParseResponse} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/envelope.js';
import {thirdFrame} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/third-stream.js';
const end=Buffer.from('<![CDATA[]]>\n');
const raw=Buffer.from('00.9.10\x0101\x010000000043'+'0\x01success\x01login\x01anonymous\x0120261109194451818\x014187505422<![CDATA[]]>\n');
const readers=[['producer',(b:Buffer)=>phase31cParseProviderResponse(b,'fixture')],['verifier',(b:Buffer)=>phase31cVerifierParseResponse(b,'fixture')],['third',(b:Buffer)=>thirdFrame(b)]] as const;
const checks:{id:string;ok:boolean}[]=[];
const mark=(id:string,ok:boolean)=>checks.push({id,ok});
function crc(bytes:Buffer):number{let n=0xffffffff;for(const b of bytes){n^=b;for(let i=0;i<8;i++)n=n&1?(n>>>1)^0xedb88320:n>>>1;}return (~n)>>>0;}
function frame(text:string,type='01',checksum=true,payloadOverride?:Buffer):Buffer{
 const payload=payloadOverride??(type==='96'?deflateSync(Buffer.from(text)):Buffer.from(text));
 const length=type==='96'?payload.length:[...text].length;
 const head=Buffer.from('00.9.10\x01'+type+'\x01'+String(length).padStart(10,'0'));const value=Buffer.concat([head,payload]);
 return Buffer.concat([value,...(checksum?[Buffer.from('\x01'+String(crc(value)))]:[]),end]);
}
mark('captured-88-byte-SHA',raw.length===88&&createHash('sha256').update(raw).digest('hex')==='9cba2cd7ec55357fda2937db04ed42833dfae5e34852f5e7b39a56d067f6bdb6');
const login='0\x01success\x01login\x01anonymous';
const records='0\x01success\x01query_history_k_data_plus\x01anonymous\x011\x0110000\x01{"record":[["中文😀"]]}\x01sh.600000\x01name';
const positive:[string,Buffer][]=[['observed-login',raw],['legacy-login',frame(login,'01',false)],['unicode-login',frame(login+'中文😀')],['legacy-compressed',frame(records,'96',false)],['crc-compressed',frame(records,'96')]];
for(const [name,read]of readers)for(const [label,bytes]of positive){let ok=false;try{const parsed=read(bytes);ok=parsed.method===(label.includes('compressed')?'query_history_k_data_plus':'login');}catch{}mark(name+'-'+label,ok);}
const base=frame(login),head=base.subarray(0,21),body=Buffer.from(login),tail=Buffer.from('\x01'+String(crc(Buffer.concat([head,body]))));
const badCrc=Buffer.from(base);badCrc[badCrc.length-end.length-1]^=1;
const compressed=deflateSync(Buffer.from(records));
const negatives:[string,Buffer][]=[
 ['wrong-crc',badCrc],['leading-zero',Buffer.concat([head,body,Buffer.from('\x010'+tail.subarray(1).toString()),end])],
 ['crc-range',Buffer.concat([head,body,Buffer.from('\x014294967296'),end])],['unknown-tail',Buffer.concat([head,body,Buffer.from('hidden'),end])],
 ['second-frame',Buffer.concat([base,base])],['wrong-character-count',Buffer.concat([Buffer.from('00.9.10\x0101\x010000000001'),body,tail,end])],
 ['wrong-byte-vs-character',(()=>{const body=Buffer.from(login+'中文😀');const header=Buffer.from('00.9.10\x0101\x01'+String(body.length).padStart(10,'0'));return Buffer.concat([header,body,end]);})()],
 ['invalid-utf8',(()=>{const body=Buffer.from([255]);const header=Buffer.from('00.9.10\x0101\x010000000001');return Buffer.concat([header,body,end]);})()],
 ['truncated-zlib',frame(records,'96',true,compressed.subarray(0,compressed.length-2))],
 ['extra-zlib-member',frame(records,'96',true,Buffer.concat([compressed,deflateSync(Buffer.from('another'))]))],
 ['decompression-limit',frame('','96',true,deflateSync(Buffer.alloc(16777217,120)))],
 ['missing-terminator',base.subarray(0,base.length-1)],
 ['compressed-crc-bom',(()=>{const valid=frame(records,'96');const length=21+compressed.length;return Buffer.concat([valid.subarray(0,length),Buffer.from([239,187,191]),valid.subarray(length)]);})()],
 ['non-ascii-crc',(()=>{const b=Buffer.from(base);b[b.length-end.length-1]|=128;return b;})()],
];
for(const [name,read]of readers)for(const [label,bytes]of negatives){let refused=false;try{read(bytes);}catch{refused=true;}mark(name+'-'+label+'-refused',refused);}
const failed=checks.filter(c=>!c.ok);process.stdout.write(JSON.stringify({ok:failed.length===0,checks,failed,rawPreservedSha256:createHash('sha256').update(raw).digest('hex'),publicRequests:0})+'\n');process.exitCode=failed.length?1:0;
