import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {homeShelfHref,homeShelfState,isHomeShelfHref,paginateHomeShelf} from '../src/homeShelfModel.ts';

test('home shelf state survives a detail return and rejects invalid paging options',()=>{
 const state={theme:'文学 & 历史',page:3,size:96,atShelf:true} as const;
 assert.deepEqual(homeShelfState(homeShelfHref(state)),state);
 assert.equal(homeShelfState('#/library?size=12').size,24);
 assert.deepEqual(homeShelfState('#/library?page=9999999999999999999&size=1000&shelf=2'),homeShelfState('#/library'));
 assert.ok(isHomeShelfHref(homeShelfHref(state)));
 assert.ok(!isHomeShelfHref('#/library/private-shelf'));
});

test('home shelf pages show a bounded range even when the last page becomes shorter',()=>{
 const items=Array.from({length:46},(_,i)=>i+1);
 const second=paginateHomeShelf(items,2,24);
 assert.deepEqual([second.first,second.last,second.pages],[25,46,2]);
 assert.deepEqual(second.items,items.slice(24));
 const last=paginateHomeShelf(items.slice(0,39),8,24);
 assert.deepEqual([last.page,last.first,last.last,last.total],[2,25,39,39]);
 assert.deepEqual(paginateHomeShelf([],5,24),{items:[],page:1,pages:1,first:0,last:0,total:0});
});
