import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture,input,settle } from './review-sync-fixture.mjs';

async function pinnedAttempt(t,{sameEpoch=false}={}){
  const c=await fixture(t,{seedSocket:false});
  const legacy=(seq,held)=>c.relay.frame({type:'device-input',playerId:'p1',seq,input:input(held)});
  legacy(1,1);
  const first=await c.offer('native01','p2p',['peer-drain']);
  assert.equal(first.pc.closed,true,'legacy JSON requires this native peer to remain rejected');
  legacy(2,1);
  assert.equal(c.seat.input.buttons[0],1);
  const at=c.delivered.length;
  c.relay.frame({type:'signal',playerId:'p1',link:'native02',data:{
    description:{type:'offer',sdp:'fixture-offer'},extensions:['peer-drain'],peerDrain:{epoch:sameEpoch?'native-epoch':'another-epoch'},
  }});
  await settle();
  assert.equal(c.pcs.at(-1).closed,true,'the replacement remains socket-only too');
  assert.equal(c.seat.route,'relay');
  return {c,legacy,at};
}
test('rejected native reconnects must not change the owner of a socket-only held button',async t=>{
  const {c,at}=await pinnedAttempt(t);
  assert.equal(c.seat.input.buttons[0],1,'a native attempt rejected by socket-only policy cannot release the held socket input');
  assert.equal(c.delivered.slice(at).includes(0),false,'rejected peer negotiation cannot introduce a neutral transition');
});
test('a repeated socket refresh must recover any hold released by a rejected native attempt',async t=>{
  const {c,legacy}=await pinnedAttempt(t);
  legacy(2,1);
  assert.equal(c.seat.input.buttons[0],1,'the unchanged valid socket refresh must retain the held state');
});
test('same-epoch rejected native attempt preserves the socket-only hold',async t=>{
  const {c,at}=await pinnedAttempt(t,{sameEpoch:true});
  assert.equal(c.seat.input.buttons[0],1);assert.equal(c.delivered.slice(at).includes(0),false);
});
test('a genuinely new socket packet can restore the held state after the rejected attempt',async t=>{
  const {c,legacy}=await pinnedAttempt(t);
  legacy(3,1);assert.equal(c.seat.input.buttons[0],1);
});
