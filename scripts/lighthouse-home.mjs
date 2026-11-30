// Lighthouse mobile da home (performance, acessibilidade e boas práticas; meta: perf >= 85, a11y >= 95). Roda a partir do tmpdir (WSL).
// Uso: node scripts/lighthouse-home.mjs [url]   (sem url: servidor local)
import lighthouse from 'lighthouse';
import { chromium } from 'playwright';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
const { subirServidor } = await import('./pw.mjs');
let url = process.argv[2]; let fechar = async () => {};
if (!url) { const s = await subirServidor(); url = s.base; fechar = s.fechar; }
const { launch } = await import('chrome-launcher');
const perfil = mkdtempSync(`${tmpdir()}/prime-lh-`); process.chdir(tmpdir());
const chrome = await launch({ chromePath: chromium.executablePath(), userDataDir: perfil, chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu'] });
const r = await lighthouse(url, { port: chrome.port, onlyCategories: ['performance', 'accessibility', 'best-practices'], output: 'json', logLevel: 'error', formFactor: 'mobile' });
const c = r.lhr.categories; const a = r.lhr.audits;
console.log(url, 'perf', Math.round(c.performance.score * 100), 'a11y', Math.round(c.accessibility.score * 100), 'bp', Math.round(c['best-practices'].score * 100));
console.log('LCP', a['largest-contentful-paint'].displayValue, 'CLS', a['cumulative-layout-shift'].displayValue, 'TBT', a['total-blocking-time'].displayValue, 'FCP', a['first-contentful-paint'].displayValue, 'peso', a['total-byte-weight'].displayValue);
for (const [k, v] of Object.entries(a)) if (v.score !== null && v.score < 0.9 && v.scoreDisplayMode === 'binary') console.log(' falha:', k, v.title);
writeFileSync(`${perfil}/lhr.json`, JSON.stringify(r.lhr));
await chrome.kill(); await fechar();
