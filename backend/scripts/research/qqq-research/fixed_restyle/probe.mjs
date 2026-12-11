import fs from 'node:fs';import assert from 'node:assert/strict';
import postcss from '/work/frontend/node_modules/postcss/lib/postcss.mjs';
import tw from '/work/frontend/node_modules/tailwindcss/lib/index.js';
assert.equal(process.cwd(),'/repo/backend');
const cfg=(await import('/work/frontend/postcss.config.js')).default;
const negative=await postcss([tw({})]).process('@tailwind utilities;',{from:'/work/negative.css'});
const positive=await postcss([tw(cfg.plugins.tailwindcss)]).process('@tailwind utilities;',{from:'/work/positive.css'});
const selectors=['.hidden {','.flex {','.h-14 {','.min-h-screen {','.md\\:flex {','.md\\:hidden {'];
for(const s of selectors){assert(!negative.css.includes(s),'NEGATIVE_'+s);assert(positive.css.includes(s),'POSITIVE_'+s)}
const result={state:'PASSED',cwd:process.cwd(),explicitConfig:cfg.plugins.tailwindcss.config,selectors,negativeAbsent:true,positivePresent:true};fs.writeFileSync('/work/style-probe.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
