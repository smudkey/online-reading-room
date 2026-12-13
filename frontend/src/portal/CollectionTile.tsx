import type {Book} from '../api';
import {bookHref,formatLabel} from '../catalogueModel';
import {AccessTag,BookFinishedMark,bookFormats,PortalCover} from './BookPresentation';
import {shelfBookTitle} from '../bookTitle';

export default function CollectionTile({book,guest=false,from}:{book:Book;guest?:boolean;from?:string}){
 return <a className="rr-collection-tile" href={bookHref(book,from)} aria-label={book.title} title={book.title}>
  <div className="rr-collection-cover" aria-hidden="true"><PortalCover book={book} guest={guest} compact/></div>
  <div className="rr-tile-info"><div className="rr-book-meta"><AccessTag book={book}/><span>{bookFormats(book).map(formatLabel).join(' / ')}</span>{!guest&&book.status==='finished'&&<BookFinishedMark/>}</div><h3>{shelfBookTitle(book.title)}</h3>{book.author&&<p>{book.author}</p>}</div>
 </a>;
}
