import WishlistPanel from './WishlistPanel';
import type {Wish,WishAction} from './wishPolicy';
import {api,go} from './api';

const load=async()=> (await api<{wishes:Wish[]}>('/wishlist')).wishes;
async function change(request:WishAction){
 const path=request.action==='add'?'/wishlist':'/wishlist/'+request.id;
 if(request.action==='delete')await api(path,'DELETE');
 else await api(path,request.action==='add'?'POST':'PATCH',request.data);
 return load();
}

export default function WishlistPage({onCount,count}:{onCount:(count:number)=>void;count:number}){
 return <section className="page wishlist-page"><h1>心愿单</h1>
  <WishlistPanel scope="NAS 心愿单" load={load} change={change} refreshKey={count} poll onCount={onCount} onOpen={id=>go('/book/'+id)}/>
 </section>;
}
