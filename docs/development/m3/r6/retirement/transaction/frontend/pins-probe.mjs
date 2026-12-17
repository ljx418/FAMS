// R6a · report-only 探针：只打印正式重编后的三段摘要与增量，不固定摘要、不改写任何断言。
import {build} from './rebuild.mjs'

const {pins,delta}=build()
console.log(JSON.stringify({delta,pins}))
