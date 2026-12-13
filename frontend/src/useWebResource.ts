import {useEffect,useRef,useState} from 'react';
import {api} from './api';

export function useWebResource<T>(path:string,revision=0){
 const [state,setState]=useState<{path:string;data?:T;error?:Error;loading:boolean}>({path,loading:true});
 const request=useRef(0);
 const load=async()=>{
  const generation=++request.current;
  setState(old=>({path,data:old.path===path?old.data:undefined,loading:true}));
  try{const data=await api<T>(path);if(generation===request.current)setState({path,data,loading:false});}
  catch(error){if(generation===request.current)setState(old=>({...old,path,error:error as Error,loading:false}));}
 };
 useEffect(()=>{void load();return()=>{request.current++;};},[path,revision]);
 return {...(state.path===path?state:{path,loading:true}),refresh:load};
}
