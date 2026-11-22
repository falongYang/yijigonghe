import assert from 'node:assert/strict';
const disk = new Map();
globalThis.localStorage = { getItem: k => disk.get(k) ?? null, setItem: (k,v) => disk.set(k,v) };
const {Profile, summary} = await import('./MVP_Web/js/profile.js');
Profile.setName('完整性测试');
Profile.record({win:true,seconds:60});
const before = Profile.exportText();
for (const payload of [
  {app:'yijigonghe',v:2,profile:{name:'未来版本',games:99}},
  {app:'yijigonghe',v:'1',profile:{name:'错误版本'}},
  {app:'yijigonghe',v:1,profile:null,name:'错误包装'},
  {app:'yijigonghe',v:1,profile:[],games:99},
]) {
  assert.equal(Profile.importText(JSON.stringify(payload)).ok,false);
  assert.equal(Profile.exportText(),before,'拒绝导入不能覆盖已有档案');
}
for (const [games,wins,losses] of [[0,99,99],[3,99,99],[5,2,99],[-1,-2,-3]]) {
  const r=Profile.importText(JSON.stringify({name:'统计测试',games,wins,losses}));
  assert.equal(r.ok,true);
  const p=r.profile;
  assert.ok(p.wins+p.losses<=p.games);
  assert.ok(summary(p).winRate<=100);
  assert.ok(p.wins>=0 && p.losses>=0);
}
assert.equal(Profile.importText(before).ok,true);
assert.equal(Profile.exportText(),before,'合法备份完整往返');
assert.equal(Profile.importText(JSON.stringify({name:'旧档案',games:2,wins:1})).ok,true);
const legacy = JSON.stringify({name: '旧档案', games: 2, wins: 1, createdAt: 1600000000000});
const persisted = Profile.importText(legacy).profile;
assert.equal(Profile.isSessionOnly(), false);
const {Profile: afterRefresh} = await import('./MVP_Web/js/profile.js?refresh');
assert.deepEqual(afterRefresh.get(), persisted);

globalThis.localStorage.setItem = () => { throw new Error('Storage write blocked'); };
assert.equal(Profile.setName('会话代号').ok, true);
assert.equal(Profile.isSessionOnly(), true);
const exported = JSON.parse(Profile.exportText());
assert.equal(exported.profile.name, '会话代号');
assert.equal(afterRefresh.get().name, persisted.name);
assert.equal('storageBroken' in exported.profile, false);

globalThis.localStorage.getItem = () => { throw new Error('Storage read blocked'); };
const {Profile: blocked} = await import('./MVP_Web/js/profile.js?blocked');
assert.ok(blocked.get().name);
assert.equal(blocked.isSessionOnly(), true);
assert.deepEqual(blocked.importText(legacy).profile, persisted);
assert.equal(JSON.parse(blocked.exportText()).profile.games, 2);
console.log('Profile integrity and storage fallback checks passed');
