import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root='docs/ai-wells-15/';
const read=f=>JSON.parse(readFileSync(root+f+'.json','utf8'));
const change=(a,b)=>b?(a-b)/b:(a?null:0);
const f=n=>Number(n).toFixed(1),pair=x=>`${f(x.P)}/${f(x.E)}`;
const rows=[],natural=[];
for(const file of ['matches','matches-defensive','solo-matches','search-aggressive/matches']){
 const report=read(file),enabled=report.results.filter(r=>r.enabled);
 for(const a of enabled){
  const b=report.results.find(r=>!r.enabled&&r.seed===a.seed&&r.difficulty===a.difficulty);assert.ok(b);
  const at60=Object.fromEntries(['P','E'].map(side=>[side,Object.fromEntries(['harvested','hq'].map(metric=>[metric,{baseline:b.samples[0][metric][side],enabled:a.samples[0][metric][side],delta:change(a.samples[0][metric][side],b.samples[0][metric][side])}]))]));
  const durationDelta=change(a.time,b.time),censored=b.outcome==='timeout'||a.outcome==='timeout';
  const gates={easy211:a.difficulty!=='easy'||a.seed!==211||a.time<=600,duration:censored?'censored':Math.abs(durationDelta)<=.5,early:Object.values(at60).every(v=>Object.values(v).every(m=>m.delta!==null&&Math.abs(m.delta)<=.05)),outcome:a.difficulty==='easy'||a.outcome===b.outcome};
  assert.ok(gates.easy211);assert.ok(gates.outcome,'normal/hard unexpected outcome flip');
  const row={file,difficulty:a.difficulty,seed:a.seed,baseline:b,enabled:a,durationDelta,censored,at60,gates};rows.push(row);
  if(file!=='solo-matches')natural.push({file,difficulty:a.difficulty,seed:a.seed,time:a.time,outcome:a.outcome,harvested:a.harvested,hq:a.hq,waves:a.waves,wellPh:a.wellPh,losses:a.events.filter(e=>e.type==='loss'),recaptures:a.events.filter(e=>e.type==='recaptured'),events:a.events});
 }
}
const before=read('before/matches'),after=read('matches');
assert.equal(before.sourceSHA256,after.sourceSHA256);
assert.deepEqual(before.results.filter(r=>!r.enabled),after.results.filter(r=>!r.enabled),'identical disabled-policy replay');
for(const old of before.results.filter(r=>r.enabled&&r.difficulty!=='easy'))assert.deepEqual(after.results.find(r=>r.enabled&&r.difficulty===old.difficulty&&r.seed===old.seed),old,'normal/hard preserved exactly');
assert.deepEqual(read('replay/matches').results[0],after.results.find(r=>r.enabled&&r.difficulty==='easy'&&r.seed===211),'easy211 deterministic replay');
const trace101=read('trace-normal-101/matches').results[0],trace211=read('trace-defensive-211/matches-defensive').results[0];
for(const trace of [trace101,trace211]){
 const file=trace===trace101?'search-aggressive/matches':'matches-defensive';
 const {traces,...battle}=trace;assert.deepEqual(battle,read(file).results.find(r=>r.enabled&&r.difficulty===battle.difficulty&&r.seed===battle.seed),'diagnostics must not change battle');
}
const report={gates:{duration:.5,early:.05,easy211Seconds:600},natural:{matches:natural.length,lossMatches:natural.filter(r=>r.losses.length).length,recaptureMatches:natural.filter(r=>r.recaptures.length).length},rows:rows.map(({baseline,enabled,...r})=>({...r,baseline:{time:baseline.time,outcome:baseline.outcome},enabled:{time:enabled.time,outcome:enabled.outcome}}))};
if(process.argv.includes('--write')){
 writeFileSync(root+'source-manifest.json',JSON.stringify({baseCommit:'9ba5410',sha256:Object.fromEntries([...readdirSync('MVP_Web/js').filter(f=>f.endsWith('.js')).map(f=>'MVP_Web/js/'+f),'probe-ai-wells-15.mjs','test-ai-wells-pace.mjs','audit-campaign-15.mjs','analyze-ai-wells-15.mjs','run-tests.mjs'].map(f=>[f,createHash('sha256').update(readFileSync(f)).digest('hex')]))},null,2)+'\n');
 writeFileSync(root+'comparison.json',JSON.stringify(report,null,2)+'\n');
 writeFileSync(root+'natural-events.json',JSON.stringify({kind:'natural dual AI only; no injected units/resources/orders/ownership',matches:natural},null,2)+'\n');
 const md=['# #15 信息素井平衡验收证据','',
 '生产改动仅一处：easy 单波次 AI 确认井安全后的驻留阈值由18秒改为6秒；实际检查受约5.9秒思考间隔量化，常见释放窗口从23.8秒缩至11.9秒。任务队、2—4人总部守军、健康/视野/强敌与回防门槛、井收益均保留。P控制器仅验证层镜像，未加入游戏。','',
 '## 验收逐项结论','',
 '| 条款 | 结果 |','|---|---|',
 '| easy/211≤600秒 | 331.0秒，修正前464.8秒。 |',
 '| 主3×3启用/禁用同快照 | 18局，种子17/73/211、easy/normal/hard；禁用基线与9ba5410全字段精确重放。 |',
 '| 相对基线局长≤50% | easy/211为+41.9%，主集所有已结束基线满足；守城型easy/73超限+66.8%，待PM复核。主easy/17、73禁用基线600秒截断，不当作实际终局时长。 |',
 '| 60秒采集/总部血量≤5% | 主双AI和守城型均满足；原生normal/17与hard/73的P采集超限见下。全部总部血量满足。 |',
 '| normal/hard无未解释翻转 | 主集、守城、扩展种子及原生均无翻转；主集normal/hard还与修正前全字段一致。 |',
 `| 至少2种子自然失守重夺 | 缺口保留：${natural.length}个启用策略自然双AI局，${report.natural.lossMatches}局有失井，${report.natural.recaptureMatches}局成功重夺。未以受控夹具替代。 |`,
 '| 六章差距表 | 另见《六章战役差距表.md》，含主目标/可选目标/事件/失败解释/结算映射。战役内容未改。 |',
 '| 回归与交付 | npm test、npm run check、专项、880条地图路径、存档及结算去重检查已通过；仅本票文件提交，未部署。 |','',
 '## 完整同快照对照','',
 '时间单位秒；win/lose是P视角。timeout表示600秒观察截止仍未结束，变化列只是截断观察窗差值（非真实局长变化）。终局累计采集随时长变化，不应直接视为采集效率。所有逐事件/60秒采样在JSON中保留。','',
 '| 场景/难度/种子 | 禁用→启用 秒/结果 | 时间差 | 终局采集P/E 禁用→启用 | 总部血量P/E 禁用→启用 | 波次P/E 禁用→启用 |','|---|---|---|---|---|---|'];
 for(const r of rows){const b=r.baseline,a=r.enabled;md.push(`| ${r.file}/${a.difficulty}/${a.seed} | ${f(b.time)}/${b.outcome} → ${f(a.time)}/${a.outcome} | ${f(r.durationDelta*100)}%${r.censored?'（截断）':''} | ${pair(b.harvested)} → ${pair(a.harvested)} | ${pair(b.hq)} → ${pair(a.hq)} | ${pair(b.waves)} → ${pair(a.waves)} |`);}
 md.push('','## 超限逐局归因与待PM裁决','',
 '1. **主双AI easy/17**：禁用策略600秒未结束，启用190.6秒P胜，截断窗口差-68.2%，不能声称真实局长差满足50%。easy只发首波，井任务释放成员补入已存在的进攻，解决首波后闲兵使战斗停滞；两局60秒采集/总部相同，波次均1/1。PM需确认从未结束变为正常取胜的节奏是否接受。easy/73也同属截断基线（启用302.9秒），不能以-49.5%认定真实局长通过。',
 '2. **守城型双AI easy/73**：353.7→590.1秒，+66.8%，仍P胜；修正前554.6秒，本次比修正前慢35.6秒。E在200.95、257.50秒两次contest，分别206.90、263.45秒outmatched撤回；P直到393.80秒才有guard任务，首次改变保井释放时机在411.65秒，晚于禁用基线终局。说明超限主要已在E中期争井分流导致P攻势不能复用原局线路，不是早期经济改动；后期P反复恢复原进攻命令、出兵/交战顺序改变，使战损和终局进一步变化（不能把35.6秒全归因于驻留时长）。双方波次始终1/1；60秒两侧采集和总部相同。需要PM裁决，继续缩时可能扩大任务比例或全局波次范围，本票保留最小修正。',
 '3. **原生 normal/17 P采集**：60秒1624→1769（+8.9%），存活工蚁4→7，损失3→0；E把可用兵力用于争井，早期对无人操作P工蚁压迫变弱。总部均1800，未赠资源，胜负仍E胜。此为#14遗留策略分流效应，本次只改easy成功后驻留，normal全不受生产改动影响。',
 '4. **原生 hard/73 P采集**：60秒1508→1769（+17.3%），存活工蚁2→7，损失5→0；同类争井分流给P更长采集窗口。总部均1800，仍E胜。hard生产策略本票未改；不以“经济代码没变”替代PM的5%偏差复核。','',
 '## 自然失井与重夺追因','',
 '自然验证只运行原生E与镜像P战略控制器，没有插入部队、杀兵、改归属、调整地图、赠资源或手工下令。统计每井独立所有权历史；第一次被另一方占领是“争夺/失井”，只有同一方曾拥有、失去后再次拥有才记成功重夺。路过单位的占领也记录真实归属，但不会伪称为主动任务。','',
 '| 场景/难度/种子 | 初占→失井 | 失井时P总部/井附近P:E战斗兵 | 剩余观察至终局 | 重夺 |','|---|---|---|---|---|');
 for(const r of natural.filter(r=>r.losses.length)){
  const loss=r.losses[0],first=r.events.find(e=>e.type==='capture'),occ=loss.wellOccupancy[0].combat;
  md.push(`| ${r.file}/${r.difficulty}/${r.seed} | ${f(first.time)}→${f(loss.time)} | ${f(loss.hq.P)} / ${occ.P}:${occ.E} | ${f(r.time-loss.time)}秒 | 无 |`);
 }
 md.push('','主normal/211和hard/73失井时P总部仅683.4/418.8（均低于70%），只剩5.7/14.9秒至败局；既有home危险优先门槛阻止远征，井附近P战斗兵为0。守城normal/211同样总部680.3、剩3.9秒。强行发重夺会违反守军与回防约束。','',
 '另外两局可精确追踪（独立trace复跑战局字段与原样本全等）：','',
 '- 掠食normal/101：失井161.55秒，AI在181.70秒可见后发lost；后续每5秒记录可用健康兵、总部32半径内兵数、所需守军、可见总部威胁及完整任务记忆。检查失败条件详见下方trace摘要；这是“知道失井”与“有安全重夺兵力”的区别。',
 '- 守城easy/211：失井155.55秒，158.35秒发lost，仍有76.1秒到终局；同样保留独立trace，判断守军池和总部威胁。没有仅凭未发recapture事件就断言AI不知道失井。','',
 '因此本票仅证明至少两个固定种子能自然发生争夺与失井，尚不能证明“自然成功重夺”。要增加稳定重夺窗口可能涉及更广的攻防/阵容/地图分布设计，须另行规格化；本票不绕开门槛，也不复制受控生命周期夹具。','',
 '## 复现命令','',
 '```sh','node test-ai-wells-pace.mjs','node test-ai-wells.mjs',
 'node probe-ai-wells-15.mjs --tactics-ref=9ba5410 --write --out=docs/ai-wells-15/before',
 'node probe-ai-wells-15.mjs --write','node probe-ai-wells-15.mjs --solo --write','node probe-ai-wells-15.mjs --archetype=defensive --write',
 'node probe-ai-wells-15.mjs --search --difficulties=normal --seeds=2,7,19,37,101,509 --write --out=docs/ai-wells-15/search-aggressive',
 'node probe-ai-wells-15.mjs --single --trace --difficulty=normal --seed=101 --write --out=docs/ai-wells-15/trace-normal-101',
 'node probe-ai-wells-15.mjs --single --trace --archetype=defensive --difficulty=easy --seed=211 --write --out=docs/ai-wells-15/trace-defensive-211',
 'node probe-ai-wells-15.mjs --single --difficulty=easy --seed=211 --write --out=docs/ai-wells-15/replay',
 'node audit-campaign-15.mjs --write','node analyze-ai-wells-15.mjs --write','npm test','npm run check','node test-twin-wings.mjs','node test-battle-save.mjs','node test-settlement-dedup.mjs','```','',
 '## 诊断轨迹摘要','');
 for(const trace of [trace101,trace211]){
  const loss=trace.events.find(e=>e.type==='loss');
  const observations=trace.traces.filter(t=>t.time>=loss.time).map(t=>({time:t.time,...t.sides.P}));
  md.push(`- ${trace===trace101?'掠食normal/101':'守城easy/211'}：失井后${observations.length}次采样；总部危险（血量<1260或有可见38范围敌兵）${observations.filter(t=>t.hq<1260||t.visibleHQThreats>0).length}次；总部健康候选少于所需守军${observations.filter(t=>t.homeEligible<t.requiredReserve).length}次；可用健康总兵小于所需守军+1为${observations.filter(t=>t.eligible<t.requiredReserve+1).length}次。条件可能重叠，不将采样当作每tick穷尽证明。详见trace文件，未改变决策。`);
 }
 writeFileSync(root+'验收报告.md',md.join('\n')+'\n');
}
console.log('PASS paired baseline replay, unchanged normal/hard, easy211 deterministic replay and non-invasive traces');
console.log(JSON.stringify(report.natural));
console.log('PM exceptions',rows.filter(r=>r.gates.duration===false||!r.gates.early||r.censored).map(r=>`${r.file}/${r.difficulty}/${r.seed}`));
