import assert from 'node:assert/strict';
import {test} from 'node:test';
import {libraryPage} from '../src/libraryPagination.ts';
test('a large library renders a bounded page while retaining the total',()=>{
 const source=Array.from({length:1001},(_,i)=>i),page=libraryPage(source,2,24);
 assert.deepEqual(page.items,source.slice(24,48));assert.deepEqual([page.page,page.pages,page.start,page.end,page.total],[2,42,25,48,1001]);assert.equal(source.length,1001);
});
test('filtering or removal clamps the last page and empty libraries have a clear zero range',()=>{
 assert.deepEqual(libraryPage([1,2],40,24),{items:[1,2],page:1,pages:1,start:1,end:2,total:2,size:24});
 assert.deepEqual(libraryPage([],3,24),{items:[],page:1,pages:1,start:0,end:0,total:0,size:24});
});
test('invalid page inputs cannot mount every book or return an empty negative slice',()=>{
 const books=Array.from({length:1000},(_,i)=>i);
 for(const value of [NaN,Infinity,-5,0])assert.equal(libraryPage(books,value,24).page,1);
 assert.equal(libraryPage(books,1,100000).items.length,24);assert.equal(libraryPage(books,1,96).items.length,96);
});
