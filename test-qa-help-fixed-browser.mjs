import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
const browser=await chromium.launch({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const rows=[];
try {for(const [width,height] of [[1440,900],[390,844],[844,390]]) for(const touch of [false,true]) {
const c=await browser.newContext({viewport:{width,height},hasTouch:touch,isMobile:false}); const p=await c.newPage(); const errors=[];p.on('pageerror',e=>errors.push(e.message));
await p.addInitScript(()=>localStorage.setItem('ant_epoch_tut_v1','1'));await p.goto('http://127.0.0.1:8000/');
for(const entry of ['menu','battle']) {
if(entry==='battle') {await p.locator('.sp-card.on').click();await p.locator('#btn-start').click();await p.waitForFunction(()=>window.__ANT_EPOCH__?.game.running);const brief=p.locator('#map-brief button');if(await brief.isVisible())await brief.click();}
await p.locator(entry==='menu'?'#btn-help':'#btn-help-hud').click();
console.log('RUN',width,height,touch,entry);await p.locator('.help-inner').evaluate(el=>el.scrollTop=0);
let gestures=0;const session=touch?await c.newCDPSession(p):null;
while(!(await p.locator('#btn-help-close').evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight-12;}))&&gestures<50) {
if(touch) {await session.send('Input.synthesizeScrollGesture',{x:Math.round(width/2),y:Math.round(height*.75),yDistance:-Math.round(height*.6),gestureSourceType:'touch',speed:2000});}
else {await p.mouse.move(width/2,height/2);await p.mouse.wheel(0,height*.8);}
await p.waitForTimeout(100);gestures++;
}
assert.ok(gestures<50,'close reachable by scrolling');
assert.equal(await p.locator('.help-inner').evaluate(el=>getComputedStyle(el).overflowY),'auto');const state=await p.locator('.help-inner').evaluate(el=>({scrollTop:el.scrollTop,clientHeight:el.clientHeight,scrollHeight:el.scrollHeight}));assert.ok(state.scrollTop>0);
const box=await p.locator('#btn-help-close').boundingBox(); assert.ok(box.x>=0&&box.x+box.width<=width&&box.y>=0&&box.y+box.height<=height);
await p.screenshot({path:`/tmp/qa-independent-help10-${width}-${touch?'touch':'mouse'}-${entry}.png`});
if(touch)await p.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);else await p.mouse.click(box.x+box.width/2,box.y+box.height/2);
await p.waitForFunction(()=>document.querySelector('#help').classList.contains('hidden'));
rows.push({width,height,touch,entry,gestures,...state,closeClicked:true});console.log(JSON.stringify(rows.at(-1)));
}assert.deepEqual(errors,[]);await c.close();
}} finally {await browser.close();writeFileSync('/tmp/qa-independent-help-10.json',JSON.stringify(rows,null,2));}
