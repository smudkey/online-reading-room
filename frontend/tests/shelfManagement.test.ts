import assert from 'node:assert/strict';
import {test} from 'node:test';
import {moveShelf,createShelfPress,nextShelfMenu} from '../src/shelfManagement.ts';

test('the same shelf ellipsis opens, closes and reopens its actions',()=>{
 let current:string|null=null;
 current=nextShelfMenu(current,'a','toggle');assert.equal(current,'a');
 current=nextShelfMenu(current,'a','toggle');assert.equal(current,null);
 current=nextShelfMenu(current,'a','toggle');assert.equal(current,'a');
 current=nextShelfMenu(current,'b','toggle');assert.equal(current,'b');
});

test('long pressing an expanded shelf keeps its actions open until the ellipsis closes them',t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 let current:string|null='a';
 const press=createShelfPress(()=>{current=nextShelfMenu(current,'a','open');});
 press.start(10,20);t.mock.timers.tick(550);press.end();
 assert.equal(current,'a');assert.equal(press.consumeClick(),true);
 current=nextShelfMenu(current,'a','toggle');assert.equal(current,null);
});

test('dragging a shelf moves it to the target without changing the saved snapshot',()=>{
 const original=['a','b','c','d'];
 assert.deepEqual(moveShelf(original,'a','c'),['b','c','a','d']);
 assert.deepEqual(moveShelf(original,'d','b'),['a','d','b','c']);
 assert.deepEqual(original,['a','b','c','d']);
 assert.deepEqual(moveShelf(original,'missing','b'),original);
});

test('long pressing opens actions once and consumes the following navigation click',t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 let opened=0;const press=createShelfPress(()=>opened++);
 press.start(10,20);t.mock.timers.tick(549);assert.equal(opened,0);
 t.mock.timers.tick(1);assert.equal(opened,1);
 press.end();assert.equal(press.consumeClick(),true);assert.equal(press.consumeClick(),false);
 t.mock.timers.tick(1000);assert.equal(opened,1);
});

test('scrolling a row cancels the long press and does not navigate',t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 let opened=0;const press=createShelfPress(()=>opened++);
 press.start(10,20);press.move(10,40);t.mock.timers.tick(800);
 assert.equal(opened,0);assert.equal(press.consumeClick(),true);
 press.start(10,20);press.end();assert.equal(press.consumeClick(),false);
});

test('a normal tap and a cancelled pointer cannot later open actions',t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 let opened=0;const press=createShelfPress(()=>opened++);
 press.start(0,0);t.mock.timers.tick(100);press.end();
 assert.equal(press.consumeClick(),false);
 press.start(0,0);press.cancel();t.mock.timers.tick(1000);assert.equal(opened,0);
});
