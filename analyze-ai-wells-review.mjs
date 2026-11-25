// Review comparison against the original delivery, preserving the same random seeds.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const root='docs/ai-wells-14/';
const old=name=>JSON.parse(execFileSync('git',['show',`a194862:${root}${name}.json`],{encoding:'utf8'}));
const current=name=>JSON.parse(readFileSync(`${root}${name}.json`));
const delta=(n,b)=>b?(n-b)/b:0;
const results=[];
for(const name of ['matches','solo-matches']){
 const previous=old(name),next=current(name);
 assert.deepEqual(next.results.filter(r=>!r.enabled).map(r=>({...r,samples:r.samples.map(({units,...sample})=>sample)})),previous.results.filter(r=>!r.enabled),'unchanged baseline must replay exactly');
 const rows=[];
 for(let i=0;i<9;i++){
  const baseline=next.results[i],before=previous.results[i+9],after=next.results[i+9];
  assert.equal(after.difficulty,baseline.difficulty);assert.equal(after.seed,baseline.seed);
  const actions=after.events.filter(e=>e.type==='aiWell'&&['capture','contest','scout','recapture','guard'].includes(e.action));
  const at60=Object.fromEntries(['P','E'].map(side=>[side,{
   harvested:{baseline:baseline.samples[0].harvested[side],before:before.samples[0].harvested[side],after:after.samples[0].harvested[side]},
   harvestedDelta:delta(after.samples[0].harvested[side],baseline.samples[0].harvested[side]),
   hq:{baseline:baseline.samples[0].hq[side],before:before.samples[0].hq[side],after:after.samples[0].hq[side]},
   hqDelta:delta(after.samples[0].hq[side],baseline.samples[0].hq[side]),
   units:{baseline:baseline.samples[0].units?.[side],after:after.samples[0].units?.[side]}
  }]));
  const unchanged=after.time===baseline.time&&after.outcome===baseline.outcome&&JSON.stringify(after.samples)===JSON.stringify(baseline.samples)&&JSON.stringify(after.waves)===JSON.stringify(baseline.waves);
  const cap=after.difficulty==='easy'?.5:.35;
  const gates={noTaskPreservesBattle:actions.length>0||unchanged,
   noNewTimeout:baseline.outcome==='timeout'||after.outcome!=='timeout',
   earlyEconomy:Object.values(at60).every(v=>Math.abs(v.harvestedDelta)<=.05),
   earlyHQ:Object.values(at60).every(v=>Math.abs(v.hqDelta)<=.05),
   durationReference:baseline.outcome==='timeout'||Math.abs(delta(after.time,baseline.time))<=cap,
   normalOutcome:after.difficulty!=='normal'||after.outcome===baseline.outcome};
  rows.push({difficulty:after.difficulty,seed:after.seed,
   baseline:{time:baseline.time,outcome:baseline.outcome,harvested:baseline.harvested,hq:baseline.hq,waves:baseline.waves,defenses:baseline.defenses},
   before:{time:before.time,outcome:before.outcome,harvested:before.harvested,hq:before.hq,waves:before.waves,defenses:before.defenses},
   after:{time:after.time,outcome:after.outcome,harvested:after.harvested,hq:after.hq,waves:after.waves,defenses:after.defenses},
   durationDelta:delta(after.time,baseline.time),at60,actions,gates});
 }
 results.push({mode:name,coverage:next.coverage,rows});
}
const report={comparison:'a194862 original delivery versus current tactics, paired against identical disabled-policy baselines',gatesDefinedOnTicket:'2026-11-25T01:20:07.881Z',results};
if(process.argv.includes('--write'))writeFileSync(root+'review-comparison.json',JSON.stringify(report,null,2)+'\n');
for(const r of results)for(const row of r.rows)console.log(r.mode,row.difficulty,row.seed,'baseline/before/after seconds',...[row.baseline,row.before,row.after].map(x=>`${x.time.toFixed(1)}/${x.outcome}`),'reference failures',Object.entries(row.gates).filter(([,v])=>!v).map(([k])=>k));
// Reference limits are reported for PM judgment; actual invariant failures remain hard failures.
assert.ok(results.every(r=>r.rows.every(row=>row.gates.noTaskPreservesBattle&&row.gates.noNewTimeout)),'no-task changes or newly introduced timeouts');
if(process.argv.includes('--write')){
 const fmt=(v,d=1)=>Number(v).toFixed(d),pair=x=>`${fmt(x.P)}/${fmt(x.E)}`;
 const md=['# #14 平衡复核（a194862 后续修正）','',
 '本轮按 PM 初审继续同一工单，未部署。结论：已消除掠食型 normal 三种子的胜负翻转，掠食型 easy 三种子均在 600 秒前结束；仍有一个局长参考超限及两项玩家早期采集参考超限，不能据此宣称整体平衡通过。自然双 AI 双方失守重夺仍未验。','',
 '## 根因与最小修正','',
 '1. 原代码在未启动井任务时也持续把本地兵改为驻守，并排除出征。原 normal/17 完全没有井任务仍 lose→win、E 波次 5→3，证明存在与争井无关的攻防改动。本轮删除常态驻守：真正选好小队后才预留守军。','2. 任务结束原本把小队送回家、守军维持 hold，丢失原总部攻势。现在保存并恢复守军命令，成功/超时的原攻击移动成员恢复其进攻目标。','3. easy 原配置只组织首波，补产兵常年待命；成功保井的小队在既有首波已发起时补入总部攻势，只派健康任务成员，不抽调守军、不生成全军新波次。新增 resumeAttack 事件留痕。受总部威胁或强敌压制仍撤回。','4. 不改井经济、地图、单位属性、HUD、默认入口或难度常量；没有额外资源。任务比例、2–4 人守军、健康/可见信息门槛保持。','',
 '## 事前门槛与结果','',
 '门槛在 #14 的 2026-11-25T01:20:07.881Z 内部评论固定，保留原值，未按结果放宽：','',
 '| 检查 | 最终结果 |','|---|---|',
 '| 无任务不改变单位命令/总部出征池 | 新增边界测试通过；整局无主动任务的对局与禁用策略基线保持相同局长、胜负、采样和波次。 |',
 '| normal 消除无任务驻守引起的翻转 | 原先 2 局 lose→win；本轮 3/3 仍为 E 胜，与基线一致。 |',
 '| easy 不新增超时 | 原基线 easy/17、73 超时；本轮 191.0、307.1、464.8 秒均 P 胜，超时从 2/3 降为 0/3。 |',
 '| normal/hard 已结束局长变化≤35% | 掠食型双 AI 和原生 solo 均满足。 |',
 '| easy 已结束局长变化≤50% | easy/211 基线 233.2→464.8 秒，+99.3%，不满足；保持超限，交 PM 裁决。 |',
 '| 60 秒采集/总部耐久偏差≤5% | 掠食型双 AI 全部满足，总部耐久在所有原生/双 AI 对照均满足；原生 P 的两项采集超限见下。 |','',
 '## 掠食型双 AI：同种子基线／上一版／修正版','',
 'win/lose 均以 P 视角。总采集为终局累计，局长不同不能直接当作效率；同时间比较见 JSON 的 60 秒采样。P 仅在验证层运行镜像 AI，原生游戏玩家控制不变。','',
 '| 难度/种子 | 基线 秒/胜负 | a194862 秒/胜负 | 修正版 秒/胜负 | 修正相对基线 | 基线→修正波次 P/E |','|---|---|---|---|---|---|'];
 for(const r of results[0].rows)md.push(`| ${r.difficulty}/${r.seed} | ${fmt(r.baseline.time)}/${r.baseline.outcome} | ${fmt(r.before.time)}/${r.before.outcome} | ${fmt(r.after.time)}/${r.after.outcome} | ${fmt(r.durationDelta*100)}% | ${pair(r.baseline.waves)} → ${pair(r.after.waves)} |`);
 md.push('','| 难度/种子 | 终局采集 P/E 基线→修正 | 总部剩余血量 P/E 基线→修正 | 回防 P/E 基线→修正 |','|---|---|---|---|');
 for(const r of results[0].rows)md.push(`| ${r.difficulty}/${r.seed} | ${pair(r.baseline.harvested)} → ${pair(r.after.harvested)} | ${pair(r.baseline.hq)} → ${pair(r.after.hq)} | ${pair(r.baseline.defenses)} → ${pair(r.after.defenses)} |`);
 md.push('','## 原生 E 对无人操作 P','',
 'E 仍 9/9 主动占井并实际产出，9/9 最终获胜；无需镜像 AI 或手工调度。','',
 '| 难度/种子 | 基线→修正 秒 | 修正胜负 | 局长变化 | 终局采集 P/E 基线→修正 | 总部剩余血量 P/E | E 波次/回防 |','|---|---|---|---|---|---|---|');
 for(const r of results[1].rows)md.push(`| ${r.difficulty}/${r.seed} | ${fmt(r.baseline.time)} → ${fmt(r.after.time)} | ${r.after.outcome} | ${fmt(r.durationDelta*100)}% | ${pair(r.baseline.harvested)} → ${pair(r.after.harvested)} | ${pair(r.after.hq)} | ${r.after.waves.E}/${r.after.defenses.E} |`);
 md.push('','## 两项早期采集参考超限','',
 '这两项变化发生在真实单位存活数量上，不是额外资源入账。E 将兵力投入争井，早期对 P 工蚁的压迫减少；60 秒双方总部均为 1800。它会令玩家获得更宽的采集窗口，需要 PM 判断手感是否可接受，不能只以资源代码没改认定平衡通过。','',
 '| 原生场景 | P 采集 基线→修正 | P 经济兵 基线→修正 | P 损失 基线→修正 | E 采集 基线→修正 |','|---|---|---|---|---|');
 for(const r of results[1].rows.filter(r=>!r.gates.earlyEconomy)){
  const p=r.at60.P,e=r.at60.E;md.push(`| ${r.difficulty}/${r.seed} | ${p.harvested.baseline} → ${p.harvested.after}（${fmt(p.harvestedDelta*100)}%） | ${p.units.baseline.workers} → ${p.units.after.workers} | ${p.units.baseline.losses} → ${p.units.after.losses} | ${e.harvested.baseline} → ${e.harvested.after}（${fmt(e.harvestedDelta*100)}%） |`);
 }
 md.push('','## easy/211 局长超限说明','',
 '同种子基线 233.2 秒 P 胜；修正后仍为 P 胜，464.8 秒结束，双方全局波次均仍为 1。60 秒双方采集、总部血量、存活单位及战损与基线完全相同，变化发生在中期井口战斗。E 于 141.30 秒主动争夺，147.25 秒因强敌撤回；P 于 167.95 和 197.60 秒保井的成员先后战损，229.60 秒再次派队，259.35 秒成功小队补入总部攻势，之后有后续小队补入，最终击毁 E 总部。','',
 '这说明争井会改变旧 easy 单波次的中期战斗路线；在不改单位/经济或全局波次配置的条件下，可以恢复结束能力，但未收敛至事前 50% 时长参考线。本轮保留该例外交 PM 评估，不通过提高仿真时间上限掩盖超时，也不宣称参考线通过。','',
 '## 另一有效战术窗口：守城型','',
 '保留原掠食型全矩阵，另外增加守城型同 3 难度×3 种子及禁用策略基线，避免只选择易触发样本。两份文件分别独立记录。守城型 P 在 normal/73 有主动中立占领，easy/73 有主动守井，与掠食型保井样本共同覆盖不同策略；没有将被动路过占领计入主动任务。','',
 '| 难度/种子 | 基线→修正 秒/结果 | 修正采集 P/E | 修正总部血量 P/E | 修正波次/回防 P/E |','|---|---|---|---|---|');
 const defensive=current('matches-defensive');
 for(let i=0;i<9;i++){const b=defensive.results[i],a=defensive.results[i+9];md.push(`| ${a.difficulty}/${a.seed} | ${fmt(b.time)}/${b.outcome} → ${fmt(a.time)}/${a.outcome} | ${pair(a.harvested)} | ${pair(a.hq)} | ${pair(a.waves)} / ${pair(a.defenses)} |`);}
 md.push('','## 验证与边界','',
 '- 27 项专项全部通过，含红→绿复现的无任务改令、驻守释放、进攻目标恢复、easy 有首波才补入、总部危险时禁止补入；双方真实 tick 生命周期各重复结果全等。','- npm test、npm run check、880 条候选地图路径/手动占井/旧图回退、存档检查及 diff 检查通过。未新增 UI 改动或部署。','- 自然双 AI 18 个新策略局没有出现完整自然重夺成功事件；自然双方失守重夺仍为未验边界，lifecycle.json 只证明受控夹具，不替代自然局。','- 结果只覆盖本次固定种子/品种/候选图；上述参考例外仍需 PM 复核。本轮不自行关闭工单。','',
 '```sh','node test-ai-wells.mjs --write','node probe-ai-wells.mjs --write','node probe-ai-wells.mjs --solo --write','node probe-ai-wells.mjs --archetype=defensive --write','node analyze-ai-wells-review.mjs --write','npm test','npm run check','node test-twin-wings.mjs','node test-battle-save.mjs','```','',
 '快速复跑：`node probe-ai-wells.mjs --single --difficulty=easy --seed=211`。对照脚本断言 a194862 原交付的禁用策略基线在全部旧指标上逐项复现，并硬性检查“无任务不得改变战局”和“不新增超时”；5%/35%/50% 参考超限输出且留在结果中，由 PM 评估。所有原始事件时间、60 秒采样与代码 SHA256 保留在 JSON。');
 writeFileSync(root+'验收说明.md',md.join('\n')+'\n');
}
