import {useState} from 'react';
import {Crown,UserRound} from 'lucide-react';
import type {WebUser} from '../webTypes';
import './accountIdentity.css';

export function AccountAvatar({revision='',large=false}:{revision?:WebUser['avatar_revision'];large?:boolean}){
 const [failed,setFailed]=useState<string|null>(null);
 return <span className={'rr-avatar'+(large?' rr-avatar-large':'')} aria-hidden="true">
  {revision&&failed!==revision?<img src={'/api/me/avatar?rev='+encodeURIComponent(revision)} alt="" onError={()=>setFailed(revision)}/>:<UserRound size={large?31:17}/>}
 </span>;
}

export function MemberMark(){return <span className="rr-member-mark" title="VIP 会员"><Crown size={15} aria-hidden="true"/><span className="sr-only">VIP 会员</span></span>;}
