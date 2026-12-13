import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createReadingSpeech,speechRate,splitForSpeech} from '../src/readingSpeechSession.ts';

const tick=async()=>{await Promise.resolve();await Promise.resolve();};
function fixture(){
 const utterances:{text:string;rate:number;signal:AbortSignal;done:()=>void;fail:(reason:Error)=>void}[]=[];
 const states:{phase:string;message:string}[]=[];
 let turns=0;
 const reader=createReadingSpeech({speak:(text,rate,signal)=>new Promise<void>((done,fail)=>utterances.push({text,rate,signal,done,fail})),next:()=>{turns++;},change:state=>states.push(state),timeout:200});
 const page=(key:string,text:string,hasNext=true)=>reader.update({key,hasNext,read:()=>text});
 return {utterances,states,reader,page,turns:()=>turns};
}

test('speech normalization does not split a Unicode code point and clamps bad rates',()=>{
 assert.deepEqual(splitForSpeech(' 风声。\n 水声！ '),['风声。','水声！']);
 assert.equal(splitForSpeech('字'.repeat(179)+'😀好').join(''),'字'.repeat(179)+'😀好');
 assert.equal(speechRate(NaN),1);assert.equal(speechRate(10),2);assert.equal(speechRate(.1),.75);
});
test('continuous playback waits for a new screen, reads it, and stops at the end',async()=>{
 const x=fixture();x.page('old','第一屏。');x.reader.start(true,1.25);
 assert.equal(x.utterances[0].rate,1.25);
 x.utterances[0].done();await tick();
 assert.equal(x.turns(),1);assert.equal(x.states.at(-1)?.phase,'advancing');
 x.page('old','重复渲染不能重读。');assert.equal(x.utterances.length,1);
 x.page('new','末屏。',false);assert.equal(x.utterances[1].text,'末屏。');
 x.utterances[1].done();await tick();
 assert.equal(x.turns(),1);assert.match(x.states.at(-1)?.message||'',/末尾/);
});
test('pause and rate changes restart the current sentence and ignore stale completion',async()=>{
 const x=fixture();x.page('a','前句。后句。');x.reader.start(false,1);
 x.utterances[0].done();await tick();
 assert.equal(x.utterances[1].text,'后句。');
 x.reader.pause();assert.equal(x.utterances[1].signal.aborted,true);
 x.reader.setRate(1.5);x.reader.resume();
 assert.equal(x.utterances[2].text,'后句。');assert.equal(x.utterances[2].rate,1.5);
 x.utterances[1].done();await tick();
 assert.equal(x.states.at(-1)?.phase,'playing');
 x.utterances[2].done();await tick();
 assert.equal(x.turns(),0);assert.equal(x.states.at(-1)?.phase,'idle');
});
test('manual navigation pauses and resume reads the new screen',()=>{
 const x=fixture();x.page('a','旧页。');x.reader.start(true,1);
 x.page('b','新页。');
 assert.equal(x.utterances[0].signal.aborted,true);assert.equal(x.states.at(-1)?.phase,'paused');
 x.reader.resume();assert.equal(x.utterances[1].text,'新页。');x.reader.stop();
});
test('blank scanned screen stops continuous reading without skipping',async()=>{
 const x=fixture();x.page('a','旧页。');x.reader.start(true,1);
 x.utterances[0].done();await tick();x.page('b','');
 assert.equal(x.turns(),1);assert.equal(x.utterances.length,1);assert.match(x.states.at(-1)?.message||'',/文字识别/);
});
test('stopping an automatic turn prevents the next screen from speaking',async()=>{
 const x=fixture();x.page('a','旧页。');x.reader.start(true,1);
 x.utterances[0].done();await tick();x.reader.stop();x.page('b','新页。');
 assert.equal(x.utterances.length,1);assert.equal(x.states.at(-1)?.phase,'idle');
});
