// Only layout/ready signalling; no economic transformation or parent control.
let last='';
function placeDialog(){
 const dialog=document.querySelector('dialog[open]');if(!dialog||!frameElement)return;
 // A full-height iframe's centre is often far below the parent's visible viewport.
 // Read same-origin geometry, but adjust only this child's own dialog.
 const rect=frameElement.getBoundingClientRect(),top=Math.max(12,-rect.top+12),bottom=Math.min(innerHeight-12,parent.innerHeight-rect.top-12);
 dialog.style.position='fixed';dialog.style.margin='0';dialog.style.left='50%';dialog.style.transform='translateX(-50%)';dialog.style.maxWidth='calc(100% - 24px)';dialog.style.maxHeight=Math.max(120,parent.innerHeight-80)+'px';dialog.style.overflow='auto';
 dialog.style.top=Math.max(top,Math.min((top+bottom-dialog.offsetHeight)/2,bottom-dialog.offsetHeight))+'px';
}
function signal(){
 placeDialog();
 const state={type:'qqq-fixed-view',height:Math.max(500,document.documentElement.scrollHeight,document.body.scrollHeight),ready:document.body.dataset.ready==='true'};
 const encoded=JSON.stringify(state);if(encoded!==last){last=encoded;parent.postMessage(state,location.origin)}
}
new ResizeObserver(signal).observe(document.body);
new MutationObserver(signal).observe(document.body,{subtree:true,attributes:true,attributeFilter:['data-ready','data-error','open']});
parent.addEventListener('scroll',placeDialog,true);parent.addEventListener('resize',placeDialog);
addEventListener('pagehide',()=>{parent.removeEventListener('scroll',placeDialog,true);parent.removeEventListener('resize',placeDialog)});
addEventListener('load',signal);addEventListener('resize',signal);signal();
