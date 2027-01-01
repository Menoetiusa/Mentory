import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createApp} from '../server/app.mjs';

const root=path.resolve('.');
const output=await mkdtemp(path.join(root,'test-results','board-passage-'));
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(root,'.tools/browsers');
const {chromium}=createRequire(import.meta.url)('../.tools/node_modules/playwright');
const app=await createApp({root,host:'127.0.0.1',port:0,previousPort:0,dataDir:path.join(output,'workspace'),
  mock:true,lessonReview:false,keyFile:''});
const base=await app.listen();
assert.notEqual(new URL(base).port,'3210');
const browser=await chromium.launch();

try {
  const {teacher}=await app.store.createCourse({name:'概率统计（合成）',teacherName:'概率统计老师'});
  const board=app.store.getBoard(teacher.id),active=board.pages[0];
  const block={id:'boundary',type:'html',title:'分支和定义域',html:
    '<p>在不跨过奇点时继续。</p><p>在不跨过奇点时继续。 比较 <b>两条支</b> $u=x+y$ 后再积分。</p>'};
  const formula={id:'jacobian',type:'markdown',title:'雅可比',markdown:'$$\nJ=-1\n$$'};
  const disclosure={id:'conditions',type:'html',title:'其他分支',html:
    '<p class="lead">已知两点在同一区间。</p><details><summary>展开提示</summary><div class="katex-display"><p class="inside">先用 $x&lt;y$ 再切分。</p></div></details><p class="tail">最后对称处理。</p>'};
  const step='<p class="repeat">约束 $p_1x_1+p_2x_2=m$ 代入后求导。</p>';
  disclosure.html+='<details><summary>一阶条件</summary>'+step+step+'</details>';
  active.blocks=[block,formula,disclosure];
  await app.store.saveBoard(teacher.id,board,{expectedVersion:board.version});
  const context=await browser.newContext({viewport:{width:1560,height:1000},serviceWorkers:'block'});
  const blocked=[],errors=[];
  await context.route(/^https?:/,route=>{
    if(new URL(route.request().url()).origin===base)return route.continue();
    blocked.push(route.request().url());
    return route.abort('blockedbyclient');
  });
  const page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(9000);
  const draft=page.locator('#message-input');
  const chip=page.locator('[data-board-reference-chip]');
  const quote=page.getByRole('button',{name:'引用到对话',exact:true});
  const proof=page.locator('#board-viewport [data-block-id=boundary]');
  const paragraph=proof.locator('.board-prose p').nth(1);
  const wholeFormula=page.locator('#board-viewport [data-block-id=jacobian] button[data-board-quote-formula]');
  const details=page.locator('#board-viewport [data-block-id=conditions]');
  const input='为什么分支写成这样，跟雅可比的符号有什么关系？';
  await page.goto(base+'/#chat/'+encodeURIComponent(teacher.id));
  await draft.fill(input);

  async function dragPassage() {
    const positions=await paragraph.evaluate(p=>{
      const flat=[...p.childNodes];
      const first=flat[0], last=flat.at(-1);
      const caret=(node,offset)=>{
        const range=document.createRange();
        range.setStart(node,offset);range.collapse(true);
        const rect=range.getBoundingClientRect();
        return {x:rect.left+.35,y:(rect.top+rect.bottom)/2};
      };
      return {start:caret(first,1),end:caret(last,2)};
    });
    await page.mouse.move(positions.start.x,positions.start.y);
    await page.mouse.down();
    await page.mouse.move(positions.end.x,positions.end.y,{steps:12});
    await page.mouse.up();
    await quote.waitFor();
    assert.match(await page.evaluate(()=>window.getSelection().toString()),/^不跨过奇点时继续/);
  }
  await dragPassage();
  assert.equal(await proof.locator('.board-quote-button').evaluate(button=>getComputedStyle(button).opacity),'0');
  await page.screenshot({path:path.join(output,'selection.png')});
  await quote.click();
  await chip.getByText(/板书选文/).waitFor();
  assert.equal(await draft.inputValue(),input);
  assert.equal(await draft.evaluate(el=>el===document.activeElement),true);

  // Re-selecting exactly the same excerpt keeps its original slot.
  await dragPassage();
  await quote.click();
  await page.waitForFunction(()=>document.activeElement?.id==='message-input');
  assert.equal(await chip.count(),1);
  await wholeFormula.focus();
  await wholeFormula.press('Enter');
  await chip.getByText(/板书公式/).waitFor();
  assert.equal(await chip.count(),2);
  await page.reload();
  await chip.nth(1).waitFor();
  assert.equal(await draft.inputValue(),input);
  await page.getByRole('button',{name:'移除第 2 处板书引用'}).click();
  assert.equal(await chip.count(),1);
  await wholeFormula.focus();
  await wholeFormula.press('Enter');
  await chip.nth(1).waitFor();

  // A DOM range spanning a closed disclosure includes its concealed DOM.
  // The browser implication is weaker than explicit selection of the text.
  await details.scrollIntoViewIfNeeded();
  const collapsed=await details.evaluate(async block=>{
    const lead=block.querySelector('.lead').firstChild;
    const tail=block.querySelector('.tail').firstChild;
    const range=document.createRange();
    range.setStart(lead,1);range.setEnd(tail,2);
    const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return range.toString();
  });
  assert.match(collapsed,/先用/);
  assert.equal(await quote.isVisible(),false);
  await details.getByText('展开提示',{exact:true}).click();
  await details.locator('.inside').evaluate(element=>{
    const range=document.createRange();range.selectNodeContents(element);
    const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
  });
  await quote.click();
  await chip.nth(2).waitFor();

  const receipt=page.waitForResponse(res=>res.url()===base+'/api/messages'&&res.request().method()==='POST');
  await page.locator('#send-button').click();
  const response=await receipt;
  assert.equal(response.ok(),true,await response.text());
  const {runId}=await response.json();
  const {userMessageId,assistantMessageId}=app.store.getRun(runId);
  const original=app.store.getMessage(teacher.id,userMessageId);
  assert.equal(original.boardReferences.length,3);
  const [source,identity,revealed]=original.boardReferences;
  assert.equal(source.passage.quote,'不跨过奇点时继续。 比较 两条支 \\(u=x+y\\) 后');
  assert.deepEqual(identity.formula,{ordinal:1,tex:'J=-1'});
  assert.equal(revealed.passage.quote,'先用 \\(x<y\\) 再切分。');
  const user=page.locator('[data-message-id="'+userMessageId+'"] [data-board-reference-link]');
  const reply=page.locator('[data-message-id="'+assistantMessageId+'"] [data-board-reference-link]');
  await reply.nth(1).waitFor();
  assert.equal(await user.count(),3);
  await draft.waitFor();
  await page.waitForFunction(()=>!document.querySelector('#message-input').disabled);

  const fresh=app.store.getBoard(teacher.id);
  const sheet=fresh.pages.find(p=>p.id===active.id);
  sheet.blocks.find(item=>item.id===block.id).html='<p>老师已经换了一份说明。</p>';
  sheet.blocks.find(item=>item.id===formula.id).markdown='$$\nJ=+1\n$$';
  const saved=await app.store.saveBoard(teacher.id,fresh,{expectedVersion:fresh.version});
  app.emit({type:'board',teacherId:teacher.id,version:saved.version});
  await proof.getByText('老师已经换了一份说明。').waitFor();

  await reply.first().click();
  const dialog=page.getByRole('dialog',{name:'提问时引用的板书'});
  await dialog.waitFor();
  await page.waitForFunction(()=>CSS.highlights.has('board-reference-passage'));
  const focused=await page.evaluate(()=>{
    const [range]=CSS.highlights.get('board-reference-passage');
    const start=range.startContainer.parentElement;
    return {text:start.textContent,previous:start.previousElementSibling.textContent,start:range.startOffset};
  });
  assert.equal(focused.previous,'在不跨过奇点时继续。');
  assert.match(focused.text,/比较/);
  assert.equal(focused.start,1);
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await reply.nth(2).click();
  await dialog.locator('[data-block-id=conditions] details[open] .inside').waitFor();
  await page.waitForFunction(()=>CSS.highlights.has('board-reference-passage'));
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await page.waitForFunction(()=>!CSS.highlights.has('board-reference-passage'));
  await user.nth(1).click();
  const archivedFormula=dialog.locator('.board-reference-formula-target');
  await archivedFormula.waitFor();
  assert.equal((await archivedFormula.getAttribute('data-tex')).trim(),'J=-1');
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  const question='同样的预算约束在第二处怎么用？';
  await draft.fill(question);
  await details.getByText('一阶条件',{exact:true}).click();
  const rows=details.locator('.repeat');
  for(const [index,count] of [[1,1],[0,2],[1,2]]){
    await rows.nth(index).scrollIntoViewIfNeeded();
    await rows.nth(index).evaluate(row=>{
      const selection=getSelection();
      selection.setBaseAndExtent(row.lastChild,row.lastChild.length,row.firstChild,0);
    });
    await quote.click();
    await chip.nth(count-1).waitFor();
    await page.waitForFunction(()=>document.activeElement?.id==='message-input');
    assert.equal(await chip.count(),count);
  }
  await page.reload();
  await chip.nth(1).waitFor();
  assert.equal(await draft.inputValue(),question);
  assert.equal(await chip.count(),2);
  const sent=page.waitForResponse(res=>res.url()===base+'/api/messages'&&res.request().method()==='POST');
  await page.locator('#send-button').click();
  const replyData=await sent;
  assert.equal(replyData.ok(),true,await replyData.text());
  const nextRun=app.store.getRun((await replyData.json()).runId);
  const refs=app.store.getMessage(teacher.id,nextRun.userMessageId).boardReferences;
  assert.equal(refs.length,2);
  assert.equal(refs[0].passage.quote,'约束 \\(p_1x_1+p_2x_2=m\\) 代入后求导。');
  assert.equal(refs[0].passage.quote,refs[1].passage.quote);
  assert.ok(refs[0].passage.start>refs[1].passage.start);
  const links=page.locator('[data-message-id="'+nextRun.userMessageId+'"] [data-board-reference-link]');
  for(const index of [0,1]){
    await links.nth(index).click();
    await page.waitForFunction(()=>CSS.highlights.has('board-reference-passage'));
    assert.ok(await dialog.locator('.repeat').nth(1-index).evaluate(row=>{
      const [range]=CSS.highlights.get('board-reference-passage');
      const rect=range.getBoundingClientRect(),view=row.closest('.history-viewport').getBoundingClientRect();
      return row.contains(range.startContainer) && row.contains(range.endContainer)
        && row.closest('details').open && rect.height>0 && rect.top>=view.top && rect.bottom<=view.bottom;
    }));
    await page.keyboard.press('Escape');
    // A role locator stops matching a hidden dialog before its close handler
    // clears the highlight. Wait for the actual DOM node to be removed.
    await page.locator('dialog.board-history').waitFor({state:'detached'});
    assert.ok(await page.evaluate(()=>!CSS.highlights.has('board-reference-passage')));
  }
  for(const width of [1560,390]){
    await page.setViewportSize({width,height:844});
    await page.evaluate(async()=>{
      const {openBoardHistory}=await import('/board-history.js');
      const {boardReferenceHash}=await import('/board-reference.js');
      const {emptyBoard}=await import('/board.js');
      const board=emptyBoard(),sheet=board.pages[0];
      const block={id:'nested',type:'html',html:
        '<p>$$J=-1$$</p><details><summary>第二步</summary><details><summary>推导</summary>$$J=-1$$</details></details>'+
        '<details><summary>第三步</summary>其他内容</details>'};
      sheet.blocks.push(block);
      openBoardHistory({submission:{board},reference:{pageId:sheet.id,blockId:block.id,
        sourceHash:await boardReferenceHash(block),formula:{ordinal:2,tex:'J=-1'}}});
    });
    await archivedFormula.waitFor({timeout:5000});
    assert.deepEqual(await dialog.locator('details').evaluateAll(nodes=>nodes.map(n=>n.open)),[true,true,false]);
    assert.ok(await archivedFormula.evaluate(el=>{
      const rect=el.getBoundingClientRect(),view=el.closest('.history-viewport').getBoundingClientRect();
      return el.closest('details details') && rect.top>=view.top && rect.bottom<=view.bottom;
    }));
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(blocked,[]);
  await writeFile(path.join(output,'summary.json'),JSON.stringify({source,identity,revealed,focused,errors,blocked},null,2)+'\n');
  console.log('原生拖选、历史 HTML 混排、两处草稿回放及历史精确定位通过。\n复验记录 '+output);
} finally {
  await browser.close();
  await app.close();
}
