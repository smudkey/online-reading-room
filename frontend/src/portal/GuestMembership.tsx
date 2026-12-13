import {useSitePreferences} from '../sitePreferences';
import {useEffect,useState} from 'react';
import {api} from '../api';
import {Loading} from '../components';
import MembershipFAQ from '../MembershipFAQ';
import type {Plan} from '../webTypes';
import {MembershipIntro,MembershipPlans} from './MembershipPlans';

export default function GuestMembership({onLogin}:{onLogin:()=>void}){
 const {t}=useSitePreferences();
 const [data,setData]=useState<{plans:Plan[];payment_ready:boolean}>(),[error,setError]=useState(''),[revision,retry]=useState(0);
 useEffect(()=>{
  let current=true;
  api<{plans:Plan[];payment_ready:boolean}>('/public/membership').then(data=>{if(current)setData(data);},reason=>{if(current)setError((reason as Error).message);});
  return()=>{current=false;};
 },[revision]);
 return <section className="rr-wrap membership-page">
  <MembershipIntro><button className="rr-button rr-primary" type="button" onClick={onLogin}>{t("登录查看会员状态")}</button></MembershipIntro>
  {data?<MembershipPlans plans={data.plans} blockReason={data.payment_ready?undefined:t("书库尚未开放收款，暂不能创建订单。")} guest onChoose={onLogin}/>:error?<div className="rr-empty" role="alert"><p>{error}</p><button className="rr-button" onClick={()=>{setError('');retry(value=>value+1);}}>{t("重新加载套餐")}</button></div>:<Loading/>}
  <MembershipFAQ/>
 </section>;
}
