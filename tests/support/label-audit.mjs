// Runs in Chrome. Measure the labels themselves, then compare with the painter's
// glyph bounds in the same CSS coordinates. Hit-target boxes are not labels.
export function labelAudit() {
  const issues=[],intersects=(a,b)=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1;
  for(const art of document.querySelectorAll('.controller-art')){
    if(!art.checkVisibility())continue;
    const frame=art.getBoundingClientRect(),labels=[...art.querySelectorAll('kbd')].map(e=>({name:e.textContent,box:e.getBoundingClientRect()}));
    const glyphs=JSON.parse(art.dataset.glyphBoxes||'[]').map(g=>({left:frame.left+g.x,top:frame.top+g.y,right:frame.left+g.x+g.w,bottom:frame.top+g.y+g.h}));
    for(let i=0;i<labels.length;i++){
      const {name,box}=labels[i];
      if(box.left<frame.left-1||box.top<frame.top-1||box.right>frame.right+1||box.bottom>frame.bottom+1)issues.push(name+' outside the controller');
      for(let j=i+1;j<labels.length;j++)if(intersects(box,labels[j].box))issues.push(name+' overlaps '+labels[j].name);
      if(glyphs.some(g=>intersects(box,g)))issues.push(name+' covers a control glyph');
    }
  }
  return issues;
}
