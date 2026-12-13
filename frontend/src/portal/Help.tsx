import {useSitePreferences} from '../sitePreferences';
import {ArrowRight,BookOpen,Bookmark,Crown,UserRound} from 'lucide-react';

const answers=[
 ['reading','如何开始阅读？','打开书籍详情，选择可用的阅读版本。免费图书登录后可阅读全文；普通读者可以试读 VIP 图书，开通会员后可读全文。'],
 ['search','如何查找图书？','可以用书名、作者、出版社、ISBN 或标签查找，用空格分隔多个关键词。找书页可组合作者、主题、格式和权限，并在网格和列表之间切换。按 Ctrl+K 或 ⌘+K 可打开快速搜索。'],
 ['formats','支持哪些图书格式？','书籍详情会显示可阅读的版本。PDF 的试读按原书页数限制，EPUB、TXT 和 Markdown 按文字长度限制。'],
 ['shelves','哪里可以查看阅读记录、收藏和书单？','登录后打开主导航的“我的阅读”，可切换书单、最近阅读、收藏与已读。“阅读笔记”在同一页右上角。个人记录只对当前账号可见。'],
 ['membership','会员如何开通？','到会员中心选择套餐并创建订单，按收款说明完成付款，再提交交易参考号。管理员核实到账后开通。'],
 ['privacy','访客可以看到什么？','访客可以查看已发布书目的标题、作者、封面、简介及会员套餐。正文、个人记录和订单需要登录并通过权限校验。'],
] as const;
export default function Help({hash}:{hash:string}){
 const {t}=useSitePreferences();
 const requested=new URLSearchParams(hash.split('?')[1]||'').get('section');
 return <div className="rr-wrap rr-help"><header className="rr-page-heading"><div><h1>{t("帮助中心")}</h1><p>{t("找书、在线阅读与会员常见问题。")}</p></div></header>
  <div className="rr-help-layout"><aside><h2>{t("快速入口")}</h2><nav aria-label={t("帮助快速入口")}>{[[BookOpen,t("找书"),'catalogue'],[Bookmark,t("我的阅读"),'shelves'],[Crown,t("会员中心"),'membership'],[UserRound,t("我的账号"),'account']].map(([Icon,label,route])=>{const Glyph=Icon as typeof BookOpen;return <a key={String(route)} href={'#/'+route}><Glyph size={18}/>{t(String(label))}<ArrowRight size={15}/></a>;})}</nav></aside>
   <div className="rr-answers">{answers.map(([id,title,body])=><details key={id} open={requested===id||undefined}><summary>{t(title)}</summary><p>{t(body)}</p></details>)}</div>
  </div>
 </div>;
}
