export class RequestError extends Error {
 kind:'timeout'|'network'|'response'|'http';status?:number;
 constructor(message:string,kind:RequestError['kind'],status?:number){super(message);this.name='RequestError';this.kind=kind;this.status=status;}
}
type Options={timeoutMs?:number;fetcher?:typeof fetch};
export async function requestJson<T=unknown>(url:string,init:RequestInit={},options:Options={}):Promise<T>{
 const controller=new AbortController(),method=(init.method||'GET').toUpperCase(),read=['GET','HEAD'].includes(method);
 const cancel=()=>controller.abort(init.signal?.reason);
 if(init.signal?.aborted)cancel();else init.signal?.addEventListener('abort',cancel,{once:true});
 const timeout=Math.max(1,options.timeoutMs??(read?30000:60000));let timer:ReturnType<typeof setTimeout>|undefined;
 const deadline=new Promise<never>((_resolve,reject)=>{timer=setTimeout(()=>{reject(new RequestError(read?'阅览室请求超时，请稍后重试。':'阅览室请求超时，操作可能已提交，请刷新确认后再试。','timeout'));controller.abort();},timeout);});
 const execute=async()=>{
  let response:Response;
  try{response=await(options.fetcher||fetch)(url,{...init,signal:controller.signal});}
  catch{throw new RequestError('无法连接阅览室服务器，请检查网络后重试。','network');}
  if(!response.ok){
   let detail:unknown;try{detail=(await response.json()).detail;}catch{/* A gateway may return HTML. */}
   throw new RequestError(typeof detail==='string'?detail.slice(0,1000):`阅览室服务未完成请求（${response.status}），请稍后重试。`,'http',response.status);
  }
  if(response.status===204)return undefined as T;
  try{return await response.json() as T;}
  catch{throw new RequestError('阅览室服务返回了异常内容，请刷新页面后重试。','response');}
 };
 try{return await Promise.race([execute(),deadline]);}finally{clearTimeout(timer);init.signal?.removeEventListener('abort',cancel);}
}
