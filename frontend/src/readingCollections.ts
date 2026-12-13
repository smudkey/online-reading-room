export type CollectionEntry={book_id:string;note:string};
export type CollectionDetail={id:string;title:string;description:string;items:CollectionEntry[]};
export type CollectionSummary={id:string;title:string;description:string;book_count:number;preview_book_ids:string[]};
export type CollectionIndex={items:CollectionSummary[];total:number};
export type AdminCollectionList={items:(Omit<CollectionSummary,'preview_book_ids'>&{published:boolean;revision:number})[]};
export type AdminCollection=CollectionDetail&{published:boolean;revision:number};

const collectionId=/^[a-f0-9]{32}$/;
export const collectionHref=(id?:string)=>id&&collectionId.test(id)?'#/collections/'+id:'#/collections';
export const isCollectionDetailHref=(href:string)=>/^#\/collections\/[a-f0-9]{32}$/.test(href);
export function collectionPage(hash:string){
 const page=Number(new URLSearchParams(hash.split('?')[1]||'').get('page'));
 return Number.isSafeInteger(page)&&page>=1&&page<=10000?page:1;
}
export const collectionIndexHref=(page:number)=>'#/collections'+(page>1?'?page='+page:'');
