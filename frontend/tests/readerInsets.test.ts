import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as insets from '../src/readerInsets.ts';

test('page jump footer follows only the keyboard overlap still inside the layout viewport',()=>{
 assert.equal(insets.keyboardGap(850,510,0),340);
 assert.equal(insets.keyboardGap(510,510,0),0);
 assert.equal(insets.keyboardGap(850,510,120),220);
 assert.equal(insets.keyboardGap(490,510,0),0);
});

function fixture(){
 const sizes=new Map([['.reader-header',110],['.reader-scale-bar',49],['.reader-footer',57]]);
 const properties=new Map<string,string>();let resize=()=>{};let disconnected=false;
 const nodes=new Map([...sizes].map(([name])=>[name,{getBoundingClientRect:()=>({height:sizes.get(name)})}]));
 const root={querySelector:(name:string)=>nodes.get(name)||null,style:{setProperty:(name:string,value:string)=>properties.set(name,value)}};
 class Observer {constructor(callback:()=>void){resize=callback;}observe(){}disconnect(){disconnected=true;}}
 return{root,sizes,properties,Observer,resize:()=>resize(),disconnected:()=>disconnected};
}

test('visible controls reserve their measured height and follow wrapping or mode changes',()=>{
 const observe=(insets as any).observeReaderInsets;assert.equal(typeof observe,'function');
 const f=fixture(),stop=observe(f.root,true,f.Observer);
 assert.equal(f.properties.get('--reader-top-space'),'159px');
 assert.equal(f.properties.get('--reader-bottom-space'),'57px');
 f.sizes.set('.reader-header',132);f.sizes.set('.reader-scale-bar',0);f.sizes.set('.reader-footer',90);f.resize();
 assert.equal(f.properties.get('--reader-header-height'),'132px');
 assert.equal(f.properties.get('--reader-top-space'),'132px');
 assert.equal(f.properties.get('--reader-bottom-space'),'90px');
 stop();assert.equal(f.disconnected(),true);
});

test('hidden controls reserve no space and revealing them measures current heights',()=>{
 const observe=(insets as any).observeReaderInsets;assert.equal(typeof observe,'function');
 const f=fixture();let stop=observe(f.root,false,f.Observer);
 assert.equal(f.properties.get('--reader-top-space'),'0px');assert.equal(f.properties.get('--reader-bottom-space'),'0px');
 f.sizes.set('.reader-header',76);f.resize();assert.equal(f.properties.get('--reader-top-space'),'0px');
 stop();stop=observe(f.root,true,f.Observer);
 assert.equal(f.properties.get('--reader-top-space'),'125px');assert.equal(f.properties.get('--reader-bottom-space'),'57px');stop();
});

test('a PDF original-page toolbar reserves space above the document instead of covering it',()=>{
 const f=fixture();
 const root={...f.root,querySelector:(name:string)=>name==='.pdf-toolbar'?{getBoundingClientRect:()=>({height:58})}:name==='.reader-scale-bar'?null:f.root.querySelector(name)};
 const stop=(insets as any).observeReaderInsets(root,true,f.Observer);
 assert.equal(f.properties.get('--reader-top-space'),'168px');
 stop();
});
