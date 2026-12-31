const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

// An avatar is an emoji or one of the family figures from the logo.
// Each figure can only have this name. Also listed in server.js, which enforces it.
// Changes a picture only when it is a different one, so that it does not flicker.
const setLogo = (img, src) => { if (img.getAttribute('src') !== src) img.src = src; };
const FAMILY = { far: 'Carsten', mor: 'Vichittra', datter: 'Elin', sonn: 'Andreas', ludmila: 'Ludmila', per: 'Per', jan: 'Jan', elisa: 'Elisa', arnar: 'Arnar', lars: 'Lars', line: 'Line', marit: 'Marit', vivian: 'Vivian', sunniva: 'Sunniva', anh: 'Anh' };
const face = a => FAMILY[a] ? `<img class="figur" src="/figur/${a}.svg" alt="${FAMILY[a]}">` : a;

// Knitted border: an eight-petal "selburose" drawn stitch by stitch.
(function knit() {
  const W = 24, H = 23, mid = 11;
  const wool = (x, y) => {
    if (y === 0 || y === H - 1) return x % 2 === 0;
    if (y === 1 || y === H - 2) return false;
    const dx = Math.abs(x - mid), dy = Math.abs(y - mid);
    const a = Math.max(dx, dy), b = Math.min(dx, dy);
    if (a <= 8 && b >= Math.max(1, a - 4) && b <= Math.min(a - 1, 4)) return true;
    const side = Math.min(Math.abs(x - 23), x + 1);
    return side + dy === 2 || side + dy === 0 || (side === 0 && dy > 4 && dy % 2 === 0);
  };
  let d = '';
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (wool(x, y)) d += `M${x * 10} ${y * 10}l5 5l5 -5v8l-5 5l-5 -5z`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W * 10} ${H * 10 + 4}" width="${W * 10}" height="${H * 10 + 4}"><path d="${d}" fill="#fffaf0"/></svg>`;
  document.documentElement.style.setProperty('--knit', `url("data:image/svg+xml,${encodeURIComponent(svg)}")`);
})();

async function post(path, data) {
  let res;
  try {
    res = await fetch(path, { method: 'POST', body: JSON.stringify(data) });
  } catch {
    throw new Error('Mistet kontakten med quizen. Sjekk wifi og prøv igjen.');
  }
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

// Live updates that survive phones going to sleep and Wi-Fi dropouts.
function connect(getToken, onState, onOnline) {
  let source, lastSeen = 0;
  const open = () => {
    source?.close();
    lastSeen = Date.now();
    source = new EventSource('/events?token=' + (getToken() || ''));
    const seen = () => { lastSeen = Date.now(); onOnline(true); };
    source.onmessage = e => { seen(); onState(JSON.parse(e.data)); };
    source.addEventListener('ping', seen);
    source.onerror = () => onOnline(false);
  };
  open();
  setInterval(() => {
    if (Date.now() - lastSeen > 20000 || (source.readyState === 2 && Date.now() - lastSeen > 3000)) open();
  }, 2000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) open(); });
  return open;
}
