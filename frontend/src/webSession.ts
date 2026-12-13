/** Request ownership survives async work, including a return to the same user. */
export function createSessionScope(){
 let generation=0,authRequest=0,identity:string|null=null;
 const invalidate=()=>{generation++;authRequest++;identity=null;};
 const capture=()=>{const owner=generation;return()=>owner===generation;};
 const beginAuthCheck=()=>{const current=capture(),request=++authRequest;return()=>current()&&request===authRequest;};
 const setIdentity=(next:string|null)=>{if(identity!==next){invalidate();identity=next;}};
 return {capture,beginAuthCheck,setIdentity,invalidate};
}
