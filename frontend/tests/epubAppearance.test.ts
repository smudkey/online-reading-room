import assert from 'node:assert/strict';
import test from 'node:test';
import {epubColumns,epubPaperWidth,epubStyleSheets} from '../src/epubAppearance.ts';

test('publisher layout does not override book typography while custom mode still can',()=>{
 const [base,publisher]=epubStyleSheets({theme:'warm',fontSize:24,lineHeight:2.1,font:'sans'});
 assert.match(base,/#fff8e9/);
 assert.doesNotMatch(base,/font-size|font-family|line-height/);
 assert.doesNotMatch(publisher,/font-size|font-family|line-height|!important/);
 assert.match(epubStyleSheets({theme:'dark'})[0],/background-color:#fff\}/);
 const [,custom]=epubStyleSheets({epubTypography:'custom',theme:'dark',fontSize:24,lineHeight:2.1,font:'sans'});
 assert.match(custom,/#20242c/);
 assert.match(custom,/24px!important/);
 assert.match(custom,/2\.1!important/);
 assert.match(custom,/sans-serif!important/);
});

test('original EPUB uses a readable mobile leaf, wide spread, or the publisher fixed layout',()=>{
 assert.equal(epubColumns({width:1250,layout:'reflow'}),2);
 assert.equal(epubColumns({width:1250,layout:'reflow',spread:'single'}),1);
 assert.equal(epubColumns({width:1120,layout:'reflow',spread:'double'}),2);
 assert.equal(epubColumns({width:1120,layout:'reflow',spread:'auto'}),1);
 assert.equal(epubColumns({width:950,layout:'reflow',spread:'double'}),2);
 assert.equal(epubColumns({width:950,layout:'reflow'}),1);
 assert.equal(epubColumns({width:800,layout:'reflow',spread:'double'}),1);
 assert.equal(epubColumns({width:1250,layout:'reflow',mobile:true,spread:'double'}),1);
 assert.equal(epubColumns({width:1250,layout:'fixed',spread:'double'}),1);
 assert.equal(epubColumns({width:1250,layout:'vertical',spread:'double'}),1);
 assert.equal(epubColumns({width:1250,layout:'reflow',fontSize:36}),1);
});

test('EPUB paper grows with a wider stage and larger text without changing mobile width',()=>{
 const laptop=epubPaperWidth({width:1440,columns:2,fontSize:28});
 const large=epubPaperWidth({width:3260,columns:2,fontSize:28});
 assert.ok(laptop!<=1440&&large!>laptop!+750);
 assert.ok(large!>epubPaperWidth({width:3260,columns:2,fontSize:20})!);
 assert.equal(epubPaperWidth({width:3260,columns:2,fontSize:28,mode:'compact'}),1240);
 const fill=epubPaperWidth({width:3260,columns:2,mode:'fill'});
 assert.ok(fill!>large!+500&&fill!<3260);
 assert.equal(epubPaperWidth({width:390,columns:1,mobile:true,mode:'fill'}),null);
 assert.ok(epubPaperWidth({width:1440,columns:1,singleWidth:800})!<laptop!);
});
