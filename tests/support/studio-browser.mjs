import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {setup,root,pause} from './desktop-review-fixture.mjs';
const require=createRequire(import.meta.url),puppeteer=(()=>{try{return require('puppeteer-core');}catch{return require('/opt/homebrew/lib/node_modules/puppeteer-core');}})();
// Phone state can redraw a control between querying it and dispatching a click.
// Locators wait for a visible, stable control and reacquire detached elements.
export const clickWhenReady=async(page,selector)=>{await openLine(page,selector);await page.locator(selector).click();};
export const focusWhenReady=(page,selector)=>page.waitForFunction(selector=>{
 const e=document.querySelector(selector);if(!e?.checkVisibility()||e.disabled)return false;
 e.focus({preventScroll:true});return document.activeElement===e;
},{},selector);
// STUDIO_CPU_THROTTLE=4 (or 6) runs each studio page as slowly as on a hosted runner, to reproduce
// its races on a fast computer.
export async function runnerSpeed(page){const rate=Number(process.env.STUDIO_CPU_THROTTLE||0);if(rate>1)await page.emulateCPUThrottling(rate);}
// A phone's page scrolls under its picture, which stays in view: a person scrolls a control to the
// middle of the window before clicking it, so nothing is clicked through the picture.
// Clicks an element once it has stopped moving and nothing covers it. Some panels open behind the
// sticky picture and then slide up under it; a click before that lands on the picture.
export async function clickWhenSettled(page,selector){
  await page.waitForFunction(sel=>new Promise(done=>{const e=document.querySelector(sel);if(!e)return done(false);const a=e.getBoundingClientRect();
    requestAnimationFrame(()=>requestAnimationFrame(()=>{const b=e.getBoundingClientRect(),hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);
      done(b.width>0&&Math.abs(a.top-b.top)<.5&&Math.abs(a.left-b.left)<.5&&!!hit&&e.contains(hit));}));}),{},selector);
  await page.click(selector);
}
// A choice is one line of the page and its pictures open under it: a person opens the line first.
export async function openLine(page,selector){
 await page.waitForSelector(selector);
 const closed=await page.$eval(selector,e=>{const line=e.closest('.pick');if(!line||line.open||e.closest('summary'))return false;line.scrollIntoView({block:'nearest'});line.querySelector('summary').click();return true;});
 if(closed)await page.waitForFunction(q=>{const line=document.querySelector(q)?.closest('.pick');return line?.open&&line.querySelector('.pick-pop').checkVisibility();},{},selector);
}
// Brings a control into view below the sticky picture (the page's scroll padding keeps it clear of the
// picture), then clicks it once it is still and uncovered.
export async function reachSettled(page,selector){await openLine(page,selector);await page.$eval(selector,e=>e.scrollIntoView({block:'center'}));await clickWhenSettled(page,selector);}
export async function reach(page,selector){await openLine(page,selector);await page.$eval(selector,e=>e.scrollIntoView({block:'center'}));await page.locator(selector).click();}
// The same, but the page stays where it is when the target is already in the window and nothing
// covers it, as a person clicks what they see: the pictures then show what that person sees.
export async function clickInView(page,selector){
 await openLine(page,selector);
 const clear=await page.$eval(selector,e=>{const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;if(x<0||y<0||x>innerWidth||y>innerHeight)return false;const hit=document.elementFromPoint(x,y);return hit===e||e.contains(hit);});
 if(!clear)await page.$eval(selector,e=>e.scrollIntoView({block:'center'}));
 await page.locator(selector).click();
}
// On a busy computer Chrome's network process can outlive its browser. It keeps the browser's output
// open, and a finished test would wait for it until its time runs out.
export async function closeBrowser(browser){const child=browser.process();await browser.close();for(const stream of child?.stdio??[])stream?.destroy();}
export async function studioBrowser(t){
 for(;;){const m=execFileSync('/usr/bin/memory_pressure',[],{encoding:'utf8'}).trim().split('\n').at(-1);if(Number(m.match(/(\d+)%/)?.[1])>=25)break;await pause(1000);}
 const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,pipe:true,userDataDir:await fs.mkdtemp(path.join(root,'tmp','studio-regression-')),args:['--enable-automation','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--disable-gpu','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});browser.__studioCleanups=[];t.after(async()=>{const errors=[];for(const cleanup of browser.__studioCleanups.reverse())try{await cleanup();}catch(e){errors.push(e);}await closeBrowser(browser);if(errors.length)throw errors[0];});return browser;
}
export async function studioPage(t,browser,width=900,height=640,options={}){
 const c=await setup({after:fn=>browser.__studioCleanups.push(fn)},{ask:false,assets:true,...options}),page=await browser.newPage(),errors=[];browser.__studioCleanups.push(async()=>{if(!page.isClosed())await page.close();if(errors.length)throw Error(errors.join('\n'));});page.on('pageerror',e=>errors.push(e.stack||e.message));await runnerSpeed(page);await page.setViewport({width,height});await page.setRequestInterception(true);page.on('request',r=>{const u=new URL(r.url());return u.origin===c.base||['blob:','data:'].includes(u.protocol)?r.continue():r.abort();});await page.goto(c.address.ownerURL.replace('localhost','127.0.0.1'),{waitUntil:'networkidle0'});return {...c,page};
}
