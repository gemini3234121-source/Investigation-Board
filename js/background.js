// ทำงานเบื้องหลังตลอดเวลาที่อยู่ในห้อง: รับ/ส่งกระดานรวมแม้จะไม่ได้เปิดกระดานอยู่
import { connect } from './env.js';
import { createStore } from './store.js';
import { createSync } from './sync.js';

const env = await connect();
if (env.obr) {
  const store = createStore(env.room);
  let unread = 0;
  const boardIsOpen = () => Date.now() - Number(localStorage.getItem('odb1:open') || 0) < 5000;
  const notify = (n) => {
    if (boardIsOpen()) return;
    unread += n;
    env.obr.action.setBadgeBackgroundColor('#b3262e');
    env.obr.action.setBadgeText(String(unread));
  };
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
    onNew: (added) => notify(added.length),
    // ผู้เล่น: เก็บเฉพาะของส่วนรวมกับของตัวเอง
    onPool(items) {
      if (env.isGM) return;
      const have = store.all('pool');
      const mine = items.flatMap((e) => {
        if (!e.to || e.to === env.pid) return [e];
        return have[e.id] ? [{ id: e.id, type: 'prop', t: e.t, del: true }] : []; // GM ย้ายให้คนอื่นแล้ว
      });
      const added = store.put('pool', mine).filter((e) => !e.del && (!have[e.id] || have[e.id].del));
      if (!added.length) return;
      env.obr.notification.show(added.length === 1 ? `GM ส่งหลักฐานให้: ${added[0].title}` : `GM ส่งหลักฐานให้ ${added.length} ชิ้น`);
      notify(added.length);
    },
    // GM: มีผู้เล่นเข้าห้อง ส่งคลังให้ใหม่
    onPoolHello(m) {
      if (!env.isGM || !/^[\w-]{1,80}$/.test(m.pid)) return;
      store.addPlayer(m.pid, String(m.name || 'ผู้เล่น').slice(0, 40));
      sentPool.clear();
      publishPool();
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

  const sentPool = new Map();
  function publishPool() {
    if (!env.isGM) return;
    const changed = Object.values(store.all('pool')).filter((e) => sentPool.get(e.id) !== e.t);
    for (const e of changed) sentPool.set(e.id, e.t);
    sync.sendPool(changed);
  }
  let pendingPool;
  store.onChange((board) => {
    if (board !== 'pool') return;
    clearTimeout(pendingPool);
    pendingPool = setTimeout(publishPool, 300);
  });

  if (env.isGM) {
    sync.peek();
    publishPool();
    // คลิกขวาภาพ/prop บนแผนที่ → ส่งเข้าคลังหลักฐาน
    env.obr.contextMenu.create({
      id: 'odb1/give',
      icons: [{ icon: new URL('../icon.svg', import.meta.url).pathname, label: 'ส่งเป็นหลักฐาน', filter: { roles: ['GM'], every: [{ key: 'type', value: 'IMAGE' }] } }],
      onClick(context, elementId) {
        localStorage.setItem('odb1:give', JSON.stringify(context.items.map((i) => ({ title: i.text?.plainText || i.name || 'หลักฐาน', img: i.image.url }))));
        env.obr.popover.open({ id: 'odb1/give', url: new URL('../give.html', import.meta.url).href, width: 340, height: 420, anchorElementId: elementId });
      },
    });
  } else {
    publish();
    sync.poolHello(env.pid, env.name);
  }
}
