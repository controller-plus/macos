// Every studio mutation uses this queue. Resolve the profile and apply the edit
// inside the operation, after the previous response has updated the catalog.
export function createEditQueue() {
  let pending = Promise.resolve();
  return operation => {
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  };
}

// Deck fields edit an optimistic local draft. Carry only those changes forward
// to the saved draft, including keys/pages identified by ID rather than index.
export function applyChanges(before, after, latest) {
  if (JSON.stringify(before) === JSON.stringify(after)) return structuredClone(latest);
  if (Array.isArray(before) && Array.isArray(after) && before.every(x=>x?.id) && after.every(x=>x?.id)) {
    const old = new Map(before.map(x=>[x.id,x])), next = new Map(after.map(x=>[x.id,x]));
    // Apply deletions and field edits to the current list. An earlier draft
    // must neither resurrect deleted keys nor drop keys it has never seen.
    let result=(latest||[]).filter(x=>!old.has(x.id)||next.has(x.id)).map(x=>old.has(x.id)&&next.has(x.id)?applyChanges(old.get(x.id),next.get(x.id),x):structuredClone(x));
    const priorOrder=before.filter(x=>next.has(x.id)).map(x=>x.id),order=after.filter(x=>old.has(x.id)).map(x=>x.id);
    if(JSON.stringify(priorOrder)!==JSON.stringify(order)){
      const current=new Map(result.map(x=>[x.id,x])), reordered=order.filter(id=>current.has(id));let index=0;
      result=result.map(x=>old.has(x.id)?current.get(reordered[index++]):x);
    }
    for(let i=0;i<after.length;i++){
      const value=after[i];if(old.has(value.id)||result.some(x=>x.id===value.id))continue;
      const anchor=after.slice(0,i).reverse().find(x=>result.some(y=>y.id===x.id));
      result.splice(anchor?result.findIndex(x=>x.id===anchor.id)+1:0,0,structuredClone(value));
    }
    return result;
  }
  if(Array.isArray(before)&&Array.isArray(after)){
    const result=structuredClone(latest||[]);
    if(before.length===after.length){
      for(let i=0;i<after.length;i++)if(i<result.length&&JSON.stringify(before[i])!==JSON.stringify(after[i]))result[i]=applyChanges(before[i],after[i],result[i]);
    }else{
      let start=0,end=0;
      while(start<Math.min(before.length,after.length)&&JSON.stringify(before[start])===JSON.stringify(after[start]))start++;
      while(end<Math.min(before.length,after.length)-start&&JSON.stringify(before[before.length-1-end])===JSON.stringify(after[after.length-1-end]))end++;
      result.splice(start,before.length-start-end,...structuredClone(after.slice(start,after.length-end)));
    }
    return result;
  }
  if (before && after && typeof before==='object' && typeof after==='object' && !Array.isArray(after)) {
    const result = structuredClone(latest || {});
    for (const key of new Set([...Object.keys(before),...Object.keys(after)])) {
      if (!Object.hasOwn(after,key)) delete result[key];
      else if (JSON.stringify(before[key])!==JSON.stringify(after[key])) result[key]=applyChanges(before[key],after[key],result[key]);
    }
    return result;
  }
  return structuredClone(after);
}
