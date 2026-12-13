import assert from 'node:assert/strict';
import {test} from 'node:test';
import {prepareCoverUpload} from '../src/coverUpload.ts';

test('a renamed GIF is rejected before it reaches the cover endpoint',async()=>{
 const file=new File(['GIF89a'],'fake.png',{type:'image/png'});
 await assert.rejects(prepareCoverUpload(file),/JPEG.*PNG.*WebP/);
});

test('blank files and oversized originals are rejected before decoding',async()=>{
 await assert.rejects(prepareCoverUpload(new File([],'empty.jpg')),/空/);
 const large=new File([new Uint8Array(25*1024*1024+1)],'large.jpg');
 await assert.rejects(prepareCoverUpload(large),/25 MB/);
});
