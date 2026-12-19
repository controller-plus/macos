/** Grow slop into free space and divide only overlaps; keys never share a hit rectangle. */
export function touchRects(rects, minimum, bounds, slop = 0) {
  const [bx,by,bw,bh]=bounds;
  const wanted=rects.map(([x,y,w,h])=>{
    const left=Math.max(bx,x+w/2-Math.max(w+2*slop,minimum)/2),right=Math.min(bx+bw,x+w/2+Math.max(w+2*slop,minimum)/2);
    const top=Math.max(by,y+h/2-Math.max(h+2*slop,minimum)/2),bottom=Math.min(by+bh,y+h/2+Math.max(h+2*slop,minimum)/2);
    return [left,top,Math.max(0,right-left),Math.max(0,bottom-top)];
  });
  return wanted.map(([wx,wy,ww,wh],i)=>{
    const [x,y,w,h]=rects[i];let left=wx,right=wx+ww,top=wy,bottom=wy+wh;
    rects.forEach(([sx,sy,sw,sh],j)=>{
      if(i===j)return;
      const [a,b,c,d]=wanted[j];
      if(wx+ww<=a||a+c<=wx||wy+wh<=b||b+d<=wy)return;
      const gx=Math.max(sx-x-w,x-sx-sw),gy=Math.max(sy-y-h,y-sy-sh);
      if(gx>=0&&(gy<0||gx>=gy)){
        if(sx+sw/2>x+w/2)right=Math.min(right,Math.max(x+w,Math.min(sx,(wx+ww+a)/2)));
        else left=Math.max(left,Math.max(sx+sw,Math.min(x,(a+c+wx)/2)));
      }else if(gy>=0){
        if(sy+sh/2>y+h/2)bottom=Math.min(bottom,Math.max(y+h,Math.min(sy,(wy+wh+b)/2)));
        else top=Math.max(top,Math.max(sy+sh,Math.min(y,(b+d+wy)/2)));
      }
    });
    return [left,top,Math.max(0,right-left),Math.max(0,bottom-top)];
  });
}
