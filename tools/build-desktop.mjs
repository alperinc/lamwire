// Builds desktop/app: the static app with every CDN library and web font stored locally,
// so the desktop (Tauri) build works fully offline. Downloads are cached in desktop/.vendor-cache.
// Usage: node tools/build-desktop.mjs
import { mkdirSync, rmSync, readFileSync, writeFileSync, existsSync, cpSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'desktop', 'app');
const cache = join(root, 'desktop', '.vendor-cache');
mkdirSync(cache, { recursive: true });
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const STATIC = ['index.html', 'obs.css', 'obs.js', 'graph.js', 'graph3d.js', 'i18n.js', 'sync.js',
    'database.json', 'database.tr.json', 'tag.json', 'tag.tr.json', 'LICENSE'];
for (const f of STATIC) cpSync(join(root, f), join(out, f));
cpSync(join(root, 'asset'), join(out, 'asset'), { recursive: true });

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
async function get(url) {
    const key = join(cache, createHash('sha1').update(url).digest('hex'));
    if (existsSync(key)) return readFileSync(key);
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (!res.ok) throw new Error(`${res.status} ${url}`);
    const buf = Buffer.from(await res.arrayBuffer());
    writeFileSync(key, buf);
    return buf;
}
async function save(url, rel) {
    const buf = await get(url);
    const dest = join(out, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, buf);
    return buf;
}

// 1) cdnjs files keep their path under vendor/cdnjs/
const CDNJS = 'https://cdnjs.cloudflare.com/ajax/libs/';
const cdnjsFiles = [
    'codemirror/5.65.16/codemirror.min.css', 'codemirror/5.65.16/addon/hint/show-hint.min.css',
    'codemirror/5.65.16/codemirror.min.js', 'codemirror/5.65.16/mode/markdown/markdown.min.js',
    'codemirror/5.65.16/addon/edit/continuelist.min.js', 'codemirror/5.65.16/addon/hint/show-hint.min.js',
    'font-awesome/6.5.2/css/all.min.css', 'd3/7.9.0/d3.min.js', 'qrcode-generator/1.4.4/qrcode.min.js',
];
for (const f of cdnjsFiles) await save(CDNJS + f, 'vendor/cdnjs/' + f);

// Font Awesome webfonts referenced by its CSS
const faCss = readFileSync(join(out, 'vendor/cdnjs/font-awesome/6.5.2/css/all.min.css'), 'utf8');
const faFonts = [...new Set([...faCss.matchAll(/url\(\.\.\/webfonts\/([^)?#]+)/g)].map(m => m[1]))];
for (const f of faFonts) await save(CDNJS + 'font-awesome/6.5.2/webfonts/' + f, 'vendor/cdnjs/font-awesome/6.5.2/webfonts/' + f);

// 2) 3D graph library
await save('https://cdn.jsdelivr.net/npm/3d-force-graph@1.80.3/dist/3d-force-graph.min.js', 'vendor/3d-force-graph.min.js');

// 3) Google Fonts: CSS plus every woff2 it points at
let css = readFileSync(join(out, 'obs.css'), 'utf8');
const imp = css.match(/@import url\('(https:\/\/fonts\.googleapis\.com\/[^']+)'\);/);
if (!imp) throw new Error('Google Fonts @import not found in obs.css');
let fontCss = (await get(imp[1])).toString('utf8');
const fontUrls = [...new Set([...fontCss.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map(m => m[1]))];
for (const u of fontUrls) {
    const name = createHash('sha1').update(u).digest('hex').slice(0, 16) + '.woff2';
    await save(u, 'vendor/fonts/' + name);
    fontCss = fontCss.split(u).join(name);
}
writeFileSync(join(out, 'vendor/fonts/fonts.css'), fontCss);
css = css.replace(imp[0], "@import url('vendor/fonts/fonts.css');");
writeFileSync(join(out, 'obs.css'), css);

// 4) Point the app at the local copies
const rewrite = (file, pairs) => {
    let s = readFileSync(join(out, file), 'utf8');
    for (const [a, b] of pairs) {
        if (!s.includes(a)) throw new Error(`${file}: "${a}" not found`);
        s = s.split(a).join(b);
    }
    writeFileSync(join(out, file), s);
};
rewrite('index.html', [[CDNJS, 'vendor/cdnjs/']]);
rewrite('graph3d.js', [['https://cdn.jsdelivr.net/npm/3d-force-graph@1.80.3/dist/3d-force-graph.min.js', 'vendor/3d-force-graph.min.js']]);
rewrite('sync.js', [[CDNJS + 'qrcode-generator/1.4.4/qrcode.min.js', 'vendor/cdnjs/qrcode-generator/1.4.4/qrcode.min.js']]);
// Optional: preset the sync server for this build, e.g. LAMWIRE_SERVER=https://notes.example.com
if (process.env.LAMWIRE_SERVER) {
    if (!/^https:\/\/[^\s'"]+$/.test(process.env.LAMWIRE_SERVER)) throw new Error('LAMWIRE_SERVER must be an https:// URL');
    rewrite('sync.js', [["DEFAULT_SERVER: ''", `DEFAULT_SERVER: '${process.env.LAMWIRE_SERVER.replace(/\/+$/, '')}'`]]);
}

// 5) Nothing may still load from the network
const left = [];
for (const f of ['index.html', 'obs.css', 'obs.js', 'graph.js', 'graph3d.js', 'sync.js']) {
    const s = readFileSync(join(out, f), 'utf8');
    for (const m of s.matchAll(/https:\/\/(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com)[^\s'"`)]*/g)) left.push(f + ': ' + m[0]);
}
if (left.length) throw new Error('Still loading from CDN:\n' + left.join('\n'));

let total = 0, count = 0;
const walk = d => readdirSync(d).forEach(n => { const p = join(d, n); const st = statSync(p); if (st.isDirectory()) walk(p); else { total += st.size; count++; } });
walk(out);
console.log(`desktop/app: ${count} files, ${(total / 1048576).toFixed(1)} MB (fonts: ${fontUrls.length}, FA webfonts: ${faFonts.length})`);
