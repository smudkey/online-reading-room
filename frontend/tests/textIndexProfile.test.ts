import assert from 'node:assert/strict';
import {test} from 'node:test';
import {textIndexSignature,textIndexSource} from '../src/textIndexProfile.ts';

test('saved pagination is reused only for the same source revision, viewport, and typography',()=>{
 const book=textIndexSource('edition','pdf','Book',0,20,7);
 const make=(source=book,height=700,fontSize=20)=>textIndexSignature(source,380,height,{fontSize});
 assert.equal(make(),textIndexSignature(book,380,700,{}));
 assert.notEqual(make(),make(textIndexSource('edition','pdf','Book',1,20,8)));
 assert.notEqual(make(),make(book,450));
 assert.notEqual(make(),make(book,700,22));
});
