import assert from 'node:assert/strict';
import test from 'node:test';
import {catalogueAuthors, catalogueFacets, catalogueFilters, catalogueHref, catalogueResult, catalogueTags, catalogueFormats, bookHref, catalogueBack, readableVersion, searchSuggestions, relatedBooks} from '../src/catalogueModel.ts';
import type {Book} from '../src/api.ts';

const book=(id:string,title:string,patch:Partial<Book>={}):Book=>({id,title,author:'作者',publisher:'出版社',year:null,print_pages:null,tags:[],favorite:false,status:'to_read',versions:[],progress:null,...patch});
const version=(format:string)=>({id:format,book_id:'1',format,pages:0,text_pages:0,filename:'',available:true,error:'',path:''});
const books=[
 book('1','中国历史',{author:'王明',publisher:'中华书局',tags:['历史','历史',''],isbn:'978-7-100-00123-4',versions:[version('epub')],access:{mode:'free',published:true,can_read_full:true,preview_pages:0,preview_chars:0}}),
 book('2','编程入门',{tags:['科技'],versions:[version('pdf'),version('EPUB')],access:{mode:'vip',published:true,can_read_full:false,preview_pages:5,preview_chars:1000}}),
 book('3','文学选读',{tags:[],favorite:true,status:'reading',versions:[version('txt')]}),
];
test('real tags and formats count a book once and ignore empty labels',()=>{
 assert.deepEqual(catalogueTags(books).sort((a,b)=>a.value.localeCompare(b.value,'zh-CN')),[{value:'科技',count:1},{value:'历史',count:1}]);
 assert.deepEqual(catalogueFormats(books),['EPUB','PDF','TXT']);
});
test('Chinese title, author, publisher and normalized ISBN search, not description',()=>{
 for(const q of ['中国','王明','中华','9787100001234','９７８－７－１００－００１２３－４']) assert.equal(catalogueResult(books,{q}).total,1);
 assert.equal(catalogueResult([book('x','书',{description:'hidden phrase'})],{q:'hidden phrase'}).total,0);
});
test('combined category format access and status filters use exact metadata',()=>{
 assert.deepEqual(catalogueResult(books,{category:'科技',format:'epub',access:'vip'}).items.map(b=>b.id),['2']);
 assert.equal(catalogueResult(books,{category:'科'}).total,0);
 assert.deepEqual(catalogueResult(books,{status:'reading'}).items.map(b=>b.id),['3']);
 assert.deepEqual(catalogueResult(books,{status:'to_read'}).items.map(b=>b.id),['1','2']);
 assert.equal(catalogueResult(books,{access:'free'}).total,2);
});
test('default preserves source ordering, title sort does not mutate input',()=>{
 assert.deepEqual(catalogueResult(books,{}).items.map(b=>b.id),['1','2','3']);
 assert.deepEqual(catalogueResult(books,{sort:'title'}).items.map(b=>b.title),books.map(b=>b.title).sort((a,b)=>a.localeCompare(b,'zh-CN')));
 assert.deepEqual(books.map(b=>b.id),['1','2','3']);
});
test('pagination clamps stale pages after filtering and handles empty results',()=>{
 const many=Array.from({length:50},(_,i)=>book(String(i),'书'+i));
 assert.equal(catalogueResult(many,{page:2}).items.length,24);
 assert.equal(catalogueResult(many,{page:99}).page,3);
 assert.equal(catalogueResult(books,{page:99,category:'历史'}).items[0].id,'1');
 const empty=catalogueResult(books,{category:'不存在',page:4});
 assert.equal(empty.page,1); assert.equal(empty.total,0); assert.deepEqual(empty.items,[]);
});
test('URL filters round-trip supported values and reject malformed pages and choices',()=>{
 const filters=catalogueFilters('#/catalogue?q=%E4%B8%AD%E5%9B%BD&category=%E5%8E%86%E5%8F%B2&format=epub&access=vip&sort=title&page=2&status=reading');
 assert.equal(filters.q,'中国'); assert.equal(filters.format,'EPUB'); assert.equal(filters.page,2);
 assert.deepEqual(catalogueFilters(catalogueHref(filters)),filters);
 assert.equal(catalogueFilters('#/catalogue?page=1e5&sort=no&access=no').page,1);
 assert.equal(catalogueFilters('#/catalogue?page=-2').page,1);
 assert.equal(catalogueFilters('#/catalogue?sort=no&access=no').sort,'recent');
 assert.equal(catalogueHref({category:'文学',page:1}),'#/catalogue?category=%E6%96%87%E5%AD%A6');
});

test('list presentation and favorite filtering survive a catalogue URL round trip',()=>{
 const filters=catalogueFilters(catalogueHref({view:'list',status:'favorite',access:'free'}));
 assert.equal(filters.view,'list');
 assert.deepEqual(catalogueResult(books,filters).items.map(b=>b.id),['3']);
 assert.equal(catalogueFilters('#/catalogue?view=unknown').view,'grid');
});

test('book detail breadcrumbs preserve legitimate catalogue state only',()=>{
 const catalogue=catalogueHref({view:'list',q:'科学',page:2});
 assert.equal(catalogueBack(bookHref(books[0],catalogue)),catalogue);
 assert.equal(catalogueBack('#/book/a?from='+encodeURIComponent('https://elsewhere.test/')),'#/catalogue');
 assert.equal(catalogueBack('#/book/a?from='+encodeURIComponent('#/admin')),'#/catalogue');
});

test('reading chooses a usable version, with valid progress and explicit choice taking priority',()=>{
 const item=book('b','书',{versions:[{...version('pdf'),available:false},version('txt'),version('epub')],progress:{version_id:'epub',position:{},updated:''}});
 assert.equal(readableVersion(item)?.id,'epub');
 assert.equal(readableVersion(item,'txt')?.id,'txt');
 assert.equal(readableVersion({...item,progress:{...item.progress!,version_id:'missing'}})?.id,'txt');
 assert.equal(readableVersion({...item,versions:[{...version('pdf'),available:false}]}),undefined);
});

test('quick search puts title matches ahead of metadata matches and limits results',()=>{
 const list=[book('publisher','其他',{publisher:'科学'}),book('prefix','科学观察'),book('exact','科学'),book('contains','走近科学')];
 assert.deepEqual(searchSuggestions(list,' 科学 ',3).map(b=>b.id),['exact','prefix','contains']);
 assert.deepEqual(searchSuggestions(list,'   '),[]);
});

test('catalogue combines multiple search terms and exact author with relevance ordering',()=>{
 const list=[book('b','成为科学的同伴',{tags:['观察'],author:'编辑组'}),book('a','科学观察',{tags:['自然'],author:'编辑组'}),book('c','科学观察',{author:'编辑部'})];
 assert.deepEqual(catalogueResult(list,{q:'科学 观察',author:'编辑组',sort:'relevance'}).items.map(b=>b.id),['a','b']);
 const byAuthor=catalogueHref({author:'编辑组',sort:'relevance'});
 assert.equal(catalogueFilters(byAuthor).author,'编辑组');
 assert.equal(catalogueFilters(byAuthor).sort,'relevance');
});

test('facet counts reflect the other filters and count a multi-version book once per format',()=>{
 const items=[...books,book('4','历史指南',{author:'王明',tags:['历史'],versions:[version('epub'),version('EPUB'),version('PDF')]})];
 const facet=catalogueFacets(items,{category:'历史',format:'epub'});
 assert.equal(facet.count('format','EPUB'),2);
 assert.equal(facet.count('format','PDF'),1);
 assert.equal(facet.count('category','科技'),1);
 assert.equal(facet.count('access','free'),2);
 assert.equal(facet.count('access','vip'),0);
 const invalid=catalogueFacets(items,{category:'历史',access:'vip'});
 assert.equal(invalid.count('format','EPUB'),0);
 assert.equal(invalid.count('category','科技'),1);
});

test('recommendations favor specific shared topics and explain the actual link',()=>{
 const main=book('a','主书',{author:'林书',tags:['自然','海岸','原创短读']});
 const broad=book('b','自然书',{author:'其他',tags:['自然','原创短读']});
 const topic=book('c','海岸书',{author:'其他',tags:['海岸','自然']});
 const same=book('d','同作者',{author:'林书'});
 const unrelated=book('e','其他',{author:'其他',tags:['原创短读']});
 const result=relatedBooks(main,[main,broad,topic,same,unrelated]);
 assert.equal(result[0].reason,'同主题：海岸');
 assert.deepEqual(new Set(result.map(item=>item.book.id)),new Set(['b','c','d']));
 assert.equal(result.find(item=>item.book===same)?.reason,'同作者：林书');
});

test('series filters are exact after normalization, count against other facets, and survive the URL',()=>{
 const values=[book('a','上册',{series:'阅读室短读',versions:[version('epub')]}),book('b','下册',{series:' 阅读室短读 ',versions:[version('PDF')]}),book('c','外传',{series:'阅读室短读外传'})];
 const filters=catalogueFilters(catalogueHref({series:'阅读室短读',status:'read_later'}));
 assert.equal(filters.series,'阅读室短读');
 assert.equal(filters.status,'read_later');
 assert.equal(catalogueResult(values,{series:filters.series}).total,2);
 assert.equal(catalogueFacets(values,{format:'PDF'}).count('series',filters.series),1);
 assert.deepEqual(catalogueResult([{...values[0],read_later_at:'2026-12-10'},values[1]],filters).items.map(x=>x.id),['a']);
});

test('co-authored books count once per credit and preserve surname-comma names',()=>{
 const entries=[book('joint','合著',{author:' 王明、林书；王明 '}),book('solo','独著',{author:'林书'}),
  book('western','著作',{author:'Austen, Jane; ＪＡＮＥ  ＡＵＳＴＥＮ'}),book('repeat','作品',{author:'Jane Austen'}),book('missing','匿名',{author:'　'})];
 const index=new Map(catalogueAuthors(entries).map(group=>[group.name,group.books.map(item=>item.id)]));
 assert.deepEqual(index.get('王明'),['joint']);
 assert.deepEqual(index.get('林书'),['joint','solo']);
 assert.deepEqual(index.get('Austen, Jane'),['western']);
 assert.deepEqual(index.get('ＪＡＮＥ ＡＵＳＴＥＮ'),['western','repeat']);
 assert.equal(index.size,4);
});

test('author links, legacy whole-credit links and cross-filter counts agree',()=>{
 const entries=[book('a','上册',{author:'林书、王明',versions:[version('pdf')]}),
  book('b','下册',{author:'林书',versions:[version('epub')]}),book('c','外传',{author:'林书华',versions:[version('pdf')]})];
 const filters=catalogueFilters(catalogueHref({author:'林书',format:'PDF'}));
 assert.deepEqual(catalogueResult(entries,filters).items.map(item=>item.id),['a']);
 assert.deepEqual(catalogueResult(entries,{author:'林书、王明'}).items.map(item=>item.id),['a']);
 assert.equal(catalogueFacets(entries,filters).count('author','林书'),1);
 assert.equal(catalogueFacets(entries,filters).count('format','EPUB'),1);
});

test('a shared co-author can connect two books even when their other authors differ',()=>{
 const first=book('a','合著',{author:'林书、王明'});
 const match=book('b','共著',{author:'王明；陈溪'});
 const other=book('c','无关',{author:'王明月'});
 assert.deepEqual(relatedBooks(first,[match,other]).map(({book,reason})=>[book.id,reason]),[['b','同作者：王明']]);
});
