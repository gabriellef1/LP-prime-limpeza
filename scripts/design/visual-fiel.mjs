// Rodada visual fiel (03/12/2026): compara cada tela com a imagem da cliente, no método do Gustavo (docs/painel-referencia.md).
// Para cada tela: renderiza no mock (seed da demonstração) com o viewport na escala da imagem (menu nosso / menu da imagem),
// recorta a área de conteúdo (sem o menu lateral e sem o cabeçalho padronizados), reduz para o tamanho da imagem e gera
// ela.png, nossa.png, overlay.png (50%) e diff.png (pixelmatch), com a % de pixels diferentes.
// Uso: VF_DEPS=<pasta com node_modules de pixelmatch, pngjs e sharp> node scripts/design/visual-fiel.mjs <modulo> [tela ...]
//      VF_SAIDA=<pasta> troca a saída (padrão: Prime_Limpeza/prints-turno/visual-fiel/<modulo>); VF_SUFIXO=-antes marca a rodada.
// Os pacotes de imagem ficam fora do repo (não entram no package.json): ver docs/VISUAL-FIEL.md.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { abrirNavegador, subirServidor } from '../pw.mjs';
import { TELAS } from './visual-fiel-telas.mjs';

const req = createRequire(join(process.env.VF_DEPS || `${process.env.HOME}/.claude/build/build-20261203-visual-fiel/node_modules`, 'x.js'));
const pixelmatch = req('pixelmatch');
const { PNG } = req('pngjs');
const sharp = req('sharp');

const [modulo, ...so] = process.argv.slice(2);
const ONEDRIVE = '/mnt/c/Users/gabri/OneDrive/Área de Trabalho/Prime_Limpeza';
const SAIDA = process.env.VF_SAIDA || `${ONEDRIVE}/prints-turno/visual-fiel/${modulo}`;
const SUF = process.env.VF_SUFIXO || '';
mkdirSync(SAIDA, { recursive: true });
const lista = (TELAS[modulo] || []).filter((t) => !so.length || so.includes(t.nome));
if (!lista.length) throw new Error(`módulo sem telas: ${modulo}`);

const { base, fechar } = await subirServidor();
const b = await abrirNavegador();
const resultado = [];
for (const t of lista) {
  const ref = sharp(t.ref); const meta = await ref.metadata();
  const [ax, ay, aw, ah] = t.area || [0, 0, meta.width, meta.height];
  const ctx = await b.newContext({ viewport: { width: t.vw || 1536, height: 1000 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await ctx.route('https://viacep.com.br/**', (r) => r.fulfill({ json: { logradouro: 'Rua Fictícia', bairro: 'Savassi', localidade: 'Belo Horizonte', uf: 'MG' } }));
  await ctx.route('**/src/config/prime.js', (r) => r.fulfill({ path: 'src/config/prime.teste.js', contentType: 'text/javascript' }));
  const p = await ctx.newPage(); const erros = []; p.on('pageerror', (e) => erros.push(e.message));
  await t.preparar(p, base);
  // escala: largura do nosso menu lateral (padronizado) sobre a do menu da imagem; tela pública usa a largura do conteúdo
  const caixa = await p.evaluate((sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, w: r.width } : null; }, t.ancora);
  const ehPainel = !!(t.menuImg || t.painel);
  const menu = ehPainel ? await p.evaluate(() => document.querySelector('.p-menu-col')?.getBoundingClientRect().width || 0) : 0;
  const s = t.escala || (t.menuImg ? menu / t.menuImg : caixa.w / (t.larguraImg || aw));
  const vw = Math.round(ehPainel ? menu + aw * s + (t.folgaDir || 0) * s : (t.vw || 1440));
  const vh = ehPainel ? Math.round(((t.topoImg ?? ay) * s) + ah * s) : 1600;
  await p.setViewportSize({ width: vw, height: Math.max(vh, 400) });
  await p.waitForTimeout(400); await p.evaluate(() => document.fonts.ready);
  if (t.depois) await t.depois(p);
  const a2 = await p.evaluate(([sel, rolar]) => { const e = document.querySelector(sel); if (!e) return null; if (rolar) e.scrollIntoView({ block: 'start' }); else window.scrollTo(0, 0); const r = e.getBoundingClientRect(); return { x: r.left, y: r.top }; }, [t.ancora, ehPainel]);
  if (!a2) { resultado.push({ tela: t.nome, erro: `âncora ausente ${t.ancora}` }); await ctx.close(); continue; }
  await p.waitForTimeout(200);
  const a3 = await p.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.left, y: r.top }; }, t.ancora);
  // a âncora corresponde ao ponto (ancoraImg) da imagem; o recorte começa em (ax, ay) da imagem
  const [ix, iy] = t.ancoraImg || [ax, ay];
  const clip = { x: Math.max(0, a3.x - (ix - ax) * s), y: Math.max(0, a3.y - (iy - ay) * s), width: aw * s, height: ah * s };
  const pagH = await p.evaluate(() => document.documentElement.scrollHeight);
  if (clip.y + clip.height > vh) await p.setViewportSize({ width: vw, height: Math.ceil(clip.y + clip.height) + 2 });
  const shot = await p.screenshot({ clip, fullPage: false });
  const full = await p.screenshot();
  const W = aw, H = ah;
  const ela = await sharp(t.ref).extract({ left: ax, top: ay, width: aw, height: ah }).ensureAlpha().raw().toBuffer();
  const nossa = await sharp(shot).resize(W, H, { fit: 'fill' }).ensureAlpha().raw().toBuffer();
  // máscara: trechos do cabeçalho padronizado que caem dentro da área (sino, avatar) ficam fora da conta
  for (const [mx, my, mw, mh] of t.mascara || []) for (let y = my - ay; y < my - ay + mh; y++) for (let x = mx - ax; x < mx - ax + mw; x++) {
    if (x < 0 || y < 0 || x >= W || y >= H) continue; const i = (y * W + x) * 4; nossa[i] = ela[i]; nossa[i + 1] = ela[i + 1]; nossa[i + 2] = ela[i + 2];
  }
  const dif = Buffer.alloc(W * H * 4);
  const n = pixelmatch(ela, nossa, dif, W, H, { threshold: 0.2, includeAA: false, alpha: 0.2 });
  const pct = (100 * n) / (W * H);
  // medida de bloco e cor: as duas reduzidas a 1/4 (o texto vira mancha), diferença média de cor em % (0 = igual)
  const q = async (buf) => sharp(buf, { raw: { width: W, height: H, channels: 4 } }).resize(Math.round(W / 4), Math.round(H / 4)).removeAlpha().raw().toBuffer();
  const [qa, qb] = [await q(ela), await q(nossa)]; let soma = 0; for (let i = 0; i < qa.length; i++) soma += Math.abs(qa[i] - qb[i]);
  const bloco = (100 * soma) / qa.length / 255;
  const png = (buf) => sharp(buf, { raw: { width: W, height: H, channels: 4 } }).png();
  const overlay = Buffer.alloc(W * H * 4); for (let i = 0; i < overlay.length; i++) overlay[i] = (i % 4 === 3) ? 255 : Math.round((ela[i] + nossa[i]) / 2);
  const nome = `${t.nome}${SUF}`;
  await sharp(t.ref).png().toFile(join(SAIDA, `${t.nome}-ela.png`));
  await png(nossa).toFile(join(SAIDA, `${nome}-nossa.png`));
  await sharp(full).resize(Math.round(vw / s)).png().toFile(join(SAIDA, `${nome}-nossa-inteira.png`));
  await png(overlay).toFile(join(SAIDA, `${nome}-overlay.png`));
  await png(dif).toFile(join(SAIDA, `${nome}-diff.png`));
  resultado.push({ tela: t.nome, escala: +s.toFixed(3), viewport: `${vw}x${vh}`, pagina: pagH, diferenca: `${pct.toFixed(1)}%`, bloco: `${bloco.toFixed(1)}%`, erros: erros.length ? erros : undefined });
  await ctx.close();
}
writeFileSync(join(SAIDA, `relatorio${SUF}.json`), JSON.stringify(resultado, null, 2));
console.table(resultado.map((r) => ({ tela: r.tela, escala: r.escala, viewport: r.viewport, diferenca: r.diferenca, bloco: r.bloco, erro: r.erro || (r.erros || []).join(' | ') })));
await b.close(); await fechar();
