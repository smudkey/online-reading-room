import {useEffect,useRef,useState} from 'react';
import {api} from './api';

export function useVipResource<T>(path:string,revision:number){
 const [data,setData]=useState<T>(),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const generation=useRef(0);
 const refresh=async()=>{
  const request=++generation.current;
  setLoading(true);setError('');
  try{const next=await api<T>(path);if(generation.current===request)setData(next);}
  catch(error){if(generation.current===request)setError((error as Error).message);}
  finally{if(generation.current===request)setLoading(false);}
 };
 useEffect(()=>{setData(undefined);void refresh();return()=>{generation.current++;};},[path,revision]);
 return {data,error,loading,refresh};
}
