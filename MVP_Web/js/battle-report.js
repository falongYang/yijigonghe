// Presentation helpers accept simulation snapshots and never mutate them.
export const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function timeLabel(seconds) {
  const n = Number.isFinite(Number(seconds)) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${String(Math.floor(n / 60)).padStart(2,'0')}:${String(n % 60).padStart(2,'0')}`;
}
export function timelineHTML(events, highlights = false) {
  if (!Array.isArray(events) || !events.length) return '<p class="chronicle-empty">尚无关键事件。侦察、建设与交战后将在这里留下记录。</p>';
  return events.map(e => {
    const color = Number.isFinite(e.color) ? '#' + (e.color >>> 0 & 0xffffff).toString(16).padStart(6,'0') : '#9fe0c8';
    const side = e.side === 'P' ? '我方' : e.side === 'E' ? '敌方' : '战场';
    return `<li class="chronicle-event${highlights ? ' highlight' : ''}" style="--event-color:${color}"><time>${timeLabel(e.at)}</time><div><b>${escapeHTML(e.label)}</b><small>${side}</small><p>${escapeHTML(e.text)}</p></div></li>`;
  }).join('');
}
/**
 * 结算页「战局时间线总览」：把整局事件按时间比例摊到一条横轴上。
 * 只读快照；所有文本走 escapeHTML，数值做有限性清洗，缺数据时给空态而不是空白。
 */
export function timelineOverviewHTML(events, duration) {
  const list = Array.isArray(events) ? events.filter(e => e && Number.isFinite(Number(e.at))) : [];
  if (!list.length) return '<div class="end-timeline empty">战局时间线 · 尚无关键事件</div>';
  const total = Math.max(1, Number(duration) || 0, ...list.map(e => Number(e.at)));
  const X0 = 28, X1 = 616, Y = 52;
  const step = total > 300 ? 120 : total > 150 ? 60 : 30;
  let ticks = '';
  for (let t = 0; t <= total + 0.001; t += step) {
    const x = X0 + (X1 - X0) * t / total;
    ticks += `<line x1="${x.toFixed(1)}" y1="${Y - 4}" x2="${x.toFixed(1)}" y2="${Y + 4}" class="et-tick"/>`
      + `<text x="${x.toFixed(1)}" y="${Y + 22}" text-anchor="middle" class="et-time">${timeLabel(t)}</text>`;
  }
  const dots = list.map((e, i) => {
    const t = Math.max(0, Math.min(total, Number(e.at)));
    const x = X0 + (X1 - X0) * t / total;
    const y = Y - ((i % 3) - 1) * 7;   // 相邻事件错开三层，避免同一时刻的点完全重叠
    const color = Number.isFinite(e.color)
      ? '#' + ((e.color >>> 0) & 0xffffff).toString(16).padStart(6, '0')
      : (e.side === 'P' ? '#7ef0a0' : e.side === 'E' ? '#ff8a6a' : '#9fe0c8');
    const side = e.side === 'P' ? '我方' : e.side === 'E' ? '敌方' : '战场';
    return `<circle cx="${x.toFixed(1)}" cy="${y}" r="4.5" fill="${color}" class="et-dot">`
      + `<title>${escapeHTML(`${timeLabel(t)} · ${side} · ${String(e.label || '')}`)}</title></circle>`;
  }).join('');
  return '<div class="end-timeline"><div class="et-h">战局时间线 · 关键节点'
    + `<small>${list.length} 个事件 · 总时长 ${timeLabel(total)}</small></div>`
    + `<div class="et-scroll"><svg viewBox="0 0 640 84" role="img" aria-label="战局时间线总览：${list.length} 个关键事件">`
    + `<line x1="${X0}" y1="${Y}" x2="${X1}" y2="${Y}" class="et-track"/>${ticks}${dots}</svg></div></div>`;
}
export function victoryReason(payload, objective) {
  if (payload.type !== 'win') return '我方蚁后巢被攻破。重整蚁群，再次出征。';
  return payload.reason || (objective && objective.type !== 'destroy' ? objective.label : '') || '敌方蚁后巢已被摧毁。';
}
