import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {pathToFileURL} from 'node:url'

export function acceptedAppAdapter(frontend) {
  const original=fs.readFileSync(path.join(frontend,'src/qqq-six-chart/main.tsx'),'utf8')
  const acceptedSourceSha256='476a1f4442c5bd981e789a1173b6b4170af5d8be0dbfc0705803df4f9f0946cc'
  // Native engineering copy only: remove unused bindings, not research behavior.
  const nativeCompatibilitySha256='22c5a77a3746029d203586e36db37cd93fe7608e7af51551b941354dfd7e92b3'
  const actualSourceSha256=crypto.createHash('sha256').update(original).digest('hex')
  if(actualSourceSha256!==acceptedSourceSha256&&actualSourceSha256!==nativeCompatibilitySha256)throw Error('ACCEPTED_APP_SOURCE_DRIFT')
  const sourceIdentity={acceptedSourceSha256,actualSourceSha256,
    nativeCompatibility:actualSourceSha256===nativeCompatibilitySha256,
    compatibilityWriterRelease:'msg_1829f20e9e0c'}
  let adapted=original
  for(const [from,to] of [["import {createRoot} from 'react-dom/client'\n",''],["import '../qqq-research/style.css'\n",''],["import './style.css'\n",''],["createRoot(document.getElementById('root')!).render(<App/>);",'export default App;']]){if(adapted.split(from).length!==2)throw Error('ACCEPTED_ADAPTER_ANCHOR');adapted=adapted.replace(from,to)}
  const plugin={name:'accepted-qqq-app',resolveId(id){if(id==='virtual:qqq-accepted-app')return '\0qqq-accepted-app'},load(id){if(id==='\0qqq-accepted-app')return adapted},async transform(code,id){if(id==='\0qqq-accepted-app'){const m=await import(pathToFileURL(path.join(frontend,'node_modules/esbuild/lib/main.js')).href);return {code:(await m.transform(code,{loader:'tsx',jsx:'automatic'})).code,map:null}}}}
  return {original,adapted,plugin,sourceIdentity}
}
