import {vipDate,type VipGrant} from './webTypes';

const grantLabels={active:'生效中',queued:'待生效',expired:'已到期',revoked:'已撤销',scheduled:'等待发放',unapplied:'未计入期限'};

export function VipGrantStatus({grant}:{grant:VipGrant}){
 return <span className="rr-vip-grant-status" data-state={grant.state}>{grantLabels[grant.state]}</span>;
}

export default function VipGrantPeriod({grant}:{grant:VipGrant}){
 return <dl className="rr-vip-grant-period">
  <div><dt>发放</dt><dd>{vipDate(grant.created_at)}</dd></div>
  {grant.state==='revoked'?<div><dt>撤销</dt><dd>{vipDate(grant.revoked_at)}</dd></div>:<>
   {grant.starts_at&&<div><dt>{grant.state==='queued'?'预计生效':'生效'}</dt><dd>{vipDate(grant.starts_at)}</dd></div>}
   {(grant.expires_at||grant.lifetime&&grant.starts_at)&&<div><dt>到期</dt><dd>{grant.lifetime?'长期有效':vipDate(grant.expires_at)}</dd></div>}
  </>}
 </dl>;
}
