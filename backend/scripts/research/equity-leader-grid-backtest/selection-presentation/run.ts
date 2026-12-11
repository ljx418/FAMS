/** Thin dev-only server, never imports the main app or research producer. */
import { startResultsServer, type ResultsServerOptions } from '../../../../src/research/equity-leader-grid-backtest/results-product/server.js';
import { readPinnedInputManifest } from '../../../../src/research/equity-leader-grid-backtest/results-product/source-reader.js';

export function legacyOptions(): Omit<ResultsServerOptions,'socketPath'> {
  if(process.env.FAMS_RESEARCH_SANDBOX !== 'offline-v1') throw Error('OFFLINE_NAMESPACE_REQUIRED');
  const contractSha256='d2d6fda74a67dbb37e09eff1dd7570c2fd848e869805d0f52abeeb77d254cdd3';
  const schemaSha256='89ee41ca3469ac835382197b94c8ed48077df69a533be2c84a339e83f79145bd';
  const inputManifestSha256='a726bbb66db8148521badc55ef8dac0cbaf87d5283aa62e651c1d94a7d789140';
  const input=readPinnedInputManifest('/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/1019_RESULTS_PRODUCT_PINNED_INPUT_MANIFEST.json',inputManifestSha256);
  return {packetRoot:'/repo/backend/data/research/equity-leader-grid-backtest/accepted/RESULTS-PRODUCT-20261115/CODEX_FIX',
    expectedManifestSha256:'fb832a3b57b3f766670e8f4324b707b13d22b3b657d5298ad8cbbaaf7b02d3ca',
    trust:{contractSha256,schemaSha256,inputManifestSha256,sources:input.sources}};
}
export async function main(args:string[]):Promise<void> {
  if(args.length!==8 || args[0]!=='--selection-root' || args[2]!=='--socket' || args[4]!=='--build-root' || args[6]!=='--build-pin' || !/^[a-f0-9]{64}$/.test(args[7]!)) throw Error('INVALID_ARGUMENTS');
  const server=await startResultsServer({...legacyOptions(),selectionDiagnosticRoot:args[1]!,socketPath:args[3]!,buildRoot:args[5]!,expectedBuildManifestSha256:args[7]!});
  console.log(JSON.stringify({status:'SELECTION_PREVIEW_READY',socketPath:server.socketPath,buildSha256:server.buildSha256,oldPacketSha256:server.snapshot.manifestSha256,productionAccess:false}));
  await new Promise<void>(done=>{let closing=false;const close=():void=>{if(closing)return;closing=true;void server.close().then(done,done)};process.once('SIGTERM',close);process.once('SIGINT',close)});
}
if(process.argv[1]?.includes('/selection-presentation/run.')) void main(process.argv.slice(2)).catch(()=>{console.error('SELECTION_PREVIEW_FAILED');process.exitCode=1});
