import assert from 'node:assert/strict';
import {createBattleId,ensureBattleIdentity} from './MVP_Web/js/battle-identity.js';
const original=Object.getOwnPropertyDescriptor(globalThis,'crypto');
try {
 for(const source of [undefined,{}, {getRandomValues:bytes=>{bytes.fill(37);return bytes;}}]) {
  Object.defineProperty(globalThis,'crypto',{configurable:true,value:source});
  const s={};ensureBattleIdentity(s);assert.ok(s.battleId);assert.equal(s.settlementId,s.battleId+':end');
  const first={...s};ensureBattleIdentity(s);assert.deepEqual(s,first);
  const legacy={battleId:'keep-existing'};ensureBattleIdentity(legacy);assert.equal(legacy.settlementId,'keep-existing:end');
 }
 Object.defineProperty(globalThis,'crypto',{configurable:true,value:undefined});
 assert.equal(new Set(Array.from({length:1000},()=>createBattleId())).size,1000);
 console.log('PASS crypto API compatibility, partial identity preservation, stable IDs and fallback uniqueness');
} finally {
 if(original)Object.defineProperty(globalThis,'crypto',original);else delete globalThis.crypto;
}
