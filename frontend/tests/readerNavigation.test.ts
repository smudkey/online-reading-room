import assert from 'node:assert/strict';
import {test} from 'node:test';
import {tapAction,screenTurn,readingShortcut,createNavigationQueue,noteReadingTarget} from '../src/readerNavigation.ts';
import * as navigation from '../src/readerNavigation.ts';

const tap={x:20,width:1000,elapsed:100,distance:0,selected:false,interactive:false,blocked:false};
test('reader sides turn in opposite directions and the center reveals controls',()=>{
 assert.equal(tapAction(tap),'previous');
 assert.equal(tapAction({...tap,x:980}),'next');
 assert.equal(tapAction({...tap,x:500}),'controls');
 assert.equal(tapAction({...tap,x:20,width:390}),'previous');
 assert.equal(tapAction({...tap,x:370,width:390}),'next');
});
test('text selection, drags, long presses and interactive targets do not turn pages',()=>{
 for(const change of [{selected:true},{interactive:true},{blocked:true},{distance:30},{elapsed:650}])assert.equal(tapAction({...tap,...change}),null);
});
test('coordinates outside the reading area cannot turn a page',()=>{
 assert.equal(tapAction({...tap,x:-1}),null);
 assert.equal(tapAction({...tap,x:1001}),null);
});
test('a screen turn retains overlap instead of skipping a long text section',()=>{
 assert.deepEqual(screenTurn({top:0,height:2500,viewport:600},1),{kind:'scroll',top:540});
 assert.deepEqual(screenTurn({top:540,height:2500,viewport:600},-1),{kind:'scroll',top:0});
 assert.deepEqual(screenTurn({top:1700,height:2500,viewport:600},1),{kind:'scroll',top:1900});
});
test('chapter transitions happen only at the text boundary and restore the previous chapter bottom',()=>{
 assert.deepEqual(screenTurn({top:1900,height:2500,viewport:600},1),{kind:'section',delta:1,bottom:false});
 assert.deepEqual(screenTurn({top:0,height:2500,viewport:600},-1),{kind:'section',delta:-1,bottom:true});
 assert.deepEqual(screenTurn({top:0,height:100,viewport:600},1),{kind:'section',delta:1,bottom:false});
});
test('reading shortcuts support page keys, space, focus mode and full screen',()=>{
 assert.equal(readingShortcut('ArrowLeft'),'previous');
 assert.equal(readingShortcut('PageDown'),'next');
 assert.equal(readingShortcut(' '),'next');
 assert.equal(readingShortcut(' ',{shift:true}),'previous');
 assert.equal(readingShortcut('i'),'immersive');
 assert.equal(readingShortcut('F'),'fullscreen');
});
test('shortcuts leave editing, selection and browser commands alone',()=>{
 assert.equal(readingShortcut('ArrowRight',{editable:true}),null);
 assert.equal(readingShortcut('PageDown',{modal:true}),null);
 assert.equal(readingShortcut('f',{modified:true}),null);
 assert.equal(readingShortcut('ArrowLeft',{shift:true}),null);
});
test('EPUB positioning before load keeps the last requested destination',async()=>{
 const visited:number[]=[];const queue=createNavigationQueue<number>(async value=>{visited.push(value);});
 await queue.submit(10);await queue.submit(90);assert.deepEqual(visited,[]);
 await queue.ready();assert.deepEqual(visited,[90]);
});
test('rapid EPUB seeks retain the final destination while a chapter loads',async()=>{
 const visited:number[]=[];let release!:()=>void;const hold=new Promise<void>(resolve=>{release=resolve;});
 const queue=createNavigationQueue<number>(async value=>{visited.push(value);if(value===10)await hold;});
 await queue.ready();const first=queue.submit(10);const middle=queue.submit(30);const last=queue.submit(90);release();await Promise.all([first,middle,last]);
 assert.deepEqual(visited,[10,90]);
});
test('busy page-turn buttons do not discard a later explicit EPUB seek',async()=>{
 const visited:number[]=[];let release!:()=>void;const hold=new Promise<void>(resolve=>{release=resolve;});
 const queue=createNavigationQueue<number>(async value=>{visited.push(value);if(value===1)await hold;});
 await queue.ready();const turn=queue.submit(1,false);const ignored=queue.submit(2,false);const seek=queue.submit(80);release();await Promise.all([turn,ignored,seek]);assert.deepEqual(visited,[1,80]);
});
test('closed EPUB readers do not execute delayed navigation',async()=>{
 const visited:number[]=[];const queue=createNavigationQueue<number>(async value=>{visited.push(value);});
 await queue.submit(50);queue.dispose();await queue.ready();assert.deepEqual(visited,[]);
});
test('PDF bookmarks retain original-page mode and exact saved scroll from every entry',()=>{
 assert.deepEqual(noteReadingTarget({kind:'bookmark',page:2,anchor:{section:1,mode:'original',scroll:720}},'pdf'),{section:1,mode:'original',scroll:720,paragraph:undefined,cfi:undefined});
 assert.equal(noteReadingTarget({kind:'bookmark',page:2,anchor:{}},'pdf').mode,'original');
});
test('text bookmarks do not acquire a CFI from another reading position',()=>{
 const target=noteReadingTarget({kind:'bookmark',page:2,anchor:{section:1,mode:'text',scroll:420}},'epub');
 assert.equal(target.mode,'text');assert.equal(target.section,1);assert.equal(target.scroll,420);assert.equal(target.cfi,undefined);
});
test('text notes and EPUB annotations use their own paragraph or precise location',()=>{
 assert.equal(noteReadingTarget({kind:'annotation',page:3,anchor:{offset:5}},'pdf').mode,'text');
 assert.equal(noteReadingTarget({kind:'annotation',page:3,anchor:{offset:5}},'pdf').paragraph,5);
 assert.equal(noteReadingTarget({kind:'bookmark',page:2,anchor:{cfi:'epubcfi(/6/4!/4/2)'}},'epub').cfi,'epubcfi(/6/4!/4/2)');
});
const swipe={dx:-110,dy:8,width:390,elapsed:280,selected:false,interactive:false,blocked:false};
test('a deliberate left swipe advances and a right swipe returns one page',()=>{
 assert.equal((navigation as any).swipeAction?.(swipe),'next');
 assert.equal((navigation as any).swipeAction?.({...swipe,dx:110}),'previous');
});
test('vertical, diagonal, short and long-press movements do not turn pages',()=>{
 for(const change of [{dx:10,dy:150},{dx:100,dy:100},{dx:-15},{elapsed:1400},{selected:true},{interactive:true},{blocked:true}])assert.equal((navigation as any).swipeAction?.({...swipe,...change}),null);
});
function gesture(){
 const tracker=(navigation as any).createReadingGesture?.();assert.ok(tracker,'gesture tracker exists');return tracker;
}
const point={id:1,x:250,y:200,at:0,touch:true};
const context={left:0,width:390,blocked:false};
test('a gesture emits one page turn on release',()=>{
 const g=gesture();g.start(point);g.move({...point,x:150,at:200});
 assert.deepEqual(g.end({...point,x:130,at:300},context),{action:'next',source:'swipe'});
 assert.equal(g.end({...point,x:130,at:310},context),null);
});
test('two fingers and cancelled gestures never produce a page turn',()=>{
 const g=gesture();g.start(point);g.start({...point,id:2,x:300});
 assert.equal(g.end({...point,x:80,at:300},context),null);
 assert.equal(g.end({...point,id:2,x:360,at:300},context),null);
 g.start(point);g.cancel(1);assert.equal(g.end({...point,x:80,at:300},context),null);
});
test('a movement that starts vertically cannot become a horizontal page turn',()=>{
 const g=gesture();g.start(point);g.move({...point,x:252,y:250,at:80});
 assert.equal(g.end({...point,x:100,y:251,at:200},context),null);
});
test('a center tap reveals controls while mouse drags and selected text stay intact',()=>{
 const g=gesture();g.start({...point,x:190});assert.deepEqual(g.end({...point,x:192,at:120},context),{action:'controls',source:'tap'});
 g.start({...point,touch:false});assert.equal(g.end({...point,touch:false,x:100,at:200},context),null);
 g.start({...point,interactive:true});assert.equal(g.end({...point,x:100,at:200},context),null);
 g.start(point);assert.equal(g.end({...point,x:100,at:200,selected:true},context),null);
});
test('text bookmarks keep the paragraph and character offset after repagination',()=>{
 const target=noteReadingTarget({kind:'bookmark',page:3,anchor:{section:2,mode:'text',offset:4,textOffset:280} as any},'pdf') as any;
 assert.equal(target.mode,'text');assert.equal(target.paragraph,4);assert.equal(target.textOffset,280);
});
test('mobile immersion is explicit; exiting keeps the bars visible even in a maximized window',()=>{
 assert.deepEqual(navigation.readerChromeState({mobile:true,immersive:true,visible:false,busy:false}),{focusMode:true,shown:false});
 assert.deepEqual(navigation.readerChromeState({mobile:true,immersive:true,visible:true,busy:false}),{focusMode:true,shown:true});
 assert.deepEqual(navigation.readerChromeState({mobile:true,immersive:false,visible:false,busy:false}),{focusMode:false,shown:true});
 assert.deepEqual(navigation.readerChromeState({mobile:true,immersive:false,maximized:true,visible:false,busy:false}),{focusMode:false,shown:true});
});
test('editing keeps tools visible and desktop normal reading retains its controls',()=>{
 assert.equal(navigation.readerChromeState({mobile:true,immersive:true,visible:false,busy:true}).shown,true);
 assert.deepEqual((navigation as any).readerChromeState?.({mobile:false,immersive:false,visible:false,busy:false}),{focusMode:false,shown:true});
});
test('a submitted page number accepts multiple digits and rejects invalid or out of range values',()=>{
 const target=(navigation as any).pageJumpTarget;assert.equal(typeof target,'function');
 assert.equal(target('123',250),122);assert.equal(target(' １２３ ',250),122);assert.equal(target('1',250),0);
 assert.equal(target('250',250),249);
 for(const value of ['','0','251','1.2','2e1','-2','99999999999999999999999'])assert.equal(target(value,250),null);
});
test('desktop full screen enters focus mode and hides chrome until deliberately revealed',()=>{
 assert.deepEqual((navigation as any).readerChromeState({mobile:false,immersive:false,maximized:true,visible:false,busy:false}),{focusMode:true,shown:false});
 assert.deepEqual((navigation as any).readerChromeState({mobile:false,immersive:false,maximized:true,visible:true,busy:false}),{focusMode:true,shown:true});
});
function input(){const value=(navigation as any).createReadingInput?.();assert.ok(value,'native reading input adapter exists');return value;}
const center={...point,id:17,x:190,at:100};
test('touch-only WebViews reveal controls and ignore the compatibility click',()=>{
 const g=input();g.start('touch',center);
 assert.deepEqual(g.end('touch',{...center,at:200},context),{action:'controls',source:'tap'});
 assert.equal(g.click({...center,at:210},context),null);
});
test('a WebView emitting pointer and touch events delivers one physical tap once',()=>{
 const g=input();g.start('pointer',{...center,id:91});g.start('touch',center);
 assert.equal(g.end('pointer',{...center,id:91,at:200},context),null);
 assert.deepEqual(g.end('touch',{...center,at:205},context),{action:'controls',source:'tap'});
 assert.equal(g.click({...center,at:210},context),null);
});
test('click-only WebViews can repeatedly reveal controls without page-turn side effects',()=>{
 const g=input();
 assert.deepEqual(g.click(center,context),{action:'controls',source:'tap'});
 assert.deepEqual(g.click({...center,at:250},context),{action:'controls',source:'tap'});
 assert.equal(g.click({...center,x:10,at:300},context),null);
 assert.equal(g.click({...center,interactive:true,at:400},context),null);
 assert.equal(g.click({...center,selected:true,at:500},context),null);
});
test('a cancelled stationary pointer can recover through click while a drag cannot',()=>{
 const g=input();g.start('pointer',center);g.cancel('pointer',center.id);
 assert.deepEqual(g.click({...center,at:200},context),{action:'controls',source:'tap'});
 g.start('pointer',{...center,at:300});g.move('pointer',{...center,x:310,at:350});g.cancel('pointer',center.id);
 assert.equal(g.click({...center,at:400},context),null);
});
test('native touch swipes turn once and multi-touch or text selection cannot become clicks',()=>{
 const g=input();g.start('touch',{...center,x:310});g.move('touch',{...center,x:190,at:180});
 assert.deepEqual(g.end('touch',{...center,x:190,at:230},context),{action:'next',source:'swipe'});
 assert.equal(g.click({...center,at:240},context),null);
 g.start('touch',{...center,at:1200});g.start('touch',{...center,id:18,at:1200});
 assert.equal(g.end('touch',{...center,x:60,at:1300},context),null);assert.equal(g.end('touch',{...center,id:18,at:1300},context),null);
 assert.equal(g.click({...center,at:1310},context),null);
 g.start('touch',{...center,at:2400});assert.equal(g.end('touch',{...center,at:2500,selected:true},context),null);assert.equal(g.click({...center,at:2510},context),null);
});
test('assistive or host-generated clicks without coordinates reveal controls',()=>{
 assert.deepEqual(input().click({...center,x:0,y:0},context,true),{action:'controls',source:'tap'});
});
test('touch input does not require the mouse left-button code',()=>{
 const g=gesture();g.start({...center,button:-1});assert.deepEqual(g.end({...center,at:200},context),{action:'controls',source:'tap'});
});

test('one finger claims a horizontal movement before the WebView can cancel it',()=>{
 const g=input();g.start('touch',center);
 assert.equal(g.move('touch',{...center,x:165,at:180},context),true);
 assert.deepEqual(g.end('touch',{...center,x:70,at:270},context),{action:'next',source:'swipe'});
 g.start('touch',{...center,at:1200});
 assert.equal(g.move('touch',{...center,x:220,at:1280},context),true);
 assert.deepEqual(g.end('touch',{...center,x:310,at:1370},context),{action:'previous',source:'swipe'});
});

test('native gesture ownership preserves vertical scroll, selection, editing and multi-touch',()=>{
 for(const change of [{selected:true},{interactive:true}]){const g=input();g.start('touch',{...center,...change});assert.equal(g.move('touch',{...center,...change,x:70,at:200},context),false);}
 const vertical=input();vertical.start('touch',center);assert.equal(vertical.move('touch',{...center,x:192,y:260,at:180},context),false);assert.equal(vertical.move('touch',{...center,x:70,y:262,at:250},context),false);
 const blocked=input();blocked.start('touch',center);assert.equal(blocked.move('touch',{...center,x:70,at:200},{...context,blocked:true}),false);
 const multi=input();multi.start('touch',center);multi.start('touch',{...center,id:18});assert.equal(multi.move('touch',{...center,x:70,at:200},context),false);
 const mouse=input();mouse.start('pointer',{...center,touch:false});assert.equal(mouse.move('pointer',{...center,touch:false,x:70,at:200},context),false);
});

test('swiping tolerates WebView viewport rounding while preserving pinch and PDF panning',()=>{
 const allowed=(navigation as any).readingSwipeAllowed;assert.equal(typeof allowed,'function');
 assert.equal(allowed({viewportScale:1.00001}),true);assert.equal(allowed({viewportScale:1.4}),false);
 assert.equal(allowed({enabled:false,viewportScale:1}),false);assert.equal(allowed({pdfPanning:true,viewportScale:1}),false);
});

test('the native touch binding cancels only claimed moves and removes its listeners',()=>{
 const target=new EventTarget();let owned=false,starts=0,moves=0,ends=0,cancels=0;
 const dispose=(navigation as any).bindReadingTouch(target,{start:()=>starts++,move:()=>{moves++;return owned;},end:()=>ends++,cancel:()=>cancels++});
 const dispatch=(type:string)=>{const event=new Event(type,{cancelable:true});target.dispatchEvent(event);return event.defaultPrevented;};
 assert.equal(dispatch('touchstart'),false);assert.equal(dispatch('touchmove'),false);owned=true;assert.equal(dispatch('touchmove'),true);
 assert.equal(dispatch('touchend'),false);assert.equal(dispatch('touchcancel'),false);dispose();assert.equal(dispatch('touchmove'),false);dispatch('touchstart');dispatch('touchend');dispatch('touchcancel');
 assert.deepEqual([starts,moves,ends,cancels],[1,2,1,1]);
});
