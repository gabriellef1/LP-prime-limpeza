// Página pública do aceite do Termo de Contratação por link (fase I): aceite/?t=TOKEN. O token é aleatório, de uso único,
// vale 7 dias e não identifica a pessoa; a página mostra só o necessário pra aceitar (primeiro nome, serviço, datas,
// valor) e guarda o aceite com a versão exata dos termos. Nada é cobrado aqui.
import { el, param, trocar } from '../dom.js';
import { montarPagina, definirAbertura } from '../layout.js';
import { api } from '../../services/api.js';
import { url } from '../../config/app.js';
import { formatarBRL } from '../../domain/dinheiro.js';
import { formatarData } from '../../domain/calendario.js';
import { mensagemErro } from '../acoes.js';
import { SERVICOS_AGENDAMENTO as SERVICOS } from '../../config/agendamento.js';

const raiz = el('div', { class: 'container' });
montarPagina(raiz);
definirAbertura({ rotulo: 'Contratação', titulo: 'Aceite dos |Termos|', lead: 'Confira e aceite os Termos de Contratação.' });

async function iniciar() {
  const token = param('t');
  // o token sai da barra de endereço (não fica no histórico do navegador nem em print de tela)
  try { history.replaceState(null, '', location.pathname); } catch { /* sem history */ }
  let v;
  try { v = await api.verAceite(token); } catch (e) {
    trocar(raiz, el('section', { class: 'cartao' }, [el('h2', { text: 'Link indisponível' }), el('p', { text: mensagemErro(e) }), el('p', {}, ['Fale com a Prime pelo WhatsApp ', el('a', { href: 'https://wa.me/5531972363590', text: '(31) 97236-3590' }), '.'])]));
    return;
  }
  const leu = el('input', { type: 'checkbox', id: 'leu-termos' });
  const erro = el('p', { class: 'alerta alerta-erro', role: 'alert', hidden: true });
  const btn = el('button', { type: 'button', class: 'btn btn-primario', text: 'Aceitar e confirmar' });
  btn.addEventListener('click', async () => {
    erro.hidden = true;
    if (!leu.checked) { erro.textContent = 'Leia e marque que aceita os Termos de Contratação.'; erro.hidden = false; return; }
    btn.disabled = true;
    try {
      await api.aceitarLink(token, { leuTermos: true, condicoes: v.versaoCondicoes, legal: v.versaoLegal });
      trocar(raiz, el('section', { class: 'cartao' }, [el('h2', { text: 'Aceite registrado' }), el('p', { text: `Obrigada, ${v.primeiroNome}! Seu aceite dos Termos de Contratação foi registrado. A Prime segue com a confirmação e a cobrança pelo WhatsApp.` })]));
    } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; btn.disabled = false; }
  });
  trocar(raiz, el('section', { class: 'cartao u-col' }, [
    el('h2', { text: `Olá, ${v.primeiroNome}` }),
    el('p', { text: `${SERVICOS[v.servico]?.titulo || 'Limpeza'}${v.modalidade === 'pacote' ? ', pacote' : ''}:` }),
    el('ul', {}, v.datas.map((d) => el('li', { text: `${formatarData(d.data)}${d.horaInicio ? `, ${d.horaInicio}` : ''}${d.duracaoMinutos ? `, ${d.duracaoMinutos / 60}h` : ''}${d.bairro ? `, ${d.bairro}` : ''}` }))),
    el('p', {}, [el('strong', { text: `Valor total: ${formatarBRL(v.totalCentavos)}` })]),
    el('p', {}, ['Leia os ', el('a', { href: url('condicoes/'), target: '_blank', rel: 'noopener', text: 'Termos de Contratação' }), ', os ', el('a', { href: url('termos/'), target: '_blank', rel: 'noopener', text: 'Termos de Uso' }),
      ' e a ', el('a', { href: url('privacidade/'), target: '_blank', rel: 'noopener', text: 'Política de Privacidade' }), '.']),
    el('label', { class: 'campo-check', for: 'leu-termos' }, [leu, ' Li e aceito os Termos de Contratação.']),
    erro, btn,
    el('p', { class: 'p-sec', text: `Este link vale até ${formatarData(String(v.expiraEm).slice(0, 10))} e só pode ser usado uma vez.` }),
  ]));
}
iniciar();
