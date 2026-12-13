/** Keep visible controls outside the paginated surface, including wrapped toolbars. */
export function observeReaderInsets(root:HTMLElement,shown:boolean,Observer:typeof ResizeObserver=ResizeObserver){
 const header=root.querySelector<HTMLElement>('.reader-header');
 const scale=root.querySelector<HTMLElement>('.reader-scale-bar')||root.querySelector<HTMLElement>('.pdf-toolbar');
 const footer=root.querySelector<HTMLElement>('.reader-footer');
 const measure=()=>{
  const height=(element:HTMLElement|null)=>Math.ceil(element?.getBoundingClientRect().height||0);
  const headerHeight=height(header);
  root.style.setProperty('--reader-header-height',headerHeight+'px');
  root.style.setProperty('--reader-top-space',(shown?headerHeight+height(scale):0)+'px');
  root.style.setProperty('--reader-bottom-space',(shown?height(footer):0)+'px');
 };
 measure();
 const observer=new Observer(measure);
 for(const element of [header,scale,footer])if(element)observer.observe(element);
 return()=>observer.disconnect();
}

export function keyboardGap(rootBottom:number,visualHeight:number,visualTop=0){
 return Math.max(0,Math.ceil(rootBottom-visualHeight-visualTop));
}

/** Some WebViews resize only the visual viewport while the keyboard is open. */
export function observeReaderKeyboard(root:HTMLElement){
 const window=root.ownerDocument.defaultView;
 const visual=window?.visualViewport;
 if(!window||!visual)return;
 let frame=0;
 const measure=()=>{
  const active=root.ownerDocument.activeElement;
  const editing=active&&root.contains(active)&&active.closest('.reader-page-form');
  const gap=editing&&visual.scale===1?keyboardGap(root.getBoundingClientRect().bottom,visual.height,visual.offsetTop):0;
  root.style.setProperty('--reader-keyboard-gap',gap+'px');
 };
 const schedule=()=>{window.cancelAnimationFrame(frame);frame=window.requestAnimationFrame(measure);};
 for(const event of ['resize','scroll'])visual.addEventListener(event,schedule);
 root.addEventListener('focusin',schedule);root.addEventListener('focusout',schedule);
 measure();
 return()=>{
  window.cancelAnimationFrame(frame);
  for(const event of ['resize','scroll'])visual.removeEventListener(event,schedule);
  root.removeEventListener('focusin',schedule);root.removeEventListener('focusout',schedule);
  root.style.removeProperty('--reader-keyboard-gap');
 };
}
