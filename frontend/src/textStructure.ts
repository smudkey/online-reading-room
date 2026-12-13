import type {TextBlock} from './textWindow';
import type {PdfReflowFigure} from './pdfReflowFigures';

export type TextKind = 'heading' | 'paragraph' | 'list' | 'quote' | 'code';
const textAlignments = ['left','right','center','justify','start','end'] as const;
type BlockAlignment = typeof textAlignments[number];
type OriginalStyle = {align?:BlockAlignment;firstIndent?:number;insetStart?:number;insetEnd?:number;lineScale?:number;weight?:number;italic?:boolean};
export type StructureHint = OriginalStyle & {paragraph: number; kind?: TextKind; level?: number; fontScale?: number; group?: string; spaceBefore?: number; spaceAfter?: number; joinPrevious?: boolean; indent?: boolean; marker?: string; separator?: string};
export type StructuredTextBlock = TextBlock & OriginalStyle & {kind: TextKind; level?: number; fontScale?: number; group: string; spaceBefore?: number; spaceAfter?: number; indent?: boolean; hiddenPrefix?: number; hidden?: boolean; marker?: string; separator?: string; pdfBreakAfter?: number; figure?: PdfReflowFigure};
export type TextOutlineItem = {label: string; section: number; paragraph: number; offset: number; level: number; href?: string};
type NativeOutlineItem = Omit<TextOutlineItem,'paragraph'|'offset'> & {paragraph?: number; offset?: number};

export function mergeTextOutline(inferred: readonly TextOutlineItem[], original?: readonly NativeOutlineItem[]): TextOutlineItem[] {
  if (!original?.length) return [...inferred];
  const native = original.map(item => {
    const heading = inferred.find(h => h.section === item.section && (item.paragraph !== undefined
      ? h.paragraph === item.paragraph && (item.offset === undefined || h.offset === item.offset)
      : h.label.trim() === item.label.trim()));
    return {...item, paragraph: item.paragraph ?? heading?.paragraph ?? 0, offset: item.offset ?? heading?.offset ?? 0, level: Math.max(1, Math.min(6, item.level || 1))};
  });
  return [...native, ...inferred.filter(item => !native.some(n => n.section === item.section && n.paragraph === item.paragraph && n.offset === item.offset))]
    .sort((a,b) => a.section-b.section || a.paragraph-b.paragraph || a.offset-b.offset || a.level-b.level);
}
type StructureSection = {n: number; title: string; text: string; structure?: StructureHint[]};

const missingText = '这一部分尚无可用文字。可切换原页阅读，或完成文字识别后重新打开。';

function pdfPageLabel(line: string, atEdge: boolean): boolean {
  if (!line || line.length > 64) return false;
  const text = line.normalize('NFKC').trim();
  const counter = /^(?:第\s*(\d{1,6})\s*[页頁]\s*[,，、·|：:]?\s*(?:共|总计|總計)\s*(\d{1,6})\s*[页頁]|pages?\s+(\d{1,6})\s*(?:of|\/)\s*(\d{1,6}))\s*[.。]?$/iu.exec(text);
  if (counter) {
    const page = Number(counter[1] ?? counter[3]), total = Number(counter[2] ?? counter[4]);
    return page > 0 && page <= total;
  }
  return atEdge && /^(?:第\s*[1-9]\d{0,5}\s*[页頁]|page\s+(?:[1-9]\d{0,5}|[ivxlcdm]{1,7}))\s*[.。]?$/iu.test(text);
}

/** Bare numbers are ambiguous: require three sequential numbers at the same edge of adjacent PDF pages. */
function pdfRunningNumbers(sections: readonly StructureSection[]): Map<number, Set<number>> {
  const excluded = new Map<number, Set<number>>();
  type Edge = {section: number; paragraph: number; number: number};
  const runs: [Edge[], Edge[]] = [[], []];
  for (const section of sections) {
    const entries = Array.from(section.text.matchAll(/[^\n]+/g), (match, paragraph) => ({text: match[0].trim(), paragraph})).filter(line => line.text);
    for (const edge of [0, 1] as const) {
      const line = entries.length >= 2 ? entries[edge === 0 ? 0 : entries.length - 1] : undefined;
      const printed = line && line.text.length <= 18 && /^(?:[-–—]\s*)?([1-9]\d{0,5})(?:\s*[-–—])?$/u.exec(line.text.normalize('NFKC'));
      const run = runs[edge], previous = run.at(-1), number = printed ? Number(printed[1]) : 0;
      if (!number || previous && (previous.section + 1 !== section.n || previous.number + 1 !== number)) run.length = 0;
      if (!line || !number) continue;
      run.push({section: section.n, paragraph: line.paragraph, number});
      if (run.length < 3) continue;
      for (const item of run.length === 3 ? run : [run[run.length - 1]]) {
        const paragraphs = excluded.get(item.section) ?? new Set<number>();
        paragraphs.add(item.paragraph);
        excluded.set(item.section, paragraphs);
      }
    }
  }
  return excluded;
}

function bounded(value: number | undefined, fallback: number, min: number, max: number): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

/** Heading recognition is deliberately limited to short, standalone labels. */
function headingLevel(text: string): number | undefined {
  if (!text || text.length > 72 || /[。！？!?；;，,]/u.test(text)) return;
  const chapter = /^第[零〇一二三四五六七八九十百千万两\d]{1,14}([部篇卷章节回])(?:\s*[^。！？!?；;，,]{0,56})?$/u.exec(text);
  if (chapter) return /[部篇卷]/u.test(chapter[1]) ? 1 : chapter[1] === '节' ? 3 : 2;
  if (/^[一二三四五六七八九十百]{1,5}、\s*\S.{0,32}$/u.test(text)) return 3;
  if (/^[（(][一二三四五六七八九十百\d]{1,5}[）)]\s*\S.{0,32}$/u.test(text)) return 4;
  const decimal = /^(\d{1,3}(?:\.\d{1,3}){1,5})\s+\S.{0,40}$/u.exec(text);
  if (decimal && !/[。.！!？?]$/u.test(text)) return Math.min(6, decimal[1].split('.').length);
  if (/^(?:序言|前言|引言|导言|后记|结语|结论|致谢|参考文献|附录(?:\s*[A-Z一二三四五六七八九十\d])?)$/u.test(text)) return 1;
  if (/^(?:chapter|part|book)\s+(?:\d{1,4}|[ivxlcdm]{1,10})(?:\s*[:.\-–—]?\s+.{1,48})?$/iu.test(text)) return /^chapter/iu.test(text) ? 2 : 1;
}

const pdfDecoratedHeading=/^\s*[-─━—═·]{2,}\s*[◆◇■●]\s*[\p{Script=Han}A-Za-z][\p{Script=Han}A-Za-z\d \t]{1,23}\s*[◆◇■●]\s*[-─━—═·]{2,}/u;
const pdfCompactList=/^(?:[1-9]\d{0,2}[.．、]|[（(][1-9]\d{0,2}[）)])\s*[\p{Script=Han}]/u;
const pdfSectionLabel=/^\s*(?:要点总结|本章小结|本节小结|思考题|练习题|下节预告|预告)\s*[:：](?=\s*\S)/u;

function pdfHeading(text:string):number|undefined{
 if(!text||text.length>82)return;
 if(/^\d{1,3}\s*[|｜]\s*(?=[\p{Script=Han}A-Za-z])[^|｜。；;]{2,70}$/u.test(text))return 2;
 if(/^第\s*[一二三四五六七八九十百零〇\d]{1,8}\s*讲(?:\s*[:：|｜]?\s*[^。；;，,]{0,62})$/u.test(text))return 2;
 if(/^(?:要点总结|本章小结|本节小结|要点回顾|小结|本章要点|思考与练习)\s*[:：]?$/u.test(text))return 3;
 const decorated=pdfDecoratedHeading.exec(text);
 if(decorated&&decorated[0].length===text.length)return 3;
}

/** Keep original paragraph identities and insert figures between logical paragraphs. */
export function insertPdfFigures(blocks:readonly StructuredTextBlock[],figures:readonly PdfReflowFigure[]):readonly StructuredTextBlock[]{
 if(!figures.length)return blocks;
 const pages=new Map<number,PdfReflowFigure[]>();
 for(const figure of figures){
  const found=pages.get(figure.section)??[];
  if(found.some(item=>item.number===figure.number))continue;
  found.push(figure);pages.set(figure.section,found);
 }
 const result:StructuredTextBlock[]=[];
 let section:number|undefined;
 let group:string|undefined;
 const after:PdfReflowFigure[]=[];
 const add=(figure:PdfReflowFigure)=>{
  const {section,number}=figure;
  result.push({section,paragraph:-2-number,text:'\ufffc',kind:'paragraph',group:`pdf-figure-${section}-${number}`,figure});
 };
 const finishGroup=()=>{
  after.sort((a,b)=>a.number-b.number).forEach(add);
  after.length=0;
  group=undefined;
 };
 for(const found of pages.values())found.sort((a,b)=>a.number-b.number);
 const emit=(section:number,paragraph?:number)=>{
  const found=pages.get(section);if(!found)return;
  const pending=[];
  for(const figure of found){
   if(paragraph!==undefined&&figure.paragraph!==paragraph){pending.push(figure);continue;}
   if(paragraph!==undefined&&figure.placement==='after')after.push(figure);else add(figure);
  }
  if(pending.length)pages.set(section,pending);else pages.delete(section);
 };
 for(const block of blocks){
  if(section!==undefined&&section!==block.section){finishGroup();emit(section);}
  section=block.section;
  if(!block.hidden&&!block.missing){
   if(group!==block.group)finishGroup();
   group=block.group;
   if(block.paragraph>=0)emit(section,block.paragraph);
  }
  result.push(block);
 }
 if(section!==undefined){finishGroup();emit(section);}
 return result;
}

function defaults(kind: TextKind, level?: number): Pick<StructuredTextBlock, 'fontScale' | 'spaceBefore' | 'spaceAfter' | 'indent'> {
  if (kind === 'heading') return {fontScale: level === 1 ? 1.5 : level === 2 ? 1.35 : 1.25, spaceBefore: 1.4, spaceAfter: .65, indent: false};
  if (kind === 'list') return {fontScale: 1, spaceBefore: 0, spaceAfter: .35, indent: false};
  if (kind === 'quote') return {fontScale: 1, spaceBefore: .4, spaceAfter: .65, indent: false};
  if (kind === 'code') return {fontScale: .9, spaceBefore: .15, spaceAfter: .15, indent: false};
  return {fontScale: 1, spaceBefore: 0, spaceAfter: .8, indent: false};
}

function outlineLabel(block: StructuredTextBlock): string {
  return block.text.slice(block.hiddenPrefix ?? 0).trim().replace(/\s+#+\s*$/u, '').trim();
}

/** A source heading can contain several canonical fragments from inline HTML. */
function appendHeadingOutline(blocks: readonly StructuredTextBlock[], start: number, end: number, target: TextOutlineItem[]): void {
  for (let index = start; index < end; index++) {
    const first = blocks[index];
    if (first.kind !== 'heading') continue;
    let label = outlineLabel(first);
    while (index + 1 < end) {
      const next = blocks[index + 1];
      if (next.kind !== 'heading' || next.group !== first.group || next.level !== first.level) break;
      if (label.length <= 100) {
        const part = outlineLabel(next);
        const inferredSpace = /[A-Za-z0-9\u00c0-\u024f,;:!?.)\]”’"']$/u.test(label) && /^[A-Za-z0-9\u00c0-\u024f(\[“‘"']/u.test(part) ? ' ' : '';
        label += (next.separator??inferredSpace) + part;
      }
      index++;
    }
    if (label && label.length <= 100) target.push({label, section: first.section, paragraph: first.paragraph, offset: first.hiddenPrefix ?? 0, level: first.level ?? 1});
  }
}

/**
 * Source blocks retain the old newline-based identity used by notes, search and
 * cursors. Groups describe visual paragraphs without changing any source text.
 * Spacing values are em; fontScale multiplies the reader's chosen base size.
 */
export function buildTextStructure(sections: readonly StructureSection[], title: string, format: string): {blocks: StructuredTextBlock[]; outline: TextOutlineItem[]} {
  if(format==='markdown')format='md';
  const blocks: StructuredTextBlock[] = [];
  const outline: TextOutlineItem[] = [];
  const runningNumbers = format === 'pdf' ? pdfRunningNumbers(sections) : undefined;
  const firstText = sections[0]?.text.split(/\n+/).filter(Boolean)[0]?.trim();
  const firstTitle=format==='md'?firstText?.replace(/^#{1,6}\s+/u,'').replace(/\s+#+\s*$/u,'').trim():firstText;
  if (format === 'pdf' || firstTitle !== title.trim()) {
    const block: StructuredTextBlock = {section: 0, paragraph: -1, text: title, heading: true, kind: 'heading', level: 1, group: 'book-title', ...defaults('heading', 1), fontScale: 1.6, spaceBefore: 0, spaceAfter: 1.1};
    blocks.push(block);
    appendHeadingOutline(blocks, 0, blocks.length, outline);
  }
  for (const section of sections) {
    const sectionOutline: TextOutlineItem[] = [];
    const hints = new Map((section.structure ?? []).map(hint => [hint.paragraph, hint]));
    // This matcher is exactly split(/\n+/).filter(Boolean), with source positions
    // retained so blank separators can prevent speculative PDF line joining.
    const matches = section.text.matchAll(/[^\n]+/g);
    const firstContent = format === 'pdf' ? section.text.search(/\S/u) : -1;
    const contentEnd = format === 'pdf' ? section.text.trimEnd().length : 0;
    let paragraph = 0;
    let previous: StructuredTextBlock | undefined;
    let previousEnd = 0;
    let previousHint: StructureHint | undefined;
    let fence: {marker: string; length: number; group: string} | undefined;
    const sectionStart = blocks.length;
    for (const match of matches) {
      const text = match[0];
      const trimmed = text.trim();
      const hint = hints.get(paragraph);
      const blankBefore = !!previous && ((match.index - previousEnd) > 1 || !previous.text.trim());
      const group = `s${section.n}:p${paragraph}`;
      if (format === 'pdf' && (runningNumbers?.get(section.n)?.has(paragraph) ||
          pdfPageLabel(trimmed, match.index <= firstContent || match.index + text.length >= contentEnd))) {
        // Keep the original section/paragraph identity. Empty blocks occupy no
        // reading space, and existing anchors on one resolve to the next text.
        blocks.push({section: section.n, paragraph, text: '', hidden: true, kind: 'paragraph', group});
        paragraph++;
        continue;
      }
      let kind: TextKind = 'paragraph';
      let level: number | undefined;
      const decorated = format==='pdf' ? pdfDecoratedHeading.exec(text) : null;
      const label = format==='pdf' ? pdfSectionLabel.exec(text) : null;
      const pdfBreakAfter=decorated&&pdfCompactList.test(text.slice(decorated[0].length).trimStart())?decorated[0].length:label?.[0].length;
      let hiddenPrefix: number | undefined;
      let hidden: boolean | undefined;
      let codeGroup: string | undefined;
      if (format === 'md') {
        const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(text);
        if (fence) {
          kind = 'code';
          codeGroup = fence.group;
          if (delimiter && delimiter[1][0] === fence.marker && delimiter[1].length >= fence.length && !delimiter[2].trim()) {
            hidden = true;
            fence = undefined;
          }
        } else if (delimiter) {
          kind = 'code';
          hidden = true;
          fence = {marker: delimiter[1][0], length: delimiter[1].length, group};
          codeGroup = group;
        } else {
          const heading = /^ {0,3}(#{1,6})[\t ]+/u.exec(text);
          const list = /^ {0,3}(?:[-+*]|\d{1,9}[.)])[\t ]+/u.exec(text);
          const quote = /^ {0,3}(?:>[\t ]?)+/u.exec(text);
          if (heading) {kind = 'heading'; level = heading[1].length; hiddenPrefix = heading[0].length;}
          else if (list) {kind = 'list'; hiddenPrefix = list[0].length;}
          else if (quote) {kind = 'quote'; hiddenPrefix = quote[0].length;}
        }
      }
      if (kind === 'paragraph') {
        level = (format === 'pdf' ? pdfHeading(trimmed) : undefined) ?? headingLevel(trimmed);
        if (level !== undefined) kind = 'heading';
        else if (/^(?:[-+*•·]|\d{1,9}[.)、])[\t ]+\S/u.test(trimmed) || format === 'pdf' && pdfCompactList.test(trimmed)) kind = 'list';
        else if (/^>[\t ]?\S/u.test(trimmed)) kind = 'quote';
      }
      if (paragraph === 0 && section.n === sections[0]?.n && trimmed === title.trim() && format !== 'pdf') {kind = 'heading'; level = 1;}
      if (hint?.kind) kind = hint.kind;
      if (kind === 'heading') level = Math.round(bounded(hint?.level, level ?? 1, 1, 6));
      else level = undefined;
      const style = defaults(kind, level);
      const block: StructuredTextBlock = {section: section.n, paragraph, text, kind, level, group: codeGroup ?? group, ...style};
      if(pdfBreakAfter)block.pdfBreakAfter=pdfBreakAfter;
      if (kind === 'heading') block.heading = true;
      if (hiddenPrefix !== undefined) block.hiddenPrefix = hiddenPrefix;
      if (hidden) block.hidden = hidden;
      if (hint?.marker) block.marker = String(hint.marker).slice(0,16);
      if(hint?.separator!==undefined)block.separator=hint.separator==='\n'?'\n':hint.separator===' '?' ':'';
      if(hint?.align&&textAlignments.includes(hint.align))block.align=hint.align;
      for(const field of ['firstIndent','insetStart','insetEnd','lineScale','weight'] as const){
        const value=hint?.[field];
        if(value===undefined||!Number.isFinite(value))continue;
        block[field]=field==='lineScale'?bounded(value,1,.7,1.5):field==='weight'?Math.round(bounded(value,400,400,900)):bounded(value,0,0,4);
      }
      if(typeof hint?.italic==='boolean')block.italic=hint.italic;
      if(format==='pdf'&&kind==='heading')block.weight=Math.max(700,block.weight??0);
      block.fontScale = bounded(hint?.fontScale, style.fontScale!, .8, 2.2);
      const extraBlankSpace=(format==='txt'||format==='md')&&previous?Math.min(1.6,Math.max(0,match.index-previousEnd-2)*.4):0;
      block.spaceBefore = bounded(hint?.spaceBefore, style.spaceBefore!+extraBlankSpace+(format==='pdf'&&kind==='heading'?.35:0), 0, 6);
      block.spaceAfter = bounded(hint?.spaceAfter, style.spaceAfter!+(format==='pdf'&&kind!=='list'?.15:0), 0, 6);
      block.indent = hint?.indent ?? (kind === 'paragraph' && /^(?:[\t\u3000][\t \u3000]*| {2,})\S/u.test(text));
      const explicitGroup = hint?.group !== undefined && hint.group.length > 0 && hint.group === previousHint?.group;
      const compatible = previous && !block.pdfBreakAfter && !previous.pdfBreakAfter && previous.kind === kind && (kind !== 'heading' || explicitGroup && previous.level === level) && !!trimmed && !!previous.text.trim() && !blankBefore;
      if (compatible && previous) {
        const explicitJoin = explicitGroup || kind !== 'heading' && hint?.joinPrevious === true;
        const hardWrap = format === 'pdf' && kind === 'paragraph' && !block.indent &&
          previous.text.trim().length >= (/[\u3400-\u9fff]/u.test(previous.text) ? 12 : 20) &&
          !/[.!?。！？；;:：][”’"')）\]】]*$/u.test(previous.text.trim()) &&
          hint?.joinPrevious !== false && (!hint?.group || hint.group === previousHint?.group) &&
          (hint?.fontScale === undefined || Math.abs(block.fontScale! - previous.fontScale!) < .05);
        const markdownSoftLine = format === 'md' && kind === 'paragraph' && !block.indent &&
          !/(?: {2,}|\\)\r?$/u.test(previous.text) && hint?.joinPrevious !== false;
        if (explicitJoin || hardWrap || markdownSoftLine) {
          block.group = previous.group;
          // A fragment without its own style uses its original paragraph's style.
          if (hint?.fontScale === undefined) block.fontScale = previous.fontScale;
          if (hint?.indent === undefined) block.indent = previous.indent;
          for(const field of ['firstIndent','insetStart','insetEnd','lineScale'] as const)
            if(hint?.[field]===undefined)block[field]=previous[field];
          if(!hint?.align)block.align=previous.align;
        }
      }
      blocks.push(block);
      previous = block;
      previousHint = hint;
      previousEnd = match.index + text.length;
      paragraph++;
    }
    if (!paragraph) blocks.push({section: section.n, paragraph: 0, text: missingText, missing: true, kind: 'paragraph', group: `s${section.n}:missing`, ...defaults('paragraph')});
    appendHeadingOutline(blocks, sectionStart, blocks.length, sectionOutline);
    // EPUB section labels come from the source TOC even when its destination is
    // a body paragraph. Generated PDF page labels are not chapter headings.
    const label = section.title.trim();
    if (format === 'epub' && label && label.length <= 100 && paragraph && !sectionOutline.some(item => item.paragraph === 0 || item.label === label)) {
      const first = blocks[sectionStart];
      outline.push({label, section: section.n, paragraph: first.paragraph, offset: first.hiddenPrefix ?? 0, level: first.kind === 'heading' ? first.level ?? 1 : 1});
    }
    for (const item of sectionOutline) outline.push(item);
  }
  return {blocks, outline};
}
