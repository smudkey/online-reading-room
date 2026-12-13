import assert from 'node:assert/strict';
import {test} from 'node:test';
import {coverImageRequest} from '../src/bookCover.ts';

test('a replaced cover gets a new authenticated URL while a missing cover needs no request',()=>{
 const ready=(revision:string)=>({id:'shelf #1',cover:{state:'ready' as const,revision}});
 assert.equal(coverImageRequest(ready('etag 1'),undefined,0)?.url,'/api/books/shelf%20%231/cover?rev=etag+1');
 assert.notEqual(coverImageRequest(ready('etag 2'),undefined,0)?.url,coverImageRequest(ready('etag 1'),undefined,0)?.url);
 assert.equal(coverImageRequest({id:'txt',cover:{state:'missing'}},undefined,0),null);
 assert.equal(coverImageRequest({id:'older-server'},undefined,0),null);
});

test('native cover props never fall back to the unauthenticated WebView origin',()=>{
 const book={id:'known',cover:{state:'ready' as const,revision:'abc'}};
 assert.equal(coverImageRequest(book,null,0),null);
 assert.deepEqual(coverImageRequest(book,'blob:book-cover',0),{url:'blob:book-cover'});
});

test('removed books keep a placeholder instead of requesting a forbidden cover',()=>{
 assert.equal(coverImageRequest({id:'archived',removed:true,cover:{state:'pending'}},undefined,0),null);
});

test('pending covers retry with new URLs after progressively longer delays and stop',()=>{
 const book={id:'queued',cover:{state:'pending' as const}};
 const first=coverImageRequest(book,undefined,0);
 const second=coverImageRequest(book,undefined,1);
 const last=coverImageRequest(book,undefined,4);
 assert.ok(first&&second&&last);
 assert.ok(first.retryAfterMs!>0&&second.retryAfterMs!>first.retryAfterMs!);
 assert.notEqual(first.url,second.url);
 assert.equal(last.retryAfterMs,undefined);
 assert.equal(coverImageRequest(book,undefined,5),null);
});

test('public shelves retry a pending thumbnail through the published cover endpoint',()=>{
 const book={id:'a book',cover:{state:'pending' as const}};
 assert.deepEqual(coverImageRequest(book,undefined,1,true),{
  url:'/api/public/books/a%20book/cover?attempt=1',retryAfterMs:5000,
 });
 assert.equal(coverImageRequest(book,undefined,5,true),null);
});
