export type PdfReflowFigure={section:number;number:number;paragraph:number|null;placement?:'before'|'after'|null;kind:'image'|'diagram';width:number;height:number;src:string};
export type PdfFigureMeta=Omit<PdfReflowFigure,'src'>;

export function pdfReflowFigures(items:readonly PdfFigureMeta[],versionId:string,sections:number):PdfReflowFigure[]{
 return items.flatMap(item=>Number.isSafeInteger(item.section)&&item.section>=0&&item.section<sections&&
  Number.isSafeInteger(item.number)&&item.number>=0&&item.number<6&&
  Number.isFinite(item.width)&&Number.isFinite(item.height)&&item.width>=24&&item.height>=24&&
  (item.kind==='image'||item.kind==='diagram')?
  [{...item,src:'/api/versions/'+encodeURIComponent(versionId)+'/figures/'+item.section+'/'+item.number}]:[]);
}
