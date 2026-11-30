// Junta print atual e referência da cliente lado a lado (prints de aceite do turno). Uso:
// node scripts/compoe-prints.mjs <pasta-dos-prints> <pasta-das-referencias> nome-print=referencia.png ...
import { readFileSync, existsSync } from 'node:fs';
import { abrirNavegador } from './pw.mjs';
const [pasta, refs, ...pares] = process.argv.slice(2);
const dataUrl = (f) => `data:image/png;base64,${readFileSync(f).toString('base64')}`;
const b = await abrirNavegador();
for (const par of pares) {
  const [nome, ref] = par.split('=');
  for (const larg of [1440, 390]) {
    const arq = `${pasta}/${nome}-${larg}.png`; const r = `${refs}/${ref}`;
    if (!existsSync(arq) || !existsSync(r)) continue;
    const c = await b.newContext({ viewport: { width: larg === 390 ? 1000 : 2200, height: 900 } }); const q = await c.newPage();
    await q.setContent(`<html><body style="margin:0;font:14px sans-serif;display:flex;gap:16px;align-items:flex-start;background:#fff">
      <figure style="margin:8px;flex:0 0 ${larg === 390 ? 560 : 900}px"><figcaption>Referência: ${ref}</figcaption><img src="${dataUrl(r)}" style="width:100%"></figure>
      <figure style="margin:8px;flex:1"><figcaption>Atual (${larg}px)</figcaption><img src="${dataUrl(arq)}" style="width:${larg === 390 ? 390 : 1200}px;max-width:100%"></figure></body></html>`);
    await q.waitForTimeout(300); await q.screenshot({ path: `${pasta}/${nome}-${larg}-lado-a-lado.png`, fullPage: true }); await c.close();
    console.log(`${nome}-${larg}-lado-a-lado`);
  }
}
await b.close();
