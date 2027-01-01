import {addressOf} from '../public/workspace-route.js';
import {escapeHtml,isCalendarDay,learningRecordTime} from '../public/text-utils.js';
import {reviewHtml} from './review-html.mjs';

const stamp=date=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
const day=value=>{
  const time=learningRecordTime(value);
  return Number.isFinite(time)?stamp(new Date(time)):'';
};
const invalid=(message,status=400)=>Object.assign(Error(message),{status});

// Even titles and saved notes can contain pasted credentials or file links.
// Omit the entire suspect field before shortening it. Never expand rich objects.
const credential=/api[\s_-]*key|access[\s_-]*token|token\s*[:=]|authorization|bearer\s|password|secret|private key|\.model-keys|密钥|密码|令牌|(?:sk|rk|pk)\x2d[\w-]{6,}|AKIA[A-Z0-9]{16}|gh[pousr]_|AIza[\w-]{10,}/iu;
const resource=/[\\/]|(?:file|data|blob|javascript|https?)\s*:|base64|%[0-9a-f]{2}|<[a-z][\w:-]*\s[^<>]*\b[\w:-]+\s*=|[\w+=-]{24,}|[\u0000-\u0008\u000e-\u001f\u007f]/iu;
const hidden='〔已隐藏敏感内容〕';
function label(value,fallback=''){
  if(typeof value!=='string')return fallback;
  const text=value.replace(/\p{Cf}/gu,'').replace(/\s+/gu,' ').trim();
  if(!text)return fallback;
  // Bare tag names, fractions and TeX delimiters are common in study notes.
  // Exempt them only from the path check, then escape for the selected format.
  const check=text.normalize('NFKC');
  const paths=check.replace(/<\/?[a-z][a-z0-9-]*>/gi,' ').replace(/(?<=\d)\/(?=\d)/g,' ')
    .replace(/(?<![\\:])\\(?:[A-Za-z]+(?![A-Za-z\\])|[()[\],;!])/g,' ');
  if(credential.test(check)||resource.test(paths))return hidden;
  return text.length>120?text.slice(0,120)+'…':text;
}
function escapeMarkdown(text){
  return text.replace(/[\\\x60*_[\]|&~$]/gu,'\\$&')
    .replaceAll('<','&lt;').replaceAll('>','&gt;');
}
const notes=value=>(Array.isArray(value)?value:[value]).map(item=>label(item)).filter(Boolean);
function safeId(value){
  if(typeof value!=='string' || !/^[\p{L}\p{N}_-]+$/u.test(value) || credential.test(value))return false;
  if(/^(?:record-[a-f0-9]{18}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(value))return true;
  return !resource.test(value.replace(/-[a-f0-9]{8}$/,''));
}
const countDone=items=>items.length?items.filter(item=>item.done).length+' / '+items.length:'无排期';

function playback(stop){
  if(!stop)return '暂无播放记录';
  if(stop.completed)return '已播完';
  if(![stop.page,stop.turn].every(n=>Number.isSafeInteger(n)&&n>=0) || !Number.isFinite(stop.time))return '有播放记录';
  return '第 '+(stop.page+1)+' 页 · 第 '+(stop.turn+1)+' 段 '+Math.floor(stop.time)+' 秒';
}

export function buildReviewReport(store,{host,courseId,now=new Date(),days=30,format='md'}){
  if(!['7','30','all'].includes(String(days)) || !['md','html'].includes(format))throw invalid('请选择有效的复盘周期和格式。');
  const html=format==='html',escape=html?escapeHtml:escapeMarkdown;
  const text=(value,fallback)=>escape(label(value,fallback));
  const {courses,teachers,groups,activity}=store.getState();
  const selected=courses.filter(c=>courseId===undefined || c.id===courseId);
  if(courseId!==undefined && !selected.length)throw invalid('没有找到这门课程。',404);
  // Course IDs contain a slug of the original course name.
  const privateIds=new Set(selected.filter(c=>label(c.name)===hidden).map(c=>c.id));
  const link=(title,route,ids=[],query)=>{
    if(privateIds.has(ids[0]) || !ids.every(safeId) || !/^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host))return title;
    const url='http://'+host+'/'+addressOf(route,ids,query);
    return html?'<a href="'+escapeHtml(url)+'" rel="noreferrer">'+title+'</a>':'['+title+']('+url+')';
  };
  const offset=n=>stamp(new Date(now.getFullYear(),now.getMonth(),now.getDate()+n,12));
  const today=offset(0),weekday=(now.getDay()+6)%7,firstMonday=offset(-364-weekday);
  const start=days==='all'?'':offset(1-Number(days));
  const period=start?start+' 至 '+today+'（本地最近 '+days+' 天，含今天）':'全部历史（截至 '+today+'，含今天）';
  const inPeriod=date=>isCalendarDay(date) && date>=start && date<=today;
  const monday=offset(7-weekday),sunday=offset(13-weekday);

  // A study day counts once even when several tutors and groups replied.
  const roster=new Map([...teachers,...groups].map(person=>[person.id,person.courseId]));
  const totals=new Map(selected.map(c=>[c.id,{days:new Set(),turns:0}]));
  if(courseId===undefined)totals.set('',{days:new Set(),turns:0});
  const active=new Set();
  let turns=0;
  for(const [date,counts] of Object.entries(activity)){
    if(!isCalendarDay(date) || date>today)continue;
    for(const [id,count] of Object.entries(counts)){
      const total=totals.get(roster.get(id)||'');
      if(!total || !Number.isSafeInteger(count) || count<=0)continue;
      active.add(date);
      if(!inPeriod(date))continue;
      total.days.add(date);
      total.turns+=count;
      turns+=count;
    }
  }
  let streak=0;
  while(active.has(offset(-streak)))streak++;
  const activeDays=[...active].filter(inPeriod).length;
  const footprint=[...active].filter(date=>date>=firstMonday).length;
  const scheduled=store.getModelPlan().items.filter(item=>totals.has(item.courseId||''));
  const periodTasks=scheduled.filter(item=>[item.scheduledDate,item.dueDate].some(inPeriod));
  const tasks=Map.groupBy(periodTasks,item=>item.courseId||'');
  const published=store.videoClassrooms.list(courseId);
  if(courseId===undefined)for(const course of selected)
    if(course.archived)published.push(...store.videoClassrooms.list(course.id));
  const rooms=Map.groupBy(published,room=>room.courseId);

  const rows=[],progress=[],issues=[],pending=[],videos=[],practice=[];
  const titles=new Map([['','未分科']]);
  const taskText=task=>[text(task.title,'未命名任务'),isCalendarDay(task.scheduledDate) && '计划 '+task.scheduledDate,
    isCalendarDay(task.dueDate) && '截止 '+task.dueDate].filter(Boolean).join(' · ');
  let undated=0;
  const names=new Map();
  for(const course of selected){
    const {id}=course;
    const name=text(course.name,'未命名课程');
    const index=(names.get(name)||0)+1;
    names.set(name,index);
    const title=name+(index>1?'（同名课 '+index+'）':'')+(course.archived?'（已归档）':'');
    titles.set(id,title);
    const records=store.getLearningRecords(id).filter(record=>{
      if(!record || record.showcase)return false;
      const date=day(record.createdAt);
      if(!date)undated++;
      return inPeriod(date);
    }).sort((a,b)=>learningRecordTime(b.createdAt)-learningRecordTime(a.createdAt));
    const total=totals.get(id),plan=tasks.get(id)||[];
    const courseLink=link(title,'records',[id]);
    rows.push([courseLink,total.days.size,total.turns,records.length,countDone(plan)]);
    const point=text(course.progress?.markdown);
    if(point)progress.push(courseLink+' · '+point);
    const seen=new Set();
    for(const record of records){
      const problems=notes(record.unresolved);
      if(!problems.length)continue;
      const source=link(day(record.createdAt)+' 学习记录','records',[id,record.id]);
      const next=notes(record.nextStep);
      issues.push(title+' · '+source+' · '+problems.map(escape).join('；')+
        (next.length?(html?'　<strong>下一步</strong> ':'　**下一步** ')+next.map(escape).join('；'):''));
      for(const problem of problems){
        if(problem===hidden || seen.has(problem))continue;
        seen.add(problem);
        practice.push({date:day(record.createdAt),line:'复查 · '+title+' · '+escape(problem)+' · '+source});
      }
    }
    for(const task of plan)if(!task.done)pending.push(title+' · '+taskText(task));
    for(const room of rooms.get(id)||[]){
      const date=day(room.firstPublishedAt);
      const version=/^[a-f0-9]{64}$/.test(room.artifactId) && Number.isSafeInteger(room.version)
        ? {artifactId:room.artifactId,artifactVersion:room.version}:undefined;
      const source=link(text(room.title,'互动课堂'),'video',[id,room.classroomId],version);
      videos.push(title+' · '+source+' · '+(date?date+' 首发':'首发日期未知')+
        (inPeriod(date)?'（本期）':'')+' · '+playback(room.playback));
    }
  }
  const other=totals.get(''),general=tasks.get('')||[];
  if(other && (other.turns||general.length)){
    rows.push(['班主任与未分科',other.days.size,other.turns,'—',countDone(general)]);
    for(const task of general)if(!task.done)pending.push('未分科 · '+taskText(task));
  }

  // Next week's calendar is independent of the retrospective window. A task
  // with both dates in that week appears once, ordered by its first relevant day.
  const upcoming=[];
  for(const task of scheduled){
    if(task.done || label(task.title)===hidden)continue;
    const [date]=[task.scheduledDate,task.dueDate]
      .filter(d=>isCalendarDay(d) && d>=monday && d<=sunday).sort();
    if(date)upcoming.push({date,line:'排期 · '+titles.get(task.courseId||'')+' · '+taskText(task)});
  }
  upcoming.sort((a,b)=>a.date.localeCompare(b.date));
  practice.sort((a,b)=>b.date.localeCompare(a.date));
  const checklist=[...upcoming,...practice].map(item=>item.line);
  const scope=courseId===undefined?'全科':text(selected[0].name,'单科');
  const footprintText='近 53 周（'+firstMonday+' 起）活跃 '+footprint+' 天，截至今天连续 '+streak+' 天。';
  const policy='活跃度只统计收到完整回复的学生提问。计划日或截止日在本期的任务各计一次，勾选状态以导出时为准。'+
    (undated?'另有 '+undated+' 条学习记录缺少有效日期，未计入本期。':'');
  const sections=[
    {title:'最近记录的薄弱点',items:issues,note:'以下是记录当时尚未解决的问题，可能已有新进展。',empty:'本期没有记下未解决的问题。'},
    {title:'当前保存的续学起点',items:progress,empty:'暂无保存的续学起点。'},
    {title:'本期仍未勾选的安排',items:pending,empty:'本期没有未勾选的安排。',after:link('查看学习安排','plan')},
    {title:'已发布的互动课堂',items:videos,empty:'暂无已发布的互动课堂。',note:'列出全部关联课堂，标出本期首发和当前版本的播放停点。'},
    {title:'下周优先攻克清单',items:checklist,check:true,empty:'暂无下周排期或本期可复查的问题。',
      note:monday+' 至 '+sunday+' · 先列下周未勾选的安排，再列本期记录的卡点，同一门课的重复卡点只留最近一次。'},
  ];
  const footer='简报可离线阅读。回看出处时，请在原地址启动 Mentory 并打开原学习空间。';
  if(html)return reviewHtml({scope,period,activeDays,turns,completion:countDone(periodTasks),
    recordCount:rows.reduce((n,row)=>n+(Number(row[3])||0),0),footprintText,rows,policy,sections,footer});
  return [
    '# 阶段复盘简报 · '+scope,
    '统计周期 '+period,
    '本期有 **'+activeDays+' 天**学习活动，共 **'+turns+' 轮**有效对话。'+footprintText,
    '## 各科学习与排期',
    rows.length?['| 课程与记录 | 活跃天数 | 对话轮数 | 学习记录 | 已勾选 / 本期排期 |',
      '| --- | ---: | ---: | ---: | ---: |',...rows.map(row=>'| '+row.join(' | ')+' |')].join('\n'):'暂无课程或学习活动。',
    policy,
    ...sections.flatMap(({title,items,note,empty,check,after})=>['## '+title,note,
      items.map(item=>(check?'- [ ] ':'- ')+item).join('\n')||empty,after].filter(Boolean)),
    footer,'',
  ].join('\n\n');
}

export function sendReviewReport(res,store,host,params){
  for(const [key,value] of params){
    if(!['courseId','days','format'].includes(key) || !value.trim() || params.getAll(key).length!==1)
      throw invalid('请检查课程、复盘周期和格式。');
  }
  const options=Object.fromEntries(params);
  const body=buildReviewReport(store,{host,...options});
  const html=options.format==='html';
  res.writeHead(200,{'Content-Type':(html?'text/html':'text/markdown')+'; charset=utf-8','Cache-Control':'no-store',
    'Content-Disposition':'attachment; filename="mentory-review.'+(html?'html':'md')+'"'});
  res.end(body);
}
