// Prints de página inteira da home em 390 e 1440 (movimento reduzido: estado final, sem animação no meio).
// Saída: <Prime_Limpeza>/prints-turno/home/<rótulo>/home-<largura>.png. Uso: node scripts/prints-home.mjs antes|depois
import { mkdirSync } from 'node:fs';
import { abrirNavegador, subirServidor } from './pw.mjs';

const ROTULO = process.argv[2] || 'depois';
const SAIDA = process.env.SAIDA || `/mnt/c/Users/gabri/OneDrive/Área de Trabalho/Prime_Limpeza/prints-turno/home/${ROTULO}`;
mkdirSync(SAIDA, { recursive: true });
const { base, fechar } = await subirServidor();
const b = await abrirNavegador();
for (const w of [390, 1440]) {
  const p = await b.newPage({ viewport: { width: w, height: 900 }, reducedMotion: 'reduce' });
  const erros = [];
  p.on('console', (m) => m.type() === 'error' && erros.push(m.text()));
  p.on('pageerror', (e) => erros.push(e.message));
  await p.goto(base, { waitUntil: 'networkidle' });
  // rola até o fim (imagens lazy) e volta
  await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 80)); } scrollTo(0, 0); });
  await p.waitForLoadState('networkidle');
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${SAIDA}/home-${w}.png`, fullPage: true });
  console.log(w, 'erros console:', erros.length ? erros : 'nenhum');
  await p.close();
}
await b.close(); await fechar();
console.log(SAIDA);
