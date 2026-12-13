import assert from 'node:assert/strict';
import test from 'node:test';
import type {Book} from '../src/api.ts';
import {browseThemes,deskEntries,deskHref,deskTab,readerReturn,savedProgress} from '../src/readingDeskModel.ts';

const book=(id:string,fields:Partial<Book>={}):Book=>({id,title:id,author:'',publisher:'',year:null,print_pages:null,tags:[],favorite:false,status:'to_read',progress:null,versions:[{id:id+'-txt',book_id:id,format:'txt',pages:0,text_pages:1,filename:'',available:true,error:'',path:''}],...fields});
const progress=(id:string,updated:string,fraction?:number)=>({version_id:id+'-txt',updated,position:{fraction,section:2}});
const trial={mode:'vip',published:true,can_read_full:false,preview_pages:2,preview_chars:1200} as const;

test('theme shelves only return actual books and deduplicate matching tags',()=>{
 const first=book('a',{tags:['自然','自然 ','天文']});
 const second=book('b',{tags:['自然','科普']});
 const themes=browseThemes([first,second,book('c')]);
 assert.deepEqual(themes.find(group=>group.name==='自然')?.books.map(x=>x.id),['a','b']);
 assert.ok(themes.length>1);
 assert.deepEqual(browseThemes([book('untagged')]),[]);
});
test('recent reading excludes absent and unreadable saved versions and orders by saved date',()=>{
 const old=book('old',{progress:progress('old','2026-12-01',.3)});
 const latest=book('latest',{progress:progress('latest','2026-12-02',.7)});
 const missing=book('missing',{progress:progress('another','2026-12-03',.9)});
 assert.deepEqual(deskEntries([old,missing,latest,book('new')],'recent').map(x=>x.id),['latest','old']);
});
test('favorites and finished are separate collections, with truthful trial labels',()=>{
 const list=[book('a',{favorite:true}),book('b',{status:'finished'}),book('c',{favorite:true,status:'finished'})];
 assert.deepEqual(deskEntries(list,'favorites').map(b=>b.id),['a','c']);
 assert.deepEqual(deskEntries(list,'finished').map(b=>b.id),['b','c']);
 assert.deepEqual(deskEntries([...list,book('d',{status:'reading'})],'reading').map(b=>b.id),['d']);
 assert.deepEqual(savedProgress(book('trial',{access:trial,progress:progress('trial','2026-12-01',.995)})),{percent:null,label:'试读位置已保存'});
 assert.deepEqual(savedProgress(book('full',{progress:progress('full','2026-12-01',.995)})),{percent:99,label:'已读 99%'});
});
test('desk tabs and reader return accept local views only',()=>{
 assert.equal(deskHref('recent'),'#/shelves?tab=recent');
 assert.equal(deskTab('#/shelves?tab=recent'),'recent');
 assert.equal(deskTab('#/shelves?tab=other'),'shelves');
 assert.equal(readerReturn('/shelves?tab=recent'),'/shelves?tab=recent');
 assert.equal(readerReturn('/shelves?tab=reading'),'/shelves?tab=reading');
 assert.equal(readerReturn('/catalogue?q=自然&view=list'),'/catalogue?q=%E8%87%AA%E7%84%B6&view=list');
 for(const path of ['//example.com','/admin','/shelves?tab=recent#other','/book/a/b','/read/a/b'])assert.equal(readerReturn(path),undefined);
});

test('read later contains explicit saves only and orders them by date added',()=>{
 const saved=[book('early',{read_later_at:'2026-12-01'}),book('default'),book('new',{read_later_at:'2026-12-03',status:'reading'})];
 assert.deepEqual(deskEntries(saved,'later').map(b=>b.id),['new','early']);
 assert.equal(readerReturn('/shelves?tab=later'),'/shelves?tab=later');
});
