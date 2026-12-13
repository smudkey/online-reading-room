import assert from 'node:assert/strict';
import test from 'node:test';
import {catalogOptions, facetValues, matchesCatalog, normalizeIsbn, facetFromParams} from '../src/catalogFacets.ts';

const books=[
 {title:'投资手册',author:'王明、李华',publisher:'中信出版社',tags:['理财','入门'],isbn:'9780374533557'},
 {title:'公司金融',author:'李华',publisher:'机械工业出版社',tags:['理财']},
 {title:'生活',author:'王明',publisher:'中信出版社',tags:['生活']},
];
test('authors and tags have exact facet matches and book counts',()=>{
 assert.deepEqual(catalogOptions(books,'author').find(option=>option.value==='李华'),{value:'李华',count:2});
 assert.equal(matchesCatalog(books[0],'978-0-374-53355-7',{kind:'tag',value:'理财'}),true);
 assert.equal(matchesCatalog(books[0],'',{kind:'publisher',value:'中信'}),false);
 assert.equal(matchesCatalog(books[2],'',{kind:'author',value:'李华'}),false);
});
test('facet links validate the kind and normalize display values; ISBN uses a checksum',()=>{
 assert.deepEqual(facetFromParams(new URLSearchParams('facet=author&value=%20李华%20')),{kind:'author',value:'李华'});
 assert.equal(facetFromParams(new URLSearchParams('facet=bad&value=foo')),null);
 assert.equal(normalizeIsbn('９７８-0-374-53355-7'),'9780374533557');
 assert.equal(normalizeIsbn('9780374533558'),null);
});

test('author facets drop country labels and translator suffixes, and split coauthors',()=>{
 const title='联合著作',author='[美] 彼得·林奇，[英国] 马丁·沃尔夫 &【日本】稻盛和夫　等译；（法国）托马斯·皮凯蒂（法）';
 const book={title,author};
 assert.deepEqual(facetValues(book,'author'),['彼得·林奇','马丁·沃尔夫','稻盛和夫','托马斯·皮凯蒂']);
 assert.equal(book.author,author);
 assert.deepEqual(facetValues({title,author:'［德］诺伯特·埃利亚斯＆〔中〕李华,［美／加］Jane Smith （等译）'},'author'),
  ['诺伯特·埃利亚斯','李华','Jane Smith']);
 assert.deepEqual(facetValues({title,author:'[美籍] Jane Smith &amp; John Ward〔英國〕 等譯。'},'author'),['Jane Smith','John Ward']);
 assert.deepEqual(facetValues({title,author:'[美]，等译、（等 译）'},'author'),[]);
});

test('author facets remove all parenthetical notes and aggregate one count per book',()=>{
 const title='参考书';
 const raw={title,author:'[美国] Alice Jen, ALICE  JEN & 陈明（笔名：陈一，陈二）'};
 assert.deepEqual(facetValues(raw,'author'),['Alice Jen','陈明']);
 const library=[raw,{title,author:'Alice Jen（美） & 赵敏'}, {title,author:'【法】赵敏 等译'}];
 assert.deepEqual(catalogOptions(library,'author').find(option=>option.value==='Alice Jen'),{value:'Alice Jen',count:2});
 assert.equal(matchesCatalog(raw,'',{kind:'author',value:'ＡＬＩＣＥ ＪＥＮ'}),true);
 assert.equal(matchesCatalog(raw,'',{kind:'author',value:'Alice'}),false);
 assert.deepEqual(facetValues({title,publisher:'甲出版社，乙 & 丙',tags:['书籍，资料']},'publisher'),['甲出版社，乙 & 丙']);
 assert.deepEqual(facetValues({title,tags:['书籍，资料']},'tag'),['书籍，资料']);
});

test('space-separated authors lose authorship credits and nested bracketed notes',()=>{
 const title='合著';
 const author='（作者资料：别名（含逗号，&））张三著 李四（有多个笔名、又名王四）等著　陈明 约翰 · 博格 著';
 const raw={title,author};
 assert.deepEqual(facetValues(raw,'author'),['张三','李四','陈明','约翰·博格']);
 assert.equal(raw.author,author);
 assert.deepEqual(facetValues({title,author:'张三 等 著，李四[Jane Smith] 著；王五{说明} 等译'},'author'),['张三','李四','王五']);
 assert.deepEqual(facetValues({title,author:'张三 李四 等著'},'author'),['张三','李四']);
 assert.deepEqual(facetValues({title,author:'（合编）＆著、等著、等译'},'author'),[]);
});

test('keep spaces in Western names and split them at clear boundaries',()=>{
 const title='国际图书';
 assert.deepEqual(facetValues({title,author:'Peter Lynch [original credit] & John  C. Bogle 等著'},'author'),
  ['Peter Lynch','John C. Bogle']);
 assert.deepEqual(facetValues({title,author:'Peter Lynch  John C. Bogle\tJ. K. Rowling 著'},'author'),
  ['Peter Lynch','John C. Bogle','J. K. Rowling']);
 assert.deepEqual(facetValues({title,author:'Peter Lynch 著 John Bogle（旧版）'},'author'),['Peter Lynch','John Bogle']);
});

test('saved author filters with original country labels and names still match',()=>{
 const raw={title:'理财入门',author:'［美］彼得·林奇、（美国）约翰·罗斯柴尔德'};
 const first=new URLSearchParams({facet:'author',value:'［美］彼得·林奇'});
 assert.deepEqual(facetFromParams(first),{kind:'author',value:'彼得·林奇'});
 const group=facetFromParams(new URLSearchParams({facet:'author',value:raw.author}));
 assert.equal(matchesCatalog(raw,'',group),true);
 assert.equal(matchesCatalog({...raw,author:'彼得·林奇'},'',group),false);
 const annotated={title:'合著',author:'陈明（笔名：陈一，陈二）著 李四 等著'};
 assert.deepEqual(facetFromParams(new URLSearchParams({facet:'author',value:'陈明（笔名：陈一，陈二）著'})),{kind:'author',value:'陈明'});
 assert.equal(matchesCatalog(annotated,'',{kind:'author',value:'陈明'}),true);
});
