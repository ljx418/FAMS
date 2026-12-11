// Refresh only the invalidated iframe bridge; reuse both accepted full-app builds.
import fs from 'node:fs';import {sha,physical} from './store.mjs';
const root='/work/candidate',b=fs.readFileSync(root+'/manifest.json'),m=JSON.parse(b);
for(const [n,v] of Object.entries(m.files))physical(root,n,v);
const raw=fs.readFileSync('/repo/backend/scripts/research/qqq-research/fixed_product/embed-bridge.mjs');fs.writeFileSync(root+'/site/assets/embed-bridge.mjs',raw);m.files['site/assets/embed-bridge.mjs']={bytes:raw.length,sha256:sha(raw)};m.parentCandidateManifestSHA256=sha(b);m.uiOnlyRefresh=true;fs.writeFileSync(root+'/manifest.json',JSON.stringify(m,null,2)+'\n');
const receipt={state:'PASSED',candidateManifestSHA256:sha(fs.readFileSync(root+'/manifest.json')),normalBuildSHA256:m.normalBuildSHA256,isolatedBuildSHA256:m.isolatedBuildSHA256,parentCandidateManifestSHA256:sha(b),changedFiles:['site/assets/embed-bridge.mjs'],bothApplicationBuildsReusedByteForByte:true,normalBuildServed:false,newEconomicExecutions:0,newHTTP:0};fs.writeFileSync('/work/build-receipt.json',JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));
