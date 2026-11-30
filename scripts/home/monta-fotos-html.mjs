// Preenche cada <picture data-foto="<chave>" data-sizes="..."> do index.html a partir de src/config/fotos-home.js
// (AVIF e WebP por largura, JPG de fallback, width/height, alt, lazy ou prioridade). Rodar depois de gera-fotos.mjs.
// Uso: node scripts/home/monta-fotos-html.mjs [--confere]   (--confere: só diz se o HTML está em dia; sai 1 se não)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { FOTOS_HOME, medidas } from '../../src/config/fotos-home.js';

const ARQ = 'index.html';
const PASTA = 'assets/home';
const porChave = new Map(FOTOS_HOME.map((f) => [f.chave, f]));
const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

export function pictureHTML(abre, chave, sizes, prioridade) {
  const f = porChave.get(chave);
  if (!f) throw new Error(`foto sem cadastro em fotos-home.js: ${chave}`);
  const set = (ext) => f.larguras.map((w) => `${PASTA}/${chave}-${w}.${ext} ${w}w`).join(', ');
  const jpg = f.larguras[Math.floor(f.larguras.length / 2)];
  const { w, h } = medidas(f);
  const carga = prioridade ? 'fetchpriority="high"' : 'loading="lazy" decoding="async"';
  return `${abre}
      <source type="image/avif" srcset="${set('avif')}" sizes="${sizes}">
      <source type="image/webp" srcset="${set('webp')}" sizes="${sizes}">
      <img src="${PASTA}/${chave}-${jpg}.jpg" width="${w}" height="${h}" alt="${esc(f.alt)}" ${carga}>
    </picture>`;
}

export function montar(html) {
  const usadas = [];
  const novo = html.replace(/(<picture\b[^>]*\bdata-foto="([a-z0-9-]+)"[^>]*>)[\s\S]*?<\/picture>/g, (_, abre, chave) => {
    const sizes = (abre.match(/data-sizes="([^"]+)"/) || [])[1];
    if (!sizes) throw new Error(`<picture data-foto="${chave}"> sem data-sizes`);
    usadas.push(chave);
    return pictureHTML(abre, chave, sizes, /\bdata-prioridade\b/.test(abre));
  });
  return { novo, usadas };
}

if (process.argv[1] && process.argv[1].endsWith('monta-fotos-html.mjs')) {
  const html = readFileSync(ARQ, 'utf8');
  const { novo, usadas } = montar(html);
  const faltando = [];
  for (const c of usadas) {
    const f = porChave.get(c);
    for (const w of f.larguras) for (const ext of ['avif', 'webp']) if (!existsSync(`${PASTA}/${c}-${w}.${ext}`)) faltando.push(`${c}-${w}.${ext}`);
    const jpg = `${c}-${f.larguras[Math.floor(f.larguras.length / 2)]}.jpg`;
    if (!existsSync(`${PASTA}/${jpg}`)) faltando.push(jpg);
  }
  const semUso = FOTOS_HOME.map((f) => f.chave).filter((c) => !usadas.includes(c));
  if (faltando.length) { console.error('arquivos faltando (rode gera-fotos.mjs):', faltando.join(' ')); process.exit(1); }
  if (semUso.length) console.warn('no config e fora da página:', semUso.join(' '));
  if (process.argv.includes('--confere')) {
    console.log(novo === html ? `fotos da home em dia (${usadas.length})` : 'index.html desatualizado: rode node scripts/home/monta-fotos-html.mjs');
    process.exit(novo === html ? 0 : 1);
  }
  writeFileSync(ARQ, novo);
  console.log(`${usadas.length} fotos montadas no ${ARQ}`);
}
