import {strToU8,zipSync} from 'fflate';

// Original synthetic inputs. Each course includes one original without searchable text.
const observation='# 两次读数\n\n上午 18 度，下午 23 度。\n\n- 画出温度变化图\n- 标出温差\n';
export const courses=[
  {name:'校园气象',originalOnly:'边界/空文件.txt',files:{
    '第一章/讲义.md':observation,
    '第二章/讲义.md':observation,
    '数据/记录.csv':'时段,温度\n上午,18\n下午,23\n',
    '附录/讲义]修订 #1%.md':'# 补记\n傍晚再读一次，温度为 20 度。\n',
    '边界/空文件.txt':'',
  }},
  {name:'纸桥实验',originalOnly:'边界/未知格式.xyz',files:{
    '第一章/讲义.md':'# 对折纸桥\n\n把纸折成不同形状，逐枚放上垫片，记录第一次弯曲时的数量。\n',
    '数据/记录.csv':'折数,垫片数量\n1,3\n2,7\n',
    '边界/未知格式.xyz':'synthetic sample',
  }},
];

function pack(subjects,includeMetadata=false){
  const entries={};
  for(const {name,files} of subjects){
    for(const [relative,text] of Object.entries(files))entries[name+'/'+relative]=strToU8(text);
    if(includeMetadata){
      entries[name+'/.DS_Store']=strToU8('synthetic metadata');
      entries[name+'/__MACOSX/._第一章.md']=strToU8('synthetic metadata');
    }
  }
  return zipSync(entries,{mtime:new Date(2000,0,1)});
}

// These courses intentionally share paths and one byte-identical worksheet.
const worksheet='组别,观测值\n甲,12\n乙,18\n';
export const mixedCourses=[
  {name:'微观经济学',marker:'边际收益',files:{
    '01 课堂讲义/第一章 课堂笔记.md':'# 供给决策\n多卖一份点心时，边际收益是多少？',
    '01 课堂讲义/第三周（补充）.md':'用虚构的摊位记录画出需求曲线。',
    '02 习题/期末复习题.md':'单价从六元降到五元，销量从十份增加到十三份。比较总收入。',
    '数据/实验数据.csv':worksheet,
    '待补充/空笔记.txt':'',
  }},
  {name:'概率论与数理统计',marker:'样本均值',files:{
    '01 课堂讲义/第一章 课堂笔记.md':'# 两次测量\n用两次测量的样本均值估计总体均值。',
    '01 课堂讲义/第三周（补充）.md':'重复抽样并比较均值的波动。',
    '02 习题/期末复习题.md':'两次独立抽签，每次抽到红签的概率均为四分之一。求至少一次抽到红签的概率。',
    '数据/实验数据.csv':worksheet,
    '附录/公式 [修订版].md':'两个读数的平均值等于它们的和除以二。',
  }},
];

export const standardCourseZip=()=>pack(courses);
export const mixedCourseZip=()=>pack(mixedCourses,true);

// 28 Dec – 3 Jan: 600 minutes of work against a 420-minute study week.
export function examWeek(courseIds){
  const dates=['2026-12-31','2026-12-28','2027-01-01','2027-01-03','2027-01-02'];
  const minutes=[[45,45,45,45],[60,45,60,45,30],[60,60,60]];
  return minutes.flatMap((durations,i)=>durations.map((duration,j)=>({
    id:'exam-'+i+'-'+j,courseId:courseIds[i],duration,
    title:['复习错题','整理笔记','计时练习','核对答案','补做练习'][j],
    scheduledDate:dates[j],dueDate:['2027-01-05','2027-01-07','2027-01-09'][i],
  })));
}
