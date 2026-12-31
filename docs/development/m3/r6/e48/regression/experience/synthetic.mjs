import { sandbox, replayAt, sampleTape } from './market.mjs'

sandbox()
replayAt(process.env.SAMPLE_OFFSET)
const tape = sampleTape(process.env.SAMPLE_THROUGH, new Set(JSON.parse(process.env.SAMPLE_CLOSED)))
process.on('exit', () => console.log('SYNTHETIC_QUOTE ' + JSON.stringify(tape.calls)))
