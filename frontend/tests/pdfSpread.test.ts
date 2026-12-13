import assert from 'node:assert/strict';
import test from 'node:test';
import {pdfPageWindow,pdfCanSpread,pdfPairFits,pdfEffectiveFit,pdfWindowScale} from '../src/pdfLayout.ts';

test('PDF spreads keep the cover alone, resolve either page in a pair, and never cross the available page limit',()=>{
 assert.deepEqual(pdfPageWindow(1,8,true),{first:1,last:1});
 assert.deepEqual(pdfPageWindow(2,8,true),{first:2,last:3});
 assert.deepEqual(pdfPageWindow(3,8,true),{first:2,last:3});
 assert.deepEqual(pdfPageWindow(8,8,true),{first:8,last:8});
 assert.deepEqual(pdfPageWindow(4,4,true),{first:4,last:4});
 assert.deepEqual(pdfPageWindow(3,8,false),{first:3,last:3});
});

test('wide PDF layouts allow user override and fall back when a pair would be illegible or contains a landscape page',()=>{
 const letter={w:612,h:792},a4={w:595,h:842};
 assert.equal(pdfCanSpread({width:1280,mode:'auto'}),true);
 assert.equal(pdfCanSpread({width:1000,mode:'auto'}),false);
 assert.equal(pdfCanSpread({width:1000,mode:'double'}),true);
 assert.equal(pdfCanSpread({width:1600,mode:'single'}),false);
 assert.equal(pdfCanSpread({width:1600,mode:'double',mobile:true}),false);
 assert.equal(pdfCanSpread({width:1600,zoom:1.2}),false);
 assert.equal(pdfPairFits([letter,a4],{w:1400,h:720},'auto'),true);
 assert.equal(pdfPairFits([letter,{w:1200,h:500}],{w:1400,h:720},'auto'),false);
 assert.equal(pdfPairFits([letter,a4],{w:1400,h:360},'auto'),false);
 assert.equal(pdfPairFits([letter,a4],{w:1000,h:360},'double'),true);
});

test('original pages keep a common scale and auto fit preserves whole spreads and wide figures',()=>{
 const portrait={w:600,h:800},landscape={w:1200,h:600};
 assert.equal(pdfEffectiveFit('auto',[portrait]),'width');
 assert.equal(pdfEffectiveFit('auto',[portrait],true),'page');
 assert.equal(pdfEffectiveFit('auto',[landscape]),'page');
 assert.equal(pdfEffectiveFit('auto',[portrait,portrait]),'page');
 assert.equal(pdfEffectiveFit('width',[portrait,portrait]),'width');
 assert.equal(pdfWindowScale([portrait,portrait],{w:1020,h:600},'page'),.75);
 assert.equal(pdfWindowScale([portrait,portrait],{w:1020,h:600},'width'),.84);
});
