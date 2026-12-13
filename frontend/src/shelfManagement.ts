export function nextShelfMenu(current:string|null,shelfId:string,action:'open'|'toggle'):string|null{
 return action==='toggle'&&current===shelfId?null:shelfId;
}

export function moveShelf(ids:string[],id:string,target:string):string[]{
 const from=ids.indexOf(id),to=ids.indexOf(target);
 if(from<0||to<0||from===to)return ids;
 const next=[...ids];next.splice(from,1);next.splice(to,0,id);return next;
}

/** A row can scroll normally; only a stationary press opens its actions. */
export function createShelfPress(onLongPress:()=>void){
 let timer:ReturnType<typeof setTimeout>|undefined;
 let start:{x:number;y:number}|undefined;
 let suppressClick=false;
 const end=()=>{clearTimeout(timer);timer=undefined;start=undefined;};
 return {
  start(x:number,y:number){end();suppressClick=false;start={x,y};timer=setTimeout(()=>{timer=undefined;start=undefined;suppressClick=true;onLongPress();},550);},
  move(x:number,y:number){if(start&&Math.hypot(x-start.x,y-start.y)>10){end();suppressClick=true;}},
  end,
  cancel(){end();suppressClick=true;},
  consumeClick(){const value=suppressClick;suppressClick=false;return value;},
 };
}
