import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as pagination from '../src/textPagination.ts';

test('a paragraph crossing several columns starts at the first character on each page',()=>{
 const measure=(offset:number)=>offset<17?0:offset<49?1:2;
 assert.equal((pagination as any).firstOffsetOnPage?.(80,0,measure),0);
 assert.equal((pagination as any).firstOffsetOnPage?.(80,1,measure),17);
 assert.equal((pagination as any).firstOffsetOnPage?.(80,2,measure),49);
});
test('a paragraph ending before a page contributes no characters to that page',()=>{
 assert.equal((pagination as any).firstOffsetOnPage?.(17,1,()=>0),17);
 assert.equal((pagination as any).firstOffsetOnPage?.(0,0,()=>0),0);
});
test('page boundaries continue working after a different font changes wrapping',()=>{
 assert.equal((pagination as any).firstOffsetOnPage?.(80,1,(offset:number)=>offset<9?0:offset<20?1:2),9);
 assert.equal((pagination as any).firstOffsetOnPage?.(80,2,(offset:number)=>offset<9?0:offset<20?1:2),20);
});
test('annotations preserve the selected repeated occurrence instead of highlighting the first',()=>{
 assert.equal((pagination as any).annotationStart?.('same text same text','same',10),10);
 assert.equal((pagination as any).annotationStart?.('same text same text','same',3),-1);
 assert.equal((pagination as any).annotationStart?.('same text same text','same'),0);
});
test('independent highlights in one paragraph survive and a cross-paragraph mark paints both ends',()=>{
 const build=(pagination as any).indexPassageMarks;
 const blocks=[{section:0,paragraph:2,text:'First middle last'},{section:0,paragraph:3,text:'Next block'}];
 const notes=[
  {kind:'highlight',quote:'First',anchor:{section:0,offset:2,textOffset:0},important:true},
  {kind:'annotation',quote:'middle',anchor:{section:0,offset:2,textOffset:6},note:'Comment'},
  {kind:'highlight',quote:'last\nNext',anchor:{section:0,offset:2,textOffset:13,endSection:0,endOffset:3,endTextOffset:4},important:true},
  {kind:'bookmark',quote:'block',anchor:{section:0,offset:3,textOffset:5}},
 ];
 const marks=build(blocks,notes);
 assert.deepEqual(marks.get('0:2').map(({start,end,important}:any)=>[start,end,important]),[[0,5,true],[6,12,false],[13,17,true]]);
 assert.deepEqual(marks.get('0:3').map(({start,end}:any)=>[start,end]),[[0,4]]);
});
test('finding a late page does not scan all paragraphs of a long book',()=>{
 let reads=0;
 const blocks=Array.from({length:12000},(_,id)=>({id,first:Math.floor(id/3),get last(){reads++;return Math.floor(id/3);}}));
 assert.equal((pagination as any).findPageBlock?.(blocks,3997)?.id,11991);
 assert.ok(reads<=32,`late-page lookup read ${reads} block boundaries`);
});
test('a paragraph spanning several pages is located before later paragraphs on the same page',()=>{
 const blocks=[{id:'a',first:0,last:0},{id:'b',first:0,last:3},{id:'c',first:3,last:3}];
 assert.equal((pagination as any).findPageBlock?.(blocks,3)?.id,'b');
 assert.equal((pagination as any).findPageBlock?.(blocks,4),undefined);
});
