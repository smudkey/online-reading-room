export type LibraryView='grid'|'list';
const key='nas-reader:library-view:v1';
export const readLibraryView=(fallback:LibraryView):LibraryView=>{
 try{const value=localStorage.getItem(key);return value==='grid'||value==='list'?value:fallback;}
 catch{return fallback;}
};
export const saveLibraryView=(value:LibraryView)=>{
 try{localStorage.setItem(key,value);}catch{/* Browser storage may be disabled. */}
};
