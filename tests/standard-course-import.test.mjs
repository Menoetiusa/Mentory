import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {strToU8,unzipSync,zipSync} from 'fflate';
import {createStore} from '../server/store.mjs';
import {indexCourseWorkspace} from '../server/source-collections.mjs';
import {readPage} from '../server/reader.mjs';
import {directoryState,directoryAction} from '../server/library-directory.mjs';
import {registerCourseMaterials} from '../server/materials.mjs';
import {courseLibrary} from '../server/course-library.mjs';
import {courses,standardCourseZip,mixedCourses,mixedCourseZip} from './fixtures/standard-course-pack.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('空空间分科登记合成 ZIP，逐路径核对原件、索引、重复导入和错课读取',async t=>{
  const store=await emptyStore(t);
  assert.deepEqual(store.getState().courses,[]);
  const members=unzipSync(standardCourseZip());
  assert.deepEqual(Object.keys(members).sort(),courses.flatMap(({name,files})=>
    Object.keys(files).map(relative=>name+'/'+relative)).sort());
  const targets=[];
  for(const {name,files,originalOnly} of courses){
    const {course}=await store.createCourse({name});
    const folder=path.join(course.workDir,'materials');
    // Only extract the known synthetic members, with an explicit course destination.
    for(const relative of Object.keys(files)){
      const target=path.join(folder,relative);
      await mkdir(path.dirname(target),{recursive:true});
      await writeFile(target,members[name+'/'+relative]);
    }
    const receipt=await indexCourseWorkspace(store,course.id);
    assert.equal(receipt.documents,Object.keys(files).length);
    assert.equal(receipt.uniqueDocuments,new Set(Object.values(files)).size);
    assert.equal(receipt.searchable,receipt.documents-1);
    assert.equal(receipt.otherWithoutText,1);
    assert.equal(receipt.skipped,0);
    const {health}=await courseLibrary(store,course.id);
    assert.equal(health.searchable,receipt.searchable);
    assert.equal(health.otherWithoutText,1);
    assert.equal(health.scannedPdfs,0);
    assert.equal(health.empty,files[originalOnly]===''?1:0);
    assert.equal(health.sameContent,receipt.documents-receipt.uniqueDocuments);
    assert.equal((await indexCourseWorkspace(store,course.id)).duplicate,true);
    targets.push(course);
  }
  for(const [i,course] of targets.entries()){
    const {files,originalOnly}=courses[i];
    const {materials}=store.getCourse(course.id);
    const index=await readFile(path.join(course.workDir,'INDEX.md'),'utf8');
    assert.deepEqual(materials.map(f=>f.locations[0].relative).sort(),Object.keys(files).sort());
    assert.equal(new Set(materials.map(f=>f.id)).size,materials.length);
    const sections=index.split('- 原件：').slice(1);
    assert.equal(sections.length,materials.length);
    for(const file of materials){
      const relative=file.locations[0].relative;
      assert.equal(Boolean(file.textPath),relative!==originalOnly,relative);
      assert.equal(file.sha256,hash(files[relative]),relative);
      assert.equal(hash(await readFile(file.path)),file.sha256,relative);
      assert.ok(sections.some(section=>section.includes('- 原目录位置：'+relative+'\n') &&
        section.includes('- SHA-256：'+file.sha256)),relative);
    }
    const lesson=materials.find(f=>f.locations[0].relative==='第一章/讲义.md');
    assert.equal((await readPage(store,{courseId:course.id,id:lesson.id})).text,files['第一章/讲义.md']);
    if(i===0){
      const revision='换版后补充一次夜间读数。';
      await writeFile(path.join(course.workDir,'materials','第一章','讲义.md'),revision);
      const updated=await indexCourseWorkspace(store,course.id);
      assert.deepEqual(updated.changes,{added:0,changed:1,removed:0});
      const current=store.getCourse(course.id).materials.find(f=>f.locations[0].relative==='第一章/讲义.md');
      assert.equal((await readPage(store,{courseId:course.id,id:current.id})).text,revision);
      assert.equal((await readPage(store,{courseId:course.id,id:lesson.id})).text,files['第一章/讲义.md']);
    }
    await assert.rejects(readPage(store,{courseId:targets[1-i].id,id:lesson.id}),{status:404});
  }
});

async function emptyStore(t){
  const dataDir=await mkdtemp(path.join(tmpdir(),'mentory-mixed-'));
  t.after(()=>rm(dataDir,{recursive:true,force:true}));
  const store=createStore({dataDir});
  await store.init();
  return store;
}

test('期末合包按科解出中文多层目录，系统杂项不占资料和目录位置',{timeout:30000},async t=>{
  const store=await emptyStore(t);
  const subjects=['微观经济学','公司金融'];
  const folder='大二 上学期/第 12 周（复习）/课堂 笔记';
  const files={};
  for(const name of subjects){
    const prefix=name+'/'+folder+'/';
    for(let i=1;i<=32;i++)files[prefix+'随堂练习 ('+i+').md']=strToU8('# '+name+'\n模拟读数 '+i+'\n');
    files[prefix+'空白.txt']=new Uint8Array();
    files[prefix+'课堂数据.bin']=new Uint8Array(2*1024*1024);
    files[prefix+'.DS_Store']=strToU8('metadata');
    files[name+'/__MACOSX/'+folder+'/._随堂练习 (1).md']=strToU8('metadata');
    if(name===subjects[1])files[name+'/__MACOSX/手工保留.md']=strToU8(name+'课堂笔记');
    files[name+'/__MACOSX/空目录/']=new Uint8Array();
    files[name+'/待补讲义/']=new Uint8Array();
  }
  const members=unzipSync(zipSync(files,{level:0}));
  for(const name of subjects){
    const {course}=await store.createCourse({name});
    for(const [member,bytes] of Object.entries(members)){
      if(!member.startsWith(name+'/'))continue;
      const target=path.join(course.workDir,'materials',member.slice(name.length+1));
      if(member.endsWith('/'))await mkdir(target,{recursive:true});
      else{
        await mkdir(path.dirname(target),{recursive:true});
        await writeFile(target,bytes);
      }
    }
    const result=await indexCourseWorkspace(store,course.id);
    const hasNote=name===subjects[1];
    assert.equal(result.documents,hasNote?35:34);
    assert.equal(result.searchable,hasNote?33:32);
    assert.equal(result.otherWithoutText,2);
    const current=store.getCourse(course.id);
    const index=await readFile(path.join(course.workDir,'INDEX.md'),'utf8');
    if(hasNote)assert.ok(index.includes('__MACOSX/手工保留.md'));
    else assert.doesNotMatch(index,/__MACOSX/);
    assert.doesNotMatch(index,/__MACOSX\/空目录|\.DS_Store|\._随堂/);
    assert.deepEqual(result.emptyDirectories,['待补讲义']);
    assert.equal(result.skipped,3);
    assert.equal((await directoryState(current)).entries.length,result.documents);
    for(const file of current.materials){
      const relative=file.locations[0].relative;
      assert.equal(file.sha256,hash(members[name+'/'+relative]),relative);
      assert.ok(index.includes(relative),relative);
    }
  }
});

test('金融讲义改名、回收后重复登记，新增数与实际目录一致，另一科仍可正常阅读',async t=>{
  const store=await emptyStore(t);
  const {course,teacher}=await store.createCourse({name:'金融学'});
  const {course:other}=await store.createCourse({name:'经济学'});
  const title='利率 (1).md', revised='期末复习 利率.md', text='假设存入 100 元，一年后取回 103 元。';
  const folder=path.join(course.workDir,'materials');
  const register=()=>registerCourseMaterials(store,teacher,{courseId:course.id,workPath:folder});
  for(const item of [course,other]){
    const dir=path.join(item.workDir,'materials');
    await mkdir(dir,{recursive:true});
    await writeFile(path.join(dir,title),text);
    await indexCourseWorkspace(store,item.id);
  }
  const current=()=>store.getCourse(course.id);
  const old=current().materials[0];
  await rename(path.join(folder,title),path.join(folder,revised));
  assert.equal((await register()).registered,1);
  const renamed=current().materials[0];
  assert.notEqual(renamed.id,old.id);
  assert.equal(renamed.sha256,old.sha256);
  assert.deepEqual((await directoryState(current())).entries.map(f=>f.name),[revised]);
  const activeIndex=async()=>(await readFile(path.join(course.workDir,'INDEX.md'),'utf8')).split('## 来源目录中的旧版本')[0];
  assert.ok(!(await activeIndex()).includes(title));
  assert.ok((await activeIndex()).includes(revised));
  assert.equal((await readPage(store,{courseId:course.id,id:old.id})).text,text);
  await directoryAction(store,course.id,{action:'trashFile',id:renamed.id});
  const repeated=await register();
  assert.equal(repeated.duplicate,true);
  assert.equal(repeated.registered,0);
  assert.equal(repeated.retainedInTrash,1);
  const {health}=await courseLibrary(store,course.id);
  assert.deepEqual([health.searchable,health.inTrash],[0,1]);
  assert.deepEqual([repeated.searchable,repeated.otherWithoutText],[0,0]);
  await writeFile(path.join(folder,revised),'原路径换了一份新讲义。');
  await writeFile(path.join(folder,'补充题.md'),'计算一年的利息。');
  const updated=await register();
  assert.equal(updated.registered,1);
  const again=await register();
  assert.equal(again.registered,0);
  for(const receipt of [updated,again]){
    assert.equal(receipt.retainedInTrash,1);
    assert.equal(receipt.newDocuments+receipt.duplicateDocuments+receipt.retainedInTrash,receipt.documents);
    assert.deepEqual([receipt.searchable,receipt.otherWithoutText],[1,0]);
  }
  assert.deepEqual((await directoryState(current())).entries.map(f=>f.name),['补充题.md']);
  assert.ok(!(await activeIndex()).includes(revised));
  assert.deepEqual(store.getMaterialTrash(course.id).map(f=>f.id),[renamed.id]);
  const untouched=store.getCourse(other.id);
  assert.deepEqual(untouched.materials.map(f=>f.name),[title]);
  assert.equal((await readPage(store,{courseId:other.id,id:untouched.materials[0].id})).text,text);
  await assert.rejects(readPage(store,{courseId:other.id,id:renamed.id}),{status:404});
});

test('微观经济学与概率统计同名同路径，跨课索引、原件和换版独立',async t=>{
  const store=await emptyStore(t);
  const members=unzipSync(mixedCourseZip()), targets=[];
  for(const {name} of mixedCourses){
    const {course}=await store.createCourse({name});
    targets.push(course);
    for(const [member,bytes] of Object.entries(members)){
      if(!member.startsWith(name+'/'))continue;
      const target=path.join(course.workDir,'materials',member.slice(name.length+1));
      await mkdir(path.dirname(target),{recursive:true});
      await writeFile(target,bytes);
    }
    const result=await indexCourseWorkspace(store,course.id);
    assert.deepEqual([result.documents,result.skipped],[5,2]);
    const {health}=await courseLibrary(store,course.id);
    assert.deepEqual(health.skippedSources,[{id:result.id,name:'materials',skipped:2}]);
    assert.ok(!JSON.stringify(health).includes(course.workDir));
  }
  const index=course=>readFile(path.join(course.workDir,'INDEX.md'),'utf8');
  for(const [i,course] of targets.entries()){
    const {files,marker}=mixedCourses[i], other=mixedCourses[1-i];
    const catalog=await index(course);
    const {materials}=store.getCourse(course.id);
    assert.deepEqual(materials.map(f=>f.locations[0].relative).sort(),Object.keys(files).sort());
    for(const file of materials){
      const relative=file.locations[0].relative;
      assert.equal(hash(await readFile(file.path)),hash(files[relative]));
      assert.ok(catalog.includes(relative) && catalog.includes(file.sha256));
      if(files[relative].includes(marker)){
        assert.ok((await readPage(store,{courseId:course.id,id:file.id})).text.includes(marker));
      }
      await assert.rejects(readPage(store,{courseId:targets[1-i].id,id:file.id}),{status:404});
    }
    for(const text of Object.values(other.files)){
      if(!Object.values(files).includes(text))assert.ok(!catalog.includes(hash(text)));
    }
  }
  const before=await index(targets[1]);
  await writeFile(path.join(targets[0].workDir,'materials','02 习题','期末复习题.md'),'补充一道成本题。');
  assert.equal((await indexCourseWorkspace(store,targets[0].id)).changes.changed,1);
  assert.equal(await index(targets[1]),before);
});
