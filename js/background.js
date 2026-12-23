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
}
