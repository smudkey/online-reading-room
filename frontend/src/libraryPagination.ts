export function libraryPage<T>(items:readonly T[],requested=1,requestedSize=24){
 const size=[24,48,96].includes(requestedSize)?requestedSize:24,total=items.length,pages=Math.max(1,Math.ceil(total/size));
 const page=Math.min(pages,Math.max(1,Number.isFinite(requested)?Math.trunc(requested):1)),offset=(page-1)*size;
 return{items:items.slice(offset,offset+size),page,pages,start:total?offset+1:0,end:Math.min(total,offset+size),total,size};
}
