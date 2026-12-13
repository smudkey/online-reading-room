import {useSitePreferences} from '../sitePreferences';
import {ArrowRight,Crown} from 'lucide-react';
import {money,vipDuration,type Plan} from '../webTypes';

export function MembershipIntro({children}:{children?:React.ReactNode}){
 const {t}=useSitePreferences();
 return <header className="rr-membership-intro"><div><h1>{t("会员中心")}</h1><p>{t("开通 VIP，阅读馆藏中的会员图书。选择适合你的期限，按次购买。")}</p></div>{children}</header>;
}
export function MembershipPlans({plans,busy,guest=false,blockReason,onChoose}:{plans:Plan[];busy?:string;guest?:boolean;blockReason?:string;onChoose:(plan:Plan)=>void}){
 const {t}=useSitePreferences();
 return <>
  <div className="rr-membership-benefits"><Crown size={24} aria-hidden="true"/><div><h2>{t("VIP 阅读权益")}</h2><p>{t("在有效期内阅读已发布的 VIP 图书全文。书单、笔记和阅读进度继续保存在你的账号中。")}</p></div></div>
  <section className="rr-plan-section" aria-labelledby="rr-plan-title"><h2 id="rr-plan-title" tabIndex={-1}>{t("选择会员期限")}</h2>
   <p className="rr-plan-caption">{t("四种期限享有相同的阅读权益，均为一次付款，到期不会自动扣费。")}</p>
   {blockReason&&<p className="rr-checkout-hint" role="status">{blockReason}</p>}
   <div className="web-plans rr-plans">{plans.map(plan=>{const enabled=plan.enabled&&plan.price_cents>0;return <article className="web-plan rr-plan" key={plan.id}>
    <h3>{t(plan.name)}</h3><p className="rr-plan-duration">{plan.lifetime?t("终身权益"):t("{count} 个自然月",{count:plan.months})}</p><p className={'rr-price'+(enabled?'':' is-unavailable')}>{enabled?money(plan.price_cents):t("暂未开放")}</p>
    {enabled&&plan.months>1&&<p className="rr-plan-average">{t("约")} {money(Math.round(plan.price_cents/plan.months))} {t("/ 月")}</p>}
    <button className="rr-button rr-primary" type="button" disabled={Boolean(busy)||!enabled||!!blockReason} onClick={()=>onChoose(plan)}>{busy===plan.id?t("正在创建…"):!enabled||blockReason?t("暂不可购买"):guest?t("登录后开通"):t("核对套餐")}{enabled&&!blockReason&&<ArrowRight size={16} aria-hidden="true"/>}</button>
   </article>;})}</div>
  </section>
  <ol className="rr-payment-steps" aria-label={t("开通流程")}><li><span>1</span>{t("创建订单")}</li><li><span>2</span>{t("按说明付款并提交参考号")}</li><li><span>3</span>{t("管理员到账核验")}</li></ol>
 </>;
}
