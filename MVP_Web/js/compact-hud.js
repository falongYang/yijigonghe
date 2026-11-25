/* Responsive shell around existing controls; commands retain their original callbacks. */
export class CompactHUD {
  constructor(ui) {
    this.ui=ui;this.hud=document.getElementById('hud');this.media=matchMedia('(max-height: 500px), (max-width: 700px)');
    const box=document.createElement('div');box.id='compact-hud';
    box.innerHTML='<div id="compact-summary"><span id="compact-selection">点选单位或框选编队</span><span id="compact-event"></span><span id="compact-view"></span></div><div id="compact-actions"><button id="compact-command-0"></button><button id="compact-command-1"></button><button id="compact-command-2"></button><button id="compact-detail" aria-controls="sel" aria-expanded="false">详情</button><button id="compact-build" aria-controls="build-panel" aria-expanded="false">建造</button><button id="compact-map" aria-controls="minimap-wrap" aria-expanded="false">地图</button><button id="compact-more" aria-controls="topright" aria-expanded="false">更多</button></div>';
    this.hud.append(box);
    const pause=document.createElement('button');pause.id='compact-pause';pause.textContent='暂停';pause.onclick=()=>ui.hooks.onPause();this.hud.append(pause);
    const goal=document.createElement('div');goal.id='compact-goal';this.hud.append(goal);
    this.panels={detail:'sel',build:'build-panel',map:'minimap-wrap',more:'topright'};
    const events=document.createElement('div');events.id='compact-event-detail';document.getElementById('topright').append(events);
    for(const [key,id]of Object.entries(this.panels)) {
      document.getElementById('compact-'+key).onclick=()=>this.toggle(key);
      const panel=document.getElementById(id),close=document.createElement('button');close.className='compact-close';close.textContent='关闭';close.setAttribute('aria-label','关闭面板');close.onclick=()=>this.close();panel.prepend(close);
    }
    for(let i=0;i<3;i++)document.getElementById('compact-command-'+i).onclick=()=>{if(!this.locked())this.commands?.[i]?.click();};
    document.getElementById('build-buttons').addEventListener('click',e=>{if(this.media.matches&&e.target.closest('.bbtn:not(.disabled)'))this.close();});
    document.getElementById('topright').addEventListener('click',e=>{if(this.media.matches&&e.target.closest('button:not(.compact-close)'))this.close();});
    this.hud.addEventListener('keydown',e=>{if(e.key==='Escape'&&this.hud.dataset.compactPanel){e.preventDefault();e.stopPropagation();this.close();}});
    this.media.addEventListener('change',()=>this.close(false));
    this.installDialogFocus();
  }
  locked(){const g=this.ui.game;return !g.running||g.paused||g.tutOpen||!!this.ui.sim.ended;}
  toggle(key){if(this.hud.dataset.compactPanel===key){this.close();return;}this.close(false);this.hud.dataset.compactPanel=key;this.opener=document.getElementById('compact-'+key);this.opener.setAttribute('aria-expanded','true');document.getElementById(this.panels[key]).querySelector('button')?.focus();this.ui.world?.setEdge(0,0,false);if(this.ui.world?.keys)for(const k in this.ui.world.keys)this.ui.world.keys[k]=false;}
  close(restore=true){const opener=this.opener;delete this.hud.dataset.compactPanel;for(const key of Object.keys(this.panels))document.getElementById('compact-'+key).setAttribute('aria-expanded','false');if(restore&&!['help','pause','era-panel','end'].some(id=>!document.getElementById(id)?.classList.contains('hidden')))opener?.focus();this.opener=null;}
  refresh(){
    if(!this.media.matches)return;
    const ui=this.ui,g=ui.game,own=[...ui.sim.selected].map(id=>ui.sim.getUnit(id)).filter(u=>u?.side==='P');
    const context=[...document.querySelectorAll('#ctx-actions button')];
    const byText=prefix=>context.find(b=>b.textContent.startsWith(prefix));
    this.commands=own.length?[byText('停止'),byText('驻守'),byText('就近续采')||byText('巡逻')]:context.filter(b=>b.textContent.startsWith('生产')).slice(0,3);
    const pending=g.pendingBuild||g.pendingAbility||g.pendingPatrol;
    if(pending)this.commands[2]=document.getElementById('placement-cancel');
    const labels=own.length?['停止','驻守',byText('就近续采')?'续采':'巡逻']:['生产','生产','生产'];
    for(let i=0;i<3;i++){
      const source=this.commands[i],button=document.getElementById('compact-command-'+i);
      const label=pending&&i===2?'取消':own.length?labels[i]:source?.textContent.split(' (')[0]||'—';
      if(button.textContent!==label)button.textContent=label;
      button.disabled=this.locked()||!source||source.disabled||source.classList.contains('disabled');
    }
    const title=document.getElementById('sel-title').textContent;
    const selection=title==='未选择'?'点选单位或框选编队':title;
    const set=(id,text)=>{const n=document.getElementById(id);if(n.textContent!==text)n.textContent=text;};
    set('compact-selection',selection);set('compact-view','视角 '+document.getElementById('camera-view-label').textContent);
    const event=document.querySelector('#log .log-item')?.textContent||'';
    set('compact-event',event);const weather=ui.sim.weather;
    set('compact-event-detail',(event||'暂无战场事件')+(weather?` · 气象：${weather.name}，视野×${weather.visionMul??1}，命中×${weather.hitMul??1}`:''));
    const goal=document.getElementById('mission-prog').textContent||'目标：摧毁敌方蚁后巢';
    set('compact-goal',goal);document.getElementById('compact-goal').title=goal;
    if(ui.sim.campaignRuntime) {const lines=[...document.querySelectorAll('#mission-prog > div')].map(n=>n.textContent).join(' · ');set('compact-event-detail',lines+' · '+document.getElementById('compact-event-detail').textContent);}
    set('compact-pause',g.paused?'继续':'暂停');
  }
  installDialogFocus(){
    for(const id of ['help','pause','era-panel','end']) {
      const dialog=document.getElementById(id);if(!dialog)continue;
      dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');
      let open=false,previous=null;
      new MutationObserver(()=>{const visible=!dialog.classList.contains('hidden');if(visible===open)return;open=visible;if(open){previous=this.opener||document.activeElement;this.ui.world?.setEdge(0,0,false);if(this.ui.world?.keys)for(const key in this.ui.world.keys)this.ui.world.keys[key]=false;dialog.querySelector('button:not([disabled])')?.focus();}else if(previous?.isConnected)previous.focus();}).observe(dialog,{attributes:true,attributeFilter:['class']});
      dialog.addEventListener('keydown',e=>{
        if(e.key==='Tab') {const buttons=[...dialog.querySelectorAll('button:not([disabled]),input,select,a[href]')].filter(el=>el.getClientRects().length);const first=buttons[0],last=buttons.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}
        if(e.key!=='Escape'&&!(id==='pause'&&e.key.toLowerCase()==='p'))e.stopPropagation();
      });
    }
  }
}
