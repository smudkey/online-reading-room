import {test} from 'node:test';
import assert from 'node:assert/strict';
import {availableVoiceProfiles,voiceDirection,styledSpeech,chooseReadingVoice,readingVoiceSample,voiceStyles} from '../src/readingVoices.ts';
import {splitReadingRoles} from '../src/readingSpeechSession.ts';

test('voice catalog deduplicates installed voices and preserves premium metadata',()=>{
 const list=availableVoiceProfiles([{id:'zh',name:'声线 A',lang:'zh-CN'},{id:'zh',name:'重复',lang:'zh-CN'},{id:'hq',name:'声线 B（Enhanced）',lang:'zh-CN',premium:true}]);
 assert.deepEqual(list.map(i=>i.id),['hq','zh']);
});
test('balanced style keeps rate and pitch, expressive style reacts to punctuation and dialogue',()=>{
 assert.deepEqual(styledSpeech('你好。',1,'natural','narration'),{rate:1,pitch:1});
 assert.ok(styledSpeech('真的吗？',1,'story','dialogue').pitch>styledSpeech('晚上好。',1,'story','narration').pitch);
 assert.ok(styledSpeech('晚安。',1,'calm','narration').rate<1);
 assert.ok(styledSpeech('出发！',2,'lively','dialogue').rate<=2);
 assert.equal(voiceDirection({style:'story',narrator:'a',dialogue:'b'},'dialogue'),'b');
});
test('dialogue emphasis preserves narration and uses a separate role only for paired spoken quotes',()=>{
 const text='他问：“我们几点到？” 她答：「七点。」下一句。';
 assert.deepEqual(splitReadingRoles(text,true).map(x=>[x.role,x.text]),[
  ['narration','他问：'],['dialogue','我们几点到？'],['narration','她答：'],['dialogue','七点。'],['narration','下一句。']
 ]);
 assert.ok(splitReadingRoles('术语“价值”应先解释。',true).every(x=>x.role==='narration'));
 assert.ok(splitReadingRoles('他问：“我们几点到？',true).every(x=>x.role==='narration'));
});
test('a removed explicit voice never plays the automatic speaker',()=>{
 const voices=[{id:'a',lang:'zh-CN'},{id:'b',lang:'en-US'}];
 assert.equal(chooseReadingVoice(voices,'zh','missing'),undefined);
 assert.equal(chooseReadingVoice(voices,'zh','b'),voices[1]);
 assert.equal(chooseReadingVoice(voices,'zh'),voices[0]);
});
test('the same sample demonstrates five distinct deliveries and several sentence contours',()=>{
 const sample=readingVoiceSample('zh','narration');
 assert.equal(sample.length,3);
 assert.match(sample[1],/？$/u);
 assert.match(sample[2],/！$/u);
 const deliveries=voiceStyles.map(style=>sample.map(text=>styledSpeech(text,1,style.id,'narration')));
 assert.equal(new Set(deliveries.map(item=>JSON.stringify(item))).size,voiceStyles.length);
 assert.ok(deliveries[3][0].rate<=.82);
 assert.ok(deliveries[4][2].pitch>=1.2);
});
