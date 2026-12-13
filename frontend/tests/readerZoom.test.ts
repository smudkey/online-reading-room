import assert from 'node:assert/strict';
import {test} from 'node:test';
import {captureTextPosition,readingPaperWidth} from '../src/readerZoom.ts';

// Text geometry changes as it would when a long paragraph wraps to more lines.
// The document deliberately has no caret hit-testing API: a drawer can cover it.
Object.defineProperty(globalThis,'NodeFilter',{value:{SHOW_TEXT:4},configurable:true});
function page(){
 const node={textContent:'A'.repeat(1000),isConnected:true};
 let columns=40,lineHeight=20;
 const view:any={scrollTop:150,isConnected:true,getBoundingClientRect:()=>({top:100,bottom:700}),querySelector:()=>({}),querySelectorAll:()=>[paragraph]};
 const paragraph:any={isConnected:true,getBoundingClientRect:()=>({top:100-view.scrollTop,bottom:100-view.scrollTop+Math.ceil(1000/columns)*lineHeight,height:Math.ceil(1000/columns)*lineHeight})};
 view.ownerDocument={
  createTreeWalker:()=>{let done=false;return{nextNode:()=>{if(done)return null;done=true;return node;}};},
  createRange:()=>{
   let start=0,end=1000;
   return{startContainer:node,selectNodeContents:()=>{start=0;end=1000;},setStart:(_:unknown,n:number)=>{start=n;},setEnd:(_:unknown,n:number)=>{end=n;},getBoundingClientRect:()=>{
    const top=100-view.scrollTop+Math.floor(start/columns)*lineHeight;
    const bottom=100-view.scrollTop+(Math.floor((end-1)/columns)+1)*lineHeight;
    return{top,bottom,height:bottom-top};
   }};
  },
 };
 return{view,reflow:()=>{columns=20;lineHeight=30;}};
}
test('zoom retains the visible text line within a long paragraph even under a drawer',()=>{
 const p=page();const restore=captureTextPosition(p.view);p.reflow();restore?.();
 assert.equal(p.view.scrollTop,430);
});
test('zoom at the beginning retains the start of the book',()=>{
 const p=page();p.view.scrollTop=0;const restore=captureTextPosition(p.view);p.reflow();restore?.();
 assert.equal(p.view.scrollTop,0);
});
test('closing a reader before pending reflow does not move its detached viewport',()=>{
 const p=page();const restore=captureTextPosition(p.view);p.reflow();p.view.isConnected=false;restore?.();
 assert.equal(p.view.scrollTop,150);
});
test('PDF original and EPUB layout use their own positioning',()=>{
 const p=page();p.view.querySelector=()=>null;
 assert.equal(captureTextPosition(p.view),null);
});

test('automatic desktop paper width keeps a similar line length when enlarging the type',()=>{
 assert.equal(readingPaperWidth({fontSize:20,textWidth:800,margin:36}),800);
 assert.equal(readingPaperWidth({fontSize:40,textWidth:800,margin:36}),1528);
 assert.equal(readingPaperWidth({fontSize:30,textWidth:1040,margin:36}),1524);
});

test('fixed width, small viewports and native reading keep their chosen geometry',()=>{
 assert.equal(readingPaperWidth({fontSize:40,textWidth:640,textWidthMode:'fixed'}),640);
 assert.equal(readingPaperWidth({fontSize:40,textWidthMode:'fill'}),null);
 assert.equal(readingPaperWidth({fontSize:40,textWidth:800},{viewportFit:true}),null);
 assert.equal(readingPaperWidth({fontSize:40,textWidth:640,textWidthMode:'fill'},{followSize:false}),640);
});
