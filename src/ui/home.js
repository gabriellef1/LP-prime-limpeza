// Home: comportamento sem script inline (a CSP não precisa de hash). Menu do celular, botões "FALAR COM A PRIME" (WhatsApp oficial de src/config/prime.js; sem ele, aviso claro e os contatos
// do rodapé) e avaliações (src/config/depoimentos.js; sem depoimento real, a seção continua oculta).
import { configPrime } from '../config/app.js';
import { iniciarObservabilidade } from './observabilidade.js';
import { linkWhatsApp } from '../domain/configuracao.js';
import { DEPOIMENTOS } from '../config/depoimentos.js';

const MSG_FALAR = 'Oi! Quero tirar uma dúvida sobre os serviços da Prime.';

function menu() {
  const botao = document.querySelector('.menu-btn');
  const nav = document.getElementById('mobileNav');
  if (!botao || !nav) return;
  const fechar = () => { nav.hidden = true; botao.setAttribute('aria-expanded', 'false'); };
  botao.addEventListener('click', () => { nav.hidden = !nav.hidden; botao.setAttribute('aria-expanded', String(!nav.hidden)); });
  nav.addEventListener('click', (e) => { if (e.target.closest('a')) fechar(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !nav.hidden) { fechar(); botao.focus(); } });
}

function falarComAPrime() {
  const href = linkWhatsApp(configPrime(), MSG_FALAR);
  const aviso = document.getElementById('aviso-falar');
  for (const a of document.querySelectorAll('[data-falar]')) {
    if (href) {
      a.href = href; a.target = '_blank'; a.rel = 'noopener';
      continue;
    }
    // sem WhatsApp oficial configurado: o link leva aos contatos do rodapé e o aviso explica (PENDÊNCIA)
    a.addEventListener('click', () => { if (aviso) { aviso.hidden = false; clearTimeout(aviso._t); aviso._t = setTimeout(() => { aviso.hidden = true; }, 8000); } });
  }
}

function avaliacoes() {
  const secao = document.getElementById('avaliacoes');
  const lista = document.getElementById('lista-avaliacoes');
  const reais = DEPOIMENTOS.filter((d) => d && d.texto && d.nome);
  if (!secao || !lista || !reais.length) return;
  for (const d of reais) {
    const card = document.createElement('figure');
    card.className = 'avaliacao-card';
    const texto = document.createElement('blockquote');
    texto.textContent = `“${d.texto}”`;
    const quem = document.createElement('figcaption');
    const nome = document.createElement('strong');
    nome.textContent = d.nome;
    quem.append(nome);
    if (d.servico) { const s = document.createElement('span'); s.textContent = d.servico; quem.append(s); }
    card.append(texto, quem);
    lista.append(card);
  }
  secao.hidden = false;
}

/** Entrada suave ao rolar: só o que está ABAIXO da tela quando o script roda ganha o estado inicial (nada que já
 *  apareceu pisca), cada item entra uma vez, em sequência curta dentro do bloco. Sem IntersectionObserver ou com
 *  movimento reduzido, nada é escondido. */
function entradaAoRolar(reduzido) {
  if (reduzido || !('IntersectionObserver' in window)) return;
  const itens = [];
  for (const g of document.querySelectorAll('[data-entra-grupo]')) [...g.children].forEach((el, i) => itens.push([el, Math.min(i, 6)]));
  for (const el of document.querySelectorAll('[data-entra]')) itens.push([el, 1]);
  const dobra = window.innerHeight;
  const pendentes = new Set();
  const entrar = (el) => { el.classList.add('entrou'); pendentes.delete(el); io.unobserve(el); };
  const io = new IntersectionObserver((entradas) => {
    for (const e of entradas) if (e.isIntersecting) entrar(e.target);
    varrer();
  }, { rootMargin: '0px 0px -8% 0px' });
  // salto rápido (link do menu, rolagem suave): o que passou direto e ficou acima da tela não pode sobrar escondido.
  // O observer não avisa quando um item vai de "abaixo" pra "acima" sem passar pela tela; a rolagem garante a varredura.
  function varrer() { for (const el of [...pendentes]) if (el.getBoundingClientRect().bottom < 0) entrar(el); }
  let pedido = 0;
  const aoRolar = () => {
    if (!pendentes.size) { window.removeEventListener('scroll', aoRolar); return; }
    if (!pedido) pedido = requestAnimationFrame(() => { pedido = 0; varrer(); });
  };
  window.addEventListener('scroll', aoRolar, { passive: true });
  for (const [el, i] of itens) {
    if (el.getBoundingClientRect().top < dobra) continue;
    el.style.setProperty('--i', String(i));
    el.classList.add('entra-espera');
    pendentes.add(el);
    io.observe(el);
  }
}

/** Leve deslocamento da foto do topo enquanto a página rola (parallax curto, só perto do topo). */
function fotoDoTopo(reduzido) {
  const moldura = document.querySelector('.hero-moldura');
  if (reduzido || !moldura) return;
  let pedido = 0;
  // a foto está ampliada 6% (CSS): sobram 3% da altura em cada borda; o deslocamento fica abaixo disso, sem mostrar o fundo
  const mover = () => {
    pedido = 0;
    const limite = moldura.offsetHeight * 0.028;
    moldura.style.setProperty('--desloca', `${Math.min(window.scrollY * 0.05, limite).toFixed(1)}px`);
  };
  window.addEventListener('scroll', () => { if (!pedido && window.scrollY < window.innerHeight * 1.2) pedido = requestAnimationFrame(mover); }, { passive: true });
}

menu();
falarComAPrime();
avaliacoes();
const reduzido = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
entradaAoRolar(reduzido);
fotoDoTopo(reduzido);

// O1: erros do site e Web Analytics (sem cookie, quando houver o token)
iniciarObservabilidade({ publica: true });
