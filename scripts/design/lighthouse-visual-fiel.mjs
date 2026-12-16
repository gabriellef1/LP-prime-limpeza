// Rodada visual fiel (03/12/2026): Lighthouse (só acessibilidade, mínimo 95) nas telas mexidas, em 1440 e 390, no mock com o
// seed da demonstração que reproduz as imagens (SEED_DEMO=visual). Uso: node scripts/design/lighthouse-visual-fiel.mjs clientes|pacotes|auto
import lighthouse from 'lighthouse';
import { chromium } from 'playwright';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { subirServidor } from '../pw.mjs';

const modulo = process.argv[2] || 'clientes';
const { base, fechar } = await subirServidor();
const { launch } = await import('chrome-launcher');
const perfil = mkdtempSync(`${tmpdir()}/prime-lh-vf-`);
process.chdir(tmpdir()); // no WSL o chrome-launcher cria pastas "C:\..." no cwd
const chrome = await launch({ chromePath: chromium.executablePath(), userDataDir: perfil, chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu'] });
const b = await chromium.connectOverCDP(`http://localhost:${chrome.port}`);
const ctx = b.contexts()[0];
const prep = await ctx.newPage();
await prep.goto(base);
await prep.evaluate((s) => { localStorage.setItem('prime.seedDemo', 'visual'); localStorage.setItem('prime.sessao', JSON.stringify(s)); },
  { ator: 'prime', id: '00000000-0000-4000-8000-0000000p0001', nome: 'Isa', papel: 'prime_admin' });
let alvos = [];
if (modulo === 'clientes') {
  await prep.goto(`${base}painel/?tela=clientes`); await prep.waitForSelector('table.cl-tabela tbody tr', { timeout: 20000 });
  await prep.fill('.cl-barra input[type=search]', 'Ana Silva');
  await prep.waitForFunction(() => document.querySelector('table.cl-tabela tbody')?.innerText.includes('Ana Silva'));
  const id = await prep.locator('table.cl-tabela tbody tr', { hasText: 'Ana Silva' }).first().getAttribute('data-cliente');
  alvos = [['clientes', 'tela=clientes'], ['recuperação', 'tela=clientes&aba=recuperacao'],
    ...['resumo', 'atendimentos', 'imoveis', 'pacotes', 'financeiro', 'contratos', 'reclamacoes'].map((s) => [`perfil ${s}`, `tela=clientes&cliente=${id}&sec=${s}`])];
} else if (modulo === 'pacotes') {
  await prep.goto(`${base}painel/?tela=pacotes`); await prep.waitForSelector('[data-pacote]', { timeout: 20000 });
  const id = await prep.locator('[data-pacote]').first().getAttribute('data-pacote');
  alvos = [['pacotes cards', 'tela=pacotes', { 'prime.painel.pacotes.vista': 'cards' }], ['pacotes tabela', 'tela=pacotes', { 'prime.painel.pacotes.vista': 'tabela' }], ['pacote detalhe', `tela=pacotes&pacote=${id}`]];
} else if (modulo === 'profissionais') {
  alvos = [['profissionais equipe', 'tela=profissionais']];
}
await prep.close();
let pior = 100;
for (const [nome, q, extra] of alvos) for (const [w, h, mobile] of [[1440, 900, false], [390, 844, true]]) {
  if (extra) { const p = await ctx.newPage(); await p.goto(base); await p.evaluate((ex) => { for (const [k, v] of Object.entries(ex)) localStorage.setItem(k, v); }, extra); await p.close(); }
  const r = await lighthouse(`${base}painel/?${q}`, { port: chrome.port, onlyCategories: ['accessibility'], output: 'json', logLevel: 'error', disableStorageReset: true,
    formFactor: mobile ? 'mobile' : 'desktop', screenEmulation: { mobile, width: w, height: h, deviceScaleFactor: 1, disabled: false } });
  const nota = Math.round(r.lhr.categories.accessibility.score * 100); pior = Math.min(pior, nota);
  const falhas = Object.values(r.lhr.audits).filter((a) => a.score !== null && a.score < 1 && a.scoreDisplayMode !== 'informative').map((a) => a.id);
  console.log(`${nome} ${w}: acessibilidade ${nota}${falhas.length ? ` (falhas: ${falhas.join(', ')})` : ''}`);
}
await b.close(); await chrome.kill(); await fechar();
process.exit(pior >= 95 ? 0 : 1);
