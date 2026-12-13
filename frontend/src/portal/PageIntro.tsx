import type {ReactNode} from 'react';

export default function PageIntro({title,description,actions}:{title:string;description?:string;actions?:ReactNode}){
 return <header className="rr-page-heading">
  <div className="rr-page-heading-copy"><h1>{title}</h1>{description&&<p>{description}</p>}</div>
  {actions}
 </header>;
}
