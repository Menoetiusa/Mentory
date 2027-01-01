import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createApp} from '../server/app.mjs';
import {teachingTools} from '../server/teaching-tools.mjs';
import {SnapshotService} from '../server/snapshots.mjs';

const root=path.resolve('.');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(root,'.tools/browsers');
const {chromium}=createRequire(import.meta.url)('../.tools/node_modules/playwright');
const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'mentory-portfolio-'));
const app=await createApp({mock:true,port:0,dataDir});
let browser,preview;
const state=frame=>frame.locator('#plot svg').first().evaluate(()=>Mentory.getState());
async function verify(frame){
  const s=await state(frame);
  const {weight,rho,vol}=s,w=weight/100;
  const variance=x=>(12*x)**2+(vol*(1-x))**2+24*x*(1-x)*rho*vol;
  assert.ok(Math.abs(s.risk**2-variance(w))<1e-8);
  assert.ok(Math.abs(s.expected-(8*w+15*(1-w)))<1e-8);
  assert.ok(s.minimum>=0 && s.minimum<=1);
  for(let i=0;i<=1000;i++)assert.ok(variance(s.minimum)<=variance(i/1000)+1e-8);
  const plot=await frame.locator('#plot').evaluate(()=>{
    const board=Object.values(JXG.boards)[0],point=board.select('当前组合');
    return {x:point.X(),y:point.Y(),min:board.select('最小方差').X(),path:board.select('有效前沿').rendNode.getAttribute('d')};
  });
  assert.ok(plot.path?.length>10);
  assert.ok(Math.abs(plot.x-s.risk)<1e-8 && Math.abs(plot.y-s.expected)<1e-8);
  assert.ok(Math.abs(plot.min**2-variance(s.minimum))<1e-8);
  for(const [id,value] of [['expected',s.expected],['risk',s.risk],['minimum',s.minimum*100]]){
    assert.equal(await frame.locator('#'+id).textContent(),value.toFixed(2)+'%');
  }
  return s;
}
try{
  const base=await app.listen();
  browser=await chromium.launch();
  const page=await browser.newPage({viewport:{width:1440,height:1000},serviceWorkers:'block'});
  const errors=[],external=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.protocol.startsWith('http') && url.origin!==new URL(base).origin){
      external.push(url.href);return route.abort();
    }
    return route.continue();
  });
  const {teacher,course}=await app.store.createCourse({name:'金融工程'});
  const html=await fs.readFile(new URL('./fixtures/portfolio-frontier.html',import.meta.url),'utf8');
  preview=new SnapshotService({root,dataDir,baseUrl:base});
  const tools=teachingTools({store:app.store,teacher,course,run:{id:'portfolio'},emit:app.emit,
    verifyWidget:(widget,signal)=>preview.verifyWidget(widget,signal)});
  const result=await tools.find(t=>t.name==='board_widget').execute({kind:'html',html,
    title:'双资产投资组合',blockId:'portfolio',pageId:app.store.getBoard(teacher.id).pages[0].id});
  assert.equal(result.preview.rendered,true);
  page.setDefaultTimeout(10000);
  await page.goto(base+'/#chat/'+encodeURIComponent(teacher.id));
  const frame=page.frameLocator('#board-host [data-block-id="portfolio"] iframe');
  await frame.locator('.katex').first().waitFor({timeout:10000});
  await page.getByRole('button',{name:'操作教具',exact:true}).click();
  const initial=await verify(frame);
  assert.deepEqual([initial.weight,initial.rho,initial.vol],[50,0.3,25]);
  await frame.locator('body').screenshot({path:'test-results/portfolio-frontier.png'});
  const weight=frame.locator('#weight'),rho=frame.locator('#rho'),vol=frame.locator('#vol');
  await weight.scrollIntoViewIfNeeded();
  const box=await weight.boundingBox(),y=box.y+box.height/2;
  await page.mouse.move(box.x+box.width/2,y);
  await page.mouse.down();
  await page.mouse.move(box.x+box.width*0.7,y,{steps:10});
  await page.mouse.up();
  assert.ok((await verify(frame)).weight>50);
  await rho.evaluate(el=>{el.value=0;el.dispatchEvent(new Event('input',{bubbles:true}));});
  assert.equal((await verify(frame)).rho,0);
  await weight.press('Home');assert.equal((await verify(frame)).risk,25);
  await weight.press('End');assert.equal((await verify(frame)).risk,12);
  await vol.press('End');assert.equal((await verify(frame)).vol,40);
  await rho.press('End');assert.equal((await verify(frame)).minimum,1);
  await rho.press('Home');
  const inverse=await verify(frame);
  assert.equal(inverse.rho,-1);
  assert.ok(Math.abs(inverse.minimum-40/52)<1e-10);
  await vol.evaluate(el=>{el.value=36;el.dispatchEvent(new Event('input',{bubbles:true}));});
  await weight.evaluate(el=>{el.value=75;el.dispatchEvent(new Event('input',{bubbles:true}));});
  assert.equal((await verify(frame)).risk,0);
  // No animation-frame or debounce waits between controls, even at the singular covariance limits.
  const burst=await frame.locator('#plot').evaluate(plot=>{
    const board=Object.values(JXG.boards)[0],point=board.select('当前组合');
    const cases=[[0,-1,15],[100,1,40],[50,0,25],[75,-1,36],[1,.99,15],[99,-.99,40]];
    let events=0;
    for(let i=0;i<60;i++){
      const values=cases[i%cases.length];
      for(const [index,id] of ['weight','rho','vol'].entries()){
        const input=document.getElementById(id);
        input.value=values[index];
        input.dispatchEvent(new Event('input',{bubbles:true}));
        events++;
        const s=Mentory.getState();
        const path=board.select('有效前沿').rendNode.getAttribute('d');
        if(s[id]!==values[index] || ![s.risk,s.expected,s.minimum,point.X(),point.Y()].every(Number.isFinite)
          || !path || /NaN|Infinity/.test(plot.innerHTML) || Math.abs(point.X()-s.risk)>1e-8
          || document.getElementById('risk').value!==s.risk.toFixed(2)+'%')throw Error('调参异常 '+events+' '+id);
      }
    }
    return {events,state:Mentory.getState()};
  });
  assert.equal(burst.events,180);
  const capture=await page.evaluate(async()=> (await window.MindAlongBoard.captureSubmission()).board.pages[0].blocks[0].widget.state);
  assert.equal(capture.observation.status,'captured');
  assert.deepEqual(capture.app,burst.state);
  assert.deepEqual(capture.observation.controls,{weight:'99',rho:'-0.99',vol:'40'});
  assert.deepEqual(await verify(frame),burst.state);
  await rho.press('Home');
  await vol.press('End');
  await weight.evaluate(el=>{
    for(let i=0;i<=70;i++){el.value=i;el.dispatchEvent(new Event('input',{bubbles:true}));}
  });
  const immediate=await page.evaluate(async()=> (await window.MindAlongBoard.captureSubmission()).board.pages[0].blocks[0].widget.state);
  const last=await verify(frame);
  assert.equal(last.weight,70);
  assert.deepEqual(immediate.app,last);
  assert.equal(immediate.observation.status,'captured');
  assert.equal(immediate.observation.readouts.risk,last.risk.toFixed(2)+'%');
  await page.waitForFunction(()=>document.querySelector('#board-saved').textContent==='已保存');
  await page.reload();
  assert.deepEqual(await state(frame),last);
  await page.getByRole('button',{name:'操作教具',exact:true}).click();
  await frame.getByRole('button',{name:'恢复初始参数'}).click();
  const reset=await page.evaluate(async()=> (await window.MindAlongBoard.captureSubmission()).board.pages[0].blocks[0].widget.state);
  assert.deepEqual(reset.app,initial);
  assert.deepEqual(reset.observation.controls,{weight:'50',rho:'0.3',vol:'25'});
  assert.equal(reset.observation.status,'captured');
  assert.equal(reset.observation.readouts.risk,initial.risk.toFixed(2)+'%');
  assert.deepEqual(await verify(frame),initial);
  await page.waitForFunction(()=>document.querySelector('#board-saved').textContent==='已保存');
  assert.deepEqual(app.store.getBoard(teacher.id).pages[0].blocks[0].widget.state.app,initial);
  await page.reload();
  assert.deepEqual(await state(frame),initial);
  await page.getByRole('button',{name:'操作教具',exact:true}).click();
  await rho.press('ArrowRight');
  const final=await verify(frame);
  await page.getByLabel('给老师发消息').fill('为什么最小方差组合移动了？');
  const sent=page.waitForResponse(r=>r.request().method()==='POST'&&r.url()===base+'/api/messages');
  await page.getByRole('button',{name:'发送消息',exact:true}).click();
  const {runId}=await (await sent).json();
  await page.getByRole('button',{name:'查看当时板书',exact:true}).click();
  const frozen=app.store.getMessages(teacher.id).find(m=>m.role==='user'&&m.runId===runId).submission;
  assert.deepEqual(frozen.board.pages[0].blocks[0].widget.state.app,final);
  assert.deepEqual(await state(page.frameLocator('.board-history iframe')),final);
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:390,height:844});
  await page.locator('[data-reader-close]').click();
  await page.locator('#zoom-label').click();
  await frame.locator('#plot').waitFor();
  for(const el of [page.locator('html'),frame.locator('html')]){
    assert.ok(await el.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(external,[]);
  console.log('双资产试画、边界、连续调参、冻结回读、刷新、历史和窄屏通过，外部请求 0',final);
}finally{
  await browser?.close();await preview?.close();await app.close();
  await fs.rm(dataDir,{recursive:true,force:true});
}
