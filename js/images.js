// รูปที่อัปโหลดจากเครื่อง: ย่อ บีบอัด แล้วเก็บใน IndexedDB โดยอ้างด้วยรหัส hash
const MAX_CHARS = 110000; // ประมาณ 80 KB ต่อรูป เพื่อให้ส่งหาเพื่อนได้เร็ว
let dbPromise;
const cache = new Map();

function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('odb1-images', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('img');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction('img', mode);
    const req = fn(t.objectStore('img'));
    t.oncomplete = () => resolve(req.result);
    t.onerror = t.onabort = () => reject(t.error);
  });
}

export async function hashOf(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function getImage(hash) {
  if (cache.has(hash)) return cache.get(hash);
  try {
    const data = await tx('readonly', (s) => s.get(hash));
    if (data) cache.set(hash, data);
    return data || null;
  } catch {
    return null;
  }
}

export async function saveImage(dataUrl) {
  const hash = await hashOf(dataUrl);
  cache.set(hash, dataUrl);
  try {
    await tx('readwrite', (s) => s.put(dataUrl, hash));
    localStorage.setItem('odb1:imgping', `${hash}:${Date.now()}`); // บอกหน้าอื่นว่ามีรูปใหม่
  } catch {
    /* เก็บในหน่วยความจำไปก่อน */
  }
  return hash;
}

export function onImageSaved(cb) {
  window.addEventListener('storage', (ev) => ev.key === 'odb1:imgping' && cb());
}

export async function compress(file) {
  if (!file.type.startsWith('image/')) throw new Error('ไฟล์นี้ไม่ใช่รูปภาพ');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    let side = 900;
    let quality = 0.8;
    for (;;) {
      const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0, c.width, c.height);
      let out = c.toDataURL('image/webp', quality);
      if (!out.startsWith('data:image/webp')) {
        g.globalCompositeOperation = 'destination-over';
        g.fillStyle = '#fff';
        g.fillRect(0, 0, c.width, c.height);
        out = c.toDataURL('image/jpeg', quality);
      }
      if (out.length <= MAX_CHARS || side <= 240) return out;
      side = Math.round(side * 0.82);
      quality = Math.max(0.55, quality - 0.05);
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}
