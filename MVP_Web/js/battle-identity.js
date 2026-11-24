/* Local battle identity: getRandomValues also works on ordinary HTTP origins. */
let sequence = 0;
export function createBattleId() {
  const source = globalThis.crypto;
  if (typeof source?.randomUUID === 'function') return source.randomUUID();
  if (typeof source?.getRandomValues === 'function') {
    const bytes = source.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }
  // Legacy browsers without Web Crypto: identity only, never an authentication token.
  return `${Date.now().toString(36)}-${(++sequence).toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}
export function ensureBattleIdentity(sim) {
  sim.battleId ||= createBattleId();
  sim.settlementId ||= sim.battleId + ':end';
}
