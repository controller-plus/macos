// Trackpad and keyboard profiles, and which trackpad profile, keyboard profile and deck each
// phone last used. A controller's profile (the one table) is in presets.mjs.
import crypto from 'node:crypto';
import {PROFILE_BUILT_INS, validateProfile} from './web/profile-model.mjs';
import {MAX_REMEMBERED_PHONES} from './limits.mjs';
import {PROFILE_FILE, readDocument, readLegacy, writeSection, unreadableWarning} from './profile-file.mjs';

const blank = () => ({version:2, custom:[], assignments:{}});
const MODES = ['trackpad','keyboard','deck'];
const PAIRING = /^[A-Za-z0-9_-]{1,64}$/;
export function createProfileStore({initial=blank(),write=async()=>{},warning=''}={}) {
  let state = check(initial), pending = Promise.resolve();
  // Told once a write that added a profile has been saved (usage data counts it; see bridge.mjs).
  const watchers = new Set();
  function check(s) {
    if (!s || ![1,2].includes(s.version) || !Array.isArray(s.custom) || s.custom.length > 96 || !s.assignments || typeof s.assignments !== 'object' || Array.isArray(s.assignments) || Object.keys(s.assignments).length > MAX_REMEMBERED_PHONES) throw Error('Invalid profile library.');
    // 1.12.0 kept gamepad profiles and each phone's gamepad and key choices here too. Those are
    // read into the controller library (presets.mjs); this store keeps the rest.
    const custom=s.custom.filter(p=>s.version===2 || ['trackpad','keyboard'].includes(p?.mode)).map(validateProfile), all=[...PROFILE_BUILT_INS,...custom], ids=new Set(all.map(p=>p.id));
    if (ids.size !== all.length) throw Error('Profile IDs must be unique.');
    const assignments={};
    for (const [key,choices] of Object.entries(s.assignments)) {
      if (!PAIRING.test(key) || ['__proto__','constructor','prototype'].includes(key) || !choices || typeof choices!=='object' || Array.isArray(choices)) throw Error('Invalid phone profile.');
      const kept={};
      for (const [mode,id] of Object.entries(choices)) {
        if (!MODES.includes(mode)) { if (s.version===1 && ['gamepad','keys'].includes(mode)) continue; throw Error('Invalid phone profile.'); }
        if (typeof id!=='string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id) || mode!=='deck' && !all.some(p=>p.id===id && p.mode===mode)) throw Error('Invalid phone profile.');
        kept[mode]=id;
      }
      if (Object.keys(kept).length) assignments[key]=kept;
    }
    return {version:2,custom,assignments};
  }
  const all = () => [...PROFILE_BUILT_INS,...state.custom];
  const get = id => structuredClone(all().find(p=>p.id===id) || null);
  function change(fn) {
    const task=pending.then(async()=>{let made=null;const next=structuredClone(state), result=fn(next,e=>{made=e;});const checked=check(next);await write(checked);state=checked;if(made)for(const watcher of watchers)try{watcher(made);}catch{}return result;});
    pending=task.catch(()=>{});return task;
  }
  const room=(s,key)=>{if(!s.assignments[key] && Object.keys(s.assignments).length>=MAX_REMEMBERED_PHONES)delete s.assignments[Object.keys(s.assignments)[0]];};
  return {
    get, warning, list:()=>structuredClone(all()), snapshot:()=>structuredClone(state),
    /** fn({mode, source, count}) after a profile was added and saved; returns a function that stops it. */
    onCreated(fn) {watchers.add(fn);return ()=>watchers.delete(fn);},
    idFor:(key,mode)=>state.assignments[key]?.[mode],
    choice(key,mode) {return get(state.assignments[key]?.[mode]) || get(PROFILE_BUILT_INS.find(p=>p.mode===mode)?.id);},
    assign(key,id) {return change(s=>{const p=get(id);if(!p)throw Error('Choose an existing profile.');room(s,key);s.assignments[key]={...s.assignments[key],[p.mode]:id};});},
    reference(key,mode,id) {return change(s=>{if(mode!=='deck')throw Error('Choose a mode.');room(s,key);s.assignments[key]={...s.assignments[key],[mode]:id};});},
    // source: "import" when the new profile came from a file; otherwise a copy or a built-in's first edit.
    edit(id,{config,name,copy=false,reset=false,source:origin=null}={}) {return change((s,created)=>{
      const source=get(id);if(!source)throw Error('Choose an existing profile.');
      const duplicate=copy || source.builtin;
      if (duplicate && s.custom.length>=96)throw Error('Keep at most 96 custom profiles.');
      const p=validateProfile({...source,id:duplicate?'s-'+crypto.randomBytes(10).toString('hex'):id,name:name || (duplicate?('My '+source.name).slice(0,40):source.name),config:reset?get(source.base).config:config || source.config});
      if(duplicate){s.custom.push(p);created({mode:p.mode,source:origin==='import'?'import':copy?'copy':'starter',count:1});}else s.custom[s.custom.findIndex(p=>p.id===id)]=p;
      return p;
    });},
    forget(key) {return change(s=>{delete s.assignments[key];});},
    remove(id) {return change(s=>{const p=get(id);if(!p || p.builtin)throw Error('Built-in profiles stay in the library.');s.custom=s.custom.filter(p=>p.id!==id);for(const choices of Object.values(s.assignments))if(choices[p.mode]===id)delete choices[p.mode];});},
    flush:()=>pending,
  };
}
export async function openProfiles(directory) {
  if (!directory) return createProfileStore();
  let initial=null,warning='',blocked=false,migrated=false;
  const current=await readDocument(directory);
  if(current.unreadable){warning=unreadableWarning(PROFILE_FILE);blocked=true;}
  else if(current.doc?.other){try{initial={version:2,...current.doc.other};createProfileStore({initial});}catch{initial=null;warning=unreadableWarning(PROFILE_FILE);blocked=true;}}
  if(!initial){
    // First start of this version: what 1.12.0 saved. Its file is never written again.
    const old=await readLegacy(directory,'profiles.json');
    if(old.unreadable){warning+=(warning?' ':'')+unreadableWarning('profiles.json');blocked=true;}
    else if(old.value){try{createProfileStore({initial:old.value});initial=old.value;migrated=true;}catch{warning+=(warning?' ':'')+unreadableWarning('profiles.json');blocked=true;}}
    initial||=blank();
  }
  const save=({version,...section})=>writeSection(directory,'other',section);
  const store=createProfileStore({initial,warning,write:blocked?async()=>{throw Error(warning+' Restore a readable file before saving profiles.');}:save});
  if(migrated&&!blocked)await save(store.snapshot());
  return store;
}
