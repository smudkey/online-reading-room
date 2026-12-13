import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as history from '../src/readingHistory.ts';

test('recent reading returns up to three distinct library books by valid saved reading time',()=>{
 const recent=(history as any).recentReading;assert.equal(typeof recent,'function');
 const t=(id:string,updated:string,removed=false)=>({id,removed,progress:{updated}});
 const one=t('old','2026-12-06T00:00:00+00:00');const two=t('done','2026-12-07T08:30:00+08:00');const three=t('later','2026-12-07T01:00:00Z');const four=t('newest','2026-12-08T02:00:00Z');
 const input=[one,three,{...two,status:'finished'},t('bad','not a date'),t('removed','2026-12-12T00:00:00Z',true),four,{id:'unopened',progress:null}];
 assert.deepEqual(recent(input).map((b:any)=>b.id),['newest','later','done']);
 assert.deepEqual(recent([one]).map((b:any)=>b.id),['old']);assert.deepEqual(recent([]),[]);
});

test('PDF reaches its end only after the actual final page renders and its bottom is in view',()=>{
 const final=(history as any).pdfEndVisible;assert.equal(typeof final,'function');
 assert.equal(final(0,2,true,400,700),false);
 assert.equal(final(1,2,false,400,700),false);
 assert.equal(final(1,2,true,1040,700),false);
 assert.equal(final(1,2,true,701.5,700),true);
 assert.equal(final(1,2,true,-20,700),false);
});
