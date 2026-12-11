// Inactive production frontend launcher; never invoked by research acceptance.
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import config from './production-vite.config.mjs'
const {preview}=await import(pathToFileURL(path.join(config.root,'node_modules/vite/dist/node/index.js')).href)
await preview({...config,configFile:false})
