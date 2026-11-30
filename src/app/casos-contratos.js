// Abas Contratos e Reclamações do perfil (fase H) no mock: mesmas formas das RPCs da migration
// 20261205100000_contratos_reclamacoes_h.sql (contratos_lista, evidencias_aceite, salvar/acao_contrato_personalizado,
// reclamacoes_lista, registrar_reclamacao, acao_reclamacao). Notas internas nunca vão pro histórico que a cliente vê.
import { ErroNegocio } from '../domain/modelo.js';
import { codigoPacote } from '../domain/pacotes.js';
import { ehPacote } from './casos-pacotes.js';

const TODOS = null;
const exigirPrime = (sessao) => { if (sessao?.ator !== 'prime') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a Prime'); };
const exigirAdmin = (sessao) => { exigirPrime(sessao); if (sessao.papel && sessao.papel !== 'prime_admin') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a administração'); };
const nome = (s) => s?.nome || (s?.papel === 'prime_atendimento' ? 'Atendimento' : 'Administração');
const MOTIVOS = ['qualidade', 'atraso', 'conduta', 'nao_realizado', 'orientacao', 'dano', 'outros'];
const vinculo = (pe) => (!pe ? null : ehPacote(pe) ? codigoPacote(pe.numeroSolicitacao) : `Solicitação nº ${pe.numeroSolicitacao}`);

export function criarCasosContratos({ repo, idem, agoraISO, gerarId }) {
  return {
    async contratosLista(clienteId, p = {}, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const [peds, aces, pers] = await Promise.all(['pedidos', 'aceitesSolicitacao', 'contratosPersonalizados'].map((n) => tx.todos(n)));
        const A = Object.fromEntries(aces.map((a) => [a.pedidoId, a]));
        const P = Object.fromEntries(peds.map((x) => [x.id, x]));
        const tudo = [
          ...peds.filter((pe) => pe.clienteId === clienteId && pe.status !== 'rascunho').map((pe) => {
            const ac = A[pe.id];
            return { id: pe.id, tipo: 'termo', titulo: 'Termo de Contratação', versao: ac?.versaoCondicoes || pe.aceiteCondicoes?.versao || null, vinculo: vinculo(pe), pedido_id: pe.id,
              origem: pe.historico?.[0]?.ator === 'cliente' ? 'autoagendamento' : 'interno', enviado_em: ac?.aceitoEm || pe.aceiteCondicoes?.linkEnviadoEm || null, aceito_em: ac?.aceitoEm || null,
              situacao: ['cancelado', 'recusado'].includes(pe.status) ? 'cancelado' : ac ? 'aceito' : 'pendente', vigencia_inicio: null, vigencia_fim: null, relacao: null, criado_em: pe.criadoEm };
          }),
          ...pers.filter((c) => c.clienteId === clienteId).map((c) => ({ id: c.id, tipo: 'personalizado', titulo: c.titulo, versao: null, vinculo: vinculo(P[c.pedidoId]), pedido_id: c.pedidoId || null, origem: 'interno',
            enviado_em: c.enviadoEm || null, aceito_em: c.aceitoEm || null, situacao: c.situacao, vigencia_inicio: c.vigenciaInicio || null, vigencia_fim: c.vigenciaFim || null, relacao: c.relacao, criado_em: c.criadoEm })),
        ];
        const f = tudo.filter((x) => (!p.situacao || (p.situacao === 'aceitos' ? x.situacao === 'aceito' : p.situacao === 'pendentes' ? ['pendente', 'enviado'].includes(x.situacao) : x.situacao === p.situacao))
          && (!p.tipo || x.tipo === p.tipo) && (!p.origem || x.origem === p.origem)).sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)));
        const tam = [15, 30, 50].includes(Number(p.tamanho)) ? Number(p.tamanho) : 15; const pag = Math.max(Number(p.pagina) || 1, 1);
        return { contagem: { todos: tudo.length, aceitos: tudo.filter((x) => x.situacao === 'aceito').length, pendentes: tudo.filter((x) => ['pendente', 'enviado'].includes(x.situacao)).length,
          termos: tudo.filter((x) => x.tipo === 'termo').length, personalizados: tudo.filter((x) => x.tipo === 'personalizado').length }, total: f.length, itens: f.slice((pag - 1) * tam, pag * tam), pagina: pag, tamanho: tam };
      });
    },
    async evidenciasAceite(id, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const a = await tx.get('aceitesSolicitacao', id);
        if (a) return { tipo: 'termo', aceitoEm: a.aceitoEm, nome: a.nome, documento: a.documento, versaoCondicoes: a.versaoCondicoes, versaoTermosUso: a.versaoTermosUso, versaoPrivacidade: a.versaoPrivacidade, hash: a.hashAceite, navegador: null, ipAproximado: null, resumoCondicoes: null };
        const c = await tx.get('contratosPersonalizados', id);
        if (c) return { tipo: 'personalizado', aceitoEm: c.aceitoEm || null, evidencias: c.evidencias || {}, historico: c.historico || [] };
        throw new ErroNegocio('NAO_ENCONTRADO', 'Sem aceite registrado');
      });
    },
    async salvarContratoPersonalizado(clienteId, dados = {}, { sessao, chave } = {}) {
      exigirAdmin(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'salvarContratoPersonalizado', sessao, chave, { clienteId, dados }, async () => {
        if (String(dados.titulo || '').trim().length < 3) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe o título', { titulo: 'Informe o título' });
        if (dados.pedidoId && (await tx.get('pedidos', dados.pedidoId))?.clienteId !== clienteId) throw new ErroNegocio('DADOS_INVALIDOS', 'Contratação de outra cliente');
        if (dados.vigenciaFim && dados.vigenciaInicio && dados.vigenciaFim < dados.vigenciaInicio) throw new ErroNegocio('DADOS_INVALIDOS', 'A vigência termina antes de começar');
        const c = { id: gerarId(), clienteId, pedidoId: dados.pedidoId || null, titulo: String(dados.titulo).trim().slice(0, 120), relacao: dados.relacao === 'substitui' ? 'substitui' : 'complementa',
          vigenciaInicio: dados.vigenciaInicio || null, vigenciaFim: dados.vigenciaFim || null, observacoes: String(dados.observacoes || '').trim().slice(0, 1000) || null, situacao: 'pendente',
          criadoPorNome: nome(sessao), criadoEm: agoraISO(), historico: [{ acao: 'criado', em: agoraISO(), por: nome(sessao) }] };
        await tx.put('contratosPersonalizados', c);
        return { id: c.id };
      }));
    },
    async acaoContratoPersonalizado(id, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'acaoContratoPersonalizado', sessao, chave, { id, dados }, async () => {
        const c = await tx.get('contratosPersonalizados', id);
        if (!c) throw new ErroNegocio('NAO_ENCONTRADO', 'Contrato não encontrado');
        if (['aceito', 'cancelado', 'substituido'].includes(c.situacao)) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Contrato já encerrado.');
        const h = (acao, x = {}) => [...(c.historico || []), { acao, em: agoraISO(), por: nome(sessao), ...x }];
        if (dados.acao === 'registrar_envio') await tx.put('contratosPersonalizados', { ...c, situacao: 'enviado', enviadoEm: agoraISO(), historico: h('enviado', { canal: dados.canal || 'whatsapp' }) });
        else if (dados.acao === 'registrar_aceite_externo') {
          exigirAdmin(sessao);
          if (String(dados.evidencia || '').trim().length < 5) throw new ErroNegocio('DADOS_INVALIDOS', 'Descreva como o aceite foi formalizado', { evidencia: 'Descreva a evidência' });
          await tx.put('contratosPersonalizados', { ...c, situacao: 'aceito', aceitoEm: dados.aceitoEm || agoraISO(), evidencias: { forma: 'externa', descricao: String(dados.evidencia).trim().slice(0, 500), registradoPor: nome(sessao), registradoEm: agoraISO() }, historico: h('aceite_externo') });
        } else if (dados.acao === 'cancelar') { exigirAdmin(sessao); await tx.put('contratosPersonalizados', { ...c, situacao: 'cancelado', historico: h('cancelado', { motivo: String(dados.motivo || '').slice(0, 300) }) }); }
        else throw new ErroNegocio('DADOS_INVALIDOS', 'Ação desconhecida');
        return { ok: true };
      }));
    },

    async reclamacoesLista(clienteId, p = {}, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const [ocs, ats, peds, dias, axs] = await Promise.all(['ocorrencias', 'atendimentos', 'pedidos', 'diaristas', 'anexos'].map((n) => tx.todos(n)));
        const A = Object.fromEntries(ats.map((a) => [a.id, a])); const P = Object.fromEntries(peds.map((x) => [x.id, x])); const D = Object.fromEntries(dias.map((d) => [d.id, d]));
        const j = (o) => {
          const a = A[o.atendimentoId]; const pe = a && P[a.pedidoId];
          const lib = (a?.historico || []).filter((h) => h.para === 'finalizado').map((h) => h.em).sort().at(-1) || null;
          return { id: o.id, atendimentoId: o.atendimentoId, motivo: o.motivo || 'outros', descricao: o.descricao, origem: o.origem || 'portal', canal: o.canal || null, recebidoEm: o.recebidoEm || o.criadoEm, registradoEm: o.criadoEm,
            registradoPorNome: o.registradoPorNome || null, situacao: o.estado === 'resolvido' ? 'encerrada' : o.estado, resultado: o.resultado || null, resolucao: o.resolucao || null, gravidade: o.gravidade || null, fotos: (o.fotos || 0) + axs.filter((x) => x.contexto === 'reclamacao' && x.refId === o.id && x.situacao === 'ativo').length, fotoAntiga: !!o.fotos,
            atendimento: a ? { data: a.data, horaInicio: a.horaInicio || null, duracaoMinutos: a.duracaoMinutos || null, servico: a.servico || pe?.pacote?.tipoServico || null, pacote: ehPacote(pe) ? codigoPacote(pe.numeroSolicitacao) : null,
              imovel: a.endereco?.apelido || a.endereco?.bairro || null, liberadaEm: lib, status: a.status } : null,
            profissionais: (o.profissionais || (a?.diaristaId ? [a.diaristaId] : [])).map((id) => ({ id, nome: D[id]?.nome || 'Profissional', foto: D[id]?.foto || null })),
            manifestacaoProfissional: o.manifestacaoProfissional || null, apuracao: o.apuracao || null, conclusaoInterna: o.conclusaoInterna || null, respostaOficial: o.respostaOficial || null,
            encerradoEm: o.encerradoEm || null, historico: o.historico || [], notasInternas: o.notasInternas || [] };
        };
        const todas = ocs.filter((o) => o.clienteId === clienteId).map(j);
        const f = todas.filter((x) => (!p.situacao || x.situacao === p.situacao) && (!p.motivo || x.motivo === p.motivo) && (!p.origem || x.origem === p.origem) && (!p.resultado || x.resultado === p.resultado)
          && (!p.resolucao || x.resolucao === p.resolucao) && (!p.profissional || x.profissionais.some((d) => d.id === p.profissional)) && (!p.fotos || x.fotos > 0)
          && (!p.de || String(x.recebidoEm).slice(0, 10) >= p.de) && (!p.ate || String(x.recebidoEm).slice(0, 10) <= p.ate)).sort((a, b) => String(b.recebidoEm).localeCompare(String(a.recebidoEm)));
        const tam = [15, 30, 50].includes(Number(p.tamanho)) ? Number(p.tamanho) : 15; const pag = Math.max(Number(p.pagina) || 1, 1);
        const meus = new Set(peds.filter((x) => x.clienteId === clienteId).map((x) => x.id));
        return { contagem: { todas: todas.length, aberto: todas.filter((x) => x.situacao === 'aberto').length, em_analise: todas.filter((x) => x.situacao === 'em_analise').length, encerrada: todas.filter((x) => x.situacao === 'encerrada').length },
          total: f.length, itens: f.slice((pag - 1) * tam, pag * tam), pagina: pag, tamanho: tam,
          atendimentos: ats.filter((a) => meus.has(a.pedidoId) && a.status !== 'cancelado').sort((a, b) => b.data.localeCompare(a.data)).map((a) => ({ id: a.id, data: a.data, servico: a.servico || null, profissional: D[a.diaristaId]?.nome || null })) };
      });
    },
    async registrarReclamacao(clienteId, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'registrarReclamacao', sessao, chave, { clienteId, dados }, async () => {
        const a = await tx.get('atendimentos', dados.atendimentoId);
        if (!a || (await tx.get('pedidos', a.pedidoId))?.clienteId !== clienteId) throw new ErroNegocio('DADOS_INVALIDOS', 'Escolha o atendimento', { atendimentoId: 'Escolha o atendimento' });
        if (!MOTIVOS.includes(dados.motivo)) throw new ErroNegocio('DADOS_INVALIDOS', 'Escolha o motivo', { motivo: 'Escolha o motivo' });
        const d = String(dados.descricao || '').trim();
        if (d.length < 10 || d.length > 1000) throw new ErroNegocio('DADOS_INVALIDOS', 'Descreva o relato (10 a 1000 caracteres)', { descricao: 'Descreva o relato' });
        if (!dados.recebidoEm) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe quando a reclamação foi recebida', { recebidoEm: 'Informe a data e a hora do recebimento' });
        if (Date.parse(dados.recebidoEm) > Date.parse(agoraISO()) + 300000) throw new ErroNegocio('DADOS_INVALIDOS', 'O recebimento não pode ser no futuro', { recebidoEm: 'Data futura' });
        const o = { id: gerarId(), atendimentoId: a.id, clienteId, motivo: dados.motivo, descricao: d, estado: 'aberto', origem: dados.origem === 'retorno' ? 'retorno' : 'interno', canal: dados.canal || null,
          recebidoEm: new Date(dados.recebidoEm).toISOString(), profissionais: a.diaristaId ? [a.diaristaId] : [], registradoPorNome: nome(sessao), criadoEm: agoraISO(), fotos: 0,
          historico: [{ para: 'aberto', em: agoraISO() }], notasInternas: [{ acao: 'registrada', em: agoraISO(), por: nome(sessao), canal: dados.canal || null }] };
        await tx.put('ocorrencias', o);
        await tx.put('atendimentos', { ...a, ocorrencia: { estado: 'aberto' } });
        return { id: o.id };
      }));
    },
    async acaoReclamacao(id, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'acaoReclamacao', sessao, chave, { id, dados }, async () => {
        const o = await tx.get('ocorrencias', id);
        if (!o) throw new ErroNegocio('NAO_ENCONTRADO', 'Reclamação não encontrada');
        if (o.estado === 'resolvido' && dados.acao !== 'complemento') throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Reclamação encerrada.');
        const txt = String(dados.texto || '').trim().slice(0, 2000);
        if (['manifestacao', 'apuracao', 'tratativa', 'complemento'].includes(dados.acao) && txt.length < 3) throw new ErroNegocio('DADOS_INVALIDOS', 'Escreva o texto', { texto: 'Escreva o texto' });
        const ev = { acao: dados.acao, em: agoraISO(), por: nome(sessao) };
        const notas = [...(o.notasInternas || [])];
        let novo = { ...o };
        switch (dados.acao) {
          case 'analisar': novo = { ...o, estado: 'em_analise', historico: [...o.historico, { de: o.estado, para: 'em_analise', em: agoraISO() }], notasInternas: [...notas, ev] }; break;
          case 'manifestacao': novo = { ...o, manifestacaoProfissional: txt, notasInternas: [...notas, ev] }; break;
          case 'apuracao': novo = { ...o, apuracao: txt, notasInternas: [...notas, ev] }; break;
          case 'tratativa': case 'complemento': novo = { ...o, notasInternas: [...notas, { ...ev, texto: txt }] }; break;
          case 'gravidade':
            if (!['baixa', 'media', 'alta'].includes(dados.gravidade)) throw new ErroNegocio('DADOS_INVALIDOS', 'Gravidade inválida');
            novo = { ...o, gravidade: dados.gravidade, notasInternas: [...notas, { ...ev, gravidade: dados.gravidade }] }; break;
          case 'encerrar':
            if (!['procedente', 'parcial', 'improcedente', 'prazo'].includes(dados.resultado)) throw new ErroNegocio('DADOS_INVALIDOS', 'Escolha o resultado', { resultado: 'Escolha o resultado' });
            if (!['resolvida', 'parcial', 'nao_resolvida', 'nao_se_aplica'].includes(dados.resolucao)) throw new ErroNegocio('DADOS_INVALIDOS', 'Escolha a resolução', { resolucao: 'Escolha a resolução' });
            novo = { ...o, estado: 'resolvido', resultado: dados.resultado, resolucao: dados.resolucao, encerradoEm: agoraISO(), conclusaoInterna: String(dados.conclusao || '').trim().slice(0, 2000) || null,
              respostaOficial: String(dados.respostaOficial || '').trim().slice(0, 2000) || null, notasInternas: [...notas, { ...ev, resultado: dados.resultado, resolucao: dados.resolucao }],
              historico: [...o.historico, { de: o.estado, para: 'resolvido', em: agoraISO(), resposta: String(dados.respostaOficial || '').trim().slice(0, 2000) || null }] };
            break;
          default: throw new ErroNegocio('DADOS_INVALIDOS', 'Ação desconhecida');
        }
        await tx.put('ocorrencias', novo);
        const a = await tx.get('atendimentos', o.atendimentoId);
        if (a) await tx.put('atendimentos', { ...a, ocorrencia: { estado: novo.estado } });
        return { ok: true };
      }));
    },
  };
}
