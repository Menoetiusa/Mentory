import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import MarkdownIt from 'markdown-it';
import {createApp} from '../server/app.mjs';
import {prepareClassroomArtifact} from '../server/classroom-artifact.mjs';
import {nativeFixture} from './fixtures/classroom-native.mjs';
import {seedVideo} from './fixtures/classroom-portable.mjs';

process.env.PLAYWRIGHT_BROWSERS_PATH=path.resolve('.tools/browsers');
const browsers=createRequire(import.meta.url)('../.tools/node_modules/playwright');
const proof=path.resolve(process.env.MENTORY_TEST_PROOF||'test-results');
await mkdir(proof,{recursive:true});
const output=await mkdtemp(path.join(proof,'review-browser-'));
const app=await createApp({port:0,previousPort:0,dataDir:path.join(output,'data'),mock:true,keyFile:''});
async function overview(page,base){
  await page.goto(base+'/#chat/advisor');
  await page.locator('#composer-model-button').waitFor();
  if(!await page.locator('.heat-scroll').isVisible())
    await page.locator('#advisor-overview-tab:visible, #mobile-jump:visible').click();
  await page.locator('.heat-scroll').waitFor();
  assert.equal(await page.locator('.heat-grid > *').count(),371);
}
try{
  const base=await app.listen(),{store}=app;
  // Click through the actual fresh-install screen before adding any fixture data.
  for(const engine of ['chromium','firefox']){
    const browser=await browsers[engine].launch();
    try{
      const page=await browser.newPage({viewport:{width:390,height:850},hasTouch:true});
      page.setDefaultTimeout(12000);
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      await page.route(/^https?:/,route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
      await overview(page,base);
      const [file]=await Promise.all([page.waitForEvent('download'),page.locator('[data-review-all]').click()]);
      const text=await readFile(await file.path(),'utf8');
      assert.match(text,/暂无课程或学习活动/);
      assert.match(text,/暂无已发布的互动课堂/);
      assert.match(text,/\*\*0 轮\*\*/);
      assert.deepEqual(errors,[]);
      console.log(engine,'零课程',Buffer.byteLength(text)+' bytes');
    }finally{await browser.close();}
  }
  const {course}=await store.createCourse({name:'实验方法'});
  const {course:other}=await store.createCourse({name:'写作训练'});
  const {id,teacherId}=course,room=randomUUID();
  const today=new Date().toLocaleDateString('sv-SE');
  await store.addLearningRecord(id,{id:'reading',title:'读数核对',summary:'已经校准仪器',unresolved:'尚未解释第二次读数',nextStep:'保持同一距离再测一次'});
  const formula=String.raw`“误差” \(\frac{x_1}{2}\)`;
  await store.addLearningRecord(id,{id:'partial',unresolved:[formula,'解释 <script>alert(1)</script>','观察表 | 第二列']});
  await store.addLearningRecord(id,{id:'undated',createdAt:'unknown',unresolved:'无日期的旧记录'});
  await store.updateCourseProgress({courseId:id,markdown:'复核两次观测条件'});
  await store.updatePlan({items:[{title:'检查读数',courseId:id,scheduledDate:today},{title:'改写结尾',courseId:other.id,dueDate:today}]});
  await store.mutate(state=>{
    state.messages[teacherId].push({id:'q',role:'user',text:'如何测量？',createdAt:new Date().toISOString()},
      {id:'reply',role:'assistant',runId:'r',text:'先校准。',status:'complete'});
    state.runs.r={id:'r',teacherId,status:'complete',userMessageId:'q',assistantMessageId:'reply'};
  });
  const scope={courseId:id,classroomId:room,strict:true};
  const fixture=await nativeFixture(scope,manifest=>{manifest.stage.name=manifest.title='测量条件对照';});
  try{await seedVideo(store,course,await prepareClassroomArtifact(fixture.artifactFile,scope),{id:room});}
  finally{await fixture.cleanup();}

  for(const engine of ['chromium','firefox']){
    const browser=await browsers[engine].launch();
    try{
      for(const width of [390,780,1440]){
        const page=await browser.newPage({viewport:{width,height:900},locale:'zh-CN',hasTouch:width<800});
        page.setDefaultTimeout(12000);
        const errors=[],requests=[];
        page.on('pageerror',err=>errors.push(err.message));
        await page.route(/^https?:/,route=>{
          const url=new URL(route.request().url());
          if(url.origin!==base){errors.push(url.origin);return route.abort();}
          if(url.pathname==='/api/reports/review')requests.push(route.request());
          return route.continue();
        });
        const download=async (name,scopeId)=>{
          const button=page.getByRole('button',{name,exact:true});
          await button.waitFor();
          await button.scrollIntoViewIfNeeded();
          const fits=await button.evaluate(b=>{
            const rect=b.getBoundingClientRect(),sibling=b.previousElementSibling.getBoundingClientRect();
            return rect.left>=sibling.right && rect.right<=innerWidth && rect.width>0 &&
              b.scrollWidth<=b.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth;
          });
          assert.ok(fits,engine+' '+width+' '+name+' 超出页面或遮挡相邻控件');
          await page.screenshot({path:path.join(output,engine+'-'+width+'-'+name+'.png')});
          const before=requests.length;
          const started=performance.now();
          const [file]=await Promise.all([page.waitForEvent('download'),button.click()]);
          const elapsed=Math.round(performance.now()-started);
          assert.equal(requests.length,before+1);
          const request=requests.at(-1);
          assert.equal(request.method(),'GET');
          assert.equal(request.headers()['x-mentory-workspace'],store.getWorkspace().id);
          assert.equal(new URL(request.url()).searchParams.get('courseId'),scopeId);
          assert.match(file.suggestedFilename(),/\.md$/);
          const text=await readFile(await file.path(),'utf8');
          console.log(engine,width,name,elapsed+'ms',Buffer.byteLength(text)+' bytes');
          return text;
        };
        await overview(page,base);
        const all=await download('导出复盘简报',null);
        assert.match(all,/写作训练/);
        assert.match(all,/改写结尾/);
        assert.match(all,/\*\*1 轮\*\*/);
        assert.equal(await page.locator('.heat-grid > *').count(),371);
        const custom=async (scopeId,days,format)=>{
          const button=page.getByRole('button',{name:'选择复盘周期与格式'});
          assert.ok(await button.evaluate(b=>b.getBoundingClientRect().right<=innerWidth && b.scrollWidth<=b.clientWidth+1));
          await button.click();
          const form=page.locator('#review-options');
          await form.locator('[name=days]').selectOption(days);
          await form.locator('[name=format]').selectOption(format);
          if(!scopeId)await page.screenshot({path:path.join(output,engine+'-'+width+'-options.png'),animations:'disabled'});
          const [file]=await Promise.all([page.waitForEvent('download'),form.getByText('下载简报').click()]);
          const request=requests.at(-1),params=new URL(request.url()).searchParams;
          assert.equal(request.headers()['x-mentory-workspace'],store.getWorkspace().id);
          assert.equal(params.get('days'),days);
          assert.equal(params.get('format'),format);
          assert.equal(params.get('courseId'),scopeId);
          assert.ok(file.suggestedFilename().endsWith('.'+format));
          const filename=path.join(output,engine+'-'+width+'-'+days+'.'+format);
          await file.saveAs(filename);
          const body=await readFile(filename,'utf8');
          assert.equal(body.includes('写作训练'),!scopeId);
          assert.equal(body.includes('改写结尾'),!scopeId);
          assert.ok(body.includes(days==='all'?'全部历史':'最近 '+days+' 天'));
          console.log(engine,width,days,format,scopeId?'单科':'全科',Buffer.byteLength(body)+' bytes');
          if(format==='md')return;
          const offline=await browser.newPage({viewport:{width,height:900},locale:'zh-CN'});
          offline.on('pageerror',err=>errors.push(err.message));
          offline.on('dialog',async dialog=>{errors.push(dialog.message());await dialog.dismiss();});
          await offline.route(/^https?:/,route=>{errors.push(route.request().url());return route.abort();});
          await offline.goto(pathToFileURL(filename).href);
          assert.equal(await offline.locator('script,img,iframe,object,link').count(),0);
          assert.ok(await offline.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
            [...document.links].every(link=>link.hostname==='127.0.0.1')));
          assert.ok((await offline.locator('body').innerText()).includes(formula));
          assert.equal(await offline.getByText('下周优先攻克清单',{exact:false}).first().isVisible(),true);
          const check=offline.getByRole('checkbox').first();
          await check.check();
          assert.ok(await check.isChecked());
          if(engine==='chromium' && width===1440 && !scopeId){
            const pdf=await offline.pdf({format:'A4',preferCSSPageSize:true,path:path.join(output,'print.pdf')});
            assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
          }
          await offline.close();
        };
        await custom(null,'7','html');
        const links=[...all.matchAll(/\]\((http:[^)]+)\)/g)].map(m=>m[1]);
        assert.ok(links.every(url=>new URL(url).origin===base));
        const follow=async fragment=>{
          const url=links.find(url=>url.includes(fragment));
          assert.ok(url,fragment);
          await page.goto(url);
        };
        await follow('/reading');
        await page.locator('[data-record-id="reading"]:focus').waitFor();
        const single=await download('导出单科复盘简报',id);
        await custom(id,'all','html');
        if(width===1440)await custom(id,'7','md');
        for(const text of [all,single]){
          const html=new MarkdownIt({html:true}).render(text);
          assert.ok(html.includes(formula));
          assert.match(html,/观察表 \| 第二列/);
          assert.match(html,/1 条学习记录缺少有效日期/);
          assert.doesNotMatch(html,/无日期的旧记录|<script|<iframe|<img/i);
        }
        assert.match(single,/尚未解释第二次读数/);
        assert.match(single,/测量条件对照/);
        assert.doesNotMatch(single,/写作训练|改写结尾/);
        if(width===1440){
          await writeFile(path.join(output,engine+'-sample.md'),all);
          await follow('#records/'+encodeURIComponent(other.id));
          await page.locator('.record-empty').waitFor();
          const empty=await download('导出单科复盘简报',other.id);
          assert.match(empty,/改写结尾/);
          assert.doesNotMatch(empty,/实验方法|尚未解释|测量条件对照|观察表|缺少有效日期/);
          await follow('#plan');
          await page.locator('.planner').getByText('检查读数',{exact:true}).first().waitFor();
          await follow('#video/');
          const stage=page.locator('iframe[data-engine=openmaic-stage][data-ready=true]');
          await stage.waitFor();
          assert.ok((await stage.getAttribute('data-artifact')).includes(room));
        }
        assert.deepEqual(errors,[]);
        await page.close();
      }
    }finally{await browser.close();}
  }
  console.log('通过',output);
}finally{await app.close();}
