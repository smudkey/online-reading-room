import {Component,type ReactNode} from 'react';
type Props={children:ReactNode;resetKey:string;onLibrary:()=>void};
export default class PageBoundary extends Component<Props,{failed:boolean}>{
 state={failed:false};
 static getDerivedStateFromError(){return{failed:true};}
 componentDidUpdate(previous:Props){if(this.state.failed&&previous.resetKey!==this.props.resetKey)this.setState({failed:false});}
 render(){
  if(!this.state.failed)return this.props.children;
  return <section className="page page-recovery" role="alert"><h1>页面暂时未能显示</h1><p>可以返回书库继续使用，或重新载入页面获取最新版本。已保存的图书和阅读记录不受影响。</p><div className="row wrap">{this.props.resetKey.split('?')[0]!=='/library'&&<button className="primary" onClick={this.props.onLibrary}>返回书库</button>}<button onClick={()=>location.reload()}>重新载入页面</button></div></section>;
 }
}
