// Rodada visual fiel (03/12/2026): Dashboard (Início) e Agenda e Escala, aprovadas pela cliente, não podem mudar.
// Captura as duas telas em 1440 e 390 no mock (seed agenda, relógio fixo) e, com uma pasta de antes, compara pixel a pixel.
// Uso: node scripts/design/confere-aprovadas.mjs <pasta-saida> [pasta-antes]   (sai com erro se algum pixel mudou)
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { abrirNavegador, subirServidor } from '../pw.mjs';
import { painel } from './visual-fiel-telas.mjs';

const [saida, antes] = process.argv.slice(2);
if (!saida) throw new Error('uso: confere-aprovadas.mjs <pasta-saida> [pasta-antes]');
mkdirSync(saida, { recursive: true });
process.env.VF_SEED = 'agenda';
const { base, fechar } = await subirServidor();
const b = await abrirNavegador();
const telas = [['inicio', 'tela=inicio', '.pn-inicio, [data-bloco]'], ['agenda', 'tela=agenda', '.ae-tabela, table, [data-dia]']];
let mudou = 0;
for (const [nome, q, sel] of telas) for (const w of [1440, 390]) {
  const p = await (await b.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce' })).newPage();
  await painel(p, base, q); await p.waitForSelector(sel).catch(() => {}); await p.waitForTimeout(1200);
  await p.evaluate(() => document.fonts.ready);
  const arq = join(saida, `${nome}-${w}.png`);
  await p.screenshot({ path: arq, fullPage: true });
  if (antes && existsSync(join(antes, `${nome}-${w}.png`))) {
    const igual = Buffer.compare(readFileSync(arq), readFileSync(join(antes, `${nome}-${w}.png`))) === 0;
    if (!igual) mudou++;
    console.log(`${igual ? 'idêntica' : 'MUDOU   '} ${nome} ${w}`);
  } else console.log(`capturada ${nome} ${w}`);
  await p.context().close();
}
await b.close(); await fechar();
process.exit(mudou ? 1 : 0);
