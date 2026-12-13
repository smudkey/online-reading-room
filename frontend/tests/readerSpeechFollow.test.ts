import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createReadingSpeech,splitReadingRoles} from '../src/readingSpeechSession.ts';
import {overlappingSpeechRuns,speechSnippet} from '../src/readerSpeechText.ts';

test('speech offsets point to each repeated sentence, including quoted dialogue',()=>{
 const text='  风很轻。 风很轻。 他问：“风很轻？”';
 const chunks=splitReadingRoles(text,true);
 assert.deepEqual(chunks.map(x=>[x.role,x.text]),[
  ['narration','风很轻。'],['narration','风很轻。'],['narration','他问：'],['dialogue','风很轻？'],
 ]);
 assert.deepEqual(chunks.map(x=>text.slice(x.start,x.end)),chunks.map(x=>x.text));
 assert.deepEqual(chunks.map(x=>x.start),[2,7,12,16]);
 const english='It is 3.14. Next sentence.';
 assert.deepEqual(splitReadingRoles(english,false).map(x=>x.text),['It is 3.14.','Next sentence.']);
});
test('a range maps to the intersected DOM segments without touching gaps or adjacent words',()=>{
 const runs=[{start:0,end:3},{start:3,end:6},{start:7,end:10}];
 assert.deepEqual(overlappingSpeechRuns(runs,2,8).map(x=>[x.offset,x.length]),[[2,1],[0,3],[0,1]]);
 assert.equal(speechSnippet('  海边\n\n 的  故事 '),'海边 的 故事');
});
test('start at a paragraph; pause keeps the highlighted sentence, advancing updates its source range',async()=>{
 const done:(()=>void)[]=[],selection:string[]=[];
 const states:{focus?:{key:string;start:number;end:number};phase:string}[]=[];
 const audio=createReadingSpeech({speak:text=>{selection.push(text);return new Promise(resolve=>done.push(resolve));},next:()=>{},change:state=>states.push(state)});
 audio.update({key:'s1',hasNext:false,read:()=>'第一段。\n第二段。第三句。'});
 audio.start(false,1,undefined,false,5);
 assert.equal(selection[0],'第二段。');
 const focus={key:'s1',start:5,end:9};
 assert.deepEqual(states.at(-1)?.focus,focus);
 audio.pause();assert.deepEqual(states.at(-1)?.focus,focus);
 audio.resume();done[1]();await Promise.resolve();
 assert.equal(selection.at(-1),'第三句。');
 assert.deepEqual(states.at(-1)?.focus,{key:'s1',start:9,end:13});
 audio.stop();assert.equal(states.at(-1)?.focus,undefined);
});
