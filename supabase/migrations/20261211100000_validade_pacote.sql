-- Rodada 30/11/2026, itens 7, 8 e 9. ADITIVA (colunas novas em pacotes_gestao, funções novas e redefinidas).
-- 8 (complemento 1, substitui os 30 dias de 24/11): validade de 31 dias corridos (configurável em Configurações da
--   Prime) contados da primeira diária, com prorrogação autorizada (só administração, nova data, motivo, histórico).
--   A âncora é a data da primeira diária quando o pacote foi montado: remarcar a primeira diária NÃO move a validade
--   (senão remarcar estenderia o prazo); pacote sem diária ainda não tem validade (começa na primeira). Regra igual a
--   validadePacote em src/domain/pacotes.js. O agendamento lê a validade daqui (cfg_v3 e conteudo_agendamento).
--   Condições do atendimento: versão 2026-11-30 (texto: 31 dias corridos da primeira diária, salvo prorrogação).
-- 7: a chave da renovação automática já é config_pacotes (Configurações da Prime); nenhuma rotina agendada aqui.
-- 9: o 50/50 já existia (metade_2 com marco na diária floor(n/2)+1, recalculado quando a agenda muda, e só a quitação
--   da metade_2 libera as diárias da segunda metade); esta rodada só prova com testes (1, 2, 4, 5 e 8 diárias).

alter table public.pacotes_gestao add column if not exists validade_inicio date;
alter table public.pacotes_gestao add column if not exists validade_prorrogada_ate date;

-- âncora: a primeira diária do pacote quando as diárias nascem (inserção); remarcação (update) não mexe
create or replace function privado.pacote_ancora_validade() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.pedidos p where p.id = new.pedido_id and privado.eh_pacote(p)) then return new; end if;
  insert into public.pacotes_gestao (pedido_id, validade_inicio) values (new.pedido_id, new.data)
  on conflict (pedido_id) do update set validade_inicio = least(coalesce(public.pacotes_gestao.validade_inicio, excluded.validade_inicio), excluded.validade_inicio);
  return new;
end $$;
drop trigger if exists pacote_ancora_validade on public.atendimentos;
create trigger pacote_ancora_validade after insert on public.atendimentos for each row execute function privado.pacote_ancora_validade();

/** {inicio, dias, ate, prorrogadaAte, foraDaValidade}: igual a validadePacote (JS). */
create or replace function privado.pacote_validade(p public.pedidos) returns jsonb
language sql stable security definer set search_path = '' as $$
  with g as (select validade_inicio, validade_prorrogada_ate from public.pacotes_gestao where pedido_id = p.id),
  b as (select coalesce((select validade_inicio from g), (select min(a.data) from public.atendimentos a where a.pedido_id = p.id and a.status <> 'cancelado')) inicio,
               coalesce((privado.cfg_prime() ->> 'pacoteValidadeDias')::int, 31) dias, (select validade_prorrogada_ate from g) prorrogada),
  c as (select b.*, case when inicio is null then null else coalesce(prorrogada, inicio + dias) end ate from b)
  select jsonb_build_object('inicio', inicio, 'dias', dias, 'ate', ate, 'prorrogadaAte', prorrogada,
    'foraDaValidade', case when ate is null then 0 else (select count(*) from public.atendimentos a where a.pedido_id = p.id and a.status <> 'cancelado' and a.data > c.ate) end)
  from c
$$;

-- o agendamento mostra a validade configurada (o texto "validade de N dias" e o calendário)
create or replace function public.conteudo_agendamento() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select valor from public.configuracao where chave = 'agendamento'), '{}') || jsonb_build_object('pacoteValidadeDias', coalesce((privado.cfg_prime() ->> 'pacoteValidadeDias')::int, 31))
$$;

-- Condições do atendimento, versão 2026-11-30 (hash do texto publicado: node scripts/hash-documentos.mjs)
insert into public.condicoes_atendimento (versao, vigente_desde, resumo, texto_sha256)
values ('2026-11-30', '2026-11-30 00:00:00-03',
  'Validade do pacote: 31 dias corridos a partir da primeira diária, salvo prorrogação autorizada (complemento da Isa de 30/11/2026). O restante é o texto de 18/11/2026. Pendente de revisão jurídica.',
  'a9436407a0646dddf3e3a88433ec5cd22909712f34cf4b15b4e314f5ef078809')
on conflict do nothing;

-- redefinida a partir de 20261006100000_agendamento_v3.sql
create or replace function privado.cfg_v3() returns jsonb
language sql stable security definer set search_path = '' as $$
  -- item 8: a validade do pacote vem de Configurações da Prime (padrão 31 dias)
  select jsonb_set(privado.cfg()
    || jsonb_build_object('regioesAtendidas', coalesce((select jsonb_agg(jsonb_build_object('cidade', r.cidade, 'uf', r.uf, 'taxaCentavos', r.taxa_centavos,
          'sobConsulta', r.sob_consulta, 'ativa', r.ativa) order by r.uf, r.cidade) from public.regioes r), '[]'::jsonb))
    || jsonb_build_object('faixasCep', coalesce((select jsonb_agg(jsonb_build_object('nome', f.nome, 'cepInicio', f.cep_inicio, 'cepFim', f.cep_fim,
          'taxaCentavos', f.taxa_centavos, 'ativa', f.ativa) order by f.cep_inicio, f.id) from public.faixas_cep f), '[]'::jsonb)),
    '{PRECOS,v3,pacote,validadeDias}', to_jsonb(coalesce((privado.cfg_prime() ->> 'pacoteValidadeDias')::int, 31)))
$$;

-- redefinida a partir de 20261210100000_cobrancas_parcial.sql (+ validade)
create or replace function privado.pacote_j(p public.pedidos) returns jsonb
language plpgsql stable set search_path = '' as $$
declare hoje date := (now() at time zone 'America/Sao_Paulo')::date; c public.clientes; g public.pacotes_gestao; cfg jsonb := privado.cfg_pacotes();
  v_ats jsonb; v_cont int; v_feitas int; v_rest int; v_semprof int; v_ini date; v_fim date; v_prox jsonb; v_cargas int; v_imoveis int; v_profs int; v_fixa text;
  v_pago bigint; v_pend bigint; v_venc bigint; v_parc jsonb; v_quit timestamptz; v_bruto bigint; v_desc bigint; v_situ text; v_cob text; v_nf text; v_gestao boolean;
  v_ren text; v_janela int := coalesce((cfg ->> 'cobrancaJanelaDias')::int, 7);
begin
  select * into c from public.clientes where id = p.cliente_id;
  select * into g from public.pacotes_gestao where pedido_id = p.id;
  select count(*) filter (where a.status <> 'cancelado'), count(*) filter (where a.status in ('finalizado', 'avaliado')),
         count(*) filter (where a.status in ('agendado', 'confirmado', 'diarista_a_caminho', 'em_andamento')),
         count(*) filter (where a.status in ('agendado', 'confirmado') and a.diarista_id is null and a.data >= hoje),
         min(a.data) filter (where a.status <> 'cancelado'), max(a.data) filter (where a.status <> 'cancelado'),
         count(distinct a.duracao_minutos) filter (where a.status <> 'cancelado'), count(distinct coalesce(a.endereco_id::text, a.endereco ->> 'logradouro')) filter (where a.status <> 'cancelado'),
         count(distinct a.diarista_id) filter (where a.status <> 'cancelado' and a.diarista_id is not null),
         coalesce(sum(a.valor_dia_centavos) filter (where a.status <> 'cancelado'), 0)
    into v_cont, v_feitas, v_rest, v_semprof, v_ini, v_fim, v_cargas, v_imoveis, v_profs, v_bruto
    from public.atendimentos a where a.pedido_id = p.id;
  select jsonb_build_object('data', a.data, 'horaInicio', a.hora_inicio, 'profissional', d.nome, 'atendimentoId', a.id) into v_prox
    from public.atendimentos a left join public.diaristas d on d.id = a.diarista_id
   where a.pedido_id = p.id and a.status in ('agendado', 'confirmado', 'diarista_a_caminho', 'em_andamento') and a.data >= hoje order by a.data, a.hora_inicio nulls last limit 1;
  select d.nome into v_fixa from public.vinculos_fixos vf join public.diaristas d on d.id = vf.diarista_id where vf.pedido_id = p.id and vf.encerrado_em is null order by vf.vigente_desde desc limit 1;
  -- rodada 30/11 (item 6): o recebido parcialmente conta como pago e sai do saldo; atraso pelo grupo (item 5)
  select coalesce(sum(x.valor_centavos) filter (where x.status = 'confirmado'), 0) + coalesce(sum(privado.recebido_parcial(x.id)) filter (where x.status in ('pendente', 'informado_pelo_cliente')), 0),
         coalesce(sum(x.valor_centavos - privado.recebido_parcial(x.id)) filter (where x.status in ('pendente', 'informado_pelo_cliente')), 0),
         coalesce(sum(x.valor_centavos - privado.recebido_parcial(x.id)) filter (where privado.grupo_cobranca(x.status, x.vence_em, x.envio_em, x.enviado_em, x.valor_centavos - privado.recebido_parcial(x.id), hoje, v_janela) = 'atraso'), 0),
         max(x.confirmado_em) filter (where x.status = 'confirmado')
    into v_pago, v_pend, v_venc, v_quit from public.pagamentos x where x.pedido_id = p.id and x.parcela <> 'hora_extra';
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'parcela', x.parcela, 'valorCentavos', x.valor_centavos, 'status', x.status, 'venceEm', x.vence_em,
           'envioEm', x.envio_em, 'enviadoEm', x.enviado_em, 'metodo', x.metodo, 'formaFaturamento', x.forma_faturamento, 'confirmadoEm', x.confirmado_em, 'informadoEm', x.informado_em,
           'brcode', case when x.status = 'pendente' then x.brcode end,
           'recebidoCentavos', privado.recebido_parcial(x.id), 'saldoCentavos', case when x.status in ('pendente', 'informado_pelo_cliente') then x.valor_centavos - privado.recebido_parcial(x.id) else 0 end,
           'grupo', privado.grupo_cobranca(x.status, x.vence_em, x.envio_em, x.enviado_em, x.valor_centavos - privado.recebido_parcial(x.id), hoje, v_janela)) order by x.vence_em nulls last, x.criado_em), '[]')
    into v_parc from public.pagamentos x where x.pedido_id = p.id and x.parcela <> 'hora_extra';
  v_desc := greatest(v_bruto - coalesce(p.total_centavos, 0), 0);
  -- situação do pacote
  v_situ := case when p.status in ('cancelado', 'recusado') then 'cancelado' when p.status in ('rascunho', 'solicitado', 'disponibilidade_confirmada') then 'a_confirmar'
                 when v_rest = 0 and v_cont > 0 then 'concluido' when v_feitas > 0 then 'em_andamento' else 'contratado' end;
  -- NF (só pra quem fatura): a emitir até registrar; pendente de envio até registrar o envio
  v_nf := case when not coalesce(p.faturamento, false) and not exists (select 1 from public.pagamentos x where x.pedido_id = p.id and x.nf_emitir) then null
               when coalesce(g.nf ->> 'enviadaEm', '') <> '' then 'nf_enviada' when coalesce(g.nf ->> 'numero', '') <> '' then 'nf_pendente_envio' else 'nf_a_emitir' end;
  v_cob := case when v_venc > 0 then 'atraso'
                when exists (select 1 from public.pagamentos x where x.pedido_id = p.id and x.status = 'pendente' and x.enviado_em is not null) then 'enviada'
                when exists (select 1 from public.pagamentos x where x.pedido_id = p.id and x.status = 'pendente' and x.envio_em > hoje) then 'programada'
                when exists (select 1 from public.pagamentos x where x.pedido_id = p.id and x.status = 'pendente') then 'a_enviar' else null end;
  v_ren := case when g.proximo_pedido_id is not null then 'renovado' else coalesce(g.renovacao_situacao, case when v_situ in ('em_andamento', 'contratado', 'concluido') and v_fim is not null and v_fim <= hoje + 10 then 'a_confirmar' end) end;
  -- em gestão: diária futura, pagamento pendente, NF não enviada ou cancelado com cobrança em aberto
  v_gestao := p.status <> 'recusado' and (v_rest > 0 or v_pend > 0 or v_nf in ('nf_a_emitir', 'nf_pendente_envio') or p.status in ('solicitado', 'disponibilidade_confirmada', 'aguardando_pagamento'));
  return jsonb_build_object(
    'id', p.id, 'codigo', privado.codigo_pacote(p), 'numero', p.numero_solicitacao, 'status', p.status, 'situacao', v_situ, 'emGestao', v_gestao,
    'cliente', jsonb_build_object('id', c.id, 'nome', c.nome, 'razaoSocial', c.razao_social, 'tipo', c.tipo, 'alertas', privado.alertas_ativos(c.id)),
    'servico', coalesce(p.pacote ->> 'tipoServico', (select a.servico from public.atendimentos a where a.pedido_id = p.id order by a.sequencia limit 1)),
    'imoveis', v_imoveis, 'frequencia', p.pacote ->> 'frequencia',
    'periodo', jsonb_build_object('inicio', v_ini, 'fim', v_fim, 'contratadas', v_cont, 'realizadas', v_feitas, 'restantes', v_rest,
      'cargaMinutos', case when v_cargas = 1 then (select a.duracao_minutos from public.atendimentos a where a.pedido_id = p.id and a.status <> 'cancelado' limit 1) end,
      'cargaMista', v_cargas > 1, 'proxima', v_prox, 'semProfissional', v_semprof),
    'profissional', jsonb_build_object('modo', case when v_fixa is not null then 'fixa' when v_profs > 1 then 'multiplas' when v_profs = 1 then 'variavel' else 'a_definir' end,
      'nome', coalesce(v_fixa, case when v_profs = 1 then (select d.nome from public.atendimentos a join public.diaristas d on d.id = a.diarista_id where a.pedido_id = p.id and a.status <> 'cancelado' limit 1) end)),
    'financeiro', jsonb_build_object('totalCentavos', coalesce(p.total_centavos, 0), 'brutoCentavos', v_bruto, 'descontoCentavos', v_desc,
      'descontoEspecial', p.condicao_comercial_id is not null, 'pagoCentavos', v_pago, 'saldoCentavos', v_pend, 'vencidoCentavos', v_venc,
      'condicao', case when coalesce(p.faturamento, false) then 'faturamento' else coalesce(p.pacote ->> 'pagamentoPacote', 'integral') end,
      'quitadoEm', case when v_pend = 0 and v_pago > 0 then v_quit end,
      -- item 5: "A cobrar" = cobranças a enviar agora; próximas e em atraso à parte (cada cobrança num grupo só)
      'aCobrar', exists (select 1 from jsonb_array_elements(v_parc) y where y ->> 'grupo' = 'a_enviar'),
      'proximas', exists (select 1 from jsonb_array_elements(v_parc) y where y ->> 'grupo' = 'proximas'),
      'parcelas', v_parc),
    'cobrancaNf', case when v_cob = 'atraso' then 'atraso' when v_nf in ('nf_a_emitir', 'nf_pendente_envio') then v_nf else coalesce(v_cob, v_nf, 'sem_pendencias') end,
    'cobranca', v_cob, 'nf', v_nf, 'nfDados', coalesce(g.nf, '{}'),
    'renovacao', jsonb_build_object('modo', coalesce(g.renovacao_modo, 'manual'), 'situacao', v_ren, 'obs', g.renovacao_obs,
      'proximo', (select jsonb_build_object('id', n.id, 'codigo', privado.codigo_pacote(n), 'status', n.status,
                   'diarias', (select count(*) from public.atendimentos a where a.pedido_id = n.id and a.status <> 'cancelado'),
                   'inicio', (select min(a.data) from public.atendimentos a where a.pedido_id = n.id), 'fim', (select max(a.data) from public.atendimentos a where a.pedido_id = n.id))
                  from public.pedidos n where n.id = g.proximo_pedido_id),
      'anterior', (select jsonb_build_object('id', n.id, 'codigo', privado.codigo_pacote(n)) from public.pedidos n where n.id = g.anterior_pedido_id)),
    'conferencia', coalesce(g.conferencia, '{}'), 'criadoEm', p.criado_em,
    -- item 8: validade de 31 dias (configurável) a partir da primeira diária, com prorrogação autorizada
    'validade', privado.pacote_validade(p));
end $$;

-- redefinida a partir de 20261203100000_pacotes_f.sql (+ prorrogar_validade)
create or replace function public.pacote_acao(p_id uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; pe public.pedidos; g public.pacotes_gestao; a text := p_dados ->> 'acao'; x public.pagamentos; v_canal text; v_data date; j jsonb;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('pacote_acao', s, p_chave, jsonb_build_object('id', p_id, 'd', p_dados)); if r is not null then return r; end if;
  select * into pe from public.pedidos where id = p_id for update;
  if not found or not privado.eh_pacote(pe) then perform privado.erro('NAO_ENCONTRADO', 'Pacote não encontrado'); end if;
  insert into public.pacotes_gestao (pedido_id) values (pe.id) on conflict (pedido_id) do nothing;
  select * into g from public.pacotes_gestao where pedido_id = pe.id for update;
  v_canal := coalesce(nullif(p_dados ->> 'canal', ''), 'whatsapp');
  if v_canal not in ('whatsapp', 'email', 'telefone', 'presencial', 'outro') then perform privado.erro('DADOS_INVALIDOS', 'Canal inválido'); end if;
  if a in ('registrar_envio_cobranca', 'programar_cobranca', 'alterar_vencimento') then
    select * into x from public.pagamentos where id = nullif(p_dados ->> 'pagamentoId', '')::uuid and pedido_id = pe.id for update;
    if not found then perform privado.erro('NAO_ENCONTRADO', 'Cobrança não encontrada neste pacote'); end if;
    -- 7.6: antes de enviar, confere saldo e situação; quitada não reenvia
    if x.status <> 'pendente' then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Esta cobrança não está em aberto (já paga, informada ou cancelada).'); end if;
  end if;
  case a
    when 'registrar_envio_cobranca' then
      -- 8.3: faturado via NF só cobra depois da nota registrada
      if coalesce(pe.faturamento, false) and coalesce(g.nf ->> 'numero', '') = '' then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Registre a NF antes de enviar a cobrança.'); end if;
      update public.pagamentos set enviado_em = now(), atualizado_em = now() where id = x.id;
      perform privado.pacote_evento(pe.id, 'cobranca_enviada', jsonb_build_object('pagamentoId', x.id, 'parcela', x.parcela, 'canal', v_canal, 'valorCentavos', x.valor_centavos), s);
    when 'programar_cobranca' then
      v_data := nullif(p_dados ->> 'data', '')::date;
      if v_data is null or v_data < (now() at time zone 'America/Sao_Paulo')::date then perform privado.erro('DADOS_INVALIDOS', 'Escolha uma data a partir de hoje'); end if;
      update public.pagamentos set envio_em = v_data, atualizado_em = now() where id = x.id;
      perform privado.pacote_evento(pe.id, 'cobranca_programada', jsonb_build_object('pagamentoId', x.id, 'data', v_data), s);
    when 'alterar_vencimento' then
      perform privado.exigir_admin(s);
      v_data := nullif(p_dados ->> 'data', '')::date;
      if v_data is null then perform privado.erro('DADOS_INVALIDOS', 'Informe o novo vencimento'); end if;
      if coalesce(trim(p_dados ->> 'motivo'), '') = '' then perform privado.erro('DADOS_INVALIDOS', 'Informe o motivo', '{"motivo": "Informe o motivo"}'); end if;
      update public.pagamentos set vence_em = v_data, atualizado_em = now() where id = x.id;
      perform privado.pacote_evento(pe.id, 'vencimento_alterado', jsonb_build_object('pagamentoId', x.id, 'de', x.vence_em, 'para', v_data, 'motivo', left(trim(p_dados ->> 'motivo'), 300)), s);
    when 'registrar_envio_conferencia' then
      if coalesce(p_dados ->> 'versao', '') !~ '^[0-9a-f]{6,64}$' then perform privado.erro('DADOS_INVALIDOS', 'Versão da programação inválida'); end if;
      update public.pacotes_gestao set conferencia = jsonb_build_object('versao', p_dados ->> 'versao', 'enviadaEm', now(), 'canal', v_canal, 'por', s ->> 'nome'), atualizado_em = now() where pedido_id = pe.id;
      perform privado.pacote_evento(pe.id, 'conferencia_enviada', jsonb_build_object('versao', p_dados ->> 'versao', 'canal', v_canal), s);
    when 'encaminhar_contador' then
      perform privado.pacote_evento(pe.id, 'contador_encaminhado', jsonb_build_object('canal', v_canal), s);
    when 'registrar_nf' then
      if coalesce(trim(p_dados ->> 'numero'), '') !~ '^[0-9A-Za-z./-]{1,30}$' then perform privado.erro('DADOS_INVALIDOS', 'Informe o número da NF', '{"numero": "Informe o número da NF"}'); end if;
      if nullif(p_dados ->> 'emitidaEm', '') is null then perform privado.erro('DADOS_INVALIDOS', 'Informe a data de emissão', '{"emitidaEm": "Informe a data de emissão"}'); end if;
      j := jsonb_build_object('numero', trim(p_dados ->> 'numero'), 'emitidaEm', (p_dados ->> 'emitidaEm')::date, 'competencia', nullif(left(p_dados ->> 'competencia', 7), ''),
        'valorCentavos', coalesce(nullif(p_dados ->> 'valorCentavos', '')::bigint, pe.total_centavos), 'obs', nullif(left(trim(coalesce(p_dados ->> 'obs', '')), 500), ''), 'registradaEm', now());
      update public.pacotes_gestao set nf = j, atualizado_em = now() where pedido_id = pe.id;
      perform privado.pacote_evento(pe.id, 'nf_registrada', j, s);
    when 'registrar_envio_nf' then
      if coalesce(g.nf ->> 'numero', '') = '' then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Registre a NF antes de enviar.'); end if;
      update public.pacotes_gestao set nf = nf || jsonb_build_object('enviadaEm', now(), 'canal', v_canal), atualizado_em = now() where pedido_id = pe.id;
      perform privado.pacote_evento(pe.id, 'nf_enviada', jsonb_build_object('numero', g.nf ->> 'numero', 'canal', v_canal), s);
    when 'renovacao' then
      if g.proximo_pedido_id is not null then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Este pacote já foi renovado. Consulte o próximo pacote.'); end if;
      if coalesce(p_dados ->> 'modo', g.renovacao_modo) not in ('manual', 'automatica') then perform privado.erro('DADOS_INVALIDOS', 'Modo inválido'); end if;
      if coalesce(p_dados ->> 'situacao', '') <> '' and p_dados ->> 'situacao' not in ('a_confirmar', 'aguardando', 'atendimento_solicitado', 'confirmada', 'pausada', 'nao_renovado') then
        perform privado.erro('DADOS_INVALIDOS', 'Situação inválida');
      end if;
      update public.pacotes_gestao set renovacao_modo = coalesce(nullif(p_dados ->> 'modo', ''), renovacao_modo),
        renovacao_situacao = coalesce(nullif(p_dados ->> 'situacao', ''), renovacao_situacao), renovacao_obs = coalesce(nullif(left(trim(coalesce(p_dados ->> 'obs', '')), 500), ''), renovacao_obs),
        atualizado_em = now() where pedido_id = pe.id;
      perform privado.pacote_evento(pe.id, 'renovacao', jsonb_build_object('modo', p_dados ->> 'modo', 'situacao', p_dados ->> 'situacao', 'canal', p_dados ->> 'canal'), s);
    when 'prorrogar_validade' then
      -- item 8 (complemento 1): prorrogação autorizada, só administração, com nova data, motivo e histórico
      perform privado.exigir_admin(s);
      v_data := nullif(p_dados ->> 'ate', '')::date;
      if v_data is null then perform privado.erro('DADOS_INVALIDOS', 'Informe a nova data de validade'); end if;
      if char_length(trim(coalesce(p_dados ->> 'motivo', ''))) < 3 then perform privado.erro('DADOS_INVALIDOS', 'Informe o motivo da prorrogação'); end if;
      j := privado.pacote_validade(pe);
      if j ->> 'ate' is null then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'A validade começa na primeira diária: este pacote ainda não tem diária agendada.'); end if;
      if v_data <= (j ->> 'ate')::date then perform privado.erro('DADOS_INVALIDOS', 'A nova data precisa ser depois da validade atual'); end if;
      update public.pacotes_gestao set validade_prorrogada_ate = v_data, atualizado_em = now() where pedido_id = pe.id;
      perform privado.pacote_evento(pe.id, 'validade_prorrogada', jsonb_build_object('de', j ->> 'ate', 'para', v_data, 'motivo', left(trim(p_dados ->> 'motivo'), 300)), s);
    else perform privado.erro('DADOS_INVALIDOS', 'Ação desconhecida');
  end case;
  r := jsonb_build_object('ok', true);
  perform privado.idem_gravar('pacote_acao', s, p_chave, jsonb_build_object('id', p_id, 'd', p_dados), r);
  return r;
end $$;
