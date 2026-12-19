import {labelAudit} from './support/label-audit.mjs';
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {studioBrowser, studioPage} from './support/studio-browser.mjs';
import {root, pause, until} from './support/desktop-review-fixture.mjs';

const out=process.env.FIRST_MINUTE_QA_DIR || path.join(root,'first-minute');
test('first minute: live transitions, dismissal, offline racing, Escape and responsive pictures', {timeout:180000}, async t=>{
  const browser=await studioBrowser(t),shots=[],audits=[];
  await fs.mkdir(out,{recursive:true});
  for(const [width,height] of [[1024,700],[1280,900],[1680,1050]]){
    const c=await studioPage(t,browser,width,height),page=c.page;
    c.app.helperMessage({type:'capabilities',os:'macOS',gamepadEntitled:true,gamepadAvailable:true,gamepadBackend:'CoreHID'});
    async function shot(state){
      await page.evaluate(()=>document.fonts.ready);await pause(100);
      const file=width+'x'+height+'-'+state+'.png';await page.screenshot({path:path.join(out,file)});shots.push(file);
      const issues=await page.evaluate(()=>{
        const issues=[];
        if(document.documentElement.scrollWidth>innerWidth)issues.push('horizontal overflow');
        // What must be in the window: the welcome, the picture (it stays in view), the offer, the race.
        // The rest of a phone's page scrolls, so it only has to fit the window's width.
        const inside=['.pairing-panel','.welcome-headline','.welcome-steps','.empty-controller','.hero','.play-offer','.play-head','.play-screen','.play-foot','.control-hit kbd'];
        for(const selector of [...inside,'.mode-bar','.stage-head','.profile-side']){
          for(const e of document.querySelectorAll(selector)){
            if(!e.checkVisibility())continue;
            const b=e.getBoundingClientRect(),across=b.left<-.5||b.right>innerWidth+.5;
            if(across||inside.includes(selector)&&(b.top<-.5||b.bottom>innerHeight+.5))issues.push(selector+' outside window');
          }
        }
        const art=document.querySelector('.controller-art');
        if(art?.checkVisibility()){
          const box=art.getBoundingClientRect(),caps=[...art.querySelectorAll('kbd')];
          for(const cap of caps){const r=cap.getBoundingClientRect();
            if(r.left<box.left-1||r.right>box.right+1||r.top<box.top-1||r.bottom>box.bottom+1)issues.push(cap.textContent+' outside controller art');
            for(const hit of art.querySelectorAll('.control-hit')){const h=hit.getBoundingClientRect(),x=h.x+h.width/2,y=h.y+h.height/2;
              // A stick's direction key has nothing drawn under it: its tag is the control itself.
              if(hit.classList.contains('key-hit')&&hit.contains(cap))continue;
              if(r.left<x+3&&r.right>x-3&&r.top<y+3&&r.bottom>y-3)issues.push(cap.textContent+' covers '+hit.dataset.control);
            }
          }
        }
        return issues;
      });issues.push(...await page.evaluate(labelAudit));audits.push({file,issues});
    }
    await page.waitForSelector('.empty-controller canvas');await shot('first-open');
    assert.equal(await page.$eval('.welcome-headline',e=>e.textContent),'Your phone is the controller.');
    const p=await c.phone({name:'Alex’s phone',remember:'first-minute-'+width});
    await page.waitForFunction(()=>document.querySelector('.lcdbar')?.textContent==='PRESS ANY BUTTON ON YOUR PHONE');
    await shot('press-any-button');
    p.input([0]);
    await page.waitForFunction(()=>document.querySelector('.lcdbar')?.textContent==='IT WORKS. PLAYER 1 IS READY.');
    assert(await page.$eval('.hero',e=>e.classList.contains('first-press')));await shot('it-works');
    p.input([]);
    await page.waitForFunction(()=>!document.querySelector('.lcdbar')?.textContent.startsWith('IT WORKS.'));
    await shot('play-now-offer');
    assert(await page.$('.play-open'));
    await page.click('.play-open');await page.waitForSelector('#play-now:not([hidden]) canvas');
    const phones=[p];
    // Validated phone traffic drives the bridge and its simulation, not a page fixture.
    const drive=setInterval(()=>{
        const game=c.app.getPlayNow();if(!game)return;
        for(const q of phones){
          const car=game.cars.find(p=>p.id===q.id);if(!car||q.ws.readyState!==1)continue;
          const track=game.track,theta=Math.atan2((car.y-track.cy)/track.ry,(car.x-track.cx)/track.rx)+.18;
          const desired=Math.atan2(track.cy+track.ry*Math.sin(theta)-car.y,track.cx+track.rx*Math.cos(theta)-car.x);
          const error=Math.atan2(Math.sin(desired-car.angle),Math.cos(desired-car.angle));
          q.input(Math.abs(error)<.16?[0]:[],[Math.max(-1,Math.min(1,error*2.3)),0,0,0]);
        }
    },50);
    try{
      await pause(5200);await shot('game-one-player');
      for(const name of ['Mia’s phone','Leo’s phone','Sam’s phone'])phones.push(await c.phone({name}));
      await pause(3500);await shot('game-four-players');
      assert.equal(await page.$eval('#seat-count',e=>e.textContent),'4 / 8');
      assert(await page.$eval('.rail',e=>e.checkVisibility()));
      assert(await page.$eval('.play-screen canvas',e=>e.width>500));
      await page.keyboard.press('Escape');await page.waitForSelector('#play-now[hidden]');
    }finally{clearInterval(drive);}
    assert.equal(p.seat().firstMinuteDismissed,true);assert.equal(await page.$('.play-open'),null);
    await page.click('.play-again');await page.waitForSelector('#play-now:not([hidden])');
    await page.click('.play-back');await page.waitForSelector('#play-now[hidden]');
    // Every untried selected seat gets its own invitation; switching never repeats a win.
    const untried=await c.phone({name:'Jo’s phone'});
    await page.waitForSelector('[data-phone="'+untried.id+'"]');
    await page.click('[data-phone="'+untried.id+'"]');
    await page.waitForFunction(()=>document.querySelector('.lcdbar')?.textContent==='PRESS ANY BUTTON ON YOUR PHONE');
    await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
    untried.input([],[.6,0,0,0]);
    await page.waitForFunction(()=>document.querySelector('.lcdbar')?.textContent==='IT WORKS. PLAYER 5 IS READY.');
    assert.equal(await page.$eval('.hero',e=>getComputedStyle(e).animationName),'none');
    await page.click('.setup-own');await page.waitForFunction(()=>!document.querySelector('.play-open'));
    await page.click('[data-phone="'+p.id+'"]');
    assert(!await page.$('.play-open'));
    // Keys are a profile of the one Controller kind: Arrows and Space.
    await c.api({action:'studio-select',playerId:p.id,mode:'gamepad',id:'arrows'});
    await page.waitForFunction(()=>document.querySelector('#stage-phone')?.dataset.mode==='gamepad'&&document.querySelector('.cartridge.in .cartridge-load')?.dataset.profile==='arrows');
    p.seat().pingMs=7;
    // A state refresh and its later latency-only refresh must both keep the separator.
    await c.api({action:'ask-new-phones',enabled:false});await pause(40);
    p.seat().pingMs=13;await c.api({action:'ask-new-phones',enabled:false});
    // A real ping can replace the 13 ms before it shows: any latency keeps the separator.
    await page.waitForFunction(()=>/On this Wi-Fi · (<1|\d+) ms/.test(document.querySelector('#stage-connection')?.textContent||''));
    await shot('key-labels');
    await page.click('.play-again');await page.waitForSelector('#play-now:not([hidden])');
    await page.close();
    await until(async()=>(await (await fetch(c.base+'/api/status',{headers:{Authorization:'Bearer '+c.app.ownerToken}})).json()).playNow===null);
    await c.app.close();
  }
  const gallery=await browser.newPage();
  await gallery.setViewport({width:1440,height:2100});
  const cells=await Promise.all(shots.map(async file=>'<figure><figcaption>'+file+'</figcaption><img src="data:image/png;base64,'+(await fs.readFile(path.join(out,file))).toString('base64')+'"></figure>'));
  await gallery.setContent('<!doctype html><style>body{margin:0;padding:20px;background:#0a0912;color:#eee;font:12px system-ui}main{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}figure{margin:0}figcaption{margin-bottom:8px}img{width:100%;height:260px;object-fit:contain;object-position:top}</style><main>'+cells.join('')+'</main>');
  await gallery.screenshot({path:path.join(out,'contact-sheet.png'),fullPage:true});await gallery.close();
  await fs.writeFile(path.join(out,'results.json'),JSON.stringify({shots,audits},null,2));
  assert.deepEqual(audits.filter(a=>a.issues.length),[]);
});
