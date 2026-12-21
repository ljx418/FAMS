// Resolve the files actually supplied to K11, without executing application code.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { isBuiltin } from 'node:module'
import path from 'node:path/posix'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { BASE_SCRIPTS, LAYERS, LIFECYCLE } from '../../retirement/transaction/bundle/tools/d47f-contract.mjs'
import { layerDigest } from '../../retirement/transaction/bundle/tools/d47f-layer.mjs'
import { read, sha } from '../integration/plan.mjs'
import { prestage } from './prestage.mjs'
import { q8 } from './q8.mjs'

const audit = JSON.parse(read(fileURLToPath(new URL('../v4-dependency-review.json', import.meta.url)),
  '8a42e833b11eb63a5d9d9e87b64c887712e84824d08df1d76b72583e29c6b638'))
const roots = ['backend/dist/index.js', 'backend/dist/normalServer.js',
  'backend/dist/platform/account-context/normalRegistration.js',
  'backend/dist/services/investment-workflow/platformWorkflowComposition.js', LIFECYCLE.path]
const detail = 'backend/dist/db/detailReads.js'
const research = audit.researchDevelopment.missingReference

const importUrl = node => node?.type === 'MemberExpression' && !node.computed
  && node.object.type === 'MetaProperty' && node.object.meta.name === 'import'
  && node.object.property.name === 'meta' && node.property.name === 'url'
const urlArgument = node => node?.type === 'NewExpression' && node.callee.name === 'URL'
    && importUrl(node.arguments[1])
  ? node.arguments[0] : undefined

function references(parse, source, file) {
  const ast = parse(source,{ecmaVersion:'latest',sourceType:'module'})
  const nodes = [[ast,null]]
  const dir = path.dirname(file)
  // Only expand the package's literal config paths. Never follow a data or DB path.
  const bases = new Map([['dirname(fileURLToPath(import.meta.url))',dir]])
  function resolveLiteral(call) {
    if (call?.type !== 'CallExpression' || call.callee.name !== 'resolve' || call.arguments.length !== 2) return
    const [base,tail] = call.arguments
    const from = bases.get(source.slice(base.start,base.end))
    if (from && typeof tail.value === 'string') return path.join(from,tail.value)
  }
  for (const statement of ast.body) if (statement.kind === 'const') {
    for (const {id,init} of statement.declarations) {
      if (!['BACKEND_ROOT','CONFIG_ROOT'].includes(id.name)) continue
      const target = resolveLiteral(init)
      if (target) bases.set(id.name,target)
    }
  }
  const targets = []
  while (nodes.length) {
    let [node,scope] = nodes.pop()
    if (node.type === 'BlockStatement' || node.type === 'Program') {
      // Only a direct, same-block const URL is a candidate for import(x.href).
      scope = new Map()
      for (const statement of node.body) if (statement.kind === 'const') {
        for (const {id,init} of statement.declarations) {
          const arg = urlArgument(init)
          if (id.type === 'Identifier' && arg?.value) scope.set(id.name,arg.value)
        }
      }
    }
    let arg
    switch (node.type) {
      case 'ImportDeclaration': case 'ImportExpression':
      case 'ExportNamedDeclaration': case 'ExportAllDeclaration':
        arg = node.source
        break
      case 'CallExpression':
        if (node.callee.name === 'require') arg = node.arguments[0]
        // databaseUrl loads its boundary with createRequire(import.meta.url)(specifier).
        if (node.callee.type === 'CallExpression' && node.callee.callee.name === 'createRequire'
            && importUrl(node.callee.arguments[0])) {
          const ref = node.arguments[0]
          // The nested URL is already visited separately in sqliteWriterShutdown.
          if (!(ref?.callee?.name === 'fileURLToPath' && urlArgument(ref.arguments[0]))) arg = ref
        }
        if (node.callee.name === 'resolve') {
          const config = resolveLiteral(node)
          if (config?.startsWith('backend/config/') && config.endsWith('.json'))
            targets.push({kind:'config',value:config})
        }
        break
      case 'NewExpression':
        arg = urlArgument(node)
        break
    }
    if (arg) {
      const href = node.type === 'ImportExpression' && arg.property?.name === 'href'
      const bound = href && (urlArgument(arg.object)?.value ?? scope.get(arg.object.name))
      targets.push({kind:node.type,value:arg.value ?? bound,expression:source.slice(arg.start,arg.end)})
    }
    for (const v of Object.values(node)) if (v && typeof v === 'object') nodes.push([v,scope])
  }
  return targets
}

export function reach(graph, root) {
  const reached = new Set([root])
  for (const name of reached) {
    const edges = graph.get(name)
    assert(edges, 'missing module: '+name)
    for (const file of edges) reached.add(file)
  }
  return reached
}

function checkExternal(root, names) {
  const baseline = new Map(audit.static.externalSpecifiers.map(([id,hash,mode])=>[id,{hash,mode}]))
  const entries = {}
  for (const id of [...names].sort()) {
    assert(baseline.has(id), 'unreviewed external import: '+id)
    const {hash,mode} = baseline.get(id)
    let parent = root+'/build.ready/index.js'
    if (mode === 'sealed-vendor-self-export') {
      // Verify the actual package entry, not the old archive's external symlink.
      const dir = {'@earendil-works/pi-ai':'ai', '@earendil-works/pi-agent-core':'agent'}[id]
      assert(dir)
      parent = root+'/interview_service/vendor/earendil_pi_source/packages/'+dir+'/package.json'
      const pin = audit.static.vendor.find(v=>v.link === id)
      assert.equal(JSON.parse(read(parent,pin.digest)).name,id)
    } else assert.equal(mode,'module-resolve')
    const file = fileURLToPath(import.meta.resolve(id,pathToFileURL(parent).href))
    assert(file.startsWith(root+'/'), 'outside pinned dependencies: '+id)
    read(file,hash)
    entries[id] = {path:file.slice(root.length+1),hash}
  }
  return entries
}

function inputs(root,role,manifest) {
  const tree = new Map(Object.entries(manifest))
  for (const [name,sha256,bytes] of BASE_SCRIPTS) {
    const key = 'scripts/'+name
    assert(!tree.has(key))
    tree.set(key,{source:'d47/final/'+LIFECYCLE.scriptsBase[role]+'/'+name,sha256,bytes})
  }
  {
    // D47f installs one shared config layer, outside the switchable dist directories.
    const dir = root+'/C/backend/config'
    assert.equal(fs.realpathSync(dir),dir)
    const {digest,links} = layerDigest(dir)
    assert.equal(digest,LAYERS.configLayer)
    assert.equal(links,0)
    for (const name of fs.readdirSync(dir+'/asset-strategies').sort()) {
      const key = 'backend/config/asset-strategies/'+name
      const bytes = read(root+'/C/'+key)
      tree.set(key,{source:'d47/final/C/'+key,sha256:sha(bytes),bytes:bytes.length})
    }
  }
  return tree
}

function inspect(work,role,tree,parse,withFiles) {
  const graph = new Map(), external = new Set()
  const dynamic = [], testRefs = [], absent = [], disabled = []
  let parsed = 0
  for (const [file,pin] of tree) {
    if (!file.startsWith('backend/') && !file.startsWith('scripts/')) continue
    const bytes = read(work+'/'+pin.source,pin.sha256)
    assert.equal(bytes.length,pin.bytes)
    const edges = new Set()
    graph.set(file,edges)
    if (!/\.[cm]?js$/.test(file)) continue
    parsed++
    const source = bytes.toString()
    for (const ref of references(parse,source,file)) {
      let {value} = ref
      if (ref.kind === 'config') {
        if (value === 'backend/config/task-recovery-volatility-quarantine.json'
            && file === 'backend/dist/routes/taskRecoveryVolatilityReconcile.js'
            && source.includes('export const volatilityQuarantineTechnicalConfigSha256 = null;')) {
          disabled.push({file,config:value})
        } else edges.add(value)
        continue
      }
      if (!value) {
        if (file === 'backend/dist/mcp/r4Client.js' && ref.kind === 'NewExpression'
            && ref.expression === "source ? './portfolioStdio.ts' : './portfolioStdio.js'"
            && source.includes("const source = import.meta.url.endsWith('.ts');")) {
          value = './portfolioStdio.js'
        } else {
          dynamic.push({file,expression:ref.expression})
          continue
        }
      }
      if (isBuiltin(value)) continue
      if (!value.startsWith('.')) {
        external.add(value)
        continue
      }
      const to = path.join(path.dirname(file),value)
      if (ref.kind === 'NewExpression' && (to === './' || to === 'backend/')) continue
      if (!tree.has(to) && !edges.has(to)) {
        const missing = file.endsWith('.test.js') && to.endsWith('.ts') ? testRefs : absent
        missing.push({file,to})
      }
      // Even test-only missing targets must fail if an entry starts depending on them.
      edges.add(to)
    }
  }
  const reachable = {}
  for (const key of roots) {
    const paths = reach(graph,key)
    const files = Object.fromEntries([...paths].sort().map(name=>[name,tree.get(name).sha256]))
    reachable[key] = {count:paths.size,detail:paths.has(detail),digest:sha(JSON.stringify(files)),
      ...(withFiles ? {files} : {}),
      dynamic:dynamic.filter(item=>paths.has(item.file)).map(item=>item.file)}
  }
  assert.deepEqual(absent.map(ref=>ref.to),[research])
  const callers = [...graph.keys()].filter(key=>graph.get(key).has(detail)).sort()
  if (role === 'C') {
    assert.deepEqual(callers, ['backend/dist/services/operation/operationService.js',
      'backend/dist/services/review/dailyReviewService.js'])
    assert(reachable[roots[0]].detail && reachable[roots[1]].detail)
  } else assert(!tree.has(detail) && !callers.length)
  const edges = withFiles ? Object.fromEntries([...graph].map(([name,set])=>[name,[...set].sort()])) : undefined
  return {parsed,reachable,dynamic,absent,testRefs,disabled,callers,external:[...external].sort(),edges}
}

export async function dependencies(work,withFiles = false) {
  const root = work+'/d47/final'
  const {ledger,manifest} = await prestage(work)
  const parser = root+'/node_modules/acorn/dist/acorn.mjs'
  read(parser,'efb0124a960b34d53f9928c4926bfcfd300bb6a3d7ab64ee949b3a8bed1c7e5f')
  const {parse} = await import(pathToFileURL(parser))
  const rows = JSON.parse(read(work+'/e48/plan-a-integration/history-01/rows.json',q8.ledger))
  const before = new Set(rows.filter(row=>row.C).map(row=>row.path))
  const added = Object.keys(manifest.C).filter(key=>key.startsWith('backend/dist/') && !before.has(key))
  assert.deepEqual(added.sort(),['.d.ts','.d.ts.map','.js','.js.map'].map(ext=>detail.slice(0,-3)+ext))
  const reports = {}
  const names = new Set()
  for (const [role,files] of Object.entries(manifest)) {
    reports[role] = inspect(work,role,inputs(root,role,files),parse,withFiles)
    for (const name of reports[role].external) names.add(name)
  }
  return {scope:'K11 static references only; not an installed or runtime result',ledger,added,
    reports,external:checkExternal(root,names)}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , work, flag] = process.argv
  assert(process.argv.length === 3 || (process.argv.length === 4 && flag === '--files'))
  console.log(JSON.stringify(await dependencies(work, flag === '--files')))
}
