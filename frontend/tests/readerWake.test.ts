import test from 'node:test';
import assert from 'node:assert/strict';
import {manageWakeLock} from '../src/readerWake.ts';

class ReadingDocument extends EventTarget {
 hidden=false;
 show(visible:boolean){this.hidden=!visible;this.dispatchEvent(new Event('visibilitychange'));}
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('screen lock is released in the background, reacquired on return and stopped on exit',async()=>{
 const doc=new ReadingDocument(),changes:string[]=[];
 const stop=manageWakeLock(doc,async()=>{
  changes.push('lock');return {release:async()=>{changes.push('release');}};
 });
 await settle();doc.show(false);await settle();doc.show(true);await settle();stop();await settle();
 doc.show(true);await settle();
 assert.deepEqual(changes,['lock','release','lock','release']);
});

test('a late lock finishing after the reader exits is released immediately',async()=>{
 const doc=new ReadingDocument();
 let ready!:(value:{release:()=>Promise<void>})=>void,released=false;
 const stop=manageWakeLock(doc,()=>new Promise(resolve=>{ready=resolve;}));
 stop();ready({release:async()=>{released=true;}});await settle();
 assert.equal(released,true);
});
