import assert from 'node:assert/strict';
import {test} from 'node:test';
import {groupNoteBooks,noteBookHref,titleMatches} from '../src/noteBooks.ts';

test('different books sharing a title stay separate; newer copies of a note appear once',()=>{
 const make=(bookKey:string,id:string,updated:string,sourceHref?:string)=>({bookKey,title:'投资 ABC',sourceHref,note:{id,updated,kind:'book'}});
 const groups=groupNoteBooks([make('nas-a','first','2026-12-01'),make('nas-a','first','2026-12-02','#local'),make('nas-a','second','2026-12-03'),make('nas-b','first','2026-12-01')]);
 assert.deepEqual(groups.map(group=>[group.key,group.rows.map(row=>row.note.id)]),[['nas-a',['second','first']],['nas-b',['first']]]);
 assert.equal(groups[0].rows[1].sourceHref,'#local');
 assert.ok(titleMatches(groups[0].title,'  ａｂｃ  '));
 assert.ok(!titleMatches(groups[0].title,'first'));
});

test('book and note links round trip opaque local keys',()=>{
 const href=noteBookHref('#notes','http://192.0.2.1|a b+书','a&b');
 const params=new URLSearchParams(href.split('?')[1]);
 assert.equal(params.get('book'),'http://192.0.2.1|a b+书');
 assert.equal(params.get('note'),'a&b');
 assert.equal(noteBookHref('#notes'),'#notes');
});
