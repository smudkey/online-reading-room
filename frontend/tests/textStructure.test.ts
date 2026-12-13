import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildTextStructure,insertPdfFigures,mergeTextOutline} from '../src/textStructure.ts';

test('native directory labels replace inferred headings at the same source destination',()=>{
 const inferred=[{label:'Chapter One',section:0,paragraph:1,offset:0,level:1},{label:'Subheading',section:0,paragraph:43,offset:0,level:2},{label:'Extra heading',section:0,paragraph:60,offset:0,level:2}];
 const native=[{label:'Native chapter label',section:0,paragraph:1,level:1,href:'OPS/chapter.xhtml#chapter'},{label:'Native subtitle label',section:0,paragraph:43,level:2,href:'OPS/chapter.xhtml#sub'}];
 const result=mergeTextOutline(inferred,native);
 assert.deepEqual(result.map(item=>item.label),['Native chapter label','Native subtitle label','Extra heading']);
 assert.equal(result[1].href,'OPS/chapter.xhtml#sub');
 assert.deepEqual(mergeTextOutline(inferred,undefined),inferred);
});

test('native outline fallback resolves heading offsets and retains distinct same-paragraph targets',()=>{
 const inferred=[{label:'Heading',section:0,paragraph:4,offset:3,level:2}];
 const result=mergeTextOutline(inferred,[{label:'Heading',section:0,level:2},{label:'Subtarget',section:0,paragraph:4,offset:20,level:3}]);
 assert.deepEqual(result.map(item=>[item.paragraph,item.offset]),[[4,3],[4,20]]);
});

test('repeated heading labels at different source positions remain independent directory entries',()=>{
 const inferred=[{label:'Summary',section:0,paragraph:4,offset:3,level:2},{label:'Summary',section:0,paragraph:40,offset:0,level:2}];
 assert.deepEqual(mergeTextOutline(inferred,[{label:'Summary',section:0,paragraph:4,offset:3,level:2}]).map(item=>[item.paragraph,item.offset]),[[4,3],[40,0]]);
 assert.deepEqual(mergeTextOutline(inferred,[{label:'Summary',section:0,paragraph:40,level:2}]).map(item=>[item.paragraph,item.offset]),[[4,3],[40,0]]);
 assert.deepEqual(mergeTextOutline(inferred,[{label:'Summary',section:0,level:2}]).map(item=>[item.paragraph,item.offset]),[[4,3],[40,0]]);
});

const section = (text: string, n = 0) => ({n, title: '', text});
const source = (text: string, format = 'txt') => buildTextStructure([section(text)], 'Book', format).blocks.filter(block => block.paragraph >= 0);

test('the supported markdown extension keeps the same document structure as md', () => {
  const text='# Source title\n\n## Chapter\n\n- A list item\n\n```text\nsource code\n```';
  assert.deepEqual(buildTextStructure([section(text)],'Book','markdown'),buildTextStructure([section(text)],'Book','md'));
});

test('native inline separators preserve joined words and heading labels', () => {
 const sections=[{...section('Hyper\nText\ninter\nnational\ntrade'),structure:[
  {paragraph:0,kind:'heading' as const,level:1,group:'title'},
  {paragraph:1,kind:'heading' as const,level:1,group:'title',separator:''},
  {paragraph:2,kind:'paragraph' as const,group:'body'},
  {paragraph:3,kind:'paragraph' as const,group:'body',separator:''},
  {paragraph:4,kind:'paragraph' as const,group:'body',separator:' '},
 ]}];
 const model=buildTextStructure(sections,'Book','epub');
 assert.equal(model.outline.find(item=>item.paragraph===0)?.label,'HyperText');
 assert.deepEqual(model.blocks.filter(block=>block.paragraph>=2).map(block=>(block as any).separator),[undefined,'',' ']);
});

test('a Markdown source title does not get a duplicate synthetic book title', () => {
 const model=buildTextStructure([section('# Source Title\n\n## Chapter\n\nBody.')],'Source Title','md');
 assert.equal(model.blocks[0].paragraph,0);
 assert.equal(model.outline.filter(item=>item.label==='Source Title').length,1);
});

test('canonical source strings and paragraph identities survive structural analysis', () => {
  const text = '  开头  \n\n第二段\n \n第三段\r\n末段';
  const result = buildTextStructure([section(text, 7)], 'Book', 'txt');
  assert.deepEqual(result.blocks.filter(block => block.paragraph >= 0).map(({section, paragraph, text}) => ({section, paragraph, text})), text.split(/\n+/).filter(Boolean).map((text, paragraph) => ({section: 7, paragraph, text})));
  assert.equal(result.blocks[0].paragraph, -1);
  assert.equal(result.blocks[0].text, 'Book');
});

test('synthetic title follows the previous title rule and empty sections keep the reader placeholder', () => {
  assert.equal(buildTextStructure([section('Book\n正文')], 'Book', 'txt').blocks[0].paragraph, 0);
  assert.equal(buildTextStructure([section('Book\n正文')], 'Book', 'pdf').blocks[0].paragraph, -1);
  const missing = buildTextStructure([section('', 3)], 'Book', 'epub').blocks[1];
  assert.equal(missing.missing, true);
  assert.equal(missing.text, '这一部分尚无可用文字。可切换原页阅读，或完成文字识别后重新打开。');
  assert.deepEqual([missing.section, missing.paragraph], [3, 0]);
});

test('Chinese chapter and subheading hierarchy supplies a short real outline', () => {
  const result = buildTextStructure([section('第一部 起点\n第一章 初见\n第一节 约定\n一、背景\n（一）起因\n1.2 方法\n1.2.3 细节\n这是正文，第一章介绍的事情还没有结束。\n1. 这是编号项目。')], 'Book', 'txt');
  assert.deepEqual(result.outline.filter(item => item.paragraph >= 0).map(item => [item.label, item.level, item.paragraph]), [['第一部 起点', 1, 0], ['第一章 初见', 2, 1], ['第一节 约定', 3, 2], ['一、背景', 3, 3], ['（一）起因', 4, 4], ['1.2 方法', 2, 5], ['1.2.3 细节', 3, 6]]);
  assert.equal(result.blocks.at(-2)?.kind, 'paragraph');
  assert.equal(result.blocks.at(-1)?.kind, 'list');
});

test('long body sentences and numeric lists never become TOC entries', () => {
  const text = '第一章介绍了许多内容，这句话是正文而不是章节标题。\n1. 购买牛奶\n2. 带回家\n1.2 这是一个相当长的正文句子，包含许多细节，并且显然不是一个适合出现在目录中的简短标题。\n普通正文';
  assert.equal(buildTextStructure([section(text)], 'Book', 'txt').outline.filter(item => item.paragraph >= 0).length, 0);
});

test('Markdown markers are hidden by offsets while every original source string stays intact', () => {
  const text = '  ## 标题\n- 项目\n12. 有序项目\n> 引用文字\n普通段落';
  const result = buildTextStructure([section(text)], 'Book', 'md');
  const blocks = result.blocks.filter(block => block.paragraph >= 0);
  assert.deepEqual(blocks.map(block => block.text), text.split(/\n+/));
  assert.deepEqual(blocks.map(block => [block.kind, block.hiddenPrefix ?? 0]), [['heading', 5], ['list', 2], ['list', 4], ['quote', 2], ['paragraph', 0]]);
  assert.deepEqual(result.outline.find(item => item.paragraph === 0), {label: '标题', section: 0, paragraph: 0, offset: 5, level: 2});
});

test('Markdown code fences hide only delimiters and protect their contents from heading heuristics', () => {
  const blocks = source('```ts\n# not a heading\nconst n = 1;\n```\n## Actual heading', 'md');
  assert.deepEqual(blocks.map(block => block.kind), ['code', 'code', 'code', 'code', 'heading']);
  assert.equal(blocks[0].hidden, true);
  assert.equal(blocks[3].hidden, true);
  assert.equal(blocks[1].hiddenPrefix ?? 0, 0);
  assert.equal(blocks[1].group, blocks[2].group);
  assert.notEqual(blocks[3].group, blocks[4].group);
});

test('Markdown soft lines reflow inside paragraphs while blank lines and hard breaks survive', () => {
  const blocks = source('A Markdown soft line\ncontinues in the same paragraph.\n\nA separate paragraph  \nAn explicit hard break\n## Heading\nBody', 'md');
  assert.equal(blocks[0].group, blocks[1].group);
  assert.notEqual(blocks[1].group, blocks[2].group);
  assert.notEqual(blocks[2].group, blocks[3].group);
  assert.notEqual(blocks[3].group, blocks[4].group);
  assert.notEqual(blocks[4].group, blocks[5].group);
});

test('PDF hard wraps share a paragraph but explicit blanks, indents, sentences and headings do not', () => {
  const text = 'This is a paragraph whose line\ncontinues on the next line\n\nA separate paragraph starts here\nand finishes here.\nA new sentence starts here.\n  Indented paragraph starts here\nand continues without a new indent\n第一章 标题\nBody following a heading';
  const blocks = source(text, 'pdf');
  assert.equal(blocks[0].group, blocks[1].group);
  assert.notEqual(blocks[1].group, blocks[2].group);
  assert.equal(blocks[2].group, blocks[3].group);
  assert.notEqual(blocks[3].group, blocks[4].group);
  assert.notEqual(blocks[4].group, blocks[5].group);
  assert.equal(blocks[5].indent, true);
  assert.equal(blocks[5].group, blocks[6].group);
  assert.notEqual(blocks[6].group, blocks[7].group);
  assert.notEqual(blocks[7].group, blocks[8].group);
});

test('PDF whitespace-only separators and lists prevent accidental paragraph merging', () => {
  const blocks = source('This is a long unfinished paragraph\n \nThe next paragraph starts separately\n- first list item\n- second list item\nBody after the list', 'pdf');
  assert.notEqual(blocks[0].group, blocks[2].group);
  assert.notEqual(blocks[2].group, blocks[3].group);
  assert.notEqual(blocks[3].group, blocks[4].group);
  assert.notEqual(blocks[4].group, blocks[5].group);
});

test('PDF reflow hides extracted page counters without renumbering reading anchors', () => {
  const text = '第 6 页 共 200 页\n第 7 頁　共 ２００ 頁\n第8页共200页\n第 9 页 共 200 页\n01 | 影响世界的三比特信息\n第 12 页有一个例子。\nPage 9 of 200';
  const pdf = source(text, 'pdf');
  assert.deepEqual(pdf.filter(block => block.text).map(block => [block.paragraph,block.text]), [[4,'01 | 影响世界的三比特信息'],[5,'第 12 页有一个例子。']]);
  assert.deepEqual(pdf.filter(block => block.hidden).map(block => block.paragraph), [0,1,2,3,6]);
  assert.deepEqual(source(text).map(block=>block.text),text.split('\n'));
});

test('PDF reflow hides sequential edge numbers only when multiple pages confirm the pattern', () => {
  const sections=[section('第一章 开头\n2026\n— 16 —',2),section('正文第二段\n17',3),section('正文第四段\n18',4),section('正文第五段\n19',5),section('正文里的表格\n2026',6)];
  const result=buildTextStructure(sections,'Book','pdf').blocks;
  assert.deepEqual(result.filter(block=>block.hidden).map(block=>[block.section,block.paragraph]),[[2,2],[3,1],[4,1],[5,1]]);
  assert.equal(result.filter(block=>block.text==='2026').length,2);
  const distinct = source('Page 1\n正文\n第 5 页\n第 3 章 标题\n页脚说明。','pdf');
  assert.equal(distinct[0].hidden,true);
  assert.equal(distinct[2].text,'第 5 页');
  assert.ok(distinct.some(block=>block.text==='第 3 章 标题'));
});

test('PDF course headings and compact Chinese lists form separate, emphatic blocks', () => {
  const text='前一段正文还需要保留\n────◆要点总结◆────\n1.我们先看这个例子；\n2.然后讨论另一个例子。\n07｜最短编码：如何利用哈夫曼编码原理投资？\n你好，欢迎来到下一讲。\n1.25 倍只是一个数字。';
  const blocks=source(text,'pdf');
  assert.deepEqual(blocks.map(block=>block.kind),['paragraph','heading','list','list','heading','paragraph','paragraph']);
  assert.ok((blocks[4].weight??0)>=650);
  assert.ok((blocks[4].spaceBefore??0)>(blocks[0].spaceBefore??0));
  assert.equal(blocks[4].paragraph,4);
  assert.deepEqual(blocks.map(block=>block.text),text.split('\n'));
});

test('PDF applies a visual break when an extracted decorated heading and its first item share a source line', () => {
  const text='────◆要点总结◆────1.保留这一项。';
  const block=source(text,'pdf')[0];
  assert.equal(block.pdfBreakAfter,'────◆要点总结◆────'.length);
  assert.equal(block.text,text);
  assert.equal(block.paragraph,0);
  assert.equal(source(text)[0].pdfBreakAfter,undefined);
  assert.equal(source('思考题：请完成下面的练习。','pdf')[0].pdfBreakAfter,'思考题：'.length);
  assert.equal(source('普通正文：这里不应改变换行。','pdf')[0].pdfBreakAfter,undefined);
});

test('PDF figures appear before their captions without changing source reading anchors',()=>{
 const existing=buildTextStructure([section('Beginning\nFigure 1. Caption\nEnding')],'Book','pdf').blocks;
 const image={section:0,number:0,paragraph:1,width:220,height:130,kind:'image' as const,src:'/api/versions/demo/figures/0/0'};
 const blocks=insertPdfFigures(existing,[image,{...image,number:1,paragraph:null},{...image,section:9}]);
 assert.deepEqual(blocks.map(block=>block.paragraph),[-1,0,-2,1,2,-3]);
 assert.deepEqual(blocks.filter(block=>!block.figure),existing);
});

test('PDF figures anchored above the image follow the whole logical paragraph',()=>{
 const existing=buildTextStructure([
  {...section('The first line of the source paragraph\ncontinues on its second line.\nFigure 1. Caption\nEnding')},
  section('Next source page',1),
 ],'Book','pdf').blocks;
 assert.equal(existing.find(block=>block.paragraph===0)?.group, existing.find(block=>block.paragraph===1)?.group);
 const image={section:0,number:0,paragraph:0,placement:'after' as const,width:220,height:130,kind:'image' as const,src:'/api/versions/demo/figures/0/0'};
 const blocks=insertPdfFigures(existing,[
  {...image,number:3,paragraph:null}, {...image,number:1}, image,
  {...image,number:2,paragraph:2,placement:'before' as const},
 ]);
 assert.deepEqual(blocks.map(block=>[block.section,block.paragraph]),[[0,-1],[0,0],[0,1],[0,-2],[0,-3],[0,-4],[0,2],[0,3],[0,-5],[1,0]]);
 assert.deepEqual(blocks.filter(block=>!block.figure),existing);
});

test('TXT actual paragraphs stay separate even when text looks hard wrapped', () => {
  const blocks = source('This line is certainly long enough\nto look like a PDF continuation', 'txt');
  assert.notEqual(blocks[0].group, blocks[1].group);
});

test('EPUB source hints preserve semantic groups, hierarchy, spacing and relative font sizes', () => {
  const result = buildTextStructure([{n: 2, title: 'Chapter', text: 'A source title\nAn original paragraph starts\nand continues here\nAnother paragraph', structure: [
    {paragraph: 0, kind: 'heading', level: 2, fontScale: 1.7, spaceBefore: 1.3, spaceAfter: .6},
    {paragraph: 1, kind: 'paragraph', group: 'p7', fontScale: 1.1, indent: true},
    {paragraph: 2, kind: 'paragraph', group: 'p7'},
    {paragraph: 3, kind: 'paragraph', group: 'p8', spaceAfter: .9},
  ]}], 'Book', 'epub');
  const blocks = result.blocks.filter(block => block.paragraph >= 0);
  assert.equal(blocks[0].fontScale, 1.7);
  assert.equal(blocks[0].spaceBefore, 1.3);
  assert.equal(blocks[0].spaceAfter, .6);
  assert.equal(blocks[1].group, blocks[2].group);
  assert.equal(blocks[2].fontScale, 1.1);
  assert.equal(blocks[1].indent, true);
  assert.notEqual(blocks[2].group, blocks[3].group);
  assert.equal(blocks[3].spaceAfter, .9);
  assert.deepEqual(result.outline.find(item => item.section === 2), {label: 'A source title', section: 2, paragraph: 0, offset: 0, level: 2});
});

test('hint ranges are finite and bounded and explicit paragraph kinds override heading heuristics', () => {
  const result = buildTextStructure([{...section('第一章 这是原文中的普通段落\nSmall\nLarge'), structure: [
    {paragraph: 0, kind: 'paragraph'}, {paragraph: 1, kind: 'heading', level: -4, fontScale: .1}, {paragraph: 2, kind: 'heading', level: 99, fontScale: 99},
  ]}], 'Book', 'epub');
  const blocks = result.blocks.filter(block => block.paragraph >= 0);
  assert.equal(blocks[0].kind, 'paragraph');
  assert.deepEqual(blocks.slice(1).map(block => [block.level, block.fontScale]), [[1, .8], [6, 2.2]]);
});

test('metadata joins do not cross headings or section boundaries and never rewrite text', () => {
  const sections = [{...section('First source fragment\nSecond source fragment\nA heading\nFollowing body'), structure: [
    {paragraph: 1, joinPrevious: true}, {paragraph: 2, kind: 'heading', joinPrevious: true}, {paragraph: 3, joinPrevious: true},
  ]}, {...section('Next section', 1), structure: [{paragraph: 0, joinPrevious: true}]}];
  const blocks = buildTextStructure(sections, 'Book', 'epub').blocks.filter(block => block.paragraph >= 0);
  assert.equal(blocks[0].group, blocks[1].group);
  for (let i = 2; i < blocks.length; i++) assert.notEqual(blocks[i - 1].group, blocks[i].group);
});

test('EPUB TOC labels retain section order and are not duplicated by matching real headings', () => {
  const result = buildTextStructure([
    {n: 0, title: 'Opening', text: 'Introductory paragraph\n第一章 开始'},
    {n: 1, title: '第二章 继续', text: '第二章 继续\n正文'},
  ], 'Book', 'epub');
  assert.deepEqual(result.outline.filter(item => item.paragraph >= 0).map(item => item.label), ['Opening', '第一章 开始', '第二章 继续']);
  assert.deepEqual(result.outline.find(item => item.label === 'Opening'), {label: 'Opening', section: 0, paragraph: 0, offset: 0, level: 1});
});

test('PDF multiple ideographic indentation starts a new paragraph', () => {
  const blocks = source('这是一段足够长且仍未完成的中文正文\n\u3000\u3000这里开始另一个段落\n这句延续前一段的正文', 'pdf');
  assert.notEqual(blocks[0].group, blocks[1].group);
  assert.equal(blocks[1].indent, true);
});

test('EPUB inline heading fragments share one heading and outline without losing source keys', () => {
  const result = buildTextStructure([{n: 4, title: 'Chapter One', text: 'Chapter \nOne\n正文', structure: [
    {paragraph: 0, kind: 'heading', group: 'h1-9', level: 1, fontScale: 1.7},
    {paragraph: 1, kind: 'heading', group: 'h1-9', level: 1, fontScale: 1.2},
    {paragraph: 2, kind: 'paragraph'},
  ]}], 'Book', 'epub');
  const blocks = result.blocks.filter(block => block.paragraph >= 0);
  assert.equal(blocks[0].group, blocks[1].group);
  assert.deepEqual(blocks.map(block => [block.section, block.paragraph, block.text]), [[4, 0, 'Chapter '], [4, 1, 'One'], [4, 2, '正文']]);
  assert.deepEqual(blocks.slice(0, 2).map(block => block.fontScale), [1.7, 1.2]);
  assert.deepEqual(result.outline.filter(item => item.section === 4), [{label: 'Chapter One', section: 4, paragraph: 0, offset: 0, level: 1}]);
});

test('unrelated headings stay separate without identical explicit source groups and levels', () => {
  const result = buildTextStructure([{...section('第一章 开始\n第二章 继续\nThird\nFourth\n第五章 结束'), structure: [
    {paragraph: 1, joinPrevious: true},
    {paragraph: 2, kind: 'heading', group: 'shared', level: 2},
    {paragraph: 3, kind: 'heading', group: 'shared', level: 3},
    {paragraph: 4, kind: 'heading', group: 'different', level: 3},
  ]}], 'Book', 'epub');
  const blocks = result.blocks.filter(block => block.paragraph >= 0);
  for (let i = 1; i < blocks.length; i++) assert.notEqual(blocks[i - 1].group, blocks[i].group);
  assert.equal(result.outline.filter(item => item.paragraph >= 0).length, 5);
});

test('joined CJK headings add no artificial spaces and long combined headings stay out of the outline', () => {
  const result = buildTextStructure([{...section('第一章\n初见\n' + 'Long source heading '.repeat(4) + '\n' + 'continues beyond the short outline limit'), structure: [
    {paragraph: 0, kind: 'heading', group: 'chinese', level: 2},
    {paragraph: 1, kind: 'heading', group: 'chinese', level: 2},
    {paragraph: 2, kind: 'heading', group: 'long', level: 2},
    {paragraph: 3, kind: 'heading', group: 'long', level: 2},
  ]}], 'Book', 'epub');
  assert.deepEqual(result.outline.filter(item => item.paragraph >= 0).map(item => item.label), ['第一章初见']);
});

test('source style hints retain visual emphasis and spacing without changing text anchors',()=>{
 const source={n:0,title:'',text:'题目\n\n\n正文一\n正文二',structure:[
  {paragraph:0,kind:'heading',level:1,align:'center',weight:700},
  {paragraph:1,group:'same',align:'justify',firstIndent:1.25,lineScale:1.2,insetStart:1,insetEnd:2},
  {paragraph:2,group:'same',separator:'\n',italic:true},
 ]} as const;
 const {blocks}=buildTextStructure([{...source,structure:[...source.structure]}],'题目','epub');
 assert.deepEqual(blocks.map(x=>[x.paragraph,x.text]),[[0,'题目'],[1,'正文一'],[2,'正文二']]);
 assert.equal(blocks[0].align,'center');assert.equal(blocks[0].weight,700);
 assert.equal(blocks[1].firstIndent,1.25);assert.equal(blocks[1].lineScale,1.2);
 assert.equal(blocks[1].insetStart,1);assert.equal(blocks[1].insetEnd,2);
 assert.equal(blocks[2].group,blocks[1].group);assert.equal(blocks[2].separator,'\n');assert.equal(blocks[2].italic,true);
});
