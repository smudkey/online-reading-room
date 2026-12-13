import {BookOpen,ChevronRight} from 'lucide-react';
import {readBook,type Book} from './api';
import {Cover} from './components';
import {recentReading} from './readingHistory';
import './recentReading.css';

export default function RecentReading({books,statusNames}:{books:readonly Book[];statusNames:Record<string,string>}){
 const recent=recentReading(books);
 if(!recent.length)return null;
 return <section className="recent-reading" aria-labelledby="recent-reading-title">
  <div className="section-heading"><h2 id="recent-reading-title">最近阅读</h2><a className="library-reading-more" href="#/library/reading">更多<ChevronRight size={16} aria-hidden="true"/></a></div>
  <ul>{recent.map(book=>{
   const position=book.progress!.position,finished=book.status==='finished';
   const percent=Number.isFinite(position.fraction)?Math.round(Math.max(0,Math.min(1,position.fraction!))*100):0;
   return <li className="recent-reading-card" key={book.id}>
    <a className="recent-reading-detail" href={'#/book/'+book.id} aria-label={'查看图书详情：'+book.title}>
     <Cover book={book} small/>
     <div className="recent-reading-info">
      <h3 title={book.title}>{book.title}</h3>
      <span className="recent-reading-status" data-finished={finished}>{statusNames[book.status]||'在读'}</span>
      {!finished&&<div className="recent-reading-meter"><progress value={percent} max={100} aria-label={`${book.title}的阅读进度`}/><span>{percent}%</span></div>}
     </div>
    </a>
    <button className="recent-reading-resume" aria-label={`${finished?'再次打开':'继续阅读'}：${book.title}`} onClick={()=>readBook(book)}>
     <BookOpen size={17} aria-hidden="true"/>{finished?'再次打开':'继续阅读'}
    </button>
   </li>;
  })}</ul>
 </section>;
}
