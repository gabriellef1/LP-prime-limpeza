-- Rodada 30/11/2026, itens 5 (cobranças dos pacotes, resposta 4) e 6 (pagamento parcial, resposta 5). ADITIVA.
-- 5: cada cobrança num grupo só (privado.grupo_cobranca, igual a grupoCobranca em src/domain/cobrancas.js):
--    em atraso (venceu e tem saldo), a enviar (pendente, não enviada, envio devido pela programação/condição comercial;
--    é o que "A cobrar" conta) e próximas (vence dentro da janela, padrão 7 dias, Configurações da Prime).
-- 6: recebimento parcial como registro administrativo excepcional (só administração): valor original, recebido, saldo,
--    quem, quando e observação. Vários parciais somam até quitar; a cobrança continua aberta (status pendente) até o saldo
--    zerar, e só então é quitada pela baixa de sempre (confirmar_pagamento): o parcial NUNCA libera diária. Idempotente pela
--    chave. pacote_j e pacotes_lista redefinidas a partir de 20261203100000_pacotes_f.sql; fin_situacao a partir de 20261204100000.

create table if not exists public.recebimentos_parciais (
  id uuid primary key default gen_random_uuid(),
  pagamento_id uuid not null references public.pagamentos (id),
  valor_centavos bigint not null check (valor_centavos > 0),
  recebido_em date not null,
  observacao text check (observacao is null or char_length(observacao) <= 500),
  registrado_por uuid, registrado_por_nome text,
  chave text not null,
  criado_em timestamptz not null default now(),
  unique (pagamento_id, chave)
);
create index if not exists recebimentos_parciais_pag on public.recebimentos_parciais (pagamento_id);
alter table public.recebimentos_parciais enable row level security;
alter table public.recebimentos_parciais force row level security;
revoke all on public.recebimentos_parciais from public, anon, authenticated;

create or replace function privado.recebido_parcial(p_pagamento uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(r.valor_centavos) from public.recebimentos_parciais r where r.pagamento_id = p_pagamento), 0)::bigint
$$;

create or replace function privado.grupo_cobranca(p_status text, p_vence date, p_envio date, p_enviado timestamptz, p_saldo bigint, p_hoje date, p_janela int) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_status not in ('pendente', 'informado_pelo_cliente') or coalesce(p_saldo, 0) <= 0 then null
    when p_vence is not null and p_vence < p_hoje then 'atraso'
    when p_status <> 'pendente' then null
    when p_enviado is null and (p_envio is null or p_envio <= p_hoje) then 'a_enviar'
    when p_vence is not null and p_vence <= p_hoje + coalesce(p_janela, 7) then 'proximas'
  end
$$;

/** Registra um recebimento menor que a cobrança (só administração). Quando o saldo zera, quita pela baixa de sempre. */
create or replace function public.registrar_recebimento_parcial(p_pagamento uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; g public.pagamentos; v_valor bigint; v_saldo bigint; v_data date; v_obs text;
begin
  perform privado.exigir_prime(s);
  if not privado.eh_prime_admin() then perform privado.erro('ATOR_SEM_PERMISSAO', 'Só a administração registra recebimento parcial'); end if;
  if coalesce(p_chave, '') = '' then perform privado.erro('DADOS_INVALIDOS', 'Chave de idempotência obrigatória'); end if;
  r := privado.idem_ler('recebimentoParcial', s, p_chave, jsonb_build_object('id', p_pagamento, 'dados', p_dados));
  if r is not null then return r; end if;
  select * into g from public.pagamentos where id = p_pagamento for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Cobrança não encontrada'); end if;
  -- conciliação idempotente: a mesma chave nunca grava duas vezes (mesmo se a resposta se perdeu)
  if exists (select 1 from public.recebimentos_parciais x where x.pagamento_id = g.id and x.chave = p_chave) then
    return jsonb_build_object('pagamentoId', g.id, 'recebidoCentavos', privado.recebido_parcial(g.id), 'saldoCentavos', greatest(g.valor_centavos - privado.recebido_parcial(g.id), 0), 'quitada', g.status = 'confirmado');
  end if;
  if g.status not in ('pendente', 'informado_pelo_cliente') then perform privado.erro('PAGAMENTO_NAO_ELEGIVEL', 'Esta cobrança não está em aberto'); end if;
  if not privado.v3_int(p_dados -> 'valorCentavos') then perform privado.erro('DADOS_INVALIDOS', 'Informe o valor recebido'); end if;
  v_valor := (p_dados ->> 'valorCentavos')::bigint;
  v_saldo := g.valor_centavos - privado.recebido_parcial(g.id);
  if v_valor <= 0 then perform privado.erro('DADOS_INVALIDOS', 'Informe o valor recebido'); end if;
  if v_saldo <= 0 then perform privado.erro('DADOS_INVALIDOS', 'Esta cobrança não tem saldo em aberto'); end if;
  if v_valor > v_saldo then perform privado.erro('DADOS_INVALIDOS', 'O valor recebido é maior que o saldo da cobrança'); end if;
  v_data := coalesce(nullif(p_dados ->> 'recebidoEm', '')::date, (now() at time zone 'America/Sao_Paulo')::date);
  if v_data > (now() at time zone 'America/Sao_Paulo')::date then perform privado.erro('DADOS_INVALIDOS', 'A data do recebimento não pode ser futura'); end if;
  v_obs := nullif(left(regexp_replace(trim(coalesce(p_dados ->> 'observacao', '')), '\s+', ' ', 'g'), 500), '');
  insert into public.recebimentos_parciais (pagamento_id, valor_centavos, recebido_em, observacao, registrado_por, registrado_por_nome, chave)
  values (g.id, v_valor, v_data, v_obs, nullif(s ->> 'id', '')::uuid, privado.nome_ator(s), p_chave);
  perform privado.evento('recebimento_parcial', jsonb_build_object('pagamentoId', g.id, 'pedidoId', g.pedido_id), jsonb_build_object('valorCentavos', v_valor, 'saldoCentavos', v_saldo - v_valor));
  -- saldo zerado: quita pela baixa de sempre (libera a diária conforme a regra da cobrança)
  if v_valor = v_saldo then perform public.confirmar_pagamento(g.id, 'rrp:' || p_chave); end if;
  select * into g from public.pagamentos where id = g.id;
  r := jsonb_build_object('pagamentoId', g.id, 'recebidoCentavos', privado.recebido_parcial(g.id), 'saldoCentavos', greatest(g.valor_centavos - privado.recebido_parcial(g.id), 0), 'quitada', g.status = 'confirmado');
  perform privado.idem_gravar('recebimentoParcial', s, p_chave, jsonb_build_object('id', p_pagamento, 'dados', p_dados), r);
  return r;
end $$;

create or replace function public.recebimentos_da_cobranca(p_pagamento uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); g public.pagamentos;
begin
  perform privado.exigir_prime(s);
  select * into g from public.pagamentos where id = p_pagamento;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Cobrança não encontrada'); end if;
  return jsonb_build_object('valorCentavos', g.valor_centavos, 'recebidoCentavos', privado.recebido_parcial(g.id),
    'saldoCentavos', case when g.status in ('pendente', 'informado_pelo_cliente') then greatest(g.valor_centavos - privado.recebido_parcial(g.id), 0) else 0 end, 'status', g.status,
    'recebimentos', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'valorCentavos', r.valor_centavos, 'recebidoEm', r.recebido_em, 'observacao', r.observacao,
        'por', r.registrado_por_nome, 'em', r.criado_em) order by r.criado_em) from public.recebimentos_parciais r where r.pagamento_id = g.id), '[]'));
end $$;

revoke execute on function public.registrar_recebimento_parcial(uuid, jsonb, text), public.recebimentos_da_cobranca(uuid) from public, anon;
grant execute on function public.registrar_recebimento_parcial(uuid, jsonb, text), public.recebimentos_da_cobranca(uuid) to authenticated, service_role;

-- Financeiro da cliente: cobrança com recebimento parcial e ainda no prazo aparece como "parcial" (vencida segue "atraso")
create or replace function privado.fin_situacao(g public.pagamentos, p public.pedidos, hoje date) returns text
language sql stable set search_path = '' as $$
  select case
    when g.status = 'confirmado' then 'pago' when g.status = 'estornado' then 'estornado' when g.status = 'cancelado' or p.status in ('cancelado', 'recusado') and g.status <> 'confirmado' then 'cancelado'
    when (g.parcela = 'faturamento' or coalesce(p.faturamento, false)) and coalesce((select gg.nf ->> 'numero' from public.pacotes_gestao gg where gg.pedido_id = p.id), '') = '' then 'a_faturar'
    when (g.parcela = 'metade_2' and g.marco_data > hoje) or (g.envio_em > hoje and g.enviado_em is null) then 'futura'
    when g.vence_em < hoje then 'atraso' when privado.recebido_parcial(g.id) > 0 then 'parcial' else 'aberto' end
$$;

-- redefinida a partir de 20261203100000_pacotes_f.sql (itens 5 e 6)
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
    'conferencia', coalesce(g.conferencia, '{}'), 'criadoEm', p.criado_em);
end $$;

-- redefinida a partir de 20261203100000_pacotes_f.sql (item 5: próximas, a enviar e em atraso)
create or replace function public.pacotes_lista(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); v_tam int; v_pag int; hoje date := (now() at time zone 'America/Sao_Paulo')::date; v_busca text; v_dig text;
begin
  perform privado.exigir_prime(s);
  p := coalesce(p, '{}');
  v_tam := case when (p ->> 'tamanho') in ('15', '30', '50') then (p ->> 'tamanho')::int else 15 end;
  v_pag := greatest(coalesce(nullif(p ->> 'pagina', '')::int, 1), 1);
  v_busca := privado.sem_acento(lower(trim(coalesce(p ->> 'busca', '')))); v_dig := privado.so_digitos(coalesce(p ->> 'busca', ''));
  return (
    with todos as (
      select pe.id, privado.pacote_j(pe) j from public.pedidos pe
       where privado.eh_pacote(pe) and pe.status <> 'rascunho' and (coalesce(p ->> 'cliente', '') = '' or pe.cliente_id::text = p ->> 'cliente')),
    aba as (select * from todos where coalesce(p ->> 'aba', 'gestao') = 'todas' or ((j ->> 'emGestao')::boolean = (coalesce(p ->> 'aba', 'gestao') = 'gestao'))),
    f as (
      select * from aba
       where (v_busca = '' or privado.sem_acento(lower(j #>> '{cliente,nome}')) like '%' || v_busca || '%' or privado.sem_acento(lower(coalesce(j #>> '{cliente,razaoSocial}', ''))) like '%' || v_busca || '%'
              or lower(j ->> 'codigo') like '%' || v_busca || '%' or (length(v_dig) >= 3 and (j ->> 'numero') like '%' || v_dig || '%')
              or (length(v_dig) >= 4 and exists (select 1 from public.clientes c where c.id = (j #>> '{cliente,id}')::uuid and privado.so_digitos(coalesce(c.documento, '')) like '%' || v_dig || '%'))
              or exists (select 1 from public.atendimentos a where a.pedido_id = aba.id and privado.sem_acento(lower(concat_ws(' ', a.endereco ->> 'logradouro', a.endereco ->> 'bairro', a.endereco ->> 'cidade', a.endereco ->> 'apelido'))) like '%' || v_busca || '%'))
         and (coalesce(p ->> 'indicador', '') = '' or (p ->> 'indicador' = 'gestao' and (j ->> 'emGestao')::boolean) or (p ->> 'indicador' = 'cobrar' and (j #>> '{financeiro,aCobrar}')::boolean)
              or (p ->> 'indicador' = 'proximas' and (j #>> '{financeiro,proximas}')::boolean)
              or (p ->> 'indicador' = 'atraso' and (j #>> '{financeiro,vencidoCentavos}')::bigint > 0) or (p ->> 'indicador' = 'nf' and j ->> 'nf' in ('nf_a_emitir', 'nf_pendente_envio'))
              or (p ->> 'indicador' = 'renovacoes' and j #>> '{renovacao,situacao}' in ('a_confirmar', 'aguardando', 'atendimento_solicitado', 'confirmada'))
              or (p ->> 'indicador' = 'operacional' and ((j #>> '{periodo,semProfissional}')::int > 0 or j ->> 'situacao' = 'a_confirmar')))
         and (coalesce(p ->> 'situacao', '') = '' or j ->> 'situacao' = p ->> 'situacao')
         and (coalesce(p ->> 'servico', '') = '' or j ->> 'servico' = p ->> 'servico')
         and (coalesce(p ->> 'renovacao', '') = '' or j #>> '{renovacao,modo}' = p ->> 'renovacao' or j #>> '{renovacao,situacao}' = p ->> 'renovacao')
         and (coalesce(p ->> 'cobranca', '') = '' or j ->> 'cobrancaNf' = p ->> 'cobranca')
         and (coalesce(p ->> 'profissionalModo', '') = '' or j #>> '{profissional,modo}' = p ->> 'profissionalModo')
         and (coalesce(p ->> 'carga', '') = '' or (j #>> '{periodo,cargaMinutos}')::int = (p ->> 'carga')::int * 60 or (p ->> 'carga' = 'mista' and (j #>> '{periodo,cargaMista}')::boolean))
         and (coalesce(p ->> 'diarias', '') = '' or (j #>> '{periodo,contratadas}')::int = (p ->> 'diarias')::int)
         and (coalesce(p ->> 'desconto', '') = '' or (j #>> '{financeiro,descontoEspecial}')::boolean)
         and (coalesce(p ->> 'de', '') = '' or coalesce((j #>> ('{periodo,' || case when p ->> 'referencia' = 'fim' then 'fim' else 'inicio' end || '}')::text[])::date, hoje) >= (p ->> 'de')::date)
         and (coalesce(p ->> 'ate', '') = '' or coalesce((j #>> ('{periodo,' || case when p ->> 'referencia' = 'fim' then 'fim' else 'inicio' end || '}')::text[])::date, hoje) <= (p ->> 'ate')::date)),
    ord as (
      select f.*, case coalesce(p ->> 'ordem', 'prioridade')
        when 'cliente' then privado.sem_acento(lower(j #>> '{cliente,nome}'))
        when 'periodo' then coalesce(j #>> '{periodo,inicio}', '9999')
        when 'vencimento' then coalesce((select min(x ->> 'venceEm') from jsonb_array_elements(j #> '{financeiro,parcelas}') x where x ->> 'status' = 'pendente'), '9999')
        else lpad((case when (j #>> '{financeiro,vencidoCentavos}')::bigint > 0 then 0 when j ->> 'situacao' = 'a_confirmar' then 1 when (j #>> '{financeiro,aCobrar}')::boolean then 2
                         when j ->> 'nf' in ('nf_a_emitir', 'nf_pendente_envio') then 3 when (j #>> '{periodo,semProfissional}')::int > 0 then 4 else 5 end)::text, 1, '0')
             || coalesce(j #>> '{periodo,proxima,data}', j #>> '{periodo,fim}', '9999') end chave
      from f)
    select jsonb_build_object(
      'indicadores', jsonb_build_object(
        'gestao', (select count(*) from todos where (j ->> 'emGestao')::boolean),
        'cobrar', (select count(*) from todos where (j #>> '{financeiro,aCobrar}')::boolean),
        'cobrarCentavos', coalesce((select sum((x ->> 'saldoCentavos')::bigint) from todos, jsonb_array_elements(j #> '{financeiro,parcelas}') x where x ->> 'grupo' = 'a_enviar'), 0),
        'proximas', (select count(*) from todos where (j #>> '{financeiro,proximas}')::boolean),
        'proximasCentavos', coalesce((select sum((x ->> 'saldoCentavos')::bigint) from todos, jsonb_array_elements(j #> '{financeiro,parcelas}') x where x ->> 'grupo' = 'proximas'), 0),
        'janelaDias', coalesce((privado.cfg_pacotes() ->> 'cobrancaJanelaDias')::int, 7),
        'atraso', (select count(*) from todos where (j #>> '{financeiro,vencidoCentavos}')::bigint > 0),
        'atrasoCentavos', coalesce((select sum((j #>> '{financeiro,vencidoCentavos}')::bigint) from todos), 0),
        'nf', (select count(*) from todos where j ->> 'nf' in ('nf_a_emitir', 'nf_pendente_envio')),
        'renovacoes', (select count(*) from todos where j #>> '{renovacao,situacao}' in ('a_confirmar', 'aguardando', 'atendimento_solicitado', 'confirmada')),
        'renovacoesAutomaticas', (select count(*) from todos where j #>> '{renovacao,situacao}' in ('a_confirmar', 'aguardando', 'atendimento_solicitado', 'confirmada') and j #>> '{renovacao,modo}' = 'automatica'),
        'operacional', (select count(*) from todos where (j #>> '{periodo,semProfissional}')::int > 0 or j ->> 'situacao' = 'a_confirmar')),
      'contagem', jsonb_build_object('gestao', (select count(*) from todos where (j ->> 'emGestao')::boolean), 'historico', (select count(*) from todos where not (j ->> 'emGestao')::boolean)),
      'total', (select count(*) from f),
      'itens', coalesce((select jsonb_agg(x.j order by x.chave, x.j ->> 'codigo') from (select j, chave from ord order by chave, j ->> 'codigo' limit v_tam offset (v_pag - 1) * v_tam) x), '[]'),
      'pagina', v_pag, 'tamanho', v_tam)
  );
end $$;

-- redefinida a partir de 20261204100000_financeiro_g.sql (item 6: parcial nas pendências, no aberto e no atraso pelo saldo)
create or replace function public.perfil_financeiro(p_cliente uuid, p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); hoje date := (now() at time zone 'America/Sao_Paulo')::date; v_de date; v_ate date; v_tam int; v_pag int; v_busca text;
begin
  perform privado.exigir_prime(s);
  if not exists (select 1 from public.clientes where id = p_cliente and anonimizado_em is null) then perform privado.erro('NAO_ENCONTRADO', 'Cliente não encontrada'); end if;
  p := coalesce(p, '{}');
  v_de := nullif(p ->> 'de', '')::date; v_ate := nullif(p ->> 'ate', '')::date;
  v_tam := case when (p ->> 'tamanho') in ('15', '30', '50') then (p ->> 'tamanho')::int when (p ->> 'exportar') = 'true' then 2000 else 15 end;
  v_pag := greatest(coalesce(nullif(p ->> 'pagina', '')::int, 1), 1);
  v_busca := privado.sem_acento(lower(trim(coalesce(p ->> 'busca', ''))));
  return (
    with cob as (
      select g.id, 'cobranca' origem, g.criado_em lancado_em, g.vence_em, g.valor_centavos valor, g.status, g.parcela, g.metodo, g.forma_faturamento, g.confirmado_em, g.brcode, g.atendimento_id, g.pedido_id,
             privado.fin_situacao(g, pe, hoje) situacao, privado.fin_envio(g) envio, pe.modalidade, pe.numero_solicitacao, privado.eh_pacote(pe) pacote,
             (select a.data from public.atendimentos a where a.id = g.atendimento_id) data_diaria, r.forma forma_efetiva, r.pago_em, g.estorno,
             case when g.parcela = 'hora_extra' then 'hora_extra' when g.parcela = 'faturamento' or coalesce(pe.faturamento, false) then 'faturamento'
                  when privado.eh_pacote(pe) then case when g.parcela in ('metade_1', 'metade_2', 'entrada') then 'parcela' else 'pacote' end else 'diaria' end tipo
        from public.pagamentos g join public.pedidos pe on pe.id = g.pedido_id left join public.pagamentos_registros r on r.pagamento_id = g.id
       where pe.cliente_id = p_cliente),
    lan as (
      select l.id, 'lancamento' origem, l.criado_em lancado_em, l.vence_em, l.valor_centavos valor, l.situacao status, l.tipo parcela, null metodo, null forma_faturamento, l.pago_em confirmado_em, null brcode,
             l.atendimento_id, l.pedido_id,
             case when l.situacao = 'pago' then 'pago' when l.situacao = 'cancelado' then 'cancelado' when l.situacao = 'aplicado' then 'aplicado'
                  when l.sentido = 'a_favor_cliente' then 'credito' when l.vence_em < hoje then 'atraso' else 'aberto' end situacao,
             jsonb_build_object('situacao', null) envio, null modalidade, (select x.numero_solicitacao from public.pedidos x where x.id = l.pedido_id) numero_solicitacao, false pacote,
             null::date data_diaria, l.forma forma_efetiva, l.pago_em::date pago_em, null::jsonb estorno, l.tipo tipo
        from public.lancamentos_financeiros l where l.cliente_id = p_cliente),
    -- parcela prevista que ainda não virou cobrança (2ª metade antes da rotina liberar): só "Próxima cobrança", sem linha nova
    prev as (
      select null::uuid id, 'prevista' origem, pe.criado_em lancado_em, (c ->> 'venceEm')::date vence_em, (c ->> 'valorCentavos')::bigint valor, 'previsto' status, c ->> 'parcela' parcela,
             null metodo, null forma_faturamento, null::timestamptz confirmado_em, null brcode, null::uuid atendimento_id, pe.id pedido_id, 'futura' situacao,
             jsonb_build_object('situacao', case when c ->> 'envioEm' is not null then 'programada' end, 'em', c ->> 'envioEm') envio, pe.modalidade, pe.numero_solicitacao, true pacote,
             null::date data_diaria, null forma_efetiva, null::date pago_em, null::jsonb estorno, 'parcela' tipo
        from public.pedidos pe cross join lateral jsonb_array_elements(privado.v3_parcelas_do_pedido(pe)) c
       where pe.cliente_id = p_cliente and pe.status in ('aguardando_pagamento', 'confirmado') and privado.eh_pacote(pe) and pe.pacote ->> 'versao' = '3'
         and not exists (select 1 from public.pagamentos g where g.pedido_id = pe.id and g.parcela = c ->> 'parcela')),
    tudo as (select * from cob union all select * from lan union all select * from prev),
    f as (
      select * from tudo
       where (v_de is null or coalesce(case when p ->> 'referencia' = 'lancamento' then lancado_em::date when p ->> 'referencia' = 'pagamento' then coalesce(pago_em, confirmado_em::date) else vence_em end, lancado_em::date) >= v_de)
         and (v_ate is null or coalesce(case when p ->> 'referencia' = 'lancamento' then lancado_em::date when p ->> 'referencia' = 'pagamento' then coalesce(pago_em, confirmado_em::date) else vence_em end, lancado_em::date) <= v_ate)
         and (coalesce(p ->> 'rapido', 'extrato') = 'extrato' or (p ->> 'rapido' = 'pendencias' and situacao in ('aberto', 'atraso', 'parcial')) or (p ->> 'rapido' = 'proximas' and situacao = 'futura')
              or (p ->> 'rapido' = 'faturamentos' and (tipo = 'faturamento' or situacao = 'a_faturar')))
         and (coalesce(p ->> 'situacao', '') = '' or situacao = p ->> 'situacao')
         and (coalesce(p ->> 'tipo', '') = '' or tipo = p ->> 'tipo')
         and (coalesce(p ->> 'envio', '') = '' or envio ->> 'situacao' = p ->> 'envio')
         and (coalesce(p ->> 'forma', '') = '' or coalesce(forma_efetiva, forma_faturamento, metodo) = p ->> 'forma')
         and (coalesce(p ->> 'pacote', '') = '' or pedido_id::text = p ->> 'pacote')
         and (coalesce(p ->> 'vencidos', '') = '' or (p ->> 'vencidos' = 'vencidos' and situacao = 'atraso') or (p ->> 'vencidos' = 'futuros' and vence_em >= hoje))
         and (v_busca = '' or lower(coalesce(numero_solicitacao::text, '')) like '%' || v_busca || '%' or privado.sem_acento(lower(tipo || ' ' || parcela)) like '%' || v_busca || '%'))
    select jsonb_build_object(
      'indicadores', jsonb_build_object(
        'pagoCentavos', coalesce((select sum(valor) from tudo where situacao = 'pago' and (v_de is null or coalesce(pago_em, confirmado_em::date) >= v_de) and (v_ate is null or coalesce(pago_em, confirmado_em::date) <= v_ate)), 0),
        'abertoCentavos', coalesce((select sum(valor - case when origem = 'cobranca' then privado.recebido_parcial(id) else 0 end) from tudo where situacao in ('aberto', 'parcial')), 0),
        'atrasoCentavos', coalesce((select sum(valor - case when origem = 'cobranca' then privado.recebido_parcial(id) else 0 end) from tudo where situacao = 'atraso'), 0),
        'proximasCentavos', coalesce((select sum(valor) from tudo where situacao = 'futura'), 0), 'proximas', (select count(*) from tudo where situacao = 'futura'),
        'aFaturarCentavos', coalesce((select sum(valor) from tudo where situacao = 'a_faturar'), 0), 'aFaturar', (select count(*) from tudo where situacao = 'a_faturar'),
        'creditoCentavos', coalesce((select sum(valor) from tudo where situacao = 'credito'), 0)),
      'total', (select count(*) from f),
      'itens', coalesce((select jsonb_agg(x.j order by x.o1 desc nulls last, x.o2 desc) from (
        select coalesce(f.vence_em, f.lancado_em::date) o1, f.lancado_em o2, jsonb_build_object('id', f.id, 'origem', f.origem, 'tipo', f.tipo, 'parcela', f.parcela,
          'referencia', case when f.pacote then 'PCT-' || lpad(coalesce(f.numero_solicitacao, 0)::text, 5, '0') when f.numero_solicitacao is not null then 'Solicitação nº ' || f.numero_solicitacao end,
          'dataDiaria', f.data_diaria, 'lancadoEm', f.lancado_em, 'venceEm', f.vence_em, 'valorCentavos', f.valor, 'situacao', f.situacao, 'envio', f.envio,
          'formaPrevista', coalesce(f.forma_faturamento, case when f.origem = 'cobranca' then 'pix' end), 'formaEfetiva', case when f.situacao = 'pago' then coalesce(f.forma_efetiva, case when f.metodo = 'manual' then null else f.metodo end) end,
          'pagoEm', coalesce(f.pago_em, f.confirmado_em::date), 'brcode', case when f.situacao in ('aberto', 'atraso', 'parcial') then f.brcode end,
          'recebidoCentavos', case when f.origem = 'cobranca' then privado.recebido_parcial(f.id) else 0 end, 'pedidoId', f.pedido_id, 'atendimentoId', f.atendimento_id,
          'estorno', f.estorno, 'pacote', f.pacote, 'descricao', case when f.origem = 'lancamento' then (select l.descricao from public.lancamentos_financeiros l where l.id = f.id) end) j
          from f order by coalesce(f.vence_em, f.lancado_em::date) desc nulls last, f.lancado_em desc limit v_tam offset (v_pag - 1) * v_tam) x), '[]'),
      'pagina', v_pag, 'tamanho', v_tam,
      'tratativasPendentes', (select count(*) from public.tratativas_financeiras t where t.cliente_id = p_cliente and t.situacao = 'pendente')));
end $$;
