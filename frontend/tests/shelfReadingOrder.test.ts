import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as order from '../src/shelfReadingOrder.ts';

test('a book can move directly to any visible one-based position across editor pages',()=>{
 const move=(order as any).moveBookToPosition;assert.equal(typeof move,'function');
 const original=Array.from({length:60},(_,i)=>'book-'+(i+1));
 const moved=move(original,'book-2',57);
 assert.equal(moved[56],'book-2');assert.equal(moved[1],'book-3');assert.equal(original[1],'book-2');
 assert.deepEqual(move(['a','b','c'],'c',1),['c','a','b']);
 for(const target of [0,61,1.1,NaN])assert.equal(move(original,'book-2',target),original);
});

test('per-shelf rank numbers ignore hidden books; saving keeps those books in their original slots',()=>{
 const compile=(order as any).composeBookOrder, ranks=(order as any).bookOrderRanks;
 assert.equal(typeof compile,'function');assert.equal(typeof ranks,'function');
 const original=['a','removed','b','gone','c'];
 assert.deepEqual(compile(original,['c','a','b']),['c','removed','a','gone','b']);
 assert.deepEqual([...ranks(original,['a','b','c'])],[['a',1],['b',2],['c',3]]);
});

test('next reading suggestion stays in this shelf and skips removed, finished and non-book entries',()=>{
 const next=(order as any).nextReadingBook;assert.equal(typeof next,'function');
 const ids=['a','removed','done','missing','archive','b','c'];
 const book=(id:string,status='to_read',removed=false,versions=[{}])=>({id,status,removed,versions});
 const books=[book('before'),book('b','reading'),book('a'),book('removed','to_read',true),book('done','finished'),book('archive','to_read',false,[]),book('c')];
 assert.deepEqual(next(ids,'a',books),{book:books[1],position:4});
 assert.equal(next(ids,'c',books),undefined);assert.equal(next(ids,'before',books),undefined);
});
