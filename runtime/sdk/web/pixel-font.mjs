// The controllers' pixel font. The controller page declares it in CSS; a page that embeds a
// renderer on its own gets the faces from the SDK's assets, next to this module.
const FACES = [[400, "Silkscreen-Regular.ttf"], [700, "Silkscreen-Bold.ttf"]];
const GIVE_UP_MS = 3000;

function declareFaces() {
  try {
    for (const [weight, file] of FACES) {
      if ([...document.fonts].some(f => f.family === "Pixel" && String(f.weight) === String(weight))) continue;
      document.fonts.add(new FontFace("Pixel", `url(${new URL(`../assets/${file}`, import.meta.url).href})`, { weight: String(weight) }));
    }
    return true;
  } catch { return false; }
}

/** Keep the loaded faces alive and recheck them after styles or viewport changes. */
export function watchPixelFonts(repaint, signal) {
  let faces=[],pending=false,failed=false,declared=false;
  const since=performance.now();
  const changed=()=>{if(!signal?.aborted)repaint();};
  function ready() {
    if(signal?.aborted)return false;
    let current=[...document.fonts].filter(f=>f.family==='Pixel');
    if(current.length<2&&!declared){
      declared=true;
      if(!declareFaces())failed=true;
      current=[...document.fonts].filter(f=>f.family==='Pixel');
    }
    if(current.length<2)return true;
    if(faces.length===2&&current.every(f=>faces.includes(f)&&f.status==='loaded'))return true;
    if(current.every(f=>f.status==='loaded')){faces=current;return true;}
    if(!pending&&!failed){
      pending=true;
      Promise.all([400,700].map(weight=>document.fonts.load(`${weight} 20px Pixel`))).then(loaded=>{
        faces=loaded.flat();pending=false;changed();
      }).catch(()=>{pending=false;failed=true;changed();});
    }
    // A missing or slow font uses the system fallback: it must not hide the controls forever.
    return failed||performance.now()-since>GIVE_UP_MS;
  }
  document.fonts.addEventListener('loadingdone',changed,{signal});
  return ready;
}
