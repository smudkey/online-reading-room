export function createPreferenceQueue<T extends object>(
 save:(patch:Partial<T>)=>Promise<unknown>,
 onError:(error:unknown)=>void=()=>{},
):{submit:(patch:Partial<T>)=>void;flush:()=>Promise<void>}{
 let pending:Partial<T>|null=null;
 let draining:Promise<void>|null=null;
 return{
  submit(patch){
   pending={...pending,...patch};
   if(draining)return;
   // Start after this task so related preference changes share one write.
   draining=Promise.resolve().then(async()=>{
    try{
     while(pending){
      const patch=pending;
      pending=null;
      try{await save(patch);}
      catch(error){onError(error);}
     }
    }finally{draining=null;}
   });
  },
  async flush(){
   // A new drain may start while an earlier drain's promise is settling.
   while(draining)await draining;
  },
 };
}
