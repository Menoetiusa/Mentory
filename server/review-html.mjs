// Only accepts report cells and list entries escaped by review-report.mjs.
// All styles travel with the file. No script, font download or remote media.
const styles=`
*{box-sizing:border-box}
body{margin:0;background:#f2f4fb;color:#212645;font:15px/1.7 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
main{max-width:910px;margin:32px auto;background:white;padding:40px 50px;border-radius:20px;box-shadow:0 12px 48px #2422650c}
header{border-top:4px solid #6253d2;padding-top:18px}
.brand,header div{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.brand{font-weight:750;font-size:20px;color:#5343be;letter-spacing:-.04em}
.brand:before{content:"";width:18px;height:19px;border-radius:5px;background:linear-gradient(120deg,#455bc4 47%,transparent 48% 53%,#8663df 54%)}
h1,h2,p,dl,dd,ul{margin:0}
h1{font-size:clamp(26px,4vw,36px);line-height:1.3;margin:20px 0 5px;letter-spacing:-.03em}
h1 span{color:#6253c4;font-size:.68em;font-weight:550}
p,footer,dt,.print{color:#5c647e;font-size:13px}
dl{display:grid;grid-template-columns:repeat(4,1fr);background:#f2f3ff;border:1px solid #dee1f8;border-radius:14px;margin:20px 0 8px;padding:16px 0;gap:12px 0}
dl div{display:block;padding:0 18px;border-left:1px solid #d8dcf4}
dl div:first-child{border:0}
dd{font-size:26px;font-weight:650;color:#44369d;line-height:1.35}
section{margin-top:25px}
h2{display:flex;align-items:center;gap:10px;font-size:18px;line-height:1.6;margin-bottom:6px;break-after:avoid}
h2 small{font-size:12px;letter-spacing:.06em;color:#6754c7}
table{border-collapse:collapse;width:100%;table-layout:fixed;margin:10px 0;text-align:right}
th,td{padding:8px 10px;border-bottom:1px solid #e3e6f1}
th{background:#f6f7fc;color:#545a73;font-size:13px}
:is(th,td):first-child{text-align:left;width:32%}
a{color:#4b40a9;text-decoration:underline;text-underline-offset:3px;text-decoration-color:#b4b2e7}
ul{list-style:none;padding:0}
li{padding:6px 0 6px 18px;position:relative}
li:before{content:"";position:absolute;top:1.05em;left:1px;width:6px;height:6px;background:#7662c8;border-radius:50%}
li+li{border-top:1px solid #eff0f7}
li,tr,header{break-inside:avoid}
strong{color:#5043ab}
.actions{background:#f7f7ff;border:1px solid #dedff6;border-radius:14px;padding:16px 20px}
.actions li{padding-left:0}
.actions li:before{display:none}
label{display:flex;align-items:baseline;gap:10px;cursor:pointer}
input{accent-color:#5a4fc0;width:16px;height:16px;flex:none;margin:0;align-self:flex-start;margin-top:.3em}
input:checked+span{text-decoration:line-through;color:#68718b}
footer{border-top:1px solid #e1e4ef;margin-top:24px;padding-top:12px}
@media screen and (max-width:720px){
 main{margin:0;padding:18px;border-radius:0}body{font-size:14px}
 dl{grid-template-columns:1fr 1fr}dl div:nth-child(3){border:0}
 .print{font-size:11px}th,td{font-size:12px;padding:6px 3px}
 :is(th,td):first-child{width:27%}.actions{padding:12px}
}
@page{size:A4;margin:13mm 15mm}
@media print{
 body,main{background:white;margin:0;padding:0;box-shadow:none;font-size:10pt;line-height:1.5}
 .print{display:none}header{padding-top:6px}.brand{font-size:15pt}.brand:before,dl,th,.actions{print-color-adjust:exact}
 h1{font-size:20pt;margin:6px 0 3px}
 dl{margin:9px 0 4px;padding:7px 0}dd{font-size:16pt}
 section{margin-top:12px}section>p:first-of-type{break-after:avoid}h2{font-size:12pt;margin-bottom:2px}
 p,dt,footer,th{font-size:9pt}table{margin:4px 0}th,td{padding:4px 7px}
 li{padding-block:3px}li:before{top:.8em;border:2px solid #6054ae}
 .actions{padding:8px 12px}footer{padding-top:6px;margin-top:12px}a{color:inherit;text-decoration:none}
}`;

export function reviewHtml({scope,period,activeDays,turns,completion,recordCount,footprintText,rows,policy,sections,footer}){
  const metrics=[['活跃天数',activeDays],['有效对话',turns],['学习记录',recordCount],['勾选 / 排期',completion]];
  const table=rows.length?`<table><thead><tr><th>课程与记录</th><th>活跃天数</th><th>对话轮数</th><th>学习记录</th><th>勾选 / 排期</th></tr></thead>
    <tbody>${rows.map(row=>'<tr>'+row.map(value=>'<td>'+value+'</td>').join('')+'</tr>').join('')}</tbody></table>`:'<p>暂无课程或学习活动。</p>';
  const list=({title,items,note,empty,check,after},i)=>`
    <section${check?' class="actions"':''}>
      <h2><small>0${i+2}</small>${title}</h2>${note?'<p>'+note+'</p>':''}
      ${items.length?'<ul>'+items.map(item=>'<li>'+(check?'<label><input type="checkbox"><span>'+item+'</span></label>':item)+'</li>').join('')+'</ul>':'<p>'+empty+'</p>'}
      ${after||''}${check && items.length?'<p>勾选仅供本次查看或打印，不会修改学习安排。</p>':''}
    </section>`;
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>阶段复盘简报 · ${scope}</title><style>${styles}</style></head>
<body><main>
  <header>
    <div><span class="brand">Mentory</span><span class="print">打印或存为 PDF　⌘ / Ctrl + P</span></div>
    <h1>阶段复盘简报 <span>· ${scope}</span></h1><p>统计周期　${period}</p>
    <dl>${metrics.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+value+'</dd></div>').join('')}</dl>
    <p>${footprintText}</p>
  </header>
  <section><h2><small>01</small>各科学习与排期</h2>${table}<p>${policy}</p></section>
  ${sections.map(list).join('')}
  <footer>${footer}</footer>
</main></body></html>\n`;
}
