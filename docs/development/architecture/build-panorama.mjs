import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { connections, entities, journeys, layers, sources, tracks } from './panorama-spec.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const archify = process.env.ARCHIFY_CLI ?? join(homedir(), '.agents/skills/archify/bin/archify.mjs')
const ids = new Set(entities.map(({id}) => id))
const edgeIds = new Set(connections.map(({id}) => id))
if (ids.size !== entities.length || edgeIds.size !== connections.length ||
    connections.some(({from,to}) => !ids.has(from) || !ids.has(to)) ||
    layers.some(({nodes}) => nodes.some(id => !ids.has(id))) ||
    tracks.some(({paths}) => paths.some(({steps,source}) => !steps.length ||
      steps.some(([id]) => !edgeIds.has(id)) || (source && !existsSync(join(here,'../../..',source)))))) {
  throw Error('Broken topology or scenario reference')
}
for (const {id} of entities) {
  if (!sources[id]?.length || sources[id].some(path => !existsSync(join(here,'../../..',path)))) {
    throw Error('Missing entity source: ' + id)
  }
}
const edges = new Map(connections.map(edge => [edge.id, edge]))
const offset = ([x,y]) => [x,y+170]
const spec = {
  schema_version: 1, diagram_type:'architecture',
  meta: {
    title:'FAMS｜用户操作与数据全景',
    subtitle:'同一拓扑：账户事实、研究与候选、FIVD-R、计划、历史与实际回填',
    locale:'zh-CN', quality_profile:'showcase', viewBox:[1330,1075],
    views: journeys.map(({id,label,steps}) => ({
      id, label, focus: [...new Set(steps.flatMap(([edge]) => [edges.get(edge).from,edges.get(edge).to]))]
    }))
  },
  components: entities.map(({plane,detail,pos,...shape}) => ({...shape,pos:offset(pos)})),
  connections: connections.map(({kind,label,labelAt,via,...shape}) => ({
    ...shape,label:kind ? kind+'：'+label : label,
    ...(labelAt ? {labelAt:offset(labelAt)} : {}), ...(via ? {via:via.map(offset)} : {})
  }))
}
const temp = mkdtempSync(join(tmpdir(), 'fams-archify-panorama-'))
try {
  const source = join(temp, 'source.json')
  const artifact = join(temp, 'view.html')
  writeFileSync(source, JSON.stringify(spec, null, 2) + '\n')
  const result = spawnSync(process.execPath, [archify, 'deliver', 'architecture', source, artifact, '--quality', 'showcase', '--json'], {encoding:'utf8'})
  if (result.status !== 0) throw Error(result.stdout || result.stderr)
  const receipt = JSON.parse(result.stdout)
  if (!receipt.ok || receipt.validation.checksPassed !== 9 || receipt.validation.warnings) throw Error('Incomplete Archify checks')
  const view = readFileSync(artifact, 'utf8')
  for (const id of ids) if (!view.includes('data-node-id="' + id + '"')) throw Error('Missing node in artifact: ' + id)
  for (const {from,to} of connections) {
    if (!view.includes('data-edge-from="' + from + '" data-edge-to="' + to + '"')) throw Error('Missing edge in artifact: ' + from + ' -> ' + to)
  }
  const payload = JSON.stringify({entities, connections, tracks, layers, sources, view}).replaceAll('<', '\\u003c')
  const template = readFileSync(join(here,'panorama-shell.html.in'), 'utf8')
  const output = template.replace('/*__PANORAMA_DATA__*/', () => payload)
  const target = join(here,'fams-architecture-panorama.html')
  if (process.argv.includes('--check')) {
    if (readFileSync(target,'utf8') !== output) throw Error('Panorama artifact stale')
  } else writeFileSync(target, output, 'utf8')
  console.log(JSON.stringify({entities:ids.size,edges:edgeIds.size,journeys:journeys.length,layers:layers.length,validation:receipt.validation,bytes:Buffer.byteLength(output)},null,2))
} finally {
  rmSync(temp,{recursive:true,force:true})
}
