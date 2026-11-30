-- Autoagendamento definitivo, fase C (29/11/2026). Parte 1: autorização excepcional de CEP (3.2).
-- Aditiva: tabela nova autorizacoes_cep (RLS forçada, sem policy: só RPC); funções redefinidas a partir da última definição
-- (privado.cotar_v3 de 20261124100000, privado.v3_contexto de 20261017100000, public.solicitar_v3 de 20261128100000).
-- Regras: código individual, preso à cliente (CPF/CNPJ do cadastro) e ao CEP; validade de 24 horas; uso único; só o hash é
-- guardado; tentativas limitadas; a mesma resposta pra código errado, vencido ou de outra pessoa. Não libera a região.

create table if not exists public.autorizacoes_cep (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes (id),
  cep text not null check (cep ~ '^[0-9]{8}$'),
  cidade text check (cidade is null or char_length(cidade) <= 80),
  uf text check (uf is null or char_length(uf) = 2),
  bairro text check (bairro is null or char_length(bairro) <= 80),
  situacao text not null default 'solicitada' check (situacao in ('solicitada', 'codigo_gerado', 'validada', 'usada', 'expirada', 'cancelada')),
  taxa_centavos bigint check (taxa_centavos is null or taxa_centavos between 0 and 100000),
  codigo_hash text check (codigo_hash is null or codigo_hash ~ '^[0-9a-f]{64}$'),
  tentativas int not null default 0 check (tentativas >= 0),
  expira_em timestamptz,
  gerado_por uuid,
  gerado_em timestamptz,
  validado_em timestamptz,
  validado_ticket text, -- hash do ticket que conferiu o código (null = cliente logada): sem login, só esse ticket usa
  usado_em timestamptz,
  usado_pedido uuid references public.pedidos (id),
  criado_em timestamptz not null default now(),
  ficticio boolean not null default false,
  check (situacao = 'solicitada' or situacao = 'cancelada' or (codigo_hash is not null and taxa_centavos is not null and expira_em is not null))
);
alter table public.autorizacoes_cep add column if not exists validado_ticket text;
create index if not exists autorizacoes_cep_cliente on public.autorizacoes_cep (cliente_id, cep);
-- uma em andamento por cliente e CEP (pedir de novo devolve a mesma)
create unique index if not exists autorizacoes_cep_aberta on public.autorizacoes_cep (cliente_id, cep) where situacao in ('solicitada', 'codigo_gerado', 'validada');
alter table public.autorizacoes_cep enable row level security;
alter table public.autorizacoes_cep force row level security;
revoke all on public.autorizacoes_cep from public, anon, authenticated;

/** Quem pede: a cliente logada ou o ticket do cadastro (mesma regra do cotar/solicitar). */
create or replace function privado.cep_quem(p_dados jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator();
begin
  if s ->> 'ator' = 'cliente' and s ->> 'id' is not null then return jsonb_build_object('modo', 'logada', 'clienteId', s ->> 'id'); end if;
  return privado.v3_quem(p_dados ->> 'ticket');
end $$;

/** A autorização conferida é de quem conferiu: a cliente logada, ou o mesmo ticket que apresentou o código. */
create or replace function privado.autorizacao_minha(a public.autorizacoes_cep, q jsonb) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(q ->> 'modo' = 'logada' or (a.validado_ticket is not null and a.validado_ticket = q ->> 'ticketHash'), false)
$$;

/** "Entrei em contato com a Prime": registra (ou devolve) o pedido de autorização desse CEP. Nada de endereço completo. */
create or replace function public.solicitar_autorizacao_cep(p_dados jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare q jsonb := privado.cep_quem(p_dados); v_cep text := privado.so_digitos(p_dados ->> 'cep'); a public.autorizacoes_cep;
begin
  if q is null then perform privado.erro('ATOR_SEM_PERMISSAO', 'Identifique-se para continuar'); end if;
  if v_cep !~ '^[0-9]{8}$' then perform privado.erro('DADOS_INVALIDOS', 'Informe o CEP com 8 números'); end if;
  -- código vencido (gerado ou já conferido e não usado) sai do caminho: a cliente pede de novo
  update public.autorizacoes_cep set situacao = 'expirada' where cliente_id = (q ->> 'clienteId')::uuid and cep = v_cep and situacao in ('codigo_gerado', 'validada') and expira_em <= now();
  select * into a from public.autorizacoes_cep where cliente_id = (q ->> 'clienteId')::uuid and cep = v_cep and situacao in ('solicitada', 'codigo_gerado', 'validada');
  if not found then
    insert into public.autorizacoes_cep (cliente_id, cep, cidade, uf, bairro, ficticio)
    values ((q ->> 'clienteId')::uuid, v_cep, left(nullif(trim(p_dados ->> 'cidade'), ''), 80), upper(left(nullif(trim(p_dados ->> 'uf'), ''), 2)), left(nullif(trim(p_dados ->> 'bairro'), ''), 80),
            coalesce((select ficticio from public.clientes where id = (q ->> 'clienteId')::uuid), false))
    on conflict do nothing returning * into a;
    if a.id is null then select * into a from public.autorizacoes_cep where cliente_id = (q ->> 'clienteId')::uuid and cep = v_cep and situacao in ('solicitada', 'codigo_gerado', 'validada'); end if;
  end if;
  -- 'validada' só pra quem conferiu o código (a sessão da cliente ou o mesmo ticket); pra outro, segue pedindo o código
  return jsonb_build_object('id', a.id, 'situacao', case when a.situacao = 'validada' and privado.autorizacao_minha(a, q) then 'validada' else 'solicitada' end,
    'taxaCentavos', case when a.situacao = 'validada' and privado.autorizacao_minha(a, q) then a.taxa_centavos end);
end $$;
revoke execute on function public.solicitar_autorizacao_cep(jsonb) from public;
grant execute on function public.solicitar_autorizacao_cep(jsonb) to anon, authenticated, service_role;

/**
 * Confere o código. Resposta igual pra errado, vencido, já usado ou de outra pessoa ('CODIGO_INVALIDO'); 5 tentativas por
 * autorização (a 6ª bloqueia mesmo com o código certo). Certo: a autorização fica 'validada' pra essa cliente e esse CEP.
 */
create or replace function public.validar_codigo_cep(p_dados jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare q jsonb := privado.cep_quem(p_dados); v_cep text := privado.so_digitos(p_dados ->> 'cep'); v_cod text := upper(regexp_replace(coalesce(p_dados ->> 'codigo', ''), '[^A-Za-z0-9]', '', 'g'));
        a public.autorizacoes_cep;
begin
  if q is null then perform privado.erro('ATOR_SEM_PERMISSAO', 'Identifique-se para continuar'); end if;
  select * into a from public.autorizacoes_cep where cliente_id = (q ->> 'clienteId')::uuid and cep = v_cep and situacao in ('codigo_gerado', 'validada') for update;
  if found and a.situacao = 'validada' and a.expira_em > now() and privado.autorizacao_minha(a, q) then return jsonb_build_object('ok', true, 'taxaCentavos', a.taxa_centavos); end if;
  if found and a.situacao = 'validada' then return jsonb_build_object('ok', false, 'erro', 'CODIGO_INVALIDO'); end if;
  if not found or a.expira_em <= now() or a.tentativas >= 5 or a.codigo_hash is distinct from encode(extensions.digest(v_cod || ':' || a.id::text, 'sha256'), 'hex') then
    if found then update public.autorizacoes_cep set tentativas = tentativas + 1 where id = a.id; end if;
    -- a tentativa conta mesmo com o erro: a transação não pode ser desfeita (sem raise), a resposta é um objeto com erro
    return jsonb_build_object('ok', false, 'erro', 'CODIGO_INVALIDO');
  end if;
  update public.autorizacoes_cep set situacao = 'validada', validado_em = now(), tentativas = tentativas + 1, validado_ticket = q ->> 'ticketHash' where id = a.id returning * into a;
  return jsonb_build_object('ok', true, 'taxaCentavos', a.taxa_centavos);
end $$;
revoke execute on function public.validar_codigo_cep(jsonb) from public;
grant execute on function public.validar_codigo_cep(jsonb) to anon, authenticated, service_role;

/** Pendentes pra equipe ("Precisa de você"): cliente, WhatsApp, CEP, cidade, adicional e situação. */
create or replace function public.autorizacoes_cep_pendentes() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator();
begin
  perform privado.exigir_prime(s);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'cliente', c.nome, 'telefone', c.telefone, 'cep', a.cep, 'cidade', a.cidade, 'uf', a.uf, 'bairro', a.bairro,
      'situacao', case when a.situacao = 'codigo_gerado' and a.expira_em <= now() then 'expirada' else a.situacao end, 'taxaCentavos', a.taxa_centavos,
      'expiraEm', a.expira_em, 'criadoEm', a.criado_em) order by a.criado_em), '[]')
    from public.autorizacoes_cep a join public.clientes c on c.id = a.cliente_id
   where a.situacao in ('solicitada', 'codigo_gerado'));
end $$;
revoke execute on function public.autorizacoes_cep_pendentes() from public, anon;
grant execute on function public.autorizacoes_cep_pendentes() to authenticated, service_role;

/** A equipe define o adicional e gera o código (devolvido UMA vez; o banco guarda só o hash). Gerar de novo troca o código. */
create or replace function public.gerar_codigo_cep(p_id uuid, p_dados jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); a public.autorizacoes_cep; v_cod text := ''; v_alf text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; b bytea := extensions.gen_random_bytes(8); i int;
begin
  perform privado.exigir_prime(s);
  if not privado.v3_int(p_dados -> 'taxaCentavos') or (p_dados ->> 'taxaCentavos')::bigint not between 0 and 100000 then
    perform privado.erro('DADOS_INVALIDOS', 'Adicional regional: de R$ 0,00 a R$ 1.000,00');
  end if;
  select * into a from public.autorizacoes_cep where id = p_id for update;
  if not found or a.situacao not in ('solicitada', 'codigo_gerado') then perform privado.erro('NAO_ENCONTRADO', 'Autorização não encontrada ou já resolvida'); end if;
  for i in 0..7 loop v_cod := v_cod || substr(v_alf, 1 + (get_byte(b, i) % 32), 1); end loop;
  update public.autorizacoes_cep set situacao = 'codigo_gerado', taxa_centavos = (p_dados ->> 'taxaCentavos')::bigint, tentativas = 0,
    codigo_hash = encode(extensions.digest(v_cod || ':' || a.id::text, 'sha256'), 'hex'), expira_em = now() + interval '24 hours', gerado_por = auth.uid(), gerado_em = now()
   where id = p_id returning * into a;
  return jsonb_build_object('id', a.id, 'codigo', v_cod, 'expiraEm', a.expira_em, 'taxaCentavos', a.taxa_centavos);
end $$;
revoke execute on function public.gerar_codigo_cep(uuid, jsonb) from public, anon;
grant execute on function public.gerar_codigo_cep(uuid, jsonb) to authenticated, service_role;

create or replace function public.cancelar_autorizacao_cep(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); a public.autorizacoes_cep;
begin
  perform privado.exigir_prime(s);
  update public.autorizacoes_cep set situacao = 'cancelada' where id = p_id and situacao in ('solicitada', 'codigo_gerado', 'validada') returning * into a;
  if a.id is null then perform privado.erro('NAO_ENCONTRADO', 'Autorização não encontrada ou já resolvida'); end if;
  return jsonb_build_object('id', a.id, 'situacao', a.situacao);
end $$;
revoke execute on function public.cancelar_autorizacao_cep(uuid) from public, anon;
grant execute on function public.cancelar_autorizacao_cep(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- 22: rascunho recuperável no servidor
-- Um rascunho ATIVO por cliente (o pré-cadastro do fluxo, que só conta como cliente depois do primeiro envio). Salvo a cada
-- etapa válida, com a etapa alcançada. Ler só com identidade verificada: sessão (login) ou o ticket NOVO do próprio aparelho;
-- o ticket de um CPF já cadastrado (sem login) não lê nem grava. CPF e nascimento nunca entram (o servidor rejeita as chaves).
create table if not exists public.rascunhos_agendamento (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes (id),
  etapa text not null check (etapa in ('servico', 'identificacao', 'cadastro', 'endereco', 'local', 'modalidade', 'datas', 'configuracao', 'revisao')),
  etapa_indice int not null check (etapa_indice between 1 and 9),
  dados jsonb not null check (jsonb_typeof(dados) = 'object' and octet_length(dados::text) <= 60000),
  situacao text not null default 'ativo' check (situacao in ('ativo', 'concluido', 'descartado')),
  iniciado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  concluido_em timestamptz,
  pedido_id uuid references public.pedidos (id),
  ficticio boolean not null default false
);
create unique index if not exists rascunhos_agendamento_ativo on public.rascunhos_agendamento (cliente_id) where situacao = 'ativo';
create index if not exists rascunhos_agendamento_atualizado on public.rascunhos_agendamento (atualizado_em) where situacao = 'ativo';
alter table public.rascunhos_agendamento enable row level security;
alter table public.rascunhos_agendamento force row level security;
revoke all on public.rascunhos_agendamento from public, anon, authenticated;

/** Quem pode ler/gravar o rascunho: sessão de cliente ou ticket do cadastro NOVO (nunca o vinculado). */
create or replace function privado.rascunho_quem(p_dados jsonb) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare q jsonb := privado.cep_quem(p_dados);
begin
  if q is null or q ->> 'modo' not in ('logada', 'novo') then return null; end if;
  return (q ->> 'clienteId')::uuid;
end $$;

create or replace function public.salvar_rascunho(p_dados jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_cli uuid := privado.rascunho_quem(p_dados); v_etapa text := p_dados ->> 'etapa'; v_d jsonb := p_dados -> 'rascunho'; r public.rascunhos_agendamento;
        etapas text[] := array['servico', 'identificacao', 'cadastro', 'endereco', 'local', 'modalidade', 'datas', 'configuracao', 'revisao'];
begin
  if v_cli is null then perform privado.erro('ATOR_SEM_PERMISSAO', 'Identifique-se para salvar o rascunho'); end if;
  if not (v_etapa = any(etapas)) then perform privado.erro('DADOS_INVALIDOS', 'Etapa inválida'); end if;
  if jsonb_typeof(v_d) is distinct from 'object' or octet_length(v_d::text) > 60000 then perform privado.erro('DADOS_INVALIDOS', 'Rascunho inválido'); end if;
  -- CPF e data de nascimento nunca ficam no rascunho, nem o ticket
  v_d := v_d - 'cpf' - 'dataNascimento' - 'ticket' - 'ticketEm' - 'chaveCadastro';
  update public.rascunhos_agendamento set etapa = v_etapa, etapa_indice = array_position(etapas, v_etapa), dados = v_d, atualizado_em = now()
   where cliente_id = v_cli and situacao = 'ativo' returning * into r;
  if r.id is null then
    insert into public.rascunhos_agendamento (cliente_id, etapa, etapa_indice, dados, ficticio)
    values (v_cli, v_etapa, array_position(etapas, v_etapa), v_d, coalesce((select ficticio from public.clientes where id = v_cli), false))
    on conflict (cliente_id) where situacao = 'ativo' do update set etapa = excluded.etapa, etapa_indice = excluded.etapa_indice, dados = excluded.dados, atualizado_em = now()
    returning * into r;
  end if;
  return jsonb_build_object('id', r.id, 'etapa', r.etapa, 'atualizadoEm', r.atualizado_em);
end $$;
revoke execute on function public.salvar_rascunho(jsonb) from public;
grant execute on function public.salvar_rascunho(jsonb) to anon, authenticated, service_role;

create or replace function public.meu_rascunho(p_dados jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_cli uuid := privado.rascunho_quem(p_dados); r public.rascunhos_agendamento;
begin
  if v_cli is null then return null; end if;
  select * into r from public.rascunhos_agendamento where cliente_id = v_cli and situacao = 'ativo';
  if not found then return null; end if;
  return jsonb_build_object('id', r.id, 'etapa', r.etapa, 'dados', r.dados, 'iniciadoEm', r.iniciado_em, 'atualizadoEm', r.atualizado_em);
end $$;
revoke execute on function public.meu_rascunho(jsonb) from public;
grant execute on function public.meu_rascunho(jsonb) to anon, authenticated, service_role;

/** "Iniciar nova solicitação": o rascunho anterior sai (descartado, preservado no histórico; não é apagado). */
create or replace function public.descartar_rascunho(p_dados jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_cli uuid := privado.rascunho_quem(p_dados);
begin
  if v_cli is null then perform privado.erro('ATOR_SEM_PERMISSAO', 'Identifique-se'); end if;
  update public.rascunhos_agendamento set situacao = 'descartado', atualizado_em = now() where cliente_id = v_cli and situacao = 'ativo';
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.descartar_rascunho(jsonb) from public;
grant execute on function public.descartar_rascunho(jsonb) to anon, authenticated, service_role;

create or replace function privado.v3_contexto(q jsonb, p_cupom text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_cli uuid := (q ->> 'clienteId')::uuid; v_cup public.cupons; v_cond public.condicoes_comerciais; v_fat public.faturamento_empresarial;
        v_ctx jsonb := jsonb_build_object('hoje', to_char(privado.hoje_sp(), 'YYYY-MM-DD')); v_primeira boolean := false; v_usos int;
begin
  if v_cli is not null then
    v_primeira := not exists (select 1 from public.pedidos p where p.cliente_id = v_cli and p.status in ('disponibilidade_confirmada', 'aguardando_pagamento', 'confirmado', 'concluido'))
              and coalesce((select origem from public.clientes where id = v_cli), '') <> 'importado';
  end if;
  v_ctx := v_ctx || jsonb_build_object('primeiraContratacao', v_primeira);
  if coalesce(trim(p_cupom), '') <> '' then
    select * into v_cup from public.cupons where codigo = upper(trim(p_cupom));
    if found then
      select count(*) into v_usos from public.cupons_uso u where u.cupom_id = v_cup.id;
      v_ctx := v_ctx || jsonb_build_object('cupom', jsonb_build_object('codigo', v_cup.codigo, 'tipo', v_cup.tipo, 'valor', v_cup.valor,
        'modalidades', to_jsonb(v_cup.modalidades), 'primeiraContratacao', v_cup.primeira_contratacao, 'validoAte', to_char(v_cup.valido_ate, 'YYYY-MM-DD'),
        'ativo', v_cup.ativo, 'esgotado', v_cup.limite_de_uso is not null and v_usos >= v_cup.limite_de_uso, 'acumula', v_cup.acumula, '_id', v_cup.id));
    end if;
  end if;
  if q ->> 'modo' = 'logada' then
    select * into v_cond from public.condicoes_comerciais c where c.cliente_id = v_cli and c.ativa;
    if found then
      v_ctx := v_ctx || jsonb_build_object('condicao', jsonb_build_object('tipo', v_cond.tipo, 'valor', v_cond.valor, 'modalidades', to_jsonb(v_cond.modalidades),
        'quantidadeMinima', v_cond.quantidade_minima, 'validade', v_cond.validade, 'validoAte', to_char(v_cond.valido_ate, 'YYYY-MM-DD'), 'acumula', v_cond.acumula,
        'consumida', v_cond.consumida_em is not null, 'ativa', v_cond.ativa, '_id', v_cond.id));
    end if;
    select * into v_fat from public.faturamento_empresarial f where f.cliente_id = v_cli and f.autorizado;
    if found and (select tipo from public.clientes where id = v_cli) = 'empresa' then
      v_ctx := v_ctx || jsonb_build_object('faturamento', jsonb_build_object('prazoDias', v_fat.prazo_dias, 'forma', v_fat.forma, 'nf', v_fat.nf));
    end if;
  end if;
  -- definitivo 3.2: autorizações excepcionais de CEP já conferidas (código válido), ainda não usadas e no prazo
  if v_cli is not null then
    v_ctx := v_ctx || jsonb_build_object('autorizacoesCep', (select coalesce(jsonb_object_agg(a.cep, a.taxa_centavos), '{}') from public.autorizacoes_cep a
      where a.cliente_id = v_cli and a.situacao = 'validada' and a.expira_em > now() and privado.autorizacao_minha(a, q)));
  end if;
  return v_ctx;
end $$;

create or replace function privado.cotar_v3(p jsonb, ctx jsonb, cfg0 jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  cfg jsonb; P0 jsonb := cfg0 -> 'PRECOS'; V jsonb := cfg0 #> '{PRECOS,v3}';
  erros text[] := privado.v3_validar_pedido(p, cfg0); hoje date := (ctx ->> 'hoje')::date; modal text := p ->> 'modalidade';
  v_agora text := case when coalesce(ctx ->> 'agora', '') ~ '^([01][0-9]|2[0-3]):([0-5][0-9])$' then ctx ->> 'agora' end;
  probs jsonb := '[]'; ats jsonb := '[]'; r record; seq int := 0; motivo text; reg jsonb; tipo jsonb; itens jsonb; base bigint;
  sab boolean; fer boolean; tx jsonb; rec jsonb; recomendada int; valor bigint; subtotal bigint := 0; qtd int; desc_qtd bigint;
  cupom jsonb := null; av jsonb; c jsonb := ctx -> 'cupom'; valor_cupom bigint := 0; base_cupom bigint; cond jsonb := null; valor_esp bigint := 0;
  cand jsonb := '[]'; sem_esp jsonb; restante bigint; descontos jsonb := '[]'; d jsonb; cc bigint; datas text[];
begin
  if cardinality(erros) > 0 then perform privado.erro('DADOS_INVALIDOS', array_to_string(erros, '; '), to_jsonb(erros)); end if;
  -- 16.1: o autoagendamento tem a própria antecedência (mesmo dia); as outras regras de data são as do calendário
  cfg := privado.cfg_agenda(case when privado.v3_int(V -> 'antecedenciaMinimaDias')
    then jsonb_set(cfg0, '{regrasCalendario}', coalesce(cfg0 -> 'regrasCalendario', '{}') || jsonb_build_object('antecedenciaMinimaDias', (V ->> 'antecedenciaMinimaDias')::int))
    else cfg0 end);
  for r in select y a, o - 1 i from jsonb_array_elements(p -> 'atendimentos') with ordinality t(y, o)
            order by y ->> 'data', y ->> 'horaInicio', o loop
    seq := seq + 1;
    motivo := privado.motivo_data(r.a -> 'data', hoje, cfg);
    if motivo is not null then probs := probs || jsonb_build_object('sequencia', seq, 'data', r.a ->> 'data', 'motivo', motivo);
    elsif not (r.a ->> 'horaInicio') = any(privado.v3_horarios((r.a ->> 'duracaoHoras')::int, (r.a ->> 'data')::date, cfg0)) then
      probs := probs || jsonb_build_object('sequencia', seq, 'data', r.a ->> 'data', 'motivo',
        'horário ' || (r.a ->> 'horaInicio') || ' fora do horário de atendimento para ' || (r.a ->> 'duracaoHoras') || ' horas');
    elsif (r.a ->> 'data')::date = hoje and v_agora is not null and (r.a ->> 'horaInicio') <= v_agora then
      probs := probs || jsonb_build_object('sequencia', seq, 'data', r.a ->> 'data', 'motivo',
        'o horário ' || (r.a ->> 'horaInicio') || ' já passou. Escolha um horário mais tarde ou outra data');
    end if;
    reg := privado.v3_regiao(r.a -> 'endereco', cfg0);
    -- definitivo 3.2: CEP fora da cobertura automática com autorização excepcional válida (código já conferido) entra com o
    -- adicional regional definido pela equipe; só esse CEP, só pra essa cliente
    if (reg is null or coalesce((reg ->> 'sobConsulta')::boolean, false)) and (ctx -> 'autorizacoesCep') ? privado.so_digitos(r.a #>> '{endereco,cep}') then
      reg := jsonb_build_object('nome', 'Adicional regional autorizado', 'taxaCentavos', (ctx -> 'autorizacoesCep' ->> privado.so_digitos(r.a #>> '{endereco,cep}'))::bigint);
    end if;
    if reg is null then perform privado.erro('REGIAO_NAO_ATENDIDA', 'Ainda não realizamos agendamentos automáticos nessa região (' || coalesce(nullif(r.a #>> '{endereco,cidade}', ''), 'CEP') || ')'); end if;
    if coalesce((reg ->> 'sobConsulta')::boolean, false) then perform privado.erro('REGIAO_SOB_CONSULTA', (reg ->> 'nome') || ': atendimento sob consulta. Fale com a Prime pelo WhatsApp.'); end if;
    tipo := P0 -> 'tiposServico' -> (r.a ->> 'servico');
    itens := jsonb_build_array(jsonb_build_object('codigo', 'diaria', 'descricao', 'Diária de ' || (r.a ->> 'duracaoHoras') || ' horas',
      'centavos', (P0 -> 'duracoes' -> (r.a ->> 'duracaoHoras') ->> 'centavos')::bigint));
    if coalesce((tipo ->> 'centavos')::bigint, 0) > 0 then
      itens := itens || jsonb_build_object('codigo', 'servico:' || (r.a ->> 'servico'), 'descricao', tipo ->> 'nome', 'centavos', (tipo ->> 'centavos')::bigint);
    end if;
    select sum((x ->> 'centavos')::bigint) into base from jsonb_array_elements(itens) x;
    sab := privado.dia_semana((r.a ->> 'data')::date) = 6;
    fer := coalesce((cfg0 -> 'feriados') @> to_jsonb(r.a ->> 'data'), false);
    tx := jsonb_build_object(
      'sabado', case when sab and (not fer or coalesce((V #>> '{taxas,acumulaSabadoFeriado}')::boolean, false)) then (V #>> '{taxas,sabadoCentavos}')::bigint else 0 end,
      'feriado', case when fer then (V #>> '{taxas,feriadoCentavos}')::bigint else 0 end,
      'refeicao', case when (r.a -> 'localRefeicao') = 'true' then 0 else (V #>> '{taxas,semRefeicaoCentavos}')::bigint end,
      'deslocamento', coalesce((reg ->> 'taxaCentavos')::bigint, 0));
    if (tx ->> 'sabado')::bigint > 0 then itens := itens || jsonb_build_object('codigo', 'sabado', 'descricao', 'Sábado', 'centavos', (tx ->> 'sabado')::bigint); end if;
    if (tx ->> 'feriado')::bigint > 0 then itens := itens || jsonb_build_object('codigo', 'feriado', 'descricao', 'Feriado', 'centavos', (tx ->> 'feriado')::bigint); end if;
    if (tx ->> 'refeicao')::bigint > 0 then itens := itens || jsonb_build_object('codigo', 'sem_refeicao', 'descricao', 'Sem local para aquecer refeição', 'centavos', (tx ->> 'refeicao')::bigint); end if;
    if (tx ->> 'deslocamento')::bigint > 0 then itens := itens || jsonb_build_object('codigo', 'deslocamento', 'descricao', 'Deslocamento (' || (reg ->> 'nome') || ')', 'centavos', (tx ->> 'deslocamento')::bigint); end if;
    rec := case when privado.tem_valor(r.a -> 'caracteristicas') then privado.v3_recomendar(r.a ->> 'servico', r.a -> 'caracteristicas', p ->> 'segmento', cfg0) end;
    recomendada := (rec ->> 'horas')::int;
    select sum((x ->> 'centavos')::bigint) into valor from jsonb_array_elements(itens) x;
    ats := ats || jsonb_build_object('sequencia', seq, 'posicao', r.i, 'servico', r.a ->> 'servico', 'data', r.a ->> 'data', 'horaInicio', r.a ->> 'horaInicio',
      'duracaoMinutos', (r.a ->> 'duracaoHoras')::int * 60, 'regiao', reg ->> 'nome', 'itens', itens, 'baseCentavos', base, 'taxas', tx,
      'valorCentavos', valor, 'duracaoRecomendadaHoras', recomendada);
    subtotal := subtotal + valor;
  end loop;
  if jsonb_array_length(probs) > 0 then
    perform privado.erro('DATA_INVALIDA', (select string_agg('Diária ' || (pb ->> 'sequencia') || ' (' || (pb ->> 'data') || '): ' || (pb ->> 'motivo'), '; ') from jsonb_array_elements(probs) pb), probs);
  end if;
  qtd := jsonb_array_length(ats);
  desc_qtd := privado.v3_desconto_qtd(modal, qtd, cfg0);
  if privado.tem_valor(c) or privado.tem_valor(p -> 'cupom') then
    av := privado.v3_avaliar_cupom(c, modal, hoje, coalesce((ctx ->> 'primeiraContratacao')::boolean, false));
    cupom := jsonb_build_object('codigo', upper(coalesce(nullif(p ->> 'cupom', ''), c ->> 'codigo', '')), 'aplicado', (av ->> 'ok')::boolean)
          || case when (av ->> 'ok')::boolean then '{}'::jsonb else jsonb_build_object('motivo', av ->> 'motivo') end;
    if (av ->> 'ok')::boolean then
      base_cupom := case when coalesce((c ->> 'primeiraContratacao')::boolean, false) then (ats -> 0 ->> 'valorCentavos')::bigint else subtotal end;
      valor_cupom := case when c ->> 'tipo' = 'percentual' then round(base_cupom * (c ->> 'valor')::numeric / 100) else least((c ->> 'valor')::bigint, base_cupom) end;
    end if;
  end if;
  if privado.v3_obj(ctx -> 'condicao') and privado.v3_avaliar_condicao(ctx -> 'condicao', modal, qtd, hoje) then
    cond := ctx -> 'condicao';
    valor_esp := case when cond ->> 'tipo' = 'percentual' then round(subtotal * (cond ->> 'valor')::numeric / 100) else (cond ->> 'valor')::bigint end;
  end if;
  -- semEspecial()
  if coalesce((cupom ->> 'aplicado')::boolean, false) and not coalesce((c ->> 'acumula')::boolean, false) then
    sem_esp := jsonb_build_array(jsonb_build_object('codigo', 'cupom', 'descricao', 'Cupom ' || (cupom ->> 'codigo'), 'centavos', valor_cupom));
  else
    sem_esp := '[]';
    if desc_qtd > 0 then sem_esp := sem_esp || jsonb_build_object('codigo', 'quantidade', 'descricao', case when modal = 'pacote' then 'Desconto do pacote' else 'Desconto por profissionais' end, 'centavos', desc_qtd); end if;
    if coalesce((cupom ->> 'aplicado')::boolean, false) then sem_esp := sem_esp || jsonb_build_object('codigo', 'cupom', 'descricao', 'Cupom ' || (cupom ->> 'codigo'), 'centavos', valor_cupom); end if;
  end if;
  if cond is not null then
    cand := jsonb_build_array(jsonb_build_object('codigo', 'especial', 'descricao', 'Desconto especial', 'centavos', valor_esp));
    if coalesce((cond ->> 'acumula')::boolean, false) then cand := cand || sem_esp;
    elsif coalesce((cupom ->> 'aplicado')::boolean, false) then cupom := jsonb_build_object('codigo', cupom ->> 'codigo', 'aplicado', false, 'motivo', 'nao_acumula'); end if;
  else cand := sem_esp; end if;
  restante := subtotal;
  for d in select x from jsonb_array_elements(cand) x loop
    cc := least((d ->> 'centavos')::bigint, restante);
    if cc > 0 then descontos := descontos || (d || jsonb_build_object('centavos', cc)); restante := restante - cc; end if;
  end loop;
  select array_agg(x ->> 'data') into datas from jsonb_array_elements(ats) x;
  return jsonb_build_object('versao', 3, 'modalidade', modal, 'segmento', p ->> 'segmento', 'frequencia', case when modal = 'pacote' then p ->> 'frequencia' end,
    'pagamentoPacote', case when modal = 'pacote' then p ->> 'pagamentoPacote' end,
    'atendimentos', ats, 'subtotalCentavos', subtotal, 'descontos', descontos, 'descontoCentavos', subtotal - restante, 'totalCentavos', restante,
    'cupom', cupom, 'condicaoAplicada', cond is not null,
    'parcelas', privado.v3_parcelas_forma(modal, datas, restante, case when privado.v3_obj(ctx -> 'faturamento') then ctx -> 'faturamento' end, cfg0,
                                           case when modal = 'pacote' then p ->> 'pagamentoPacote' end),
    'duracao', privado.v3_avaliar_duracao(p, cfg0));
end $$;

create or replace function public.solicitar_v3(p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare q jsonb := privado.v3_quem(p_dados ->> 'ticket'); s jsonb; r jsonb; v_conteudo jsonb; m jsonb; v_ctx jsonb; v_cot jsonb; v_cli public.clientes;
        v_ped jsonb; v_esperado jsonb := p_dados -> 'valorEsperadoCentavos'; v_origem jsonb; v_o text; v_ref text; v_novo jsonb; v_ids jsonb := '{}';
        v_e public.enderecos; v_p public.pedidos; v_at jsonb; v_orig jsonb; v_rf jsonb; v_end_id uuid; v_vinc boolean; v_tem_principal boolean;
        v_hdr jsonb; v_info jsonb; v_hash text; v_cond_v text; v_legal_v text; v_ag jsonb; v_cupom_id uuid; v_cond_id uuid; v_cfg jsonb; v_car jsonb; v_calc jsonb;
begin
  if q is null then
    -- repetição de um envio que já usou o ticket (resposta perdida): a mesma chave devolve o mesmo pedido
    select jsonb_build_object('clienteId', t.cliente_id) into q from public.tickets_fluxo t
     where coalesce(p_dados ->> 'ticket', '') ~ '^[0-9a-f]{64}$' and t.hash = encode(extensions.digest(p_dados ->> 'ticket', 'sha256'), 'hex') and t.usado_em is not null;
    if q is not null then
      r := privado.idem_ler('solicitarV3', '{"ator": "publico"}', p_chave, p_dados - 'ticket' || jsonb_build_object('cliente', q ->> 'clienteId'));
      if r is not null then return r; end if;
    end if;
    perform privado.erro('ATOR_SEM_PERMISSAO', 'Entre na sua conta ou conclua o cadastro para enviar.');
  end if;
  s := case when q ->> 'modo' = 'logada' then privado.ator() else jsonb_build_object('ator', 'publico') end;
  v_conteudo := p_dados - 'ticket' || jsonb_build_object('cliente', q ->> 'clienteId');
  r := privado.idem_ler('solicitarV3', s, p_chave, v_conteudo);
  if r is not null then return r; end if;
  perform set_config('app.ator', 'cliente', true);
  if q ? 'ticketHash' then
    perform 1 from public.tickets_fluxo t where t.hash = q ->> 'ticketHash' and t.usado_em is null for update;
    if not found then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Esta solicitação já foi enviada.'); end if;
  end if;
  -- aceite único (itens 52 e 53): a versão vigente dos três documentos e a abertura dos Termos de Contratação
  v_ag := p_dados -> 'aceite';
  v_cond_v := privado.versao_condicoes(); v_legal_v := privado.versao_legal();
  if jsonb_typeof(v_ag) is distinct from 'object' or (v_ag -> 'leuTermos') is distinct from 'true'::jsonb then
    perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Leia e aceite os Termos de Contratação para enviar.', '{"aceite": "Leia e aceite os Termos de Contratação"}');
  end if;
  if v_ag ->> 'condicoes' is distinct from v_cond_v or v_ag ->> 'legal' is distinct from v_legal_v then
    perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Os Termos de Contratação mudaram. Leia a versão nova e aceite de novo.', '{"aceite": "Versão nova dos termos"}');
  end if;
  -- origem (item 36), opcional
  v_origem := p_dados -> 'origem';
  if jsonb_typeof(v_origem) = 'object' and coalesce(v_origem ->> 'origem', '') <> '' then
    v_o := v_origem ->> 'origem';
    if v_o not in ('indicacao', 'instagram', 'google', 'whatsapp', 'outro') then perform privado.erro('DADOS_INVALIDOS', 'Origem inválida'); end if;
    v_origem := jsonb_build_object('origem', v_o) || case when v_o = 'indicacao' and coalesce(trim(v_origem ->> 'quemIndicou'), '') <> '' then jsonb_build_object('quemIndicou', left(trim(v_origem ->> 'quemIndicou'), 80)) else '{}' end
             || case when v_o = 'outro' and coalesce(trim(v_origem ->> 'outroQual'), '') <> '' then jsonb_build_object('outroQual', left(trim(v_origem ->> 'outroQual'), 80)) else '{}' end;
  else v_origem := null; end if;
  select * into v_cli from public.clientes where id = (q ->> 'clienteId')::uuid for update;
  if v_cli.anonimizado_em is not null then perform privado.erro('ATOR_SEM_PERMISSAO', 'Cadastro indisponível. Fale com a Prime.'); end if;
  m := privado.v3_montar(p_dados, q);
  v_ped := m -> 'pedido';
  -- definitivo 2.4: PF pode contratar atendimento empresarial; os dados da empresa ficam no imóvel (sem segundo cadastro)
  if v_cli.tipo = 'empresa' and v_ped ->> 'segmento' is distinct from 'empresa' then
    perform privado.erro('DADOS_INVALIDOS', 'Seu cadastro é de empresa. Escolha o tipo de atendimento do seu cadastro ou fale com a Prime.');
  end if;
  if v_cli.tipo is distinct from 'empresa' and v_ped ->> 'segmento' = 'empresa'
     and exists (select 1 from jsonb_array_elements(v_ped -> 'atendimentos') with ordinality x(a, o)
                  join jsonb_array_elements(m -> 'refs') with ordinality y(rf, o2) on o2 = o
                 where x.a ->> 'servico' = 'empresarial' and coalesce(y.rf #>> '{endereco,empresaCnpj}', '') = '') then
    perform privado.erro('DADOS_INVALIDOS', 'Informe a razão social e o CNPJ da empresa do imóvel.', '{"endereco.empresaCnpj": "Informe a razão social e o CNPJ da empresa do imóvel."}');
  end if;
  v_cfg := privado.cfg_v3();
  v_ctx := privado.v3_contexto(q, v_ped ->> 'cupom') || jsonb_build_object('agora', privado.agora_hm_sp());
  v_cot := privado.cotar_v3(v_ped, privado.v3_ctx_publico(v_ctx), v_cfg);
  -- o valor que a pessoa viu na revisão é obrigatório (v2: revisão do GPT)
  if jsonb_typeof(v_esperado) is distinct from 'number' then perform privado.erro('DADOS_INVALIDOS', 'Confira o valor na revisão antes de enviar.', '{"valor": "Confira o valor na revisão"}'); end if;
  if (v_esperado #>> '{}')::numeric is distinct from (v_cot ->> 'totalCentavos')::numeric then
    perform privado.erro('CONDICAO_NAO_ATENDIDA', 'O valor foi atualizado. Confira a revisão antes de enviar.', jsonb_build_object('valor', (v_cot ->> 'totalCentavos')::bigint, 'precoMudou', true));
  end if;
  -- definitivo 8.5 e 18.4: contratação abaixo da estimativa só segue com a ciência declarada
  if coalesce((v_cot #>> '{duracao,insuficiente}')::boolean, false) and not coalesce((v_cot #>> '{duracao,ciente}')::boolean, false) then
    perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Confirme que está ciente da duração escolhida para enviar.', '{"cienteDuracao": "Confirme que está ciente da duração escolhida"}');
  end if;
  -- endereços novos (item 9): salvo vira ativo (principal se ainda não tem), uso único fica só no histórico; pelo ticket de
  -- CPF já cadastrado, sempre uso único (a conta não é alterada sem login)
  v_vinc := q ->> 'modo' = 'vinculado';
  for v_ref, v_novo in select k, v from jsonb_each(m -> 'novos') x(k, v) loop
    v_tem_principal := exists (select 1 from public.enderecos e where e.cliente_id = v_cli.id and e.principal and e.ativo);
    insert into public.enderecos (cliente_id, cep, logradouro, numero, complemento, bairro, cidade, uf, ponto_referencia, tipo_imovel, tipo_imovel_outro,
                                  apelido, uso_unico, ativo, principal, origem, ficticio, empresa_razao_social, empresa_cnpj)
    values (v_cli.id, v_novo ->> 'cep', v_novo ->> 'logradouro', v_novo ->> 'numero', v_novo ->> 'complemento', v_novo ->> 'bairro', v_novo ->> 'cidade', v_novo ->> 'uf',
            v_novo ->> 'pontoReferencia', v_novo ->> 'tipoImovel', nullif(v_novo ->> 'tipoImovelOutro', ''),
            case when not v_vinc and v_novo ->> 'uso' = 'salvar' then v_novo ->> 'apelido' end,
            v_vinc or v_novo ->> 'uso' = 'unico', not v_vinc and v_novo ->> 'uso' = 'salvar',
            not v_vinc and v_novo ->> 'uso' = 'salvar' and not v_tem_principal, 'site', v_cli.ficticio,
            nullif(v_novo ->> 'empresaRazaoSocial', ''), nullif(v_novo ->> 'empresaCnpj', ''))
    returning * into v_e;
    v_ids := v_ids || jsonb_build_object(v_ref, v_e.id);
  end loop;
  v_cupom_id := case when coalesce((v_cot #>> '{cupom,aplicado}')::boolean, false) then (v_ctx #>> '{cupom,_id}')::uuid end;
  v_cond_id := case when (v_cot ->> 'condicaoAplicada')::boolean then (v_ctx #>> '{condicao,_id}')::uuid end;
  insert into public.pedidos (cliente_id, pacote, status, historico, total_centavos, entrada_centavos, restante_centavos, ficticio, endereco, dados_informados,
                              aceite_condicoes, modalidade, origem_cliente, cupom_id, condicao_comercial_id, pacote_endereco_novo, faturamento)
  values (v_cli.id,
          v_cot || jsonb_build_object('tipoCliente', v_cot ->> 'segmento', 'tipoServico', v_cot #>> '{atendimentos,0,servico}', 'duracaoHoras', (v_cot #>> '{atendimentos,0,duracaoMinutos}')::int / 60,
                                      'quantidadeDiarias', jsonb_array_length(v_cot -> 'atendimentos'), 'modoPagamento', 'v3', 'horasExtras', 0),
          'solicitado', jsonb_build_array(jsonb_build_object('de', 'rascunho', 'para', 'solicitado', 'evento', 'solicitar', 'em', privado.agora_iso(), 'ator', 'cliente')),
          (v_cot ->> 'totalCentavos')::bigint, null, null, v_cli.ficticio,
          (select r2 -> 'endereco' from jsonb_array_elements(m -> 'refs') with ordinality z(r2, o) order by o limit 1) - 'uso' - 'id',
          case when v_vinc then q -> 'dadosInformados' end,
          jsonb_build_object('versao', v_cond_v, 'em', privado.agora_iso()),
          v_cot ->> 'modalidade', v_origem, v_cupom_id, v_cond_id, privado.v3_pacote_endereco_novo(v_ped, m, q), v_ctx ? 'faturamento')
  returning * into v_p;
  for v_at in select x from jsonb_array_elements(v_cot -> 'atendimentos') x loop
    v_orig := v_ped -> 'atendimentos' -> ((v_at ->> 'posicao')::int);
    v_rf := m -> 'refs' -> ((v_at ->> 'posicao')::int);
    v_end_id := case when v_rf ->> 'ref' like 'salvo:%' then substr(v_rf ->> 'ref', 7)::uuid else (v_ids ->> (v_rf ->> 'ref'))::uuid end;
    -- passadoria (13): o atendimento guarda os parâmetros com que foi calculado
    v_car := case when jsonb_typeof(v_orig -> 'caracteristicas') = 'object' then v_orig -> 'caracteristicas' end;
    v_calc := case when v_car is not null and v_at ->> 'servico' = 'passadoria' then privado.v3_passadoria_calculo(v_car, v_cfg) end;
    if v_calc is not null then v_car := v_car || jsonb_build_object('calculo', v_calc); end if;
    insert into public.atendimentos (pedido_id, sequencia, data, turno, hora_inicio, duracao_minutos, status, valor_dia_centavos, taxa_dia_centavos, deslocada,
                                     endereco_id, endereco, servico, caracteristicas, local_refeicao, duracao_recomendada_horas, justificativa, taxas, itens)
    values (v_p.id, (v_at ->> 'sequencia')::int, (v_at ->> 'data')::date, null, (v_at ->> 'horaInicio')::time, (v_at ->> 'duracaoMinutos')::int, 'agendado',
            (v_at ->> 'valorCentavos')::bigint, (v_at #>> '{taxas,sabado}')::bigint + (v_at #>> '{taxas,feriado}')::bigint, false,
            v_end_id, (v_rf -> 'endereco') - 'uso' - 'id', v_at ->> 'servico', v_car,
            (v_orig -> 'localRefeicao') = 'true'::jsonb, (v_at ->> 'duracaoRecomendadaHoras')::int,
            nullif(left(trim(coalesce(v_orig ->> 'justificativa', '')), 500), ''), v_at -> 'taxas', v_at -> 'itens');
  end loop;
  -- evidência do aceite (item 53): quem, o quê (versões + hash dos textos), quando e de onde
  v_hdr := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}');
  v_info := case when v_vinc then q -> 'dadosInformados' else jsonb_build_object('nome', v_cli.nome, 'documento', v_cli.documento, 'telefone', v_cli.telefone) end;
  v_hash := encode(extensions.digest(jsonb_build_object(
    'pedido', v_p.numero_solicitacao, 'cliente', v_cli.id, 'nome', v_info ->> 'nome', 'documento', coalesce(v_info ->> 'documento', v_info ->> 'cpf', v_info ->> 'cnpj'),
    'condicoes', jsonb_build_object('versao', v_cond_v, 'sha256', (select texto_sha256 from public.condicoes_atendimento where versao = v_cond_v)),
    'legal', jsonb_build_object('versao', v_legal_v, 'sha256', (select texto_sha256 from public.documentos_legais where versao = v_legal_v)),
    'em', privado.agora_iso())::text, 'sha256'), 'hex');
  insert into public.aceites_solicitacao (pedido_id, cliente_id, nome, documento, whatsapp, versao_condicoes, versao_termos_uso, versao_privacidade, hash_aceite, user_agent, ip_aproximado)
  values (v_p.id, v_cli.id, coalesce(v_info ->> 'nome', v_cli.nome), coalesce(v_info ->> 'documento', v_info ->> 'cpf', v_info ->> 'cnpj', v_cli.documento),
          coalesce(v_info ->> 'telefone', v_cli.telefone), v_cond_v, v_legal_v, v_legal_v, v_hash,
          left(v_hdr ->> 'user-agent', 400), left(coalesce(v_hdr ->> 'cf-connecting-ip', split_part(v_hdr ->> 'x-forwarded-for', ',', 1)), 64));
  if v_cli.usuario_id is not null and not v_vinc then
    insert into public.aceites_termos (user_id, titular_tipo, titular_id, versao, origem) values (v_cli.usuario_id, 'cliente', v_cli.id, v_legal_v, 'cadastro_cliente')
    on conflict (titular_tipo, titular_id, versao) do nothing;
  end if;
  if q ? 'ticketHash' then update public.tickets_fluxo set usado_em = now(), usado_pedido = v_p.id where hash = q ->> 'ticketHash'; end if;
  -- definitivo 22.3/22.4: o envio conclui o rascunho (deixa de ser rascunho abandonado)
  -- só quem tem identidade verificada (sessão ou ticket do cadastro novo): o ticket de um CPF já cadastrado não mexe no rascunho da dona
  if q ->> 'modo' in ('logada', 'novo') then
    update public.rascunhos_agendamento set situacao = 'concluido', concluido_em = now(), pedido_id = v_p.id, atualizado_em = now()
     where cliente_id = v_cli.id and situacao = 'ativo';
  end if;
  -- definitivo 3.2: a autorização de CEP é de uso único (vale pra esta solicitação; outra precisa de código novo)
  update public.autorizacoes_cep set situacao = 'usada', usado_em = now(), usado_pedido = v_p.id
   where cliente_id = v_cli.id and situacao = 'validada' and expira_em > now() and privado.autorizacao_minha(autorizacoes_cep, q)
     and cep in (select privado.so_digitos(x #>> '{endereco,cep}') from jsonb_array_elements(v_ped -> 'atendimentos') x);
  update public.clientes set status_prospeccao = 'convertido' where id = v_cli.id and status_prospeccao <> 'convertido';
  perform privado.evento('pedido_criado', jsonb_build_object('pedidoId', v_p.id, 'clienteId', v_cli.id));
  r := jsonb_build_object('pedido', jsonb_build_object('id', v_p.id, 'numero', v_p.numero_solicitacao));
  perform privado.idem_gravar('solicitarV3', s, p_chave, v_conteudo, r);
  return r;
end $$;

-- ---------------------------------------------------------------- "Precisa de você": pendências do autoagendamento definitivo
-- Somadas à lista que já existe (sem reescrevê-la): autorização de CEP a liberar (3.2) e alteração pedida depois do envio (23.3).
-- Uma por registro; somem sozinhas quando a equipe resolve.
create or replace function privado.pendencias_definitivo() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_agg(jsonb_build_object('id', 'cep:' || a.id, 'tipo', 'autorizacao_cep', 'categoria', 'solicitacoes', 'urgente', false,
      'titulo', 'Liberar CEP fora da cobertura: ' || split_part(c.nome, ' ', 1),
      'sub', concat_ws(' · ', substr(a.cep, 1, 5) || '-' || substr(a.cep, 6, 3), nullif(concat_ws('/', a.cidade, a.uf), ''),
        case when a.situacao = 'codigo_gerado' and a.expira_em > now() then 'código enviado, aguardando uso' when a.situacao = 'codigo_gerado' then 'código vencido' else 'aguardando código' end),
      'ref', jsonb_build_object('autorizacaoId', a.id, 'telefone', c.telefone, 'cep', a.cep, 'situacao', a.situacao), 'em', a.criado_em) order by a.criado_em)
    from public.autorizacoes_cep a join public.clientes c on c.id = a.cliente_id where a.situacao in ('solicitada', 'codigo_gerado')), '[]')
  || coalesce((select jsonb_agg(jsonb_build_object('id', 'alt:' || x.id, 'tipo', 'alteracao_pedido', 'categoria', 'solicitacoes', 'urgente', false,
      'titulo', 'Alteração pedida: ' || split_part(c.nome, ' ', 1) || coalesce(' · nº ' || lpad(p.numero_solicitacao::text, 6, '0'), ''),
      'sub', left(x.descricao, 120), 'ref', jsonb_build_object('alteracaoId', x.id, 'pedidoId', p.id), 'em', x.criado_em) order by x.criado_em)
    from public.pedidos_alteracoes x join public.pedidos p on p.id = x.pedido_id join public.clientes c on c.id = x.cliente_id where x.situacao = 'pendente'), '[]')
$$;
revoke all on function privado.pendencias_definitivo() from public;

create or replace function public.painel_pendencias() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); l jsonb;
begin
  perform privado.exigir_prime(s);
  l := privado.painel_pendencias_lista() || privado.pendencias_definitivo();
  return jsonb_build_object('itens', (select coalesce(jsonb_agg(x order by (x ->> 'urgente')::boolean desc, x ->> 'em'), '[]') from jsonb_array_elements(l) x),
    'urgentes', (select count(*) from jsonb_array_elements(l) x where (x ->> 'urgente')::boolean));
end $$;

create or replace function public.painel_resumo() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); l jsonb;
begin
  perform privado.exigir_prime(s);
  l := privado.painel_pendencias_lista() || privado.pendencias_definitivo();
  return jsonb_build_object('solicitacoesNovas', (select count(*) from public.pedidos where status = 'solicitado'),
    'pendencias', jsonb_array_length(l), 'urgentes', (select count(*) from jsonb_array_elements(l) x where (x ->> 'urgente')::boolean));
end $$;

