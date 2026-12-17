import {launchPreview} from './runtime.mjs'

const server=await launchPreview()
try{await server.inspect(process.argv[2])}
finally{await server.stop()}
