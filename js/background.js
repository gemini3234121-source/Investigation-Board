// ทำงานเบื้องหลังตลอดเวลาที่อยู่ในห้อง: รับ/ส่งกระดานรวมแม้จะไม่ได้เปิดกระดานอยู่
import { connect } from './env.js';
import { createStore } from './store.js';
import { createSync } from './sync.js';

const env = await connect();
if (env.obr) {
  const store = createStore(env.room);
  let unread = 0;
  const boardIsOpen = () => Date.now() - Number(localStorage.getItem('odb1:open') || 0) < 5000;
  const sync = createSync({
    broadcast: env.broadcast,
    store,
    answer: true,
    // ผู้เล่น: GM ขอดูกระดาน → ส่งทั้งกระดาน
    onPeek() {
      sent.clear();
      publish();
    },
    // GM: เก็บกระดานที่ผู้เล่นส่งมา
    onMine(m) {
      if (!env.isGM || !/^[\w-]{1,80}$/.test(m.pid)) return;
      store.addPlayer(m.pid, String(m.name || 'ผู้เล่น').slice(0, 40));
      store.put(`p-${m.pid}`, m.items);
    },
    onNew(added) {
      if (boardIsOpen()) return;
      unread += added.length;
      env.obr.action.setBadgeBackgroundColor('#b3262e');
      env.obr.action.setBadgeText(String(unread));
    },
  });
  window.addEventListener('storage', (ev) => {
    if (ev.key !== 'odb1:open' || !unread) return;
    unread = 0;
    env.obr.action.setBadgeText(undefined);
  });
  sync.hello();

  // ส่งกระดานส่วนตัวให้ GM (เฉพาะตอนมี GM อยู่ในห้อง และเฉพาะแผ่นที่เปลี่ยน)
  const sent = new Map();
  async function publish() {
    if (env.isGM) return;
    const party = await env.obr.party.getPlayers();
    if (!party.some((p) => p.role === 'GM')) return;
    const name = await env.obr.player.getName();
    const changed = Object.values(store.all('mine')).filter((e) => sent.get(e.id) !== `${e.t}:${e.pt}`);
    for (const e of changed) sent.set(e.id, `${e.t}:${e.pt}`);
    sync.sendItems(changed, { op: 'mine', pid: env.playerId.replace(/[^\w-]/g, '_').slice(0, 80), name });
  }
  let pending;
  store.onChange((board) => {
    if (board !== 'mine') return;
    clearTimeout(pending);
    pending = setTimeout(publish, 800);
  });
  if (env.isGM) sync.peek();
  else publish();
}
