# 双科资料包离线核验

在仓库根目录用 Node.js 24.9 以上版本运行，依赖沿用项目锁文件。样本由项目内原创短文和虚构读数组成，随仓库许可证提供。没有教材摘录、扫描件、个人信息或外部下载。

```sh
TMPDIR=/tmp node --test tests/standard-course-import.test.mjs
```

测试在内存中生成 ZIP，按课程名把已知成员写入两个新课程各自的 materials 目录，再调用课程工作区的登记入口。课程名只用于测试分配。学生上传、授权交接和原消息下载另用以下命令检查。

```sh
TMPDIR=/tmp node --test tests/attachment-archive-reader.test.mjs tests/course-workspace-handoff.test.mjs
```

| 课程 | 路径数 | 不同摘要数 | 可检索路径 | 仅原件 |
| --- | ---: | ---: | ---: | --- |
| 校园气象 | 5 | 4 | 4 | 空文本 |
| 纸桥实验 | 3 | 3 | 2 | 未知格式 |

按课程逐条比对相对路径、原件字节的 SHA-256 与 INDEX.md。两份相同讲义有各自的编号，重登同包不增加条目。两科第一章的讲义同名、内容不同，错课读取应返回 404。气象讲义换版后只有一条路径变化，旧编号仍读回原文。

如需手工核对，可在新的临时目录生成同一份 ZIP。

```sh
out=$(mktemp -d)
node --input-type=module -e "import {standardCourseZip} from './tests/fixtures/standard-course-pack.mjs'; import {writeFileSync} from 'node:fs'; writeFileSync(process.argv[1],standardCourseZip(),{flag:'wx'})" "$out/courses.zip"
echo "$out/courses.zip"
```

## 期末边界复验

同一条资料测试命令还会单独生成约 4 MiB 的微观经济学与公司金融合包，所有讲义、读数和系统杂项均为合成样本。测试按明确的课程前缀解出成员，不评估自动猜测课程归属。

- 两科分别登记 34 和 35 份资料。每科有 32 份嵌套讲义、一个空文本和一个二进制原件。金融课另有一份放在 __MACOSX 下的普通笔记，应保留。每科跳过 .DS_Store、点下划线开头的元数据文件和一条空的系统目录，保留普通空目录。
- 将同名同内容讲义放进两科，只改金融课的文件名。旧引用可读，当前目录只显示新名。移入回收站后重登应新增 0 份。原路径换版并另加一道题时只新增 1 份，回收路径在登记回执的 retainedInTrash 中单列，不计入当前可检索资料。

另用下列命令验证周日跨年到周一的安排、空足迹和连续学习天数。

```sh
TMPDIR=/tmp node --test tests/heatmap-footprint.test.mjs tests/planning.test.mjs
```

## 五分钟冷启动复核

使用项目已备好的 Playwright、Chromium 和项目内 Python 3 虚拟环境。若尚无虚拟环境，可用 `uv venv --offline --python /usr/bin/python3 .venv` 创建。以下脚本用独立端口和新学习空间，模型回复由本地测试程序提供。只解包脚本自己生成的 ZIP，无需真实密钥。

```sh
TMPDIR=/tmp PATH="$PWD/.venv/bin:$PATH" node tests/library-planner-cold-start-browser.mjs
```

1. 第 1 分钟，打开班主任概览，确认足迹是 0 天，日历有 53 列。建微观经济学、概率论与数理统计、公司金融三门课。
2. 第 2 分钟，上传微观和概率合包，分两轮指定各自的目录，第二轮从班主任资料引用原包。核对原消息下载的 SHA-256。上传 ZIP 本身只保存原件。
3. 第 3 分钟，分别展开课程文件里的导入体检摘要。微观 5 份中 4 份可检索、1 份空文件，概率 5 份均可检索。每科归档时跳过两项系统文件。搜索“第一章”，原文应分别有“边际收益”和“样本均值”。摘要按当前资料统计，跳过明细来自归档时的记录，单次归课回执不作为历史累计。
4. 第 4 分钟，查看 2026 年 12 月 28 日至 2027 年 1 月 3 日的 12 项任务。共 600 分钟，比示例预算 420 分钟多 180 分钟。预算仅作核验参照，未自动删减任务。跳到 12 月 31 日，确认三科各一项并显示用时。
5. 第 5 分钟，勾选微观任务，刷新后回到班主任概览。任务状态应保存，勾选不额外增加学习足迹。

要单独取出原创合包，可在仓库根目录运行以下命令。用本页第一条单测命令核对两课的目录、索引及单科换版。

```sh
out=$(mktemp -d)
node --input-type=module -e "import {mixedCourseZip} from './tests/fixtures/standard-course-pack.mjs'; import {writeFileSync} from 'node:fs'; writeFileSync(process.argv[1],mixedCourseZip(),{flag:'wx'})" "$out/mixed.zip"
echo "$out/mixed.zip"
```
