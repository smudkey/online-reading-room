import type {Book,Version} from './api';

export type AdminBookView='all'|'draft'|'published'|'review'|'removed';
export const bookViews=[['all','全部'],['draft','草稿'],['published','已发布'],['review','需检查'],['removed','已移出']] as const;
const normalize=(value:string)=>value.normalize('NFKC').trim().toLowerCase();
export const hasReadableVersion=(book:Book)=>book.versions.some(version=>version.available&&!version.error);
export function editionIssue(version:Pick<Version,'format'|'error'|'available'>){
 if(/cryptography|AES algorithm/i.test(version.error))return '服务缺少 PDF 加密支持。更新依赖后可重新导入同一文件。';
 if(/加密|password|not been decrypted/i.test(version.error))return '这份 PDF 需要打开密码。请使用有权阅读的、无需打开密码的版本。';
 if(/stream has ended|eof marker|invalid pdf header|empty file/i.test(version.error))return 'PDF 文件不完整或无法识别，请重新获取原文件再导入。';
 if(version.error)return '未能读取文件内容。请核对文件格式，确认原文件可以正常打开。';
 return version.available?'':'原文件暂不可访问，请检查存放位置。';
}
export function reviewIssues(book:Book){
 return [!hasReadableVersion(book)?'无可读版本':'',!book.title.trim()?'缺少书名':'',!book.author.trim()?'缺少作者':'',
  !book.cover||book.cover.state==='missing'?'缺少封面':'',!book.description?.trim()?'缺少简介':''].filter(Boolean);
}
export function matchesBookView(book:Book,view:AdminBookView){
 if(view==='removed')return Boolean(book.removed);
 if(book.removed)return false;
 if(view==='review')return reviewIssues(book).length>0;
 if(view==='published')return Boolean(book.access?.published);
 return view==='all'||!book.access?.published;
}
export function findAdminBooks(books:Book[],view:AdminBookView,query:string){
 const terms=normalize(query).split(/\s+/).filter(Boolean);
 return books.filter(book=>matchesBookView(book,view)&&terms.every(term=>
  normalize([book.title,book.author,book.publisher,book.series,book.isbn,...book.tags].join(' ')).includes(term)));
}
