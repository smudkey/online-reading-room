export type PdfFit='width'|'page';
export type PdfFitPreference=PdfFit|'auto';
export type PdfSpread='auto'|'single'|'double';
export type PdfPageWindow={first:number;last:number};
export type PdfSize={w:number;h:number};
export type PdfCrop={x:number;y:number;w:number;h:number};
export const pdfUncropped:PdfCrop={x:0,y:0,w:1,h:1};
export const pdfSpreadGap=12;

export function fitPdfScale(size:{w:number;h:number},width:number,height:number,fit:PdfFit){
 const widthScale=Math.max(1,width)/size.w;
 return fit==='page'?Math.min(widthScale,Math.max(1,height)/size.h):widthScale;
}

export function pdfCanSpread({width,mode='auto',mobile=false,zoom=1}:{width:number;mode?:PdfSpread;mobile?:boolean;zoom?:number}){
 return !mobile&&zoom<=1&&mode!=='single'&&width>=(mode==='double'?920:1240);
}

export function pdfPageWindow(page:number,total:number,spread:boolean):PdfPageWindow{
 const current=Math.max(1,Math.min(page,total));
 if(!spread||current===1)return {first:current,last:current};
 const first=current-current%2;
 return {first,last:Math.min(first+1,total)};
}

export function pdfEffectiveFit(preference:PdfFitPreference,sizes:readonly PdfSize[],wideScreen=false):PdfFit{
 if(preference!=='auto')return preference;
 return wideScreen||sizes.length>1||sizes.some(size=>size.w>=size.h)?'page':'width';
}

export function pdfWindowScale(sizes:readonly PdfSize[],space:PdfSize,fit:PdfFit){
 const width=sizes.reduce((sum,size)=>sum+size.w,0);
 return fitPdfScale({w:width,h:Math.max(...sizes.map(size=>size.h))},
  space.w-pdfSpreadGap*(sizes.length-1),space.h,fit);
}

export function pdfPairFits(sizes:readonly PdfSize[],space:PdfSize,mode:PdfSpread,fit:PdfFitPreference='auto'){
 if(sizes.length!==2||sizes.some(size=>size.w>=size.h))return false;
 const scale=pdfWindowScale(sizes,space,pdfEffectiveFit(fit,sizes));
 return sizes.every(size=>size.w*scale>=(mode==='double'?220:300));
}

export function findPdfInk(rgba:Uint8ClampedArray,w:number,h:number):PdfCrop|null{
 if(w<8||h<8)return null;
 const rows=new Uint16Array(h),cols=new Uint16Array(w);
 // Ignore scanner edge noise and isolated flecks, then put breathing room
 // back around the detected content. Never trim away significant borders.
 const edgeX=Math.max(1,Math.floor(w*.005)),edgeY=Math.max(1,Math.floor(h*.005));
 for(let y=edgeY;y<h-edgeY;y++)for(let x=edgeX;x<w-edgeX;x++){
  const i=(y*w+x)*4;
  if(rgba[i+3]>=128&&(rgba[i]+rgba[i+1]+rgba[i+2])/3<218){rows[y]++;cols[x]++;}
 }
 const minRow=Math.max(1,Math.floor(w*.006)),minCol=Math.max(1,Math.floor(h*.006));
 const first=(items:Uint16Array,min:number)=>items.findIndex(n=>n>=min);
 const last=(items:Uint16Array,min:number)=>{for(let i=items.length-1;i>=0;i--)if(items[i]>=min)return i;return -1;};
 const l=first(cols,minCol),r=last(cols,minCol),t=first(rows,minRow),b=last(rows,minRow);
 if(l<0||t<0||r-l<w*.07||b-t<h*.015)return null;
 const padX=Math.ceil(w*.035),padY=Math.ceil(h*.035);
 const x=Math.max(0,l-padX),y=Math.max(0,t-padY);
 const right=Math.min(w,r+1+padX),bottom=Math.min(h,b+1+padY);
 return {x:x/w,y:y/h,w:(right-x)/w,h:(bottom-y)/h};
}
