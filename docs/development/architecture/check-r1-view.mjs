import {chromium} from 'playwright'
import {strict as assert} from 'node:assert'
const browser=await chromium.launch({executablePath:process.env.ARCHIFY_CHROME})
try{
  for(const width of [1440,390,1600,1920,2048]){
    const page=await browser.newPage({viewport:{width,height:900}})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(4000)
    await page.goto(new URL('./fams-development-overview-v2.html',import.meta.url).href)
    const count=await page.locator('#sheet [data-node-id]').count()
    assert.equal(count,8)
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    if(process.env.R1_SHOTS)await page.screenshot({path:process.env.R1_SHOTS+'/review'+width+'.png'})
    if(width<=1440){
      await page.selectOption('#phase','R4')
      await page.click('[data-layer="6"]')
      await page.locator('#sheet [data-node-id="flow"]').press('Enter')
      assert.notEqual(await page.evaluate(()=>document.activeElement.tagName),'BODY')
      await page.locator('#sheet [data-node-id="position"]').press('Enter')
      await page.click('#ports [data-edge="position-engine"]')
      await page.click('#info [data-jump="engine"]')
      await page.click('#back')
      assert.match(await page.innerText('#info'),/position-engine/)
      assert.equal(await page.inputValue('#phase'),'R4')
      assert.equal(await page.inputValue('#flow'),'0')
      if(process.env.R1_SHOTS)await page.screenshot({path:process.env.R1_SHOTS+'/internal'+width+'.png'})
      console.log(await page.evaluate(()=>{
        const D=window.FAMS_OVERVIEW,M=D.model
        const q=k=>document.querySelector(k)
        function click(k){q(k).click()}
        const choose=(k,v)=>{q(k).value=v;q(k).dispatchEvent(new Event('change'))}
        const check=(v,msg)=>{if(!v)throw Error(msg)}
        choose('#phase','');choose('#flow','');click('[data-layer="1"]');click('[data-home]')
        let n=0,p=0
        for(const d of M.domains){
          q('[data-node-id="'+d.id+'"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))
          for(const c of M.components.filter(c=>c.domain===d.id)){
            click('[data-node-id="'+c.id+'"]');click('#info [data-enter]')
            check(q('#bread').textContent.includes(c.label),c.id);n++
            for(const [i,label] of c.parts.entries()){
              click('[data-part="'+i+'"]')
              check(q('#info').textContent.includes(label),label);p++
            }
            for(const e of M.contracts.filter(e=>e.from===c.id||e.to===c.id)){
              click('#ports [data-edge="'+e.id+'"]')
              check(q('#info').textContent.includes(e.id),e.id)
            }
            click('#back')
          }
          click('#back')
        }
        for(const l of q('#layers').children){l.click();check(l.getAttribute('aria-pressed')==='true','layer')}
        choose('#flow','');choose('#phase','');click('[data-layer="1"]')
        for(const [id] of D.steps){choose('#phase',id);check(q('#sheet [data-node-id]:not(.muted)'),id)}
        choose('#phase','')
        for(const a of D.agents){choose('#seat',a.id);check(q('#sheet [data-node-id]:not(.muted)'),a.id)}
        choose('#seat','')
        for(const [i,j] of M.journeys.entries()){
          choose('#flow',i)
          for(const k of j.nodes){
            click('#trail [data-jump="'+k+'"]');check(q('[data-part]'),k);click('#back')
          }
        }
        choose('#flow','')
        for(let i=0;i<6;i++){choose('#kind',i);check([...document.querySelectorAll('#ports .route')].every(x=>x.classList.contains('k'+i)),'kind')}
        choose('#kind','');choose('#phase','R4')
        click('#roadmapVersion button:last-child')
        check(q('#phase').value==='R4'&&q('#roadmapRows tr').hidden,'scope')
        click('#fold');click('#fold')
        return {n,p,contracts:M.contracts.length}
      }))
      await page.click('#full')
      await page.waitForFunction(()=>!!document.fullscreenElement)
      await page.click('#full')
      await page.waitForFunction(()=>!document.fullscreenElement)
      await page.click('#plus');await page.click('#plus')
      const box=await page.locator('#mapScroll').boundingBox()
      await page.mouse.move(box.x+200,box.y+25)
      await page.mouse.down()
      await page.mouse.move(box.x+55,box.y+25,{steps:6})
      await page.mouse.up()
      assert(await page.locator('#mapScroll').evaluate(el=>el.scrollLeft>0))
      await page.click('#fit')
      await page.waitForFunction(()=>document.querySelector('#mapScroll').scrollLeft===0)
    }
    assert.deepEqual(errors,[])
    console.log(width,'ok')
    await page.close()
  }
}finally{await browser.close()}
