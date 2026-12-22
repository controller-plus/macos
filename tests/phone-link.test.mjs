import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { describeLink } from '../runtime/web/phone-link.mjs';
import { setup } from './support/desktop-review-fixture.mjs';
import { studioBrowser, studioPage } from './support/studio-browser.mjs';

test("direct WebRTC on the LAN needs no relay help, while a distant server has platform-specific steps", () => {
  for (const route of ["lan","p2p","local"]) {
    const info = describeLink({route,pingMs:14},"macOS");
    assert.equal(info.direct,true);
    assert.deepEqual(info.steps,[]);
  }
  for (const [os,guide] of [["Windows","Windows Firewall"],["macOS","Local Network"],["Linux","local network"]]) {
    for (const route of ["turn","relay"]) {
      const info = describeLink({route,pingMs:137,network:"cellular"},os);
      assert.equal(info.direct,false);
      assert.equal(info.slow,true);
      assert.match(info.steps[0],/mobile data/);
      assert.ok(info.steps[1].includes(guide));
    }
  }
  assert.equal(describeLink({route:"relay",pingMs:null}).ping,"Measuring…");
});

test("retry never admits a waiting player", async t => {
  let tries = 0;
  const c = await setup(t,{ask:true,remoteMethods:{retryDirect(){tries++; return true;}}});
  c.remote().join("EXAMPLE:p1","Phone");
  assert.equal((await c.api({action:"retry-direct",playerId:"p1"})).status,409);
  assert.equal(tries,0);
});

test("the panel follows a live phone, keeps controls still and retries on its existing connection", async t => {
  const browser = await studioBrowser(t), retried = [];
  const c = await studioPage(t,browser,1280,820,{remoteMethods:{
    canRetryDirect:()=>true, retryDirect:id=>{retried.push(id);return true;}
  }});
  const {page}=c, remote=c.remote(), id="EXAMPLE:p1";
  c.app.helperMessage({type:"capabilities",os:"macOS",gamepadEntitled:true,gamepadAvailable:true,systemAvailable:true,systemEnabled:true});
  remote.join(id,"Mira’s phone",{app:{platform:"android",version:"1.24.0"}});
  remote.connection(id,{network:"wifi",pingMs:137,route:"relay",state:"connected"});
  const button="#phone-link-key";
  await page.waitForFunction(()=>document.querySelector("#phone-link-key")?.textContent.includes("137 ms"));
  const before = await page.$eval(".hero",e=>e.getBoundingClientRect().top);
  await page.click(button);
  await page.waitForSelector("#phone-route-popover:not([hidden])");
  assert.equal(before,await page.$eval(".hero",e=>e.getBoundingClientRect().top));
  assert.match(await page.$eval("#phone-route-popover",e=>e.innerText),/Local Network/);
  const shot=async name=>{if(process.env.PHONE_LINK_SHOTS) await page.screenshot({path:process.env.PHONE_LINK_SHOTS+"/"+name+".png"});};
  assert.ok(await page.$eval("#phone-route-popover",e=>getComputedStyle(e).backgroundImage.includes("gradient") && parseFloat(getComputedStyle(e).padding)>=16));
  await shot("desktop-relay");
  if (process.env.PHONE_PANEL_IMAGE)
    await page.screenshot({path:process.env.PHONE_PANEL_IMAGE, clip:await (await page.$("#phone-route-popover")).boundingBox(),captureBeyondViewport:false});
  await page.click(".pl-retry");
  await page.waitForSelector(".pl-note:not(:empty)");
  assert.deepEqual(retried,[id]);
  const seat = [...c.app.seats.values()][0], socket = seat.ws;
  remote.route(id,"lan",null);
  remote.connection(id,{network:"wifi",pingMs:14,route:"local",state:"connected"});
  await page.waitForFunction(()=>document.querySelector(".pl-ping")?.textContent==="14 ms");
  assert.equal(seat.ws,socket);
  assert.ok(await page.$eval(".pl-retry",e=>e.hidden));
  assert.equal((await c.api({action:"retry-direct",playerId:seat.id})).status,409);
  await shot("desktop-direct");
  await page.keyboard.press("Escape");
  assert.ok(await page.$eval("#phone-route-popover",e=>e.hidden));
  await page.setViewport({width:900,height:640});
  remote.route(id,"relay",null);
  remote.connection(id,{network:"cellular",pingMs:194,route:"relay",state:"connected"});
  await page.waitForFunction(()=>document.querySelector("#phone-link-key")?.textContent.includes("194 ms"));
  await page.click(button);
  await page.waitForSelector("#phone-route-popover:not([hidden])");
  assert.ok(await page.$eval("#phone-route-popover",e=>e.getBoundingClientRect().bottom<=innerHeight && e.getBoundingClientRect().right<=innerWidth));
  await shot("desktop-compact");
  await page.click(".pl-details");
  await page.waitForSelector("#details-dialog[open]");
  assert.ok(await page.$eval("#phone-route-popover",e=>e.hidden));
});
