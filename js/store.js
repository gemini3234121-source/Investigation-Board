// เก็บกระดานใน localStorage ของแต่ละคน แยกตามห้อง
// ทุกหน้าของ extension (พื้นหลัง / กระดาน / popover) ใช้ข้อมูลชุดเดียวกัน
import { sanitize, merge, same } from './model.js';

export function createStore(room) {
  const key = (board) => `odb1:${room}:${board}`;
  const listeners = new Set();
  const memory = {};
  let broken = false;

  function read(board) {
    if (!broken) {
      try {
        return JSON.parse(localStorage.getItem(key(board))) || {};
      } catch {
        broken = true;
      }
    }
    return memory[board] || {};
  }

  function write(board, data) {
    memory[board] = data;
    if (broken) return;
    try {
      localStorage.setItem(key(board), JSON.stringify(data));
    } catch {
      broken = true;
      api.onError?.('บันทึกลงเบราว์เซอร์ไม่ได้ ข้อมูลจะหายเมื่อปิดหน้านี้ กรุณาสำรองข้อมูลไว้');
    }
  }

  const emit = (board) => listeners.forEach((cb) => cb(board));

  const api = {
    onError: null,
    // รายชื่อผู้เล่นที่ GM เคยได้รับกระดาน { id: ชื่อ }
    players: () => read('players'),
    addPlayer(id, name) {
      const all = read('players');
      if (all[id] === name) return;
      write('players', { ...all, [id]: name });
      emit('players');
    },
    all: read,
    get: (board, id) => read(board)[id],
    items: (board) => Object.values(read(board)).filter((e) => !e.del && e.type !== 'link'),
    links: (board) => {
      const data = read(board);
      const ok = (id) => data[id] && !data[id].del && data[id].type !== 'link';
      return Object.values(data).filter((e) => e.type === 'link' && !e.del && ok(e.a) && ok(e.b));
    },
    // อ่านใหม่ → รวม → เขียน ในจังหวะเดียว คืนเฉพาะรายการที่เปลี่ยนจริง
    put(board, entities) {
      const data = read(board);
      const changed = [];
      for (const raw of entities) {
        const e = sanitize(raw);
        if (!e) continue;
        const next = merge(data[e.id], e);
        if (same(data[e.id], next)) continue;
        data[e.id] = next;
        changed.push(next);
      }
      if (changed.length) {
        write(board, data);
        emit(board);
      }
      return changed;
    },
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };

  window.addEventListener('storage', (ev) => {
    if (ev.key?.startsWith(key(''))) emit(ev.key.slice(key('').length));
  });

  return api;
}
