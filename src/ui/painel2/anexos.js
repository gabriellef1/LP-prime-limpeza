// Bloco de anexos do painel (fechamento, item 1): lista o que já foi enviado e envia novos pela mesma estrutura (fotos da
// reclamação, PDF do contrato, arquivo da NF, comprovante). Foto é comprimida no navegador; o servidor confere tudo de novo.
// "Abrir" pede uma URL assinada de 2 minutos na hora do clique (nada de link permanente na tela).
import { el, trocar } from '../dom.js';
import { api } from '../../services/api.js';
import { mensagemErro } from '../acoes.js';
import { formatarInstante } from '../../domain/calendario.js';
import { comprimirFoto } from '../comprimir-imagem.js';
import { icone } from './icones.js';

const ACEITA = { foto: 'image/jpeg,image/png', pdf: 'application/pdf', ambos: 'image/jpeg,image/png,application/pdf' };

export function blocoAnexos({ contexto, refId, podeEnviar = true, aceita = 'ambos', rotulo = 'Anexar arquivo', max = 5 }) {
  const raiz = el('div', { class: 'ax u-col', dataset: { anexos: contexto } });
  const lista = el('ul', { class: 'ax-lista' });
  const msg = el('p', { class: 'p-erro', role: 'alert', hidden: true });
  const entrada = el('input', { type: 'file', accept: ACEITA[aceita], multiple: aceita === 'foto' || null, class: 'ax-entrada', 'aria-label': rotulo });
  async function carregar() {
    let itens = [];
    try { itens = await api.anexosDe(contexto, refId); } catch (e) { msg.textContent = mensagemErro(e); msg.hidden = false; }
    trocar(lista, ...itens.map((a, i) => {
      const b = el('button', { type: 'button', class: 'p-link ax-abrir' }, [icone(a.mime === 'application/pdf' ? 'documento' : 'foto', { pequeno: true }),
        ` ${a.mime === 'application/pdf' ? (a.nome || 'Arquivo PDF') : `Foto ${i + 1}`}`]);
      b.addEventListener('click', async () => {
        try { const r = await api.abrirAnexo(a.id); window.open(r.url, '_blank', 'noopener'); } catch (e) { msg.textContent = mensagemErro(e); msg.hidden = false; }
      });
      return el('li', { dataset: { anexo: a.id } }, [b, el('small', { class: 'p-sec', text: ` ${a.enviadoPor === 'cliente' ? 'enviada pela cliente' : `equipe${a.enviadoPorNome ? `, ${a.enviadoPorNome}` : ''}`}, ${formatarInstante(a.em)}${a.visivelCliente ? '' : ' · interno'}` })]);
    }));
    if (!itens.length) trocar(lista, el('li', { class: 'p-sec', text: 'Nenhum arquivo.' }));
    entrada.disabled = itens.filter((a) => a.enviadoPor !== 'cliente').length >= max || null;
  }
  entrada.addEventListener('change', async () => {
    msg.hidden = true;
    for (const f of [...entrada.files].slice(0, max)) {
      try { await api.enviarAnexo(contexto, refId, await comprimirFoto(f)); } catch (e) { msg.textContent = mensagemErro(e); msg.hidden = false; break; }
    }
    entrada.value = '';
    carregar();
  });
  trocar(raiz, lista, podeEnviar ? el('label', { class: 'ax-enviar' }, [icone('subir', { pequeno: true }), ` ${rotulo} `, entrada]) : null, msg);
  carregar();
  return raiz;
}
