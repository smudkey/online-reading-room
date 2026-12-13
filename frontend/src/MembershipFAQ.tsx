import {useSitePreferences} from './sitePreferences';
export default function MembershipFAQ(){
 const {t}=useSitePreferences();
 const questions=[
  ['普通账号可以阅读哪些内容？','免费图书可以完整阅读；VIP 图书提供限定范围的试读。登录后，阅读进度、收藏和笔记会保存在自己的账号中。'],
  ['不同会员套餐的阅读权益一样吗？','月度、季度、年度和终身套餐提供相同的 VIP 阅读权益，主要区别在于有效期限和管理员设置的价格。'],
  ['付款后什么时候开通？','本站采用人工收款核验。请先创建订单，按收款说明完成付款，再提交交易参考号。管理员核对实际收款后，会员权益才会生效。'],
  ['续费从什么时候开始计算？','有效会员续费会从当前期限结束后延长；已到期则从新权益开通时计算。月度、季度和年度按北京时间的自然月计算。'],
  ['提交凭证后还能修改吗？','核验期间不能自行修改或取消订单。需要更正时请联系管理员退回凭证，再回到同一订单补交；已转账无需重复付款。'],
  ['会员到期会自动扣费吗？','不会。每笔订单只购买所选期限。已开通的终身会员无需再下单。'],
  ['退款或会员异常如何处理？','请联系书库管理员，并提供订单号。实际退款由管理员在收款渠道处理，登记后可在我的订单查看金额和状态。部分退款保留该笔订单权益，累计全额退款后撤销该订单权益。'],
 ];
 return <section className="membership-faq"><h2>{t("常见问题")}</h2><p className="muted">{t("关于阅读、开通与续费")}</p><div>{questions.map(([question,answer])=><details key={question}><summary>{t(question)}</summary><p>{t(answer)}</p></details>)}</div></section>;
}
