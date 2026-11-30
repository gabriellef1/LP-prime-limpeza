// Fase I no mock (demonstração): agendamento pela equipe e aceite do Termo por link, mesmas formas da migration
// 20261206100000_agendamento_interno_i.sql. A cotação e a criação usam o MESMO caso de uso do autoagendamento (como a
// cliente logada); depois o aceite automático é retirado: o Termo fica pendente até a cliente aceitar pelo link.
import { ErroNegocio } from '../domain/modelo.js';
import { VERSAO_CONDICOES, VERSAO_LEGAL } from '../config/legal.js';

const TODOS = null;
const exigirPrime = (sessao) => { if (sessao?.ator !== 'prime') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a Prime'); };
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
async function sha256(t) { return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))); }
const invalido = () => new ErroNegocio('LINK_INVALIDO', 'Link inválido ou vencido. Peça um novo à Prime.');

export function criarCasosInterno({ repo, agoraISO, gerarId, casos }) {
  const comoCliente = (clienteId) => ({ ator: 'cliente', id: clienteId });
  async function achar(token) {
    if (!/^[0-9a-f]{48}$/.test(String(token || ''))) throw invalido();
    const h = await sha256(token);
    const l = await repo.leitura(TODOS, async (tx) => (await tx.todos('aceitesLink')).find((x) => x.tokenHash === h));
    if (!l || l.usadoEm || l.invalidadoEm || Date.parse(l.expiraEm) < Date.parse(agoraISO())) throw invalido();
    return l;
  }
  return {
    async cotarInterno(clienteId, dados = {}, { sessao } = {}) {
      exigirPrime(sessao);
      return casos.cotarV3(dados, { sessao: comoCliente(clienteId) });
    },
    async solicitarInterno(clienteId, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      const r = await casos.solicitarV3({ ...dados, aceite: { condicoes: VERSAO_CONDICOES, legal: VERSAO_LEGAL, leuTermos: true } }, { sessao: comoCliente(clienteId), chave });
      await repo.transacao(TODOS, async (tx) => {
        await tx.del('aceitesSolicitacao', r.pedido.id);
        const p = await tx.get('pedidos', r.pedido.id);
        await tx.put('pedidos', { ...p, aceiteCondicoes: { versao: VERSAO_CONDICOES, pendente: true }, historico: [{ de: 'rascunho', para: 'solicitado', evento: 'solicitar_interno', em: agoraISO(), ator: 'prime' }] });
      });
      return r;
    },
    async gerarLinkAceite(pedidoId, { sessao } = {}) {
      exigirPrime(sessao);
      const token = hex(crypto.getRandomValues(new Uint8Array(24)));
      const h = await sha256(token);
      return repo.transacao(TODOS, async (tx) => {
        const p = await tx.get('pedidos', pedidoId);
        if (!p) throw new ErroNegocio('NAO_ENCONTRADO', 'Contratação não encontrada');
        if (['cancelado', 'recusado', 'rascunho'].includes(p.status)) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Contratação cancelada.');
        if (await tx.get('aceitesSolicitacao', p.id)) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Esta contratação já tem aceite.');
        for (const l of (await tx.todos('aceitesLink')).filter((x) => x.pedidoId === p.id && !x.usadoEm && !x.invalidadoEm)) await tx.put('aceitesLink', { ...l, invalidadoEm: agoraISO() });
        const expiraEm = new Date(Date.parse(agoraISO()) + 7 * 86400000).toISOString();
        await tx.put('aceitesLink', { id: gerarId(), pedidoId: p.id, tokenHash: h, criadoEm: agoraISO(), expiraEm, criadoPorNome: sessao.nome || 'Equipe' });
        await tx.put('pedidos', { ...p, aceiteCondicoes: { ...(p.aceiteCondicoes || {}), linkEnviadoEm: agoraISO() } });
        return { token, expiraEm };
      });
    },
    async verAceite(token) {
      const l = await achar(token);
      return repo.leitura(TODOS, async (tx) => {
        const p = await tx.get('pedidos', l.pedidoId); const c = await tx.get('clientes', p.clienteId);
        const ats = (await tx.por('atendimentos', 'pedidoId', p.id)).filter((a) => a.status !== 'cancelado').sort((a, b) => a.data.localeCompare(b.data));
        return { primeiroNome: String(c?.nome || '').split(' ')[0], modalidade: p.modalidade || null, servico: ats[0]?.servico || p.pacote?.tipoServico || '',
          datas: ats.map((a) => ({ data: a.data, horaInicio: a.horaInicio || null, duracaoMinutos: a.duracaoMinutos || null, bairro: a.endereco?.bairro || null })),
          totalCentavos: p.totalCentavos ?? p.pacote?.totalCentavos ?? 0, versaoCondicoes: VERSAO_CONDICOES, versaoLegal: VERSAO_LEGAL, expiraEm: l.expiraEm };
      });
    },
    async aceitarLink(token, dados = {}) {
      const l = await achar(token);
      if (dados.leuTermos !== true) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Leia e aceite os Termos de Contratação.', { aceite: 'Leia e aceite os Termos de Contratação' });
      if (dados.condicoes !== VERSAO_CONDICOES || dados.legal !== VERSAO_LEGAL) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Os Termos de Contratação mudaram. Leia a versão nova e aceite de novo.', { aceite: 'Versão nova dos termos' });
      return repo.transacao(TODOS, async (tx) => {
        const p = await tx.get('pedidos', l.pedidoId); const c = await tx.get('clientes', p.clienteId);
        if (['cancelado', 'recusado'].includes(p.status)) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Esta contratação foi cancelada.');
        const hashAceite = await sha256(JSON.stringify({ pedido: p.numeroSolicitacao, cliente: c.id, link: l.id, em: agoraISO() }));
        await tx.put('aceitesSolicitacao', { pedidoId: p.id, clienteId: c.id, nome: c.nome, documento: c.cpf || c.cnpj || null, whatsapp: c.telefone || null, aceitoEm: agoraISO(),
          versaoCondicoes: VERSAO_CONDICOES, versaoTermosUso: VERSAO_LEGAL, versaoPrivacidade: VERSAO_LEGAL, hashAceite });
        await tx.put('aceitesLink', { ...l, usadoEm: agoraISO() });
        const { pendente: _p, ...ac } = p.aceiteCondicoes || {};
        await tx.put('pedidos', { ...p, aceiteCondicoes: { ...ac, versao: VERSAO_CONDICOES, em: agoraISO(), porLink: true } });
        return { ok: true };
      });
    },
  };
}
