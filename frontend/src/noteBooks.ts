export type NoteBookRecord = {id:string;quote?:string;note?:string;updated?:string;kind:string;page?:number;important?:boolean|number};
export type NoteBookRow<T extends NoteBookRecord=NoteBookRecord> = {
 bookKey:string;title:string;author?:string;note:T;sourceHref?:string;
};

export function groupNoteBooks<T extends NoteBookRecord>(rows:readonly NoteBookRow<T>[]){
 const groups=new Map<string,{key:string;title:string;author?:string;byId:Map<string,NoteBookRow<T>>}>();
 for(const row of rows){
  let group=groups.get(row.bookKey);
  if(!group){group={key:row.bookKey,title:row.title,author:row.author,byId:new Map()};groups.set(row.bookKey,group);}
  const previous=group.byId.get(row.note.id);
  if(!previous||String(row.note.updated??'')>String(previous.note.updated??'')||
   row.note.updated===previous.note.updated&&!previous.sourceHref&&row.sourceHref){group.byId.set(row.note.id,row);}
 }
 return [...groups.values()].map(({byId,...book})=>({...book,rows:[...byId.values()].sort((a,b)=>
  String(b.note.updated??'').localeCompare(String(a.note.updated??'')))})).sort((a,b)=>
  String(b.rows[0].note.updated??'').localeCompare(String(a.rows[0].note.updated??''))||a.title.localeCompare(b.title,'zh'));
}

const normalize=(value:string)=>value.normalize('NFKC').trim().toLocaleLowerCase();
export const titleMatches=(title:string,query:string)=>normalize(title).includes(normalize(query));
export function noteBookHref(base:string,book?:string,note?:string){
 const params=new URLSearchParams();
 if(book)params.set('book',book);
 if(note)params.set('note',note);
 const search=params.toString();return base+(search?'?'+search:'');
}
const kinds:Record<string,string>={annotation:'注释',highlight:'划线',bookmark:'书签',book:'整书备注',region:'区域笔记'};
export const noteKind=(kind:string)=>kinds[kind]??'阅读笔记';
