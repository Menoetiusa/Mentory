import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import path from 'node:path';
import {wireFixture,waitFor} from './fixtures/tutor-wire.mjs';
import {examWeek,mixedCourseZip,mixedCourses} from './fixtures/standard-course-pack.mjs';

process.env.PLAYWRIGHT_BROWSERS_PATH??=path.resolve('.tools/browsers');
const {chromium}=createRequire(import.meta.url)('../.tools/node_modules/playwright');
const wire=await wireFixture();
const tool=(tool,input)=>({tool,input});
const shell=value=>"'"+value.replaceAll("'","'\\''")+"'";
function receipt(body){
  const result=body.messages.flatMap(m=>Array.isArray(m.content)?m.content:[]).findLast(b=>b.type==='tool_result');
  assert.equal(result?.is_error,false,JSON.stringify(result));
  return result.content[0].text;
}

let browser;
try{
  const base=await wire.start({mock:false,model:'deepseek-flash'});
  await wire.api('/api/settings/agent-access',{previousMode:'danger-full-access',mode:'course-only'});
  const {store}=wire.app;
  browser=await chromium.launch();
  const page=await browser.newPage({viewport:{width:1366,height:900}});
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  async function send(text,...steps){
    wire.queue.push(...steps);
    await page.locator('#message-input').fill(text);
    const sent=page.waitForResponse(r=>r.url()===base+'/api/messages' && r.request().method()==='POST');
    await page.getByRole('button',{name:'发送消息'}).click();
    const {runId,error}=await (await sent).json();
    assert.ok(runId,error);
    await wire.finished(runId);
    assert.equal(wire.queue.length,0);
  }
  await page.goto(base+'/#chat/advisor');
  await page.locator('.activity-sheet').waitFor();
  assert.equal(await page.locator('.heat-cell,.heat-future').count(),371);
  assert.equal(await page.locator('.activity-stat strong').innerText(),'0');
  assert.equal(store.getState().courses.length,0);
  const names=[...mixedCourses.map(c=>c.name),'公司金融'];
  await send('请建三门课：'+names.join('、'),tool('course_directory',{}),
    ...names.map(name=>tool('create_course',{name})),{text:'三门课程已建好。'});
  const ids=names.map(name=>store.getState().courses.find(c=>c.name===name).id);
  const zip=mixedCourseZip(), name='期末资料 (两科).zip';
  await page.locator('#file-input').setInputFiles({name,mimeType:'application/zip',buffer:Buffer.from(zip)});
  await page.locator('#attachment-tray').getByText(name,{exact:true}).waitFor();
  const [source]=store.getAdvisorFiles();
  const digest=createHash('sha256').update(zip).digest('hex');
  assert.equal(source.sha256,digest);
  for(const [i,subject] of mixedCourses.entries()){
    if(i){
      await page.goto(base+'/#files/advisor');
      await page.locator('[data-lib-study="'+source.id+'"]').click();
      await page.locator('[data-reader-drawer]').click();
      await page.locator('[data-reader-add]').click();
      await page.locator('[data-draft-ref]').filter({hasText:name}).waitFor();
    }
    await send('请只解包其中的「'+subject.name+'」文件夹到这门课，保留原压缩包。',
      tool('course_workspace',{courseId:ids[i],materialId:source.id}),
      body=>{
        const {attachment,workDir}=JSON.parse(receipt(body));
        assert.equal(attachment.sha256,digest);
        assert.equal(workDir,path.join(store.getCourse(ids[i]).workDir,'materials'));
        // Only this test's generated archive is used. Keep the subject prefix.
        const script='import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); z.extractall(members=[n for n in z.namelist() if n.startswith(sys.argv[2])])';
        return tool('bash',{description:'解出指定课程',workdir:workDir,
          command:['python3 -I -B -c',shell(script),shell(attachment.path),shell(subject.name+'/')].join(' ')});
      },
      body=>{receipt(body);return {text:'已按指定目录整理。'};});
    assert.equal(store.getCourse(ids[i]).materials.length,5);
    if(!i)assert.equal(store.getCourse(ids[1]).materials.length,0);
    console.log(subject.name,'已登记');
  }
  assert.equal(store.getAdvisorFiles()[0].sha256,digest);
  const original=page.getByRole("link",{name,exact:true}).first();
  const download=await page.request.get(new URL(await original.getAttribute("href"),base).href);
  assert.equal(download.status(),200);
  assert.equal(createHash("sha256").update(await download.body()).digest("hex"),digest);
  await page.goto(base+'/#files/'+encodeURIComponent(ids[0]));
  const panel=page.locator('.lib-health');
  for(const [i,subject] of mixedCourses.entries()){
    if(i)await page.locator('[data-lib-scope="'+ids[i]+'"]').click();
    await page.locator('.lib-heading h2').getByText(subject.name,{exact:true}).waitFor();
    await panel.locator('summary').click();
    assert.match(await panel.innerText(),i?/可检索正文 5 份/:/可检索正文 4 份.*空文件 1 份/);
    await panel.locator('[data-skipped-source]').click();
    await panel.locator('li').first().waitFor();
    assert.equal(await panel.locator('li').count(),2);
    assert.match(await panel.innerText(),/\.DS_Store/);
    assert.ok(!(await panel.innerText()).includes(names[1-i]));
    await page.locator('[data-lib-filter]').fill('第一章');
    const lesson=page.locator('.lib-files [data-lib-preview]');
    await lesson.first().waitFor();
    assert.equal(await lesson.count(),1);
    await lesson.click();
    await page.getByText(subject.marker,{exact:false}).first().waitFor();
    await page.goto(base+'/#files/'+encodeURIComponent(ids[i]));
    await page.reload();
    await panel.locator('summary').waitFor();
    assert.doesNotMatch(await panel.textContent(),/本次新增/);
  }
  await page.goto(base+'/#chat/advisor');
  const items=examWeek(ids);
  await send('请按以下清单保存三科考前复习安排。虽然本周只有420分钟，先保留所有任务。\n'+
    items.map(t=>[names[ids.indexOf(t.courseId)],t.title,t.duration+'分钟',t.scheduledDate,'截止'+t.dueDate].join(' ')).join('\n'),
    tool('update_plan',{}),tool('update_plan',{items}),body=>{
      assert.equal(JSON.parse(receipt(body)).items.length,12);
      return {text:'已保存十二项安排。'};
    });
  const activity=store.getState().activity;
  assert.equal(Object.values(activity).reduce((sum,d)=>sum+d.advisor,0),4);
  await page.locator('#plan-nav').click();
  await page.locator('[data-outline-id]').first().waitFor();
  assert.equal(await page.locator('[data-outline-id]').count(),12);
  await page.locator('[data-plan-view=calendar]').click();
  await page.locator('.cal-jump summary').click();
  await page.getByLabel('跳到日期').fill('2026-12-31');
  await page.getByRole('button',{name:'前往'}).click();
  assert.equal(await page.locator('.cal-agenda-row').count(),3);
  await page.locator('.cal-agenda [data-toggle-task="exam-0-0"]').click();
  await waitFor(()=>store.getPlan().items.find(t=>t.id==='exam-0-0')?.done,'勾选任务落盘');
  await page.goto(base+'/#chat/advisor');
  await page.reload();
  await page.locator('#advisor-overview-tab').click();
  await page.locator('.activity-sheet').waitFor();
  assert.ok(store.getPlan().items.find(item=>item.id==='exam-0-0').done);
  assert.deepEqual(store.getState().activity,activity);
  assert.equal(await page.locator('.heat-cell,.heat-future').count(),371);
  assert.equal(Number(await page.locator('.activity-stat strong').innerText()),Object.keys(activity).length);
  assert.deepEqual(errors,[]);
  console.log('空空间、班主任建课、同包两次授权、资料摘要与原文、跨年三科排期、刷新和足迹通过。');
}finally{
  await browser?.close();
  await wire.close();
}
