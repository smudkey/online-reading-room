import {test} from 'node:test';
import assert from 'node:assert/strict';
import {findReaderMatches} from '../src/readerSearch.ts';
import {pageColumns,wideReadingWidth} from '../src/readerSpread.ts';
import {fitPdfScale,findPdfInk} from '../src/pdfLayout.ts';

test('search returns nonoverlapping exact offsets across repeat hits, excluding hidden syntax',()=>{
 const blocks=[{text:'## 一记一记',section:0,paragraph:2,hiddenPrefix:3},{text:'一记',section:1,paragraph:0,hidden:true}];
 assert.deepEqual(findReaderMatches(blocks,' 一记 ').map(x=>[x.section,x.paragraph,x.offset,x.length]),[[0,2,3,2],[0,2,5,2]]);
 assert.equal(findReaderMatches(blocks,'##').length,0);
 assert.equal(findReaderMatches([{text:'K and k',section:0,paragraph:0}],'k').length,2);
});
test('spreads share their exact boundary and unsealed tail starts at an even column',()=>{
 const pages=Array.from({length:5},(_,i)=>({start:{block:i,offset:0},end:{block:i+1,offset:0}}));
 assert.deepEqual(pageColumns(pages,2,false).map(x=>[x.start.block,x.end.block]),[[0,2],[2,4]]);
 assert.deepEqual(pageColumns(pages,2,true).map(x=>[x.start.block,x.end.block]),[[0,2],[2,4],[4,5]]);
 assert.equal(wideReadingWidth(1150,40,36),false);assert.equal(wideReadingWidth(1680,20,36),true);
});
test('PDF page fit respects height while width fit uses available width',()=>{
 assert.equal(fitPdfScale({w:500,h:1000},1000,700,'page'),.7);
 assert.equal(fitPdfScale({w:500,h:1000},1000,700,'width'),2);
});
test('crop preserves blank pages and encloses printed content with padding',()=>{
 const w=100,h=100,pixels=new Uint8ClampedArray(w*h*4).fill(255);
 assert.equal(findPdfInk(pixels,w,h),null);
 for(let y=22;y<70;y++)for(let x=14;x<84;x++)pixels.fill(24,4*(y*w+x),4*(y*w+x)+3);
 const box=findPdfInk(pixels,w,h)!;
 assert.ok(box.x<.14&&box.y<.22&&box.x+box.w>.84&&box.y+box.h>.70);
 assert.ok(box.w<.9&&box.h<.75);
});
