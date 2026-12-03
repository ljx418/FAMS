import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const script=fileURLToPath(import.meta.url)
const root=path.dirname(path.dirname(script))
const node='/usr/bin/node',entry='dist/index.js'
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex')
const exactKeys=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&JSON.stringify(Object.keys(value).sort())===JSON.stringify([...keys].sort())
function physical(filename,directory=false){
  if(!path.isAbsolute(filename)||path.normalize(filename)!==filename||fs.realpathSync(filename)!==filename)throw Error('LAUNCH_PATH_INVALID')
  for(let item=filename;;item=path.dirname(item)){
    if(fs.lstatSync(item).isSymbolicLink())throw Error('LAUNCH_LINK_REFUSED')
    if(item==='/')break
  }
  const stat=fs.lstatSync(filename)
  if(directory?!stat.isDirectory():!stat.isFile()||stat.nlink!==1)throw Error('LAUNCH_FILE_TYPE_REFUSED')
  return stat
}
function pinned(pin){
  if(!exactKeys(pin,['path','bytes','sha256'])||!Number.isSafeInteger(pin.bytes)||pin.bytes<1||pin.bytes>65536
    ||typeof pin.sha256!=='string'||!/^[a-f0-9]{64}$/.test(pin.sha256))throw Error('LAUNCH_PIN_INVALID')
  const before=physical(pin.path),bytes=fs.readFileSync(pin.path)
  if(before.size!==pin.bytes||bytes.length!==pin.bytes||digest(bytes)!==pin.sha256)throw Error('LAUNCH_PIN_DRIFT')
  return JSON.parse(bytes.toString('utf8'))
}
function readProfile(filename,expectedHash){
  physical(filename)
  const bytes=fs.readFileSync(filename)
  if(bytes.length>65536||(expectedHash&&digest(bytes)!==expectedHash))throw Error('LAUNCH_PROFILE_DRIFT')
  const profile=JSON.parse(bytes.toString('utf8'))
  if(!exactKeys(profile,['schemaVersion','sourceRoot','startup','environment'])||profile.schemaVersion!=='fams.sb-backend-launch.v1'
    ||typeof profile.sourceRoot!=='string'||!/^\/home\/administrator\/\.local\/share\/fams-platform\/sb-[a-zA-Z0-9-]+$/.test(profile.sourceRoot))
    throw Error('LAUNCH_PROFILE_INVALID')
  const stat=physical(profile.sourceRoot,true)
  if((stat.mode&0o777)!==0o700)throw Error('LAUNCH_SOURCE_MODE_INVALID')
  for(const pin of [profile.startup,profile.environment])if(!pin||typeof pin.path!=='string'
    ||!pin.path.startsWith(profile.sourceRoot+'/'))throw Error('LAUNCH_PIN_OUTSIDE_SOURCE')
  const startup=pinned(profile.startup),environment=pinned(profile.environment)
  const allowed=new Set(['FAMS_PLATFORM_MODE','FAMS_PLATFORM_CONFIG_PATH','FAMS_PLATFORM_CONFIG_BYTES','FAMS_PLATFORM_CONFIG_SHA256'])
  if(!environment||typeof environment!=='object'||Array.isArray(environment)
    ||Object.entries(environment).some(([key,value])=>typeof value!=='string'||(!allowed.has(key)&&!/^FAMS_PLATFORM_GRANT_[A-Z0-9_]+$/.test(key))))
    throw Error('LAUNCH_ENVIRONMENT_REFUSED')
  if(!['observe','attached'].includes(environment.FAMS_PLATFORM_MODE)||startup.mode!==environment.FAMS_PLATFORM_MODE
    ||environment.FAMS_PLATFORM_CONFIG_PATH!==profile.startup.path||environment.FAMS_PLATFORM_CONFIG_BYTES!==String(profile.startup.bytes)
    ||environment.FAMS_PLATFORM_CONFIG_SHA256!==profile.startup.sha256)throw Error('LAUNCH_CONFIGURATION_MISMATCH')
  return {profile,environment,profileHash:digest(bytes)}
}
function exec(executable,args,env=process.env){
  if(typeof process.execve!=='function')throw Error('NODE_EXECVE_REQUIRED')
  process.execve(executable,[executable,...args],env)
  throw Error('EXECVE_RETURNED')
}
function mount(args){
  const result=spawnSync('/usr/bin/mount',args,{encoding:'utf8',timeout:5000,maxBuffer:65536})
  if(result.status!==0)throw Error('LAUNCH_READONLY_MOUNT_REFUSED')
}
const args=process.argv.slice(2)
try{
  if(args[0]==='--inside'){
    if(args.length!==7||!['launch','verify'].includes(args[6])||Number(args[4])!==process.pid)throw Error('LAUNCH_INSIDE_INVOCATION_REFUSED')
    const {profile,environment,profileHash}=readProfile(args[1],args[2])
    if(args[3]!==entry||fs.readlinkSync('/proc/self/ns/net')!==args[5])throw Error('LAUNCH_IDENTITY_CHANGED')
    mount(['--make-rprivate','/'])
    mount(['--bind',profile.sourceRoot,profile.sourceRoot])
    mount(['-o','remount,bind,ro',profile.sourceRoot])
    readProfile(args[1],profileHash)
    // Open an existing non-financial probe without writing; only EROFS proves the mount.
    try{const fd=fs.openSync(path.join(profile.sourceRoot,'mount-probe'),'r+');fs.closeSync(fd);throw Error('LAUNCH_SOURCE_STILL_WRITABLE')}
    catch(error){if(error.code!=='EROFS')throw error}
    if(args[6]==='verify'){
      process.stdout.write(JSON.stringify({schemaVersion:'fams.sb-launch-probe.v1',profileSha256:profileHash,
        startupSha256:profile.startup.sha256,readonlyMountVerified:true,samePidVerified:true,sameNetworkNamespaceVerified:true,
        applicationStarted:false,databaseOpened:false})+'\n')
    }else{
      if(process.cwd()!==path.join(root,'backend'))throw Error('LAUNCH_BACKEND_CWD_REQUIRED')
      exec(node,[entry],{...process.env,...environment})
    }
  }else{
    const verify=args[0]==='--verify-profile'
    if(verify?args.length!==2:args.length!==1||args[0]!==entry)throw Error('LAUNCH_INVOCATION_REFUSED')
    const filename=verify?args[1]:path.join(root,'.runtime/fams-sb-platform-launch.json')
    if(!verify&&!fs.existsSync(filename))exec(node,[entry])
    const {profileHash}=readProfile(filename)
    exec('/usr/bin/unshare',['--user','--map-root-user','--mount',node,script,'--inside',filename,profileHash,entry,
      String(process.pid),fs.readlinkSync('/proc/self/ns/net'),verify?'verify':'launch'])
  }
}catch(error){
  process.stderr.write(`FAMS_PLATFORM_LAUNCH_REFUSED ${/^[A-Z0-9_]+$/.test(error.message)?error.message:'INVALID_PROFILE_OR_RUNTIME'}\n`)
  process.exitCode=1
}
