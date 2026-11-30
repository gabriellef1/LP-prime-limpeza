// Gera as fotos da home a partir de src/config/fotos-home.js: mesma correção de cor em todas (tom claro, levemente
// frio, contraste baixo, como um ensaio só), recorte na proporção do config e AVIF + WebP em cada largura, mais um JPG
// de fallback (largura do meio). Saída: assets/home/<chave>-<largura>.<ext>.
// O sharp fica FORA do repo (o site não tem build): npm install --prefix <pasta> sharp@0.34
// Uso: SHARP_DIR=<pasta>/node_modules/sharp FOTOS_DIR=<originais> node scripts/home/gera-fotos.mjs [chave...]
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { FOTOS_HOME } from '../../src/config/fotos-home.js';

const { SHARP_DIR, FOTOS_DIR } = process.env;
if (!SHARP_DIR || !FOTOS_DIR) { console.error('Defina SHARP_DIR e FOTOS_DIR (ver cabeçalho).'); process.exit(2); }
const sharp = createRequire(import.meta.url)(SHARP_DIR);
const SAIDA = 'assets/home';
mkdirSync(SAIDA, { recursive: true });
const so = process.argv.slice(2);

/** A "cor do ensaio": um pouco menos de saturação, sombras levemente levantadas, leve puxada pro azul. */
const tratar = (img, f) => img
  .modulate({ saturation: 0.88, brightness: 1.03 * (f.brilho || 1) })
  .linear([0.97, 0.98, 1.0], [6, 5, 5]);

let total = 0;
for (const f of FOTOS_HOME) {
  if (so.length && !so.includes(f.chave)) continue;
  for (const n of readdirSync(SAIDA)) if (n.startsWith(`${f.chave}-`) && !n.endsWith('.svg')) rmSync(join(SAIDA, n));
  const [pw, ph] = f.proporcao;
  const jpg = f.larguras[Math.floor(f.larguras.length / 2)];
  const meta = await sharp(join(FOTOS_DIR, f.original)).metadata();
  const recorte = f.extrair && { left: Math.round(f.extrair[0] * meta.width), top: Math.round(f.extrair[1] * meta.height), width: Math.round(f.extrair[2] * meta.width), height: Math.round(f.extrair[3] * meta.height) };
  for (const w of f.larguras) {
    const h = Math.round((w * ph) / pw);
    const orig = sharp(join(FOTOS_DIR, f.original)).rotate();
    const base = tratar((recorte ? orig.extract(recorte) : orig).resize(w, h, { fit: 'cover', position: f.foco }), f);
    await base.clone().avif({ quality: 50, effort: 5 }).toFile(`${SAIDA}/${f.chave}-${w}.avif`);
    await base.clone().webp({ quality: 74, effort: 5 }).toFile(`${SAIDA}/${f.chave}-${w}.webp`);
    if (w === jpg) await base.clone().jpeg({ quality: 78, mozjpeg: true }).toFile(`${SAIDA}/${f.chave}-${w}.jpg`);
  }
  const kb = readdirSync(SAIDA).filter((n) => n.startsWith(`${f.chave}-`)).map((n) => [n, Math.round(statSync(join(SAIDA, n)).size / 1024)]);
  total += kb.reduce((s, [, k]) => s + k, 0);
  console.log(f.chave, kb.map(([n, k]) => `${n.replace(`${f.chave}-`, '')}:${k}k`).join(' '));
}
console.log(`total ${total} KB`);
