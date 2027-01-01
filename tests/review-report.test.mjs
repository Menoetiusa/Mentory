import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,realpath,rm,readdir,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import MarkdownIt from 'markdown-it';
import {createApp} from '../server/app.mjs';
import {buildReviewReport} from '../server/review-report.mjs';
import {buildHeatmapModel} from '../public/planner.js';
import {renderLearningRecords} from '../public/learning-records.js';

const now=new Date(2027,0,2,12);
const host='127.0.0.1:4567';
function fixture(){
  const state={
    courses:[{id:'课一',name:'测量',progress:{markdown:'从校准仪器继续'}},{id:'b',name:'测量'}],
    teachers:[{id:'t',courseId:'课一'},{id:'u',courseId:'b'}],groups:[{id:'g',courseId:'课一'}],
    activity:{
      '2025-12-28':{t:7},'2025-12-29':{t:1},'2026-12-03':{u:10},'2026-12-04':{t:1},
      '2027-01-01':{t:1,g:2,u:2},'2027-01-02':{u:4,advisor:1},'2027-01-03':{t:10},
    },
    config:{apiKey:'PRIVATE_CONFIG'},agreement:'PRIVATE_AGREEMENT',advisorFiles:[{name:'PRIVATE_FILES'}],
  };
  const items=[
    {title:'校准仪器',courseId:'课一',scheduledDate:'2026-12-04',dueDate:'2027-01-01',done:true},
    {title:'复查刻度',courseId:'课一',scheduledDate:'2026-11-03',dueDate:'2027-01-02'},
    {title:'以后再做',courseId:'课一',scheduledDate:'2027-01-03'},
    {title:'其他任务',courseId:'b',scheduledDate:'2027-01-01'},
    {title:'未分科任务',dueDate:'2027-01-02'},{title:'未排期'},
  ];
  const records=[
    {id:'recent',createdAt:new Date(2026,11,4,0).toISOString(),unresolved:'零点误差',nextStep:'再测三次',
      attempt:'PRIVATE_ANSWER',sources:[{quote:'PRIVATE_QUOTE',content:'PRIVATE_BYTES'}]},
    {id:'old',createdAt:new Date(2026,11,3,23,59).toISOString(),unresolved:'过期问题'},
    {id:'demo',createdAt:now.toISOString(),unresolved:'示范问题',showcase:true},
    {id:'future',createdAt:new Date(2027,0,3).toISOString(),unresolved:'明天的问题'},
  ];
  const rooms=[{courseId:'课一',classroomId:'v',title:'仪表读数',version:2,artifactId:'a'.repeat(64),
    firstPublishedAt:now.toISOString(),playback:{page:1,turn:0,time:8.9},audio:'PRIVATE_WAVE'},
    {courseId:'b',classroomId:'w',title:'别班课堂',firstPublishedAt:new Date(2025,5,1).toISOString(),playback:{completed:true}}];
  const store={getState:()=>state,getModelPlan:()=>({items}),videoClassrooms:{list:id=>rooms.filter(r=>!id||id===r.courseId)},
    getLearningRecords:id=>id==='课一'?records:[{id:'other',createdAt:now.toISOString(),unresolved:'另一个问题'}]};
  return {store,state,records,items,rooms};
}

test('跨年以本地自然日划界，按科合计群聊、去重排期，足迹与总览一致',()=>{
  const {store,state}=fixture();
  const report=buildReviewReport(store,{host,now});
  const heat=buildHeatmapModel(state,now);
  assert.match(report,/2026-12-04 至 2027-01-02/);
  assert.match(report,/\*\*3 天\*\*.*\*\*11 轮\*\*/);
  assert.ok(report.includes(heat.weeks[0][0].key+' 起）活跃 '+heat.activeDays+' 天，截至今天连续 '+heat.streak+' 天'));
  assert.match(report,/\[测量\].* \| 2 \| 4 \| 1 \| 1 \/ 2 \|/);
  assert.match(report,/同名课 2.* \| 2 \| 6 \| 1 \| 0 \/ 1 \|/);
  assert.match(report,/班主任与未分科 \| 1 \| 1 \| — \| 0 \/ 1/);
  assert.match(report,/复查刻度.*截止 2027-01-02/);
  assert.match(report,/零点误差.*再测三次/);
  assert.match(report,/从校准仪器继续/);
  assert.match(report,/仪表读数.*artifactVersion=2.*本期.*第 2 页 · 第 1 段 8 秒/);
  assert.match(report,/别班课堂.*已播完/);
  assert.doesNotMatch(report,/过期问题|示范问题|明天的问题|以后再做|未排期|PRIVATE_/);
});

test('同名课程按 ID 隔离，历史课堂仍可回看，单科不带入班主任和其他科',()=>{
  const {store}=fixture();
  const report=buildReviewReport(store,{host,now,courseId:'课一'});
  assert.match(report,/\*\*2 天\*\*.*\*\*4 轮\*\*.*连续 0 天/);
  assert.ok(report.includes('http://'+host+'/#records/'+encodeURIComponent('课一')+'/recent'));
  assert.doesNotMatch(report,/别班课堂|其他任务|另一个问题|未分科任务/);
  assert.match(buildReviewReport(store,{host,now,courseId:'b'}),/别班课堂.*2025-06-01 首发 · 已播完/);
});

test('敏感字段、路径、内嵌附件、链接和 Markdown 注入均不能从可见文字混入简报',()=>{
  const {store,state,records,items,rooms}=fixture();
  const key=['sk','PRIVATE_FAKE_CREDENTIAL'].join('-');
  const secretPath=['','Users','PRIVATE_FOLDER','book'].join('/');
  state.courses[0].name=key;
  state.courses[0].progress.markdown=secretPath;
  state.courses[1].name='测量|记录]';
  items[1].title='D:'+String.fromCharCode(92)+'PRIVATE_DOCUMENT';
  items[1].scheduledDate=secretPath;
  rooms[0].title='![教材](data:image/png;base64,PRIVATE_PNG)';
  for(const value of ['api_key=PRIVATE_TOKEN','Bearer PRIVATE_VALUE','<img src=PRIVATE_CONTENT>',
    '附件 https://example.invalid/PRIVATE_URL','%2Fhome%2FPRIVATE_LOCATION','token=PRIVATE_WORD',
    'B'.repeat(100),key]){
    records.push({id:key,createdAt:now.toISOString(),unresolved:value,nextStep:'一'.repeat(150)+key});
  }
  const report=buildReviewReport(store,{host,now});
  assert.doesNotMatch(report,/PRIVATE|example\.invalid|B{20}|data:image|<img|api_key/i);
  assert.ok(report.includes('测量\\|记录\\]'));
  assert.match(report,/已隐藏敏感内容/);
  assert.ok([...report.matchAll(/\]\(([^)]+)\)/g)].every(([,url])=>url.startsWith('http://'+host+'/#')));
});

test('分数与数学命令保留，常规学习记录和课堂编号仍有回链',()=>{
  const {store,records,rooms}=fixture();
  const command=String.fromCharCode(92)+'frac{1}{2}';
  records[0].id='record-'+'a'.repeat(18);
  records[0].unresolved='区分 1/2 和 1/3';
  records[0].nextStep='试着写出 '+command;
  rooms[0].classroomId='a1b2c3d4-1234-4321-8888-123456789abc';
  const report=buildReviewReport(store,{host,now});
  assert.ok(report.includes('区分 1/2 和 1/3'));
  assert.ok(report.includes(command));
  assert.ok(report.includes('/'+records[0].id+')'));
  assert.ok(report.includes('/'+rooms[0].classroomId+'?artifactId='));
});

async function local(t){
  const root=await mkdtemp(path.join(await realpath(tmpdir()),'mentory-review-api-'));
  const app=await createApp({dataDir:root,port:0,previousPort:0,keyFile:'',mock:true});
  t.after(async()=>{await app.close();await rm(root,{recursive:true,force:true});});
  const base=await app.listen();
  return {root,store:app.store,base,request:(query='',init={})=>fetch(base+'/api/reports/review'+query,init)};
}

test('半份记录的日期无法解析时不影响同科其他问题，未注明日期的内容不计入本期',()=>{
  const {store,records}=fixture();
  records.push({id:'missing',unresolved:'无日期问题'},{id:'bad',createdAt:{toString:null},unresolved:'坏时间问题'},
    {id:'empty',createdAt:now.toISOString()});
  const report=buildReviewReport(store,{host,now,courseId:'课一'});
  assert.match(report,/零点误差/);
  assert.match(report,/2 条学习记录缺少有效日期/);
  assert.doesNotMatch(report,/无日期问题|坏时间问题|undefined|Invalid Date/);
  const page=renderLearningRecords([...records,null],{courseId:'课一'});
  assert.match(page,/data-review-course="课一"/);
  assert.ok(page.indexOf('零点误差')<page.indexOf('坏时间问题'));
  assert.doesNotMatch(page,/Invalid Date/);
});

test('只写到月份或不存在的日期不会被补成有效日期，合法闰日仍计入',()=>{
  const {store,records,items}=fixture();
  for(const date of ['2028-02','2028-02-30','2028-02-31T12:00:00Z','2028-02-29']){
    records.push({id:'r'+records.length,createdAt:date,unresolved:'复习 '+date});
    items.push({courseId:'课一',title:'练习 '+date,scheduledDate:date});
  }
  const report=buildReviewReport(store,{host,now:new Date(2028,2,1,12),courseId:'课一'});
  assert.match(report,/3 条学习记录缺少有效日期/);
  assert.match(report,/复习 2028-02-29/);
  assert.match(report,/练习 2028-02-29/);
  assert.doesNotMatch(report,/2028-02-30|2028-02-31|复习 2028-02\n|练习 2028-02 ·/);
});

test('旧版多项薄弱点、中文引号和公式可读，允许内嵌 HTML 的 Markdown 阅读器也不会生成活动标签',()=>{
  const {store,state,records}=fixture();
  const tex=String.raw`“边界” \(\lim_{x\to0} \frac{x_1}{2}\)`;
  state.courses[0].name='数学“上” | 课堂';
  records[0].unresolved=['回顾分母',null,'',tex,'区分 a < b 和 c > d','比较 a<b 且 c>d','例子 <script>alert(1)</script>',
    '<img src=PRIVATE_FILE onerror=alert(2)>','![插图](https://example.invalid/picture)',
    'D:'+String.fromCharCode(92)+'PRIVATE_PATH','api_key=PRIVATE_TOKEN',{raw:'PRIVATE_ANSWER'}];
  const report=buildReviewReport(store,{host,now,courseId:'课一'});
  const html=new MarkdownIt({html:true}).render(report);
  assert.match(html,/回顾分母/);
  assert.ok(html.includes(tex));
  assert.ok(html.includes('区分 a &lt; b 和 c &gt; d'));
  assert.ok(html.includes('比较 a&lt;b 且 c&gt;d'));
  assert.equal((html.match(/<td>/g)||[]).length,1);
  assert.equal((html.match(/<td(?: |>|$)/g)||[]).length,5);
  assert.ok(html.includes('数学“上” | 课堂'));
  assert.ok(html.includes('例子 &lt;script&gt;'));
  assert.doesNotMatch(html,/<(?:script|img|iframe|svg)\b|onerror|PRIVATE_|example\.invalid|\[object Object\]/i);
  assert.doesNotMatch(report,/<script|PRIVATE_|example\.invalid/i);
});

test('两科同名记录交错并发下载 18 次，全科合并且两个单科内容始终独立',async t=>{
  const {store,request,base}=await local(t);
  const courses=[];
  for(const topic of ['上册','下册']){
    const {course}=await store.createCourse({name:'高数“'+topic+'”'});
    courses.push(course);
    await store.addLearningRecord(course.id,{id:'shared',title:'期末复习',unresolved:topic+'错题'});
    await store.updateCourseProgress({courseId:course.id,markdown:topic+'起点'});
  }
  await store.updatePlan({items:courses.map((c,i)=>({courseId:c.id,title:i?'下册重做':'上册重做',
    scheduledDate:new Date().toLocaleDateString('sv-SE'),done:i===0}))});
  await store.mutate(state=>{
    for(const [i,{teacherId}] of courses.entries()){
      for(let n=0;n<=i;n++){
        const runId='turn-'+i+'-'+n;
        const userMessageId='student-'+runId,assistantMessageId='tutor-'+runId;
        state.messages[teacherId].push({id:userMessageId,role:'user',text:'复习错题',createdAt:new Date().toISOString()},
          {id:assistantMessageId,role:'assistant',runId,text:'再验证一次',status:'complete'});
        state.runs[runId]={id:runId,teacherId,status:'complete',userMessageId,assistantMessageId};
      }
    }
  });
  const queries=['',...courses.map(c=>'?courseId='+encodeURIComponent(c.id))];
  const before=store.getSnapshot();
  const results=await Promise.all(Array.from({length:18},async(_,i)=>{
    const response=await request(queries[i%3]);
    assert.equal(response.status,200);
    return response.text();
  }));
  for(const [index,report] of results.entries()){
    const which=index%3;
    assert.equal(report,results[which]);
    assert.ok(report.includes('共 **'+(which||3)+' 轮**'));
    assert.equal(report.includes('下册重做'),!which || which===2);
    for(const [i,c] of courses.entries()){
      const included=!which || which===i+1;
      for(const suffix of ['错题','起点'])assert.equal(report.includes((i?'下册':'上册')+suffix),included);
      assert.equal(report.includes(base+'/#records/'+encodeURIComponent(c.id)+'/shared'),included);
      if(included)assert.ok(report.includes(' | 1 | '+(i+1)+' | 1 | '+(1-i)+' / 1 |'));
    }
  }
  assert.deepEqual(store.getSnapshot(),before);
});

test('下载只读且字节稳定，不带入未发布记录、样例任务或原件，原有计划接口不变',async t=>{
  const {root,store,base,request}=await local(t);
  const {course}=await store.createCourse({name:'实验方法'});
  const {id,teacherId}=course;
  await store.addLearningRecord(id,{unresolved:'待核实读数',id:'real',attempt:'PRIVATE_ANSWER'});
  await store.addLearningRecord(id,{teacherId,messageId:'m',originRunId:'pending',unresolved:'未发布的问题'});
  await store.mutate(state=>{
    state.runs.pending={id:'pending',teacherId,status:'error',userMessageId:'m'};
    const scheduledDate=new Date().toLocaleDateString('sv-SE');
    state.plan.items.push({id:'sample',showcaseOnly:true,title:'样例任务',courseId:id,scheduledDate},
      {id:'ordinary',title:'今天的安排',courseId:id,scheduledDate});
  });
  const files=async()=>Promise.all((await readdir(root,{recursive:true})).sort().map(async name=>{
    const entry=await stat(path.join(root,name));
    return [name,entry.size,entry.mtimeMs];
  }));
  const before=store.getSnapshot(),disk=await files();
  const query='?courseId='+encodeURIComponent(id);
  const response=await request(query);
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-type'),/^text\/markdown; charset=utf-8/);
  assert.match(response.headers.get('content-disposition'),/^attachment;.*\.md"/);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const report=await response.text();
  assert.ok(report.includes(base+'/#records/'+encodeURIComponent(id)+'/real'));
  assert.match(report,/待核实读数/);
  assert.match(report,/今天的安排/);
  assert.doesNotMatch(report,/未发布的问题|样例任务|PRIVATE_/);
  assert.equal(report,await (await request(query)).text());
  assert.deepEqual(store.getSnapshot(),before);
  assert.deepEqual(await files(),disk);
  assert.deepEqual(await (await fetch(base+'/api/plan')).json(),store.getPlan());
});

test('标题中的敏感长串即使进入自动生成的课程编号，也不能从链接泄露',async t=>{
  const {store,request}=await local(t);
  const token='Abcd1234'.repeat(4);
  const {course}=await store.createCourse({name:token});
  assert.ok(course.id.includes(token));
  await store.addLearningRecord(course.id,{unresolved:'需要补做练习'});
  const report=await (await request()).text();
  assert.ok(!report.includes(token));
  assert.match(report,/需要补做练习/);
});

test('零数据可下载，空白、重复、未知课程或跨空间请求一律不回落到全科',async t=>{
  const {request,store}=await local(t);
  const empty=await (await request()).text();
  assert.match(empty,/暂无课程/);
  assert.match(empty,/暂无已发布的互动课堂/);
  assert.match(empty,/\*\*0 天\*\*/);
  const {course}=await store.createCourse({name:'不可外带'});
  for(const [query,status] of [['?courseId=',400],['?courseId=%20',400],['?courseId=x&courseId=y',400],
    ['?course=oops',400],['?courseId=missing',404],['?courseId='+encodeURIComponent(course.id)+'&courseId=',400]]){
    const response=await request(query);
    assert.equal(response.status,status);
    assert.doesNotMatch(await response.text(),/不可外带/);
  }
  assert.equal((await request('',{headers:{'X-Mentory-Workspace':'stale'}})).status,409);
  assert.equal((await request('',{headers:{Origin:'https://example.invalid'}})).status,403);
  assert.equal((await request('',{method:'POST'})).status,404);
});

test('七日含今天和第七日，全部历史排除未来和坏日期，不改变默认三十日',()=>{
  const {store,state,records,items}=fixture();
  state.activity['2026-12-26']={t:10};
  state.activity['2026-12-27']={t:2};
  for(const date of ['2026-12-26','2026-12-27','2027-01-02','2027-01-03','2026-12-33','']){
    records.push({id:'d'+date,createdAt:date,unresolved:'卡点'+date+'末'});
    items.push({title:'任务'+date+'末',courseId:'课一',scheduledDate:date});
  }
  const get=days=>buildReviewReport(store,{now,host,courseId:'课一',days});
  const week=get(7),all=get('all');
  assert.equal(get(),get('30'));
  assert.match(week,/2026-12-27 至 2027-01-02/);
  assert.match(week,/\*\*2 天\*\*.*\*\*5 轮\*\*/);
  assert.match(all,/全部历史.*2027-01-02/);
  assert.match(all,/\*\*6 天\*\*.*\*\*24 轮\*\*/);
  for(const report of [week,all]){
    for(const date of ['2026-12-27','2027-01-02'])for(const kind of ['任务','卡点'])
      assert.ok(report.includes(kind+date+'末'));
    assert.doesNotMatch(report,/2027-01-03末|2026-12-33末|卡点末|任务末|明天的问题|另一个问题/);
  }
  assert.doesNotMatch(week,/2026-12-26末|过期问题|零点误差/);
  assert.match(all,/过期问题/);
});

test('清单按下周一至日筛未勾选排期，卡点按科去重并回到最新记录',()=>{
  const {store,records,items}=fixture();
  const original=store.getLearningRecords;
  store.getLearningRecords=id=>id==='b'?[{id:'same',createdAt:'2026-12-30',unresolved:'刻度'}]:original(id);
  records.push({id:'older',createdAt:'2026-12-30',unresolved:'刻度'},
    {id:'newest',createdAt:'2027-01-01',unresolved:['刻度','刻度','精度','api_key=PRIVATE_TOKEN']});
  items.push({title:'周日任务',courseId:'课一',dueDate:'2027-01-10'},
    {title:'周一任务',courseId:'课一',scheduledDate:'2027-01-04',dueDate:'2027-01-06'},
    {title:'已勾选',courseId:'课一',scheduledDate:'2027-01-05',done:true},
    {title:'下下周',courseId:'课一',scheduledDate:'2027-01-11'},
    {title:'跨科排期',courseId:'b',dueDate:'2027-01-08'},{title:'班会',scheduledDate:'2027-01-05'});
  const list=(courseId,when=now)=>buildReviewReport(store,{host,now:when,days:7,courseId}).split('## 下周优先攻克清单')[1];
  const one=list('课一'),all=list();
  assert.match(one,/2027-01-04 至 2027-01-10/);
  assert.equal((one.match(/^- \[ \]/gm)||[]).length,4);
  assert.equal((one.match(/周一任务/g)||[]).length,1);
  assert.ok(one.indexOf('周一任务')<one.indexOf('周日任务'));
  assert.match(one,/刻度.*\/newest\)/);
  assert.match(one,/精度/);
  assert.doesNotMatch(one,/older|已勾选|下下周|以后再做|跨科排期|班会|隐藏|PRIVATE|零点误差/);
  assert.equal((all.match(/ · 刻度 · /g)||[]).length,2);
  assert.match(all,/班会/);
  assert.match(all,/跨科排期/);
  assert.match(list('课一',new Date(2027,0,3)),/周一任务/);
  assert.doesNotMatch(list('课一',new Date(2027,0,4)),/周一任务/);
});

test('HTML 可离线打印，只保留本机出处，转义标题、记录、清单和课堂名',()=>{
  const {store,state,records,items,rooms}=fixture();
  state.courses[0].name='</title><script>danger</script>';
  records[0].unresolved=['1/2 < 1','<script>alert(1)</script>','<img src=PRIVATE_RESOURCE>','api_key=PRIVATE_CREDENTIAL'];
  rooms[0].title='<iframe>测量</iframe>';
  items.push({courseId:'课一',title:'报告 <style>test</style>',dueDate:'2027-01-08'});
  const options={host,now,courseId:'课一',format:'html'};
  const html=buildReviewReport(store,options);
  assert.equal(html,buildReviewReport(store,options));
  assert.match(html,/^<!doctype html>/);
  assert.match(html,/default-src 'none'/);
  assert.match(html,/@media print/);
  assert.match(html,/&lt;script&gt;/);
  assert.match(html,/1\/2 &lt; 1/);
  assert.match(html,/&lt;style&gt;test/);
  assert.match(html,/type="checkbox"/);
  assert.match(html,/artifactId=\w+&amp;artifactVersion=2/);
  assert.doesNotMatch(html,/<(?:script|img|iframe|object|link)\b|PRIVATE_|别班课堂|另一个问题|其他任务|内嵌原件/i);
  assert.ok([...html.matchAll(/href="([^"]+)"/g)].every(([,url])=>url.startsWith('http://'+host+'/#')));
  assert.doesNotMatch(buildReviewReport(store,{...options,host:'example.invalid'}),/href=|example.invalid/);
});

test('格式、周期和课程可组合，拒绝重复和非法参数，空空间也能下载 HTML',async t=>{
  const {request,store}=await local(t);
  const empty=await request('?days=all&format=html');
  assert.equal(empty.status,200);
  assert.equal(empty.headers.get('content-type'),'text/html; charset=utf-8');
  assert.match(empty.headers.get('content-disposition'),/attachment;.*\.html"/);
  assert.equal(empty.headers.get('cache-control'),'no-store');
  assert.match(await empty.text(),/暂无课程或学习活动/);
  const {course}=await store.createCourse({name:'期末实验'});
  await store.createCourse({name:'不应出现'});
  const before=store.getSnapshot();
  for(const query of ['days=','days=0','days=07','days=8','days=All','format=pdf','format=html&format=html',
    'format=html&days=30&days=7','days=all&courseId=','format=html&foo=7']){
    const response=await request('?'+query);
    assert.equal(response.status,400,query);
    assert.doesNotMatch(await response.text(),/期末实验|不应出现/);
  }
  await Promise.all(['7','30','all'].flatMap(days=>['html','md'].map(async format=>{
    const response=await request('?'+new URLSearchParams({days,format,courseId:course.id}));
    assert.equal(response.status,200);
    const body=await response.text();
    assert.equal(body.startsWith('<!doctype html>'),format==='html');
    assert.ok(body.includes(days==='all'?'全部历史':'最近 '+days+' 天'));
    assert.match(body,/期末实验/);
    assert.doesNotMatch(body,/不应出现/);
  })));
  assert.deepEqual(store.getSnapshot(),before);
});
