// Never posts system input. This process records the helper protocol used by transport tests.
import fs from 'node:fs';
import readline from 'node:readline';
const record=(direction,frame)=>fs.appendFileSync(process.argv[2],JSON.stringify({at:Date.now(),direction,frame})+'\n');
const reply=frame=>{record('stub-to-desktop',frame);process.stdout.write(JSON.stringify(frame)+'\n')};
reply({type:'capabilities',systemAvailable:true,systemEnabled:false,textInput:true,os:'macOS',gamepadAvailable:false});
for await(const line of readline.createInterface({input:process.stdin})) {
  const frame=JSON.parse(line);record('desktop-to-stub',frame);
  if(frame.type==='system-permission')reply({type:'system-permission',enabled:frame.enabled});
  if(frame.typingId)reply({type:'typing-ack',typingId:frame.typingId});
  if(frame.type==='probe')reply({type:'capabilities',systemAvailable:true,systemEnabled:true,textInput:true,os:'macOS'});
}
