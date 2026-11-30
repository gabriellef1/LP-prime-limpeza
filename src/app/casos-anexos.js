// Fechamento item 1 no mock (demonstração): mesmas regras de reservar_anexo/abrir_anexo/anexos_de da migration
// 20261207100000_anexos.sql. O arquivo fica no próprio navegador (store arquivos); "abrir" devolve um endereço local.
import { ErroNegocio } from '../domain/modelo.js';
import { validarArquivo, mimePelaAssinatura } from '../domain/validacao.js';

const TODOS = null;
const CONTEXTOS = ['reclamacao', 'contrato', 'nf', 'comprovante'];

export function criarCasosAnexos({ repo, agoraISO, gerarId }) {
  async function dono(tx, contexto, refId) {
    if (contexto === 'reclamacao') return (await tx.get('ocorrencias', refId))?.clienteId || null;
    if (contexto === 'contrato') return (await tx.get('contratosPersonalizados', refId))?.clienteId || null;
    if (contexto === 'nf') return (await tx.get('pedidos', refId))?.clienteId || null;
    if (contexto === 'comprovante') { const g = await tx.get('pagamentos', refId); return g ? (await tx.get('pedidos', g.pedidoId))?.clienteId || null : null; }
    return null;
  }
  return {
    async enviarAnexo(contexto, refId, arquivo, { sessao } = {}) {
      if (!CONTEXTOS.includes(contexto)) throw new ErroNegocio('NAO_ENCONTRADO', 'Registro não encontrado');
      const bytes = new Uint8Array(await arquivo.arrayBuffer());
      const erro = validarArquivo({ nome: 'arquivo', mime: arquivo.type, tamanho: bytes.length, cabecalho: bytes.slice(0, 8) });
      if (erro) throw new ErroNegocio('DADOS_INVALIDOS', erro, { arquivo: erro });
      const mime = mimePelaAssinatura(bytes);
      if (contexto === 'reclamacao' && mime === 'application/pdf') throw new ErroNegocio('DADOS_INVALIDOS', 'Na reclamação, envie fotos (JPG ou PNG)');
      if (contexto === 'contrato' && mime !== 'application/pdf') throw new ErroNegocio('DADOS_INVALIDOS', 'O contrato vai em PDF');
      return repo.transacao(TODOS, async (tx) => {
        const d = await dono(tx, contexto, refId);
        if (!d) throw new ErroNegocio('NAO_ENCONTRADO', 'Registro não encontrado');
        let tipo;
        if (sessao?.ator === 'cliente') { if (contexto !== 'reclamacao' || sessao.id !== d) throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Sem permissão'); tipo = 'cliente'; }
        else if (sessao?.ator === 'prime') { if (contexto === 'contrato' && sessao.papel && sessao.papel !== 'prime_admin') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a administração'); tipo = 'prime'; }
        else throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Sem permissão');
        const existentes = (await tx.todos('anexos')).filter((a) => a.contexto === contexto && a.refId === refId && a.situacao === 'ativo' && a.enviadoPorTipo === tipo);
        if (contexto === 'reclamacao' && existentes.length >= 5) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Esta reclamação já tem 5 fotos.');
        const id = gerarId();
        await tx.put('arquivos', { id: `anexo:${id}`, blob: new Blob([bytes], { type: mime }) });
        const a = { id, contexto, refId, clienteId: d, mime, tamanho: bytes.length, nome: String(arquivo.name || '').replace(/[^\p{L}\p{N} ._()-]/gu, '').slice(0, 80) || null,
          enviadoPorTipo: tipo, enviadoPorNome: tipo === 'prime' ? sessao.nome || 'Equipe' : null, visivelCliente: tipo === 'cliente', situacao: 'ativo', em: agoraISO() };
        await tx.put('anexos', a);
        return { id, contexto, refId, mime };
      });
    },
    async anexosDe(contexto, refId, { sessao } = {}) {
      return repo.leitura(TODOS, async (tx) => {
        const d = await dono(tx, contexto, refId);
        if (sessao?.ator === 'cliente' && sessao.id !== d) return [];
        if (!['cliente', 'prime'].includes(sessao?.ator)) throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Sem permissão');
        return (await tx.todos('anexos')).filter((a) => a.contexto === contexto && a.refId === refId && a.situacao === 'ativo' && (sessao.ator === 'prime' || (a.visivelCliente && a.enviadoPorTipo === 'cliente')))
          .sort((a, b) => a.em.localeCompare(b.em)).map((a) => ({ id: a.id, mime: a.mime, tamanho: a.tamanho, nome: a.nome, enviadoPor: a.enviadoPorTipo, enviadoPorNome: sessao.ator === 'prime' ? a.enviadoPorNome : null, em: a.em, visivelCliente: a.visivelCliente }));
      });
    },
    async abrirAnexo(id, { sessao } = {}) {
      return repo.leitura(TODOS, async (tx) => {
        const a = await tx.get('anexos', id);
        const pode = a && a.situacao === 'ativo' && (sessao?.ator === 'prime' || (sessao?.ator === 'cliente' && sessao.id === a.clienteId && a.visivelCliente && a.enviadoPorTipo === 'cliente'));
        if (!pode) throw new ErroNegocio('NAO_ENCONTRADO', 'Arquivo não encontrado');
        const arq = await tx.get('arquivos', `anexo:${id}`);
        return { url: URL.createObjectURL(arq.blob), validadeSegundos: 120 };
      });
    },
    async removerAnexo(id, { sessao } = {}) {
      if (sessao?.ator !== 'prime' || (sessao.papel && sessao.papel !== 'prime_admin')) throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a administração');
      return repo.transacao(TODOS, async (tx) => {
        const a = await tx.get('anexos', id);
        if (!a || a.situacao !== 'ativo') throw new ErroNegocio('NAO_ENCONTRADO', 'Arquivo não encontrado');
        await tx.put('anexos', { ...a, situacao: 'removido' }); await tx.del('arquivos', `anexo:${id}`);
        return { ok: true };
      });
    },
  };
}
