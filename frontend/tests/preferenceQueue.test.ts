import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createPreferenceQueue} from '../src/preferenceQueue.ts';

type Preferences={fontSize:number;theme:string;lineHeight:number};
function deferred(){
 let resolve!:()=>void,reject!:(error:unknown)=>void;
 const promise=new Promise<void>((yes,no)=>{resolve=yes;reject=no;});
 return{promise,resolve,reject};
}
const nextMicrotask=()=>new Promise<void>(resolve=>queueMicrotask(resolve));

test('same-task preference changes are deferred and saved as one latest patch',async()=>{
 const patches:Partial<Preferences>[]=[];
 const queue=createPreferenceQueue<Preferences>(async patch=>{patches.push(patch);});
 queue.submit({fontSize:18});
 queue.submit({theme:'dark'});
 queue.submit({fontSize:24});
 assert.deepEqual(patches,[]);
 await queue.flush();
 assert.deepEqual(patches,[{fontSize:24,theme:'dark'}]);
});

test('a pending burst waits for the active save and merges independent fields',async()=>{
 const first=deferred(),second=deferred();
 const patches:Partial<Preferences>[]=[];
 let active=0,maximumActive=0;
 const queue=createPreferenceQueue<Preferences>(async patch=>{
  patches.push(patch);active++;maximumActive=Math.max(maximumActive,active);
  await(patches.length===1?first.promise:second.promise);
  active--;
 });
 queue.submit({fontSize:18});
 await nextMicrotask();
 assert.deepEqual(patches,[{fontSize:18}]);
 queue.submit({fontSize:20});
 queue.submit({theme:'dark'});
 queue.submit({fontSize:28});
 queue.submit({lineHeight:1.8});
 await nextMicrotask();
 assert.equal(patches.length,1);
 first.resolve();
 await nextMicrotask();
 assert.deepEqual(patches,[{fontSize:18},{fontSize:28,theme:'dark',lineHeight:1.8}]);
 assert.equal(maximumActive,1);
 second.resolve();
 await queue.flush();
 assert.equal(active,0);
});

test('flush waits for every save including changes submitted while it is draining',async()=>{
 const first=deferred(),second=deferred();
 const patches:Partial<Preferences>[]=[];
 const queue=createPreferenceQueue<Preferences>(async patch=>{
  patches.push(patch);
  await(patches.length===1?first.promise:second.promise);
 });
 queue.submit({fontSize:18});
 let flushed=false;
 const flushing=queue.flush().then(()=>{flushed=true;});
 await nextMicrotask();
 assert.equal(patches.length,1);
 assert.equal(flushed,false);
 queue.submit({fontSize:30});
 first.resolve();
 await nextMicrotask();
 assert.deepEqual(patches,[{fontSize:18},{fontSize:30}]);
 assert.equal(flushed,false);
 second.resolve();
 await flushing;
 assert.equal(flushed,true);
});

test('a rejected save reports its error and still saves the latest pending patch',async()=>{
 const first=deferred();
 const patches:Partial<Preferences>[]=[],errors:unknown[]=[];
 const failure=new Error('network unavailable');
 const queue=createPreferenceQueue<Preferences>(async patch=>{
  patches.push(patch);
  if(patches.length===1)await first.promise;
 },error=>{errors.push(error);});
 queue.submit({fontSize:18});
 await nextMicrotask();
 assert.equal(patches.length,1);
 queue.submit({fontSize:20});
 queue.submit({fontSize:32,theme:'sepia'});
 first.reject(failure);
 await queue.flush();
 assert.deepEqual(errors,[failure]);
 assert.deepEqual(patches,[{fontSize:18},{fontSize:32,theme:'sepia'}]);
});

test('new changes save after a failed queue has drained without an error callback',async()=>{
 const patches:Partial<Preferences>[]=[];
 const queue=createPreferenceQueue<Preferences>(async patch=>{
  patches.push(patch);
  if(patches.length===1)throw new Error('offline');
 });
 queue.submit({fontSize:18});
 await queue.flush();
 assert.deepEqual(patches,[{fontSize:18}]);
 queue.submit({theme:'dark'});
 await queue.flush();
 assert.deepEqual(patches,[{fontSize:18},{theme:'dark'}]);
 await queue.flush();
 assert.equal(patches.length,2);
});

test('pending changes save automatically without a flush or component lifecycle call',async()=>{
 const first=deferred(),secondStarted=deferred();
 const patches:Partial<Preferences>[]=[];
 const queue=createPreferenceQueue<Preferences>(async patch=>{
  patches.push(patch);
  if(patches.length===1)await first.promise;
  else secondStarted.resolve();
 });
 queue.submit({fontSize:18});
 await nextMicrotask();
 assert.equal(patches.length,1);
 queue.submit({fontSize:34});
 first.resolve();
 await secondStarted.promise;
 assert.deepEqual(patches,[{fontSize:18},{fontSize:34}]);
 await queue.flush();
});
