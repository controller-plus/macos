import {TYPES} from './profile-model.mjs';
const el=(tag,props={},...children)=>{const n=Object.assign(document.createElement(tag),props);n.append(...children);return n;};
export function facePicture(type) {
 const box=el('span',{className:'face-picture','ariaHidden':'true'});
 const names=TYPES[type];
 for(const [i,name]of names.entries())box.append(el('span',{className:'face face-'+i,textContent:name}));
 return box;
}
