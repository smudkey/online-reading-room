export type Membership={active:boolean;lifetime?:boolean;expires_at?:string|null;kind?:string};
export type WebUser={id:string;username:string;email:string;role:'admin'|'reader';status:string;avatar_revision?:string|null};
export type AuthState={needs_setup:boolean;authenticated:boolean;user?:WebUser;membership?:Membership;registration_email_required?:boolean;registration_email_ready?:boolean};
export type Plan={id:string;name:string;months:number;lifetime:boolean;price_cents:number;enabled:boolean};
export type Order={id:string;plan_id:string;plan_name:string;months:number;lifetime:boolean;price_cents:number;status:string;created_at:string;
 reference?:string;note?:string;username?:string;user_id?:string;plan?:Plan;submitted_at?:string|null;confirmed_at?:string|null;
 revoked_at?:string|null;reviewed_at?:string|null;review_message?:string;payment_reference?:string;admin_note?:string;
 refunded_cents?:number;refund_count?:number;last_refund_at?:string|null};
export type AdminRefund={id:string;order_id:string;amount_cents:number;refund_reference:string;recorded_at:string;note:string};
export type AdminRefundLedger={order_id:string;order_status:string;username:string;plan_name:string;price_cents:number;
 refunded_cents:number;remaining_cents:number;refunds:AdminRefund[]};
export type ReconciliationRow={kind:'receipt'|'refund';event_id:string;order_id:string;username:string;plan_name:string;recorded_at:string;cents:number;reference:string};
export type Reconciliation={from:string;to:string;total:number;rows:ReconciliationRow[];totals:{
 received_cents:number;refunded_cents:number;net_cents:number;received_count:number;refund_count:number}};
export type VipQuote={starts_at:string;expires_at:string|null};
export type VipRenewal={status:'reader'|'active'|'expiring'|'expired'|'lifetime';days_remaining:number|null};
export type VipOptions={membership:Membership;plans:Plan[];payment_instructions:string;payment_ready:boolean;quotes:Record<string,VipQuote>;renewal:VipRenewal};
export type VipGrantState='active'|'queued'|'expired'|'revoked'|'scheduled'|'unapplied';
export type VipGrant={id:string;order_id:string|null;source:'order'|'manual';plan_name:string|null;months:number;lifetime:boolean;
 created_at:string;revoked_at:string|null;state:VipGrantState;starts_at:string|null;expires_at:string|null;note?:string};
export type VipLedger={membership:Membership;grants:VipGrant[];total:number};
export type VipRevocation={before:Membership;after:Membership;ledger_revision:string};
export const money=(cents:number)=>'¥'+(cents/100).toFixed(2);
export const date=(value?:string|null)=>value?new Date(value).toLocaleString('zh-CN'):'—';
const vipClock=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const englishVipClock=new Intl.DateTimeFormat('en',{timeZone:'Asia/Shanghai',year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export const vipDate=(value?:string|null,locale='zh-CN')=>value?(locale==='en'?englishVipClock:vipClock).format(new Date(value)):'—';
export const membershipLabel=(m?:Membership)=>m?.active?(m.lifetime?'终身 VIP':'VIP 有效至 '+vipDate(m.expires_at)):m?.expires_at?'VIP 已到期':'普通读者';
export const orderLabel=(status:string)=>({pending:'待提交凭证',submitted:'等待管理员核验',needs_action:'待补充凭证',paid:'已确认收款',cancelled:'已关闭',revoked:'权益已撤销'}[status]||status);
export const refundLabel=(order:Order)=>!order.refunded_cents?'':order.refunded_cents>=order.price_cents?'已全额退款':'已部分退款';
export const orderIsOpen=(order:Order)=>['pending','submitted','needs_action'].includes(order.status);
export const vipDuration=(months:number,lifetime:boolean)=>lifetime?'终身权益':months+' 个自然月';
export function centsFromMoney(raw:string){
 const matched=/^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(raw.trim());
 if(!matched)return null;
 const cents=Number(matched[1])*100+Number((matched[2]||'').padEnd(2,'0'));
 return cents>0&&cents<=100000000?cents:null;
}
