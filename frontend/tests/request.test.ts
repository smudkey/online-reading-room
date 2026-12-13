import assert from 'node:assert/strict';
import {test} from 'node:test';
import {requestJson,RequestError} from '../src/request.ts';
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
test('JSON requests preserve successful data and request options',async()=>{
 let seen:RequestInit|undefined;
 const result=await requestJson('/api/value',{method:'PATCH',body:'{}'},{fetcher:async(_url,init)=>{seen=init;return json({saved:true});}});
 assert.deepEqual(result,{saved:true});assert.equal(seen?.method,'PATCH');assert.ok(seen?.signal);
});
test('a read deadline aborts an unresponsive request with an actionable error',async()=>{
 let aborted=false;
 await assert.rejects(requestJson('/api/books',{}, {timeoutMs:8,fetcher:async(_url,init)=>await new Promise((_resolve,reject)=>init!.signal!.addEventListener('abort',()=>{aborted=true;reject(new DOMException('Aborted','AbortError'));}))}),e=>e instanceof RequestError&&e.kind==='timeout'&&/重试/.test(e.message));
 assert.equal(aborted,true);
});
test('timed out writes are never retried and explain that server results may already exist',async()=>{
 let calls=0;
 await assert.rejects(requestJson('/api/upload',{method:'POST'},{timeoutMs:8,fetcher:async(_url,init)=>{calls++;return await new Promise((_r,reject)=>init!.signal!.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError'))));}}),e=>e instanceof RequestError&&/可能已.*完成|可能已.*提交/.test(e.message));
 assert.equal(calls,1);
});
test('server errors retain HTTP status and validation detail',async()=>{
 await assert.rejects(requestJson('/api/value',{}, {fetcher:async()=>json({detail:'书单已更新，请刷新后重试'},409)}),e=>e instanceof RequestError&&e.status===409&&e.message==='书单已更新，请刷新后重试');
});
test('invalid success JSON and offline failures produce distinct recovery messages',async()=>{
 await assert.rejects(requestJson('/api/books',{}, {fetcher:async()=>new Response('<html>proxy page</html>')}),e=>e instanceof RequestError&&e.kind==='response');
 await assert.rejects(requestJson('/api/books',{}, {fetcher:async(url)=>{assert.equal(url,'/api/books');throw new TypeError('Failed to fetch');}}),e=>e instanceof RequestError&&e.kind==='network'&&/阅览室服务器/.test(e.message));
});
test('success clears its timeout',async()=>{
 let signal:AbortSignal|undefined;
 await requestJson('/api/books',{}, {timeoutMs:8,fetcher:async(_url,init)=>{signal=init?.signal as AbortSignal;return json([]);}});
 await new Promise(r=>setTimeout(r,15));assert.equal(signal?.aborted,false);
});
test('a response body that never finishes is still bounded by the request deadline',async()=>{
 await assert.rejects(requestJson('/api/books',{}, {timeoutMs:8,fetcher:async()=>({ok:true,status:200,json:()=>new Promise(()=>{})}) as Response}),e=>e instanceof RequestError&&e.kind==='timeout');
});
