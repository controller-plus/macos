import {FINISHES,finishName} from '../../runtime/web/look-model.mjs';
export const looksSettings=[
 {id:'finish',title:'Finish',value:'lava',options:FINISHES.map(id=>[id,finishName(id)])},
 {id:'layout',title:'Layout',value:'full',options:[['auto','Auto'],['classic','Classic'],['full','Full'],['stick','Stick'],['two','Two buttons'],['compact','Compact']]},
 {id:'labels',title:'Labels',value:'standard',options:[['auto','Auto'],['standard','A bottom'],['classic','B bottom']]},
 {id:'triggers',title:'Triggers',value:'inner',options:[['inner','Inner'],['stacked','Stacked'],['off','Off']]},
 {id:'remote-hand',title:'Hand',value:'right',options:[['right','Right'],['left','Left']]},
 {id:'effects',title:'Effects',value:'on',options:[['on','On'],['off','Off']]},
 {id:'pixel-fx',title:'Pixel effects',value:'off',options:[['off','Off'],['pixels','Pixels'],['stars','Stars'],['hearts','Hearts'],['coins','Coins']]},
 {id:'button-sound',title:'Button sounds',value:'click',options:[['off','Off'],['click','Click'],['retro','Retro'],['arcade','Arcade']]},
 {id:'button-haptics',title:'Button haptics',value:'1',options:[['0','Off'],['1','Light'],['2','Strong']]},
 {id:'game-rumble',title:'Game rumble',value:'on',options:[['on','On'],['off','Off']]},
 {id:'game-sounds',title:'Game sounds',value:'on',options:[['on','On'],['off','Off']]},
 {id:'controller-color',title:'Body colour',type:'color',value:'#3c0e0c'},
 {id:'lcd-color',title:'LCD colour',type:'color',value:'#1a0500'},
];
