export const homeShelfSizes=[24,48,96] as const;
type HomeShelfSize=typeof homeShelfSizes[number];
export type HomeShelfState={theme:string;page:number;size:HomeShelfSize;atShelf:boolean};
const defaults:HomeShelfState={theme:'',page:1,size:homeShelfSizes[0],atShelf:false};

export function homeShelfState(hash:string):HomeShelfState{
 const params=new URLSearchParams(hash.split('?')[1]??'');
 const rawPage=params.get('page')??'',page=/^[1-9]\d*$/.test(rawPage)?Number(rawPage):1;
 return {
  theme:(params.get('theme')??'').trim().slice(0,240),
  page:Number.isSafeInteger(page)?page:1,
  size:homeShelfSizes.find(size=>String(size)===params.get('size'))??defaults.size,
  atShelf:params.get('shelf')==='1',
 };
}

export function homeShelfHref(state:Partial<HomeShelfState>={}){
 const {theme,page,size,atShelf}={...defaults,...state};
 const query=new URLSearchParams();
 if(theme)query.set('theme',theme);
 if(page!==defaults.page)query.set('page',String(page));
 if(size!==defaults.size)query.set('size',String(size));
 if(atShelf)query.set('shelf','1');
 return '#/library'+(query.size?'?'+query.toString():'');
}

export function isHomeShelfHref(value:string){
 return /^#\/library(?:\?|$)/.test(value);
}

export function paginateHomeShelf<T>(books:readonly T[],page:number,size:HomeShelfSize){
 const pages=Math.max(1,Math.ceil(books.length/size)),current=Math.max(1,Math.min(pages,page));
 const start=(current-1)*size,items=books.slice(start,start+size);
 return {items,page:current,pages,first:items.length?start+1:0,last:start+items.length,total:books.length};
}
