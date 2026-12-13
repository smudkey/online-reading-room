import type {Book,Content} from './api';

export function startWithSourceSummary(book:Book,versionId:string,hasNote:boolean){
 if(hasNote||book.progress?.version_id===versionId&&book.progress.position.mode==='text')return false;
 const format=book.versions.find(version=>version.id===versionId)?.format;
 return format==='pdf'||format==='epub'&&book.access?.can_read_full!==false;
}

export function readerSectionCount(content:Content){
 return content.section_count??content.sections.length;
}
