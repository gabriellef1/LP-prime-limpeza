-- Módulo Clientes, fase D (30/11/2026): página geral, Recuperação, Pedidos de dados (LGPD) e alertas e restrições
-- (spec-modulo-clientes.md, seções 02, 03, 04 e 14). Aditiva: tabelas novas com RLS forçada e sem policy (só RPC),
-- colunas novas e opcionais em rascunhos_agendamento e pedidos_titular, funções novas; pendencias_definitivo,
-- salvar_rascunho e solicitar_v3 redefinidos a partir da última definição (20261129100000).
-- Espelho das regras puras em src/domain/clientes.js (situação da recuperação, faixa de reativação, prazo LGPD).

-- ---------------------------------------------------------------- configuração do módulo (prazos editáveis)
create table if not exists public.config_clientes (
  chave text primary key check (chave in ('recuperacao', 'lgpd')),
  valor jsonb not null check (jsonb_typeof(valor) = 'object'),
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid
);
alter table public.config_clientes enable row level security;
alter table public.config_clientes force row level security;
revoke all on public.config_clientes from public, anon, authenticated;
insert into public.config_clientes (chave, valor) values
  ('recuperacao', '{"horasDisponivel": 1, "diasArquivar": 30}'), ('lgpd', '{"diasPrazo": 15, "diasAviso": 3}')
on conflict (chave) do nothing;

create or replace function privado.cfg_clientes(p_chave text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select valor from public.config_clientes where chave = p_chave),
    case p_chave when 'recuperacao' then '{"horasDisponivel": 1, "diasArquivar": 30}'::jsonb else '{"diasPrazo": 15, "diasAviso": 3}'::jsonb end)
$$;

-- ---------------------------------------------------------------- 14: alertas e restrições (com histórico)
create table if not exists public.alertas_cliente (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes (id),
  tipo text not null check (tipo in ('atencao', 'ocorrencia_grave', 'nao_prospectar')),
  motivo text not null check (char_length(motivo) between 3 and 500),
  ativo boolean not null default true,
  criado_por uuid,
  criado_em timestamptz not null default now(),
  retirado_por uuid,
  retirado_em timestamptz,
  retirado_motivo text check (retirado_motivo is null or char_length(retirado_motivo) <= 500),
  ficticio boolean not null default false,
  check (ativo = (retirado_em is null))
);
create index if not exists alertas_cliente_cliente on public.alertas_cliente (cliente_id) where ativo;
create unique index if not exists alertas_cliente_um_ativo on public.alertas_cliente (cliente_id, tipo) where ativo;
alter table public.alertas_cliente enable row level security;
alter table public.alertas_cliente force row level security;
revoke all on public.alertas_cliente from public, anon, authenticated;

create or replace function privado.alertas_ativos(p_cliente uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'tipo', a.tipo, 'motivo', a.motivo, 'criadoEm', a.criado_em)
    order by array_position(array['ocorrencia_grave', 'atencao', 'nao_prospectar'], a.tipo)), '[]')
    from public.alertas_cliente a where a.cliente_id = p_cliente and a.ativo
$$;
create or replace function privado.nao_prospectar(p_cliente uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.alertas_cliente a where a.cliente_id = p_cliente and a.ativo and a.tipo = 'nao_prospectar')
$$;

/**
 * Aplica um alerta (Atenção, Ocorrência grave) ou a restrição "Não prospectar". A restrição é só da administração
 * (16.1: autorização própria; sem papel novo, fica com prime_admin). Ocorrência grave NÃO bloqueia a cliente (14.2).
 * "Não prospectar" suspende os retornos comerciais pendentes da Recuperação (3.5), sem apagar o histórico.
 */
create or replace function public.definir_alerta_cliente(p_cliente uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; v_tipo text := p_dados ->> 'tipo'; v_motivo text := regexp_replace(trim(coalesce(p_dados ->> 'motivo', '')), '\s+', ' ', 'g'); a public.alertas_cliente;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('definirAlertaCliente', s, p_chave, jsonb_build_object('cliente', p_cliente, 'dados', p_dados));
  if r is not null then return r; end if;
  if coalesce(v_tipo, '') not in ('atencao', 'ocorrencia_grave', 'nao_prospectar') then perform privado.erro('DADOS_INVALIDOS', 'Escolha o tipo do alerta'); end if;
  if v_tipo = 'nao_prospectar' and not privado.eh_prime_admin() then perform privado.erro('ATOR_SEM_PERMISSAO', 'Só a administração aplica ou retira restrições comerciais'); end if;
  if char_length(v_motivo) not between 3 and 500 then perform privado.erro('DADOS_INVALIDOS', 'Informe o motivo (3 a 500 caracteres)', '{"motivo": "Informe o motivo"}'); end if;
  if not exists (select 1 from public.clientes where id = p_cliente and anonimizado_em is null) then perform privado.erro('NAO_ENCONTRADO', 'Cliente não encontrada'); end if;
  if exists (select 1 from public.alertas_cliente where cliente_id = p_cliente and tipo = v_tipo and ativo) then perform privado.erro('CONFLITO', 'Este alerta já está ativo'); end if;
  insert into public.alertas_cliente (cliente_id, tipo, motivo, criado_por, ficticio)
  values (p_cliente, v_tipo, v_motivo, auth.uid(), coalesce((select ficticio from public.clientes where id = p_cliente), false)) returning * into a;
  if v_tipo = 'nao_prospectar' then
    update public.rascunhos_agendamento set acao = 'arquivado', acao_em = now(), acao_por = auth.uid(), retorno_em = null
     where cliente_id = p_cliente and situacao = 'ativo' and acao = 'retorno_programado';
  end if;
  r := jsonb_build_object('id', a.id, 'tipo', a.tipo, 'motivo', a.motivo, 'criadoEm', a.criado_em);
  perform privado.idem_gravar('definirAlertaCliente', s, p_chave, jsonb_build_object('cliente', p_cliente, 'dados', p_dados), r);
  return r;
end $$;
revoke execute on function public.definir_alerta_cliente(uuid, jsonb, text) from public, anon;
grant execute on function public.definir_alerta_cliente(uuid, jsonb, text) to authenticated, service_role;

create or replace function public.retirar_alerta_cliente(p_id uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; a public.alertas_cliente;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('retirarAlertaCliente', s, p_chave, jsonb_build_object('id', p_id, 'dados', p_dados));
  if r is not null then return r; end if;
  select * into a from public.alertas_cliente where id = p_id and ativo for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Alerta não encontrado ou já retirado'); end if;
  if a.tipo = 'nao_prospectar' and not privado.eh_prime_admin() then perform privado.erro('ATOR_SEM_PERMISSAO', 'Só a administração aplica ou retira restrições comerciais'); end if;
  update public.alertas_cliente set ativo = false, retirado_por = auth.uid(), retirado_em = now(), retirado_motivo = nullif(left(trim(coalesce(p_dados ->> 'motivo', '')), 500), '')
   where id = p_id returning * into a;
  r := jsonb_build_object('id', a.id, 'ativo', false);
  perform privado.idem_gravar('retirarAlertaCliente', s, p_chave, jsonb_build_object('id', p_id, 'dados', p_dados), r);
  return r;
end $$;
revoke execute on function public.retirar_alerta_cliente(uuid, jsonb, text) from public, anon;
grant execute on function public.retirar_alerta_cliente(uuid, jsonb, text) to authenticated, service_role;

/** Ativos e histórico (motivo, data, responsável) de uma cliente: só a Prime. */
create or replace function public.alertas_do_cliente(p_cliente uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator();
begin
  perform privado.exigir_prime(s);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'tipo', a.tipo, 'motivo', a.motivo, 'ativo', a.ativo, 'criadoEm', a.criado_em,
      'criadoPor', (select email from auth.users u where u.id = a.criado_por), 'retiradoEm', a.retirado_em, 'retiradoMotivo', a.retirado_motivo,
      'retiradoPor', (select email from auth.users u where u.id = a.retirado_por)) order by a.criado_em desc), '[]')
    from public.alertas_cliente a where a.cliente_id = p_cliente);
end $$;
revoke execute on function public.alertas_do_cliente(uuid) from public, anon;
grant execute on function public.alertas_do_cliente(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- 03: Recuperação (sobre os rascunhos da fase C)
alter table public.rascunhos_agendamento add column if not exists acao text check (acao is null or acao in ('contatado', 'retorno_programado', 'sem_interesse', 'arquivado'));
alter table public.rascunhos_agendamento add column if not exists acao_em timestamptz;
alter table public.rascunhos_agendamento add column if not exists acao_por uuid;
alter table public.rascunhos_agendamento add column if not exists retorno_em timestamptz;
alter table public.rascunhos_agendamento add column if not exists retorno_obs text check (retorno_obs is null or char_length(retorno_obs) <= 300);
alter table public.rascunhos_agendamento add column if not exists contatos int not null default 0 check (contatos >= 0);
alter table public.rascunhos_agendamento add column if not exists ultimo_contato_em timestamptz;
alter table public.rascunhos_agendamento add column if not exists ultimo_contato_por uuid;
alter table public.rascunhos_agendamento add column if not exists interrompido boolean not null default false;
alter table public.rascunhos_agendamento add column if not exists recuperado_tipo text check (recuperado_tipo is null or recuperado_tipo in ('espontanea', 'pos_contato'));
alter table public.rascunhos_agendamento add column if not exists historico jsonb not null default '[]' check (jsonb_typeof(historico) = 'array');

/** situacaoRecuperacao (src/domain/clientes.js): as 7 situações da 3.4 com os prazos da 3.5. */
create or replace function privado.situacao_recuperacao(r public.rascunhos_agendamento, p_agora timestamptz, p_cfg jsonb, p_restricao boolean, p_tel_ok boolean) returns text
language plpgsql stable set search_path = '' as $$
declare horas numeric := extract(epoch from (p_agora - r.atualizado_em)) / 3600; retomou boolean := r.acao_em is not null and r.atualizado_em > r.acao_em;
begin
  if r.situacao = 'concluido' then return 'recuperado'; end if;
  if r.situacao = 'descartado' then return 'arquivado'; end if;
  if r.acao = 'sem_interesse' then return 'sem_interesse'; end if;
  if r.acao = 'arquivado' then return 'arquivado'; end if;
  if horas < (p_cfg ->> 'horasDisponivel')::numeric then return 'em_preenchimento'; end if;
  if not retomou and not p_restricao and r.acao = 'retorno_programado' and r.retorno_em is not null then return 'retorno_programado'; end if;
  if horas >= (p_cfg ->> 'diasArquivar')::numeric * 24 then return 'arquivado'; end if;
  if not retomou and r.acao = 'contatado' then return 'contatado'; end if;
  if p_restricao or not p_tel_ok then return 'arquivado'; end if;
  return 'disponivel';
end $$;

/** Paridade (testes): a mesma situação nos dois lados. */
create or replace function public.paridade_situacao_recuperacao(p_r jsonb, p_agora timestamptz, p_cfg jsonb, p_restricao boolean, p_tel_ok boolean) returns text
language sql stable security definer set search_path = '' as $$
  select privado.situacao_recuperacao(jsonb_populate_record(null::public.rascunhos_agendamento, p_r), p_agora, p_cfg, p_restricao, p_tel_ok)
$$;
revoke execute on function public.paridade_situacao_recuperacao(jsonb, timestamptz, jsonb, boolean, boolean) from public, anon, authenticated;
grant execute on function public.paridade_situacao_recuperacao(jsonb, timestamptz, jsonb, boolean, boolean) to service_role;

/**
 * Lista da Recuperação (3.3, 3.8): 9 colunas, indicadores (3.2), filtros e a ordem padrão (retornos do dia ou atrasados,
 * depois disponíveis mais recentes). Recuperados, arquivados e sem interesse só por filtro. 15 por página.
 */
create or replace function public.recuperacao_lista(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); cfg jsonb := privado.cfg_clientes('recuperacao'); v_lim int := least(greatest(coalesce((p ->> 'limite')::int, 15), 1), 100);
        v_pag int := greatest(coalesce((p ->> 'pagina')::int, 1), 1); v_ini timestamptz := date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
        base jsonb; itens jsonb; total int; ind jsonb;
begin
  perform privado.exigir_prime(s);
  with x as (
    select r.*, c.nome, c.telefone, c.endereco cend,
      privado.situacao_recuperacao(r, now(), cfg, privado.nao_prospectar(c.id), coalesce(c.telefone ~ '^[0-9]{10,11}$', false)) sit,
      exists (select 1 from public.pedidos pp where pp.cliente_id = c.id and (r.pedido_id is null or pp.id <> r.pedido_id) and pp.criado_em < coalesce(r.concluido_em, now())) ja_enviou,
      (select count(*) from public.atendimentos a join public.pedidos pp on pp.id = a.pedido_id where pp.cliente_id = c.id and a.status in ('finalizado', 'avaliado'))::int realizadas,
      (select max(pp.criado_em) from public.pedidos pp where pp.cliente_id = c.id and pp.status not in ('recusado') and (r.pedido_id is null or pp.id <> r.pedido_id)) ultima_contratacao,
      privado.nao_prospectar(c.id) restricao, privado.alertas_ativos(c.id) alertas
      from public.rascunhos_agendamento r join public.clientes c on c.id = r.cliente_id where c.anonimizado_em is null
  ), f as (
    select * from x
     where (coalesce(p ->> 'situacao', '') = '' and sit not in ('recuperado', 'arquivado', 'sem_interesse') or sit = p ->> 'situacao')
       and (coalesce(p ->> 'tipo', '') = '' or (p ->> 'tipo' = 'cadastros' and not ja_enviou) or (p ->> 'tipo' = 'solicitacoes' and ja_enviou))
       and (coalesce(p ->> 'etapa', '') = '' or etapa = p ->> 'etapa')
       and (coalesce(p ->> 'cidade', '') = '' or coalesce(dados #>> '{endereco,novo,cidade}', cend ->> 'cidade', '') ilike '%' || (p ->> 'cidade') || '%')
       and (coalesce(p ->> 'restricoes', '') = '' or (p ->> 'restricoes' = 'com' and jsonb_array_length(alertas) > 0) or (p ->> 'restricoes' = 'sem' and jsonb_array_length(alertas) = 0))
       and (coalesce(p ->> 'de', '') = '' or iniciado_em >= (p ->> 'de')::date) and (coalesce(p ->> 'ate', '') = '' or iniciado_em < (p ->> 'ate')::date + 1)
       and (coalesce(p ->> 'recuperadoMes', '') = '' or (sit = 'recuperado' and recuperado_tipo is not null and concluido_em >= v_ini))
  )
  select count(*), coalesce(jsonb_agg(jsonb_build_object('id', id, 'clienteId', cliente_id, 'nome', nome, 'telefone', telefone, 'alertas', alertas,
      'historico', case when realizadas > 0 then 'atendido' when ja_enviou then 'cadastrado' else 'primeiro' end, 'realizadas', realizadas, 'ultimaContratacao', ultima_contratacao,
      'bairro', coalesce(dados #>> '{endereco,novo,bairro}', cend ->> 'bairro'), 'cidade', coalesce(dados #>> '{endereco,novo,cidade}', cend ->> 'cidade'),
      'etapa', etapa, 'modalidade', dados ->> 'modalidade', 'iniciadoEm', iniciado_em, 'atualizadoEm', atualizado_em, 'ultimoContatoEm', ultimo_contato_em,
      'situacao', sit, 'retornoEm', retorno_em, 'retornoObs', retorno_obs, 'recuperadoTipo', recuperado_tipo, 'restricao', restricao, 'contatos', contatos,
      'servico', dados ->> 'servico', 'duracaoHoras', dados ->> 'duracaoHoras')
      order by case when sit = 'retorno_programado' and retorno_em < (now() at time zone 'America/Sao_Paulo')::date + 1 then 0 when sit = 'disponivel' then 1 when sit = 'retorno_programado' then 2 else 3 end,
               case when sit = 'retorno_programado' then retorno_em end, atualizado_em desc), '[]')
    into total, base from (select * from f order by
      case when sit = 'retorno_programado' and retorno_em < (now() at time zone 'America/Sao_Paulo')::date + 1 then 0 when sit = 'disponivel' then 1 when sit = 'retorno_programado' then 2 else 3 end,
      case when sit = 'retorno_programado' then retorno_em end, atualizado_em desc) z;
  itens := (select coalesce(jsonb_agg(e), '[]') from (select e from jsonb_array_elements(base) with ordinality t(e, o) where o > (v_pag - 1) * v_lim and o <= v_pag * v_lim) w);
  with x as (
    select r.*, exists (select 1 from public.pedidos pp where pp.cliente_id = r.cliente_id and (r.pedido_id is null or pp.id <> r.pedido_id) and pp.criado_em < coalesce(r.concluido_em, now())) ja_enviou,
      privado.situacao_recuperacao(r, now(), cfg, privado.nao_prospectar(r.cliente_id), coalesce(c.telefone ~ '^[0-9]{10,11}$', false)) sit
      from public.rascunhos_agendamento r join public.clientes c on c.id = r.cliente_id where c.anonimizado_em is null
  )
  select jsonb_build_object(
    'cadastros', count(*) filter (where situacao = 'ativo' and not ja_enviou and sit not in ('arquivado', 'sem_interesse')),
    'solicitacoes', count(*) filter (where situacao = 'ativo' and ja_enviou and sit not in ('arquivado', 'sem_interesse')),
    'disponiveis', count(*) filter (where sit = 'disponivel'),
    'recuperadosMes', count(*) filter (where sit = 'recuperado' and recuperado_tipo is not null and concluido_em >= v_ini),
    'recuperadosEspontanea', count(*) filter (where sit = 'recuperado' and recuperado_tipo = 'espontanea' and concluido_em >= v_ini),
    'recuperadosPosContato', count(*) filter (where sit = 'recuperado' and recuperado_tipo = 'pos_contato' and concluido_em >= v_ini))
    into ind from x;
  return jsonb_build_object('total', total, 'pagina', v_pag, 'limite', v_lim, 'itens', itens, 'indicadores', ind, 'prazos', cfg);
end $$;
revoke execute on function public.recuperacao_lista(jsonb) from public, anon;
grant execute on function public.recuperacao_lista(jsonb) to authenticated, service_role;

/**
 * Ações da 3.6: registrar contato (um clique: data, hora e responsável), programar retorno (data, hora, observação),
 * sem interesse, arquivar. Restrição "Não prospectar" bloqueia as ações comerciais (3.6 e 14.3). Histórico preservado.
 */
create or replace function public.acao_recuperacao(p_id uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; ra public.rascunhos_agendamento; v_acao text := p_dados ->> 'acao'; v_ret timestamptz; v_obs text;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('acaoRecuperacao', s, p_chave, jsonb_build_object('id', p_id, 'dados', p_dados));
  if r is not null then return r; end if;
  select * into ra from public.rascunhos_agendamento where id = p_id for update;
  if not found or ra.situacao <> 'ativo' then perform privado.erro('NAO_ENCONTRADO', 'Oportunidade não encontrada ou já encerrada'); end if;
  if coalesce(v_acao, '') not in ('contatado', 'retorno_programado', 'sem_interesse', 'arquivado') then perform privado.erro('DADOS_INVALIDOS', 'Ação inválida'); end if;
  if v_acao in ('contatado', 'retorno_programado') and privado.nao_prospectar(ra.cliente_id) then
    perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Cliente com restrição "Não prospectar": ações comerciais desabilitadas');
  end if;
  if v_acao = 'retorno_programado' then
    begin v_ret := (p_dados ->> 'retornoEm')::timestamptz; exception when others then v_ret := null; end;
    if v_ret is null then perform privado.erro('DADOS_INVALIDOS', 'Informe a data e o horário do retorno', '{"retornoEm": "Informe a data e o horário do retorno"}'); end if;
    v_obs := nullif(left(regexp_replace(trim(coalesce(p_dados ->> 'observacao', '')), '\s+', ' ', 'g'), 300), '');
  end if;
  update public.rascunhos_agendamento set acao = v_acao, acao_em = now(), acao_por = auth.uid(),
    retorno_em = case when v_acao = 'retorno_programado' then v_ret end, retorno_obs = case when v_acao = 'retorno_programado' then v_obs end,
    contatos = contatos + case when v_acao = 'contatado' then 1 else 0 end,
    ultimo_contato_em = case when v_acao = 'contatado' then now() else ultimo_contato_em end,
    ultimo_contato_por = case when v_acao = 'contatado' then auth.uid() else ultimo_contato_por end,
    historico = historico || jsonb_build_array(jsonb_build_object('acao', v_acao, 'em', now(), 'por', auth.uid(), 'retornoEm', v_ret, 'obs', v_obs))
   where id = p_id returning * into ra;
  r := jsonb_build_object('id', ra.id, 'acao', ra.acao, 'acaoEm', ra.acao_em, 'contatos', ra.contatos);
  perform privado.idem_gravar('acaoRecuperacao', s, p_chave, jsonb_build_object('id', p_id, 'dados', p_dados), r);
  return r;
end $$;
revoke execute on function public.acao_recuperacao(uuid, jsonb, text) from public, anon;
grant execute on function public.acao_recuperacao(uuid, jsonb, text) to authenticated, service_role;

/** Prazos da Recuperação e do LGPD (só a administração). */
create or replace function public.salvar_config_clientes(p_chave text, p_valor jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator();
begin
  perform privado.exigir_prime(s);
  if not privado.eh_prime_admin() then perform privado.erro('ATOR_SEM_PERMISSAO', 'Só a administração muda os prazos'); end if;
  if p_chave = 'recuperacao' then
    if not (privado.v3_int(p_valor -> 'horasDisponivel') and (p_valor ->> 'horasDisponivel')::int between 1 and 72 and privado.v3_int(p_valor -> 'diasArquivar') and (p_valor ->> 'diasArquivar')::int between 1 and 365) then
      perform privado.erro('DADOS_INVALIDOS', 'Horas de 1 a 72 e dias de 1 a 365');
    end if;
  elsif p_chave = 'lgpd' then
    if not (privado.v3_int(p_valor -> 'diasPrazo') and (p_valor ->> 'diasPrazo')::int between 1 and 90 and privado.v3_int(p_valor -> 'diasAviso') and (p_valor ->> 'diasAviso')::int between 0 and 30) then
      perform privado.erro('DADOS_INVALIDOS', 'Prazo de 1 a 90 dias e aviso de 0 a 30');
    end if;
  else perform privado.erro('DADOS_INVALIDOS', 'Configuração inválida'); end if;
  insert into public.config_clientes (chave, valor, atualizado_em, atualizado_por) values (p_chave, p_valor, now(), auth.uid())
  on conflict (chave) do update set valor = excluded.valor, atualizado_em = now(), atualizado_por = auth.uid();
  return p_valor;
end $$;
revoke execute on function public.salvar_config_clientes(text, jsonb) from public, anon;
grant execute on function public.salvar_config_clientes(text, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------- 02: página geral de Clientes
/** Cliente definitivo: importada ou com pelo menos uma solicitação enviada (rascunho e pré-cadastro não contam, 2.1). */
create or replace function privado.cliente_definitivo(c public.clientes) returns boolean
language sql stable security definer set search_path = '' as $$
  select c.anonimizado_em is null and (c.origem = 'importado' or exists (select 1 from public.pedidos p where p.cliente_id = c.id and p.status <> 'rascunho'))
$$;

/**
 * Lista geral (2.2): 10 colunas na ordem da spec, 4 indicadores (2.1), faixa de reativação (2.3), busca em todos os
 * endereços sem depender de formatação e os filtros (2.4). 15 por página (troca pra 30 ou 50).
 */
create or replace function public.clientes_lista(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); v_lim int := least(greatest(coalesce((p ->> 'limite')::int, 15), 1), 100); v_pag int := greatest(coalesce((p ->> 'pagina')::int, 1), 1);
        v_hoje date := privado.hoje_sp(); v_ini date := date_trunc('month', privado.hoje_sp())::date; v_ini_ant date := (date_trunc('month', privado.hoje_sp()) - interval '1 month')::date;
        v_busca text := lower(trim(coalesce(p ->> 'busca', ''))); v_dig text := privado.so_digitos(coalesce(p ->> 'busca', ''));
        total int; itens jsonb; ind jsonb; reat jsonb;
begin
  perform privado.exigir_prime(s);
  with c0 as (
    select c.* from public.clientes c where privado.cliente_definitivo(c)
  ), ag as (
    select c0.id,
      (select count(*) from public.atendimentos a join public.pedidos pp on pp.id = a.pedido_id where pp.cliente_id = c0.id and a.status in ('finalizado', 'avaliado'))::int realizadas,
      (select max(a.data) from public.atendimentos a join public.pedidos pp on pp.id = a.pedido_id where pp.cliente_id = c0.id and a.status in ('finalizado', 'avaliado')) ultimo,
      (select min(a.data) from public.atendimentos a join public.pedidos pp on pp.id = a.pedido_id where pp.cliente_id = c0.id and a.data >= v_hoje and a.status in ('agendado', 'confirmado', 'diarista_a_caminho', 'em_andamento') and pp.status not in ('cancelado', 'recusado')) proximo,
      (select count(*) from public.atendimentos a join public.pedidos pp on pp.id = a.pedido_id
        where pp.cliente_id = c0.id and (pp.pacote ->> 'modalidade' = 'pacote' or coalesce(pp.pacote ->> 'frequencia', 'avulso') not in ('avulso'))
          and pp.status not in ('cancelado', 'recusado', 'concluido') and a.status in ('agendado', 'confirmado', 'diarista_a_caminho', 'em_andamento'))::int saldo,
      (select coalesce(array_agg(distinct coalesce(a.servico, pp.pacote ->> 'tipoServico')), '{}') from public.atendimentos a join public.pedidos pp on pp.id = a.pedido_id where pp.cliente_id = c0.id) servicos,
      (select max(pp.criado_em) from public.pedidos pp where pp.cliente_id = c0.id and pp.status <> 'rascunho') ultima_solicitacao,
      (select e from public.enderecos e where e.cliente_id = c0.id and e.ativo order by e.principal desc, e.criado_em limit 1) principal,
      (select greatest(count(*) - 1, 0) from public.enderecos e where e.cliente_id = c0.id and e.ativo)::int adicionais,
      (select (a.caracteristicas ->> 'metragem')::int from public.atendimentos a join public.pedidos pp on pp.id = a.pedido_id where pp.cliente_id = c0.id and a.caracteristicas ? 'metragem' order by a.data desc limit 1) metragem,
      privado.alertas_ativos(c0.id) alertas
    from c0
  ), j as (
    select c0.*, ag.realizadas, ag.ultimo, ag.proximo, ag.saldo, ag.servicos, ag.ultima_solicitacao, ag.adicionais, ag.metragem, ag.alertas,
      coalesce((ag.principal).cidade, c0.endereco ->> 'cidade') cidade, coalesce((ag.principal).bairro, c0.endereco ->> 'bairro') bairro,
      coalesce(concat_ws(', ', (ag.principal).logradouro, nullif((ag.principal).numero, ''), nullif((ag.principal).complemento, '')), concat_ws(', ', c0.endereco ->> 'logradouro', c0.endereco ->> 'numero')) rua
      from c0 join ag on ag.id = c0.id
  ), f as (
    select * from j
     where (v_busca = '' or lower(nome) like '%' || v_busca || '%' or lower(coalesce(email, '')) like '%' || v_busca || '%' or lower(coalesce(razao_social, '')) like '%' || v_busca || '%'
            or (length(v_dig) >= 4 and (coalesce(documento, '') like '%' || v_dig || '%' or coalesce(telefone, '') like '%' || v_dig || '%'))
            or exists (select 1 from public.enderecos e where e.cliente_id = j.id and (lower(concat_ws(' ', e.logradouro, e.bairro, e.cidade, e.apelido, e.numero)) like '%' || v_busca || '%'))
            or lower(concat_ws(' ', endereco ->> 'logradouro', endereco ->> 'bairro', endereco ->> 'cidade')) like '%' || v_busca || '%')
       and (coalesce(p ->> 'cidade', '') = '' or coalesce(cidade, '') ilike '%' || (p ->> 'cidade') || '%' or exists (select 1 from public.enderecos e where e.cliente_id = j.id and e.ativo and e.cidade ilike '%' || (p ->> 'cidade') || '%'))
       and (coalesce(p ->> 'servico', '') = '' or (p ->> 'servico') = any(servicos))
       and (coalesce(p ->> 'saldo', '') = '' or (p ->> 'saldo' = 'com' and saldo > 0) or (p ->> 'saldo' = 'sem' and saldo = 0))
       and (coalesce(p ->> 'restricao', '') = '' or (p ->> 'restricao' = 'qualquer' and jsonb_array_length(alertas) > 0) or exists (select 1 from jsonb_array_elements(alertas) x where x ->> 'tipo' = p ->> 'restricao'))
       and (coalesce(p ->> 'tipoPessoa', '') = '' or (p ->> 'tipoPessoa' = 'pf' and coalesce(tipo_documento, 'cpf') = 'cpf') or (p ->> 'tipoPessoa' = 'pj' and tipo_documento = 'cnpj'))
       and (coalesce(p ->> 'origem', '') = '' or origem = p ->> 'origem')
       and (coalesce(p ->> 'cadastroDe', '') = '' or criado_em >= (p ->> 'cadastroDe')::date) and (coalesce(p ->> 'cadastroAte', '') = '' or criado_em < (p ->> 'cadastroAte')::date + 1)
       and (coalesce(p ->> 'nuncaAtendidos', '') = '' or realizadas = 0)
       and (coalesce(p ->> 'parceria', '') = '' or parceria)
       and (coalesce(p ->> 'indicador', '') = '' or (p ->> 'indicador' = 'novos' and criado_em >= v_ini) or (p ->> 'indicador' = 'pacote' and saldo > 0)
            or (p ->> 'indicador' = 'atendidos' and ultimo >= v_ini))
       and (coalesce(p ->> 'reativacao', '') = '' or (not privado.nao_prospectar(id) and ultima_solicitacao is not null and
            case p ->> 'reativacao' when '30-59' then ultima_solicitacao < now() - interval '30 days' and ultima_solicitacao >= now() - interval '60 days'
                                    when '60-89' then ultima_solicitacao < now() - interval '60 days' and ultima_solicitacao >= now() - interval '90 days'
                                    when '90+' then ultima_solicitacao < now() - interval '90 days' else false end))
  )
  select count(*), coalesce((select jsonb_agg(x) from (
      select jsonb_build_object('id', id, 'nome', nome, 'tipo', tipo, 'tipoDocumento', tipo_documento, 'parceria', parceria, 'origem', origem, 'alertas', alertas,
        'telefone', telefone, 'endereco', jsonb_build_object('rua', nullif(rua, ''), 'bairro', bairro, 'cidade', cidade, 'metragem', metragem, 'adicionais', adicionais),
        'servicos', to_jsonb(servicos), 'saldo', saldo, 'realizadas', realizadas, 'ultimo', ultimo, 'proximo', proximo) x
        from f order by
          case when p ->> 'ordem' = 'ultimo' then ultimo end desc nulls last,
          case when p ->> 'ordem' = 'proximo' then proximo end asc nulls last,
          case when p ->> 'ordem' = 'realizadas' then realizadas end desc,
          lower(nome), id
        limit v_lim offset (v_pag - 1) * v_lim) z), '[]')
    into total, itens from f;
  select jsonb_build_object(
    'total', count(*),
    'novos', count(*) filter (where c.criado_em >= v_ini), 'novosAnterior', count(*) filter (where c.criado_em >= v_ini_ant and c.criado_em < v_ini),
    'atendidos', (select count(distinct pp.cliente_id) from public.atendimentos a join public.pedidos pp on pp.id = a.pedido_id where a.status in ('finalizado', 'avaliado') and a.data >= v_ini and a.data <= v_hoje),
    'atendidosAnterior', (select count(distinct pp.cliente_id) from public.atendimentos a join public.pedidos pp on pp.id = a.pedido_id where a.status in ('finalizado', 'avaliado') and a.data >= v_ini_ant and a.data < v_ini),
    'pacote', (select count(distinct pp.cliente_id) from public.atendimentos a join public.pedidos pp on pp.id = a.pedido_id
        where (pp.pacote ->> 'modalidade' = 'pacote' or coalesce(pp.pacote ->> 'frequencia', 'avulso') not in ('avulso')) and pp.status not in ('cancelado', 'recusado', 'concluido')
          and a.status in ('agendado', 'confirmado', 'diarista_a_caminho', 'em_andamento')))
    into ind from public.clientes c where privado.cliente_definitivo(c);
  with u as (
    select c.id, (select max(pp.criado_em) from public.pedidos pp where pp.cliente_id = c.id and pp.status <> 'rascunho') ult from public.clientes c
     where privado.cliente_definitivo(c) and not privado.nao_prospectar(c.id)
  )
  select jsonb_build_object('30-59', count(*) filter (where ult < now() - interval '30 days' and ult >= now() - interval '60 days'),
    '60-89', count(*) filter (where ult < now() - interval '60 days' and ult >= now() - interval '90 days'), '90+', count(*) filter (where ult < now() - interval '90 days'))
    into reat from u;
  return jsonb_build_object('total', total, 'pagina', v_pag, 'limite', v_lim, 'itens', itens, 'indicadores', ind, 'reativacao', reat);
end $$;
revoke execute on function public.clientes_lista(jsonb) from public, anon;
grant execute on function public.clientes_lista(jsonb) to authenticated, service_role;

/**
 * + Novo cliente (5.1 e 2.5): cadastro manual pela equipe. Confere duplicidade por CPF/CNPJ, telefone e e-mail antes de
 * criar (devolve a existente). Não gera contratação, cobrança, contrato nem mensagem. Sem acesso de login (a cliente
 * ganha acesso quando entrar pelo site ou a equipe completar depois). Origem gravada.
 */
create or replace function public.criar_cliente_interno(p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; v_tipo text := case when p_dados ->> 'tipoPessoa' = 'pj' then 'empresa' else 'residencial' end;
        v_doc text; v_tdoc text; v_nome text := regexp_replace(trim(coalesce(p_dados ->> 'nome', '')), '\s+', ' ', 'g'); v_tel text := privado.so_digitos(p_dados ->> 'telefone');
        v_email text := lower(trim(coalesce(p_dados ->> 'email', ''))); v_dup uuid; c public.clientes; v_err text;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('criarClienteInterno', s, p_chave, p_dados);
  if r is not null then return r; end if;
  if v_tipo = 'empresa' then v_tdoc := 'cnpj'; v_doc := privado.normalizar_cnpj(coalesce(p_dados ->> 'documento', '')); v_err := privado.v_cnpj(v_doc);
  else v_tdoc := 'cpf'; v_doc := privado.so_digitos(p_dados ->> 'documento'); v_err := case when v_doc ~ '^[0-9]{11}$' then '' else 'CPF deve ter 11 números' end; end if;
  if v_err <> '' then perform privado.erro('DADOS_INVALIDOS', v_err, jsonb_build_object('documento', v_err)); end if;
  if char_length(v_nome) not between 2 and 120 then perform privado.erro('DADOS_INVALIDOS', 'Informe o nome', '{"nome": "Informe o nome"}'); end if;
  if v_tel !~ '^[0-9]{10,11}$' then perform privado.erro('DADOS_INVALIDOS', 'Telefone com DDD (10 ou 11 números)', '{"telefone": "Telefone com DDD"}'); end if;
  if v_email <> '' and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then perform privado.erro('DADOS_INVALIDOS', 'E-mail inválido', '{"email": "E-mail inválido"}'); end if;
  select id into v_dup from public.clientes where anonimizado_em is null and (documento = v_doc or telefone = v_tel or (v_email <> '' and email = v_email)) limit 1;
  if v_dup is not null then
    r := jsonb_build_object('duplicado', true, 'id', v_dup);
  else
    insert into public.clientes (tipo, nome, telefone, email, tipo_documento, documento, razao_social, origem, importacao)
    values (v_tipo, v_nome, v_tel, nullif(v_email, ''), v_tdoc, v_doc, case when v_tipo = 'empresa' then v_nome end, 'importado',
            jsonb_build_object('origemCadastro', 'interno', 'origemCliente', nullif(trim(coalesce(p_dados ->> 'origem', '')), ''), 'por', auth.uid(), 'em', now()))
    returning * into c;
    r := jsonb_build_object('duplicado', false, 'id', c.id);
  end if;
  perform privado.idem_gravar('criarClienteInterno', s, p_chave, p_dados, r);
  return r;
end $$;
revoke execute on function public.criar_cliente_interno(jsonb, text) from public, anon;
grant execute on function public.criar_cliente_interno(jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------- 04: Pedidos de dados (LGPD), sobre pedidos_titular
alter table public.pedidos_titular add column if not exists em_analise_em timestamptz;
alter table public.pedidos_titular add column if not exists responsavel uuid;
alter table public.pedidos_titular add column if not exists providencias jsonb not null default '[]' check (jsonb_typeof(providencias) = 'array');
alter table public.pedidos_titular add column if not exists identidade_verificada_em timestamptz;

/** Lista e indicadores (pendentes, em análise, prazo próximo, concluídos no mês). Nada é excluído aqui. */
create or replace function public.lgpd_lista(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); cfg jsonb := privado.cfg_clientes('lgpd'); v_ini timestamptz := date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
begin
  perform privado.exigir_prime(s);
  return (with x as (
      select t.*, coalesce(c.nome, d.nome) nome, coalesce(c.telefone, d.telefone) telefone, coalesce(c.email, d.email) email,
        t.criado_em + make_interval(days => (cfg ->> 'diasPrazo')::int) limite, t.estado <> 'aberto' concluido
        from public.pedidos_titular t
        left join public.clientes c on t.titular_tipo = 'cliente' and c.id = t.titular_id
        left join public.diaristas d on t.titular_tipo = 'diarista' and d.id = t.titular_id
    ), y as (
      select x.*, case when concluido then 'concluido' when limite < now() then 'vencido' when limite < now() + make_interval(days => (cfg ->> 'diasAviso')::int) then 'proximo' else 'no_prazo' end prazo,
        case when concluido then 'concluido' when em_analise_em is not null then 'em_analise' else 'pendente' end sit from x
    )
    select jsonb_build_object(
      'indicadores', jsonb_build_object('pendentes', count(*) filter (where sit = 'pendente'), 'emAnalise', count(*) filter (where sit = 'em_analise'),
        'prazoProximo', count(*) filter (where prazo in ('proximo', 'vencido')), 'concluidosMes', count(*) filter (where concluido and coalesce(executado_em, atualizado_em) >= v_ini)),
      'itens', coalesce(jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'telefone', telefone, 'email', email, 'titularTipo', titular_tipo, 'tipo', tipo, 'estado', estado,
          'situacao', sit, 'recebidoEm', criado_em, 'limite', limite, 'prazo', prazo, 'responsavel', (select email from auth.users u where u.id = y.responsavel),
          'providencias', providencias, 'motivo', motivo, 'resposta', resposta) order by concluido, limite)
        filter (where coalesce(p ->> 'situacao', '') = '' or sit = p ->> 'situacao' or (p ->> 'situacao' = 'prazo' and prazo in ('proximo', 'vencido'))), '[]'),
      'prazos', cfg)
    from y);
end $$;
revoke execute on function public.lgpd_lista(jsonb) from public, anon;
grant execute on function public.lgpd_lista(jsonb) to authenticated, service_role;

/** Assumir (em análise), verificar identidade e registrar providência; a resposta oficial e a execução seguem as RPCs que já existem. */
create or replace function public.lgpd_acao(p_id uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; t public.pedidos_titular; v_acao text := p_dados ->> 'acao'; v_txt text := left(regexp_replace(trim(coalesce(p_dados ->> 'texto', '')), '\s+', ' ', 'g'), 500);
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('lgpdAcao', s, p_chave, jsonb_build_object('id', p_id, 'dados', p_dados));
  if r is not null then return r; end if;
  select * into t from public.pedidos_titular where id = p_id for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Pedido não encontrado'); end if;
  if t.estado <> 'aberto' then perform privado.erro('TRANSICAO_PROIBIDA', 'Pedido já concluído'); end if;
  if v_acao = 'assumir' then update public.pedidos_titular set em_analise_em = coalesce(em_analise_em, now()), responsavel = auth.uid(), atualizado_em = now() where id = p_id;
  elsif v_acao = 'identidade' then update public.pedidos_titular set identidade_verificada_em = now(), em_analise_em = coalesce(em_analise_em, now()), atualizado_em = now(),
      providencias = providencias || jsonb_build_array(jsonb_build_object('texto', 'Identidade verificada', 'em', now(), 'por', auth.uid())) where id = p_id;
  elsif v_acao = 'providencia' then
    if char_length(v_txt) < 3 then perform privado.erro('DADOS_INVALIDOS', 'Descreva a providência'); end if;
    update public.pedidos_titular set em_analise_em = coalesce(em_analise_em, now()), atualizado_em = now(),
      providencias = providencias || jsonb_build_array(jsonb_build_object('texto', v_txt, 'em', now(), 'por', auth.uid())) where id = p_id;
  else perform privado.erro('DADOS_INVALIDOS', 'Ação inválida'); end if;
  r := jsonb_build_object('id', p_id, 'ok', true);
  perform privado.idem_gravar('lgpdAcao', s, p_chave, jsonb_build_object('id', p_id, 'dados', p_dados), r);
  return r;
end $$;
revoke execute on function public.lgpd_acao(uuid, jsonb, text) from public, anon;
grant execute on function public.lgpd_acao(uuid, jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------- redefinidas a partir de 20261129100000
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
  -- clientes 3.6: retornos de recuperação do dia ou atrasados (sem quem tem "Não prospectar")
  || coalesce((select jsonb_agg(jsonb_build_object('id', 'rec:' || r.id, 'tipo', 'retorno_recuperacao', 'categoria', 'solicitacoes', 'urgente', r.retorno_em < now(),
      'titulo', 'Retorno de recuperação: ' || split_part(c.nome, ' ', 1),
      'sub', concat_ws(' · ', to_char(r.retorno_em at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI'), r.retorno_obs),
      'ref', jsonb_build_object('rascunhoId', r.id, 'clienteId', c.id, 'telefone', c.telefone), 'em', r.retorno_em) order by r.retorno_em)
    from public.rascunhos_agendamento r join public.clientes c on c.id = r.cliente_id
   where r.situacao = 'ativo' and r.acao = 'retorno_programado' and r.retorno_em < (now() at time zone 'America/Sao_Paulo')::date + 1
     and not (r.acao_em is not null and r.atualizado_em > r.acao_em) and not privado.nao_prospectar(c.id)), '[]')
  -- clientes 04: pedidos de dados com prazo próximo ou vencido
  || coalesce((select jsonb_agg(jsonb_build_object('id', 'lgpd:' || t.id, 'tipo', 'pedido_lgpd', 'categoria', 'contratos', 'urgente', t.criado_em + make_interval(days => (privado.cfg_clientes('lgpd') ->> 'diasPrazo')::int) < now(),
      'titulo', 'Pedido de dados (LGPD): ' || case t.tipo when 'acesso' then 'acesso' else 'exclusão' end,
      'sub', 'prazo ' || to_char((t.criado_em + make_interval(days => (privado.cfg_clientes('lgpd') ->> 'diasPrazo')::int)) at time zone 'America/Sao_Paulo', 'DD/MM'),
      'ref', jsonb_build_object('pedidoTitularId', t.id), 'em', t.criado_em) order by t.criado_em)
    from public.pedidos_titular t where t.estado = 'aberto'
     and t.criado_em + make_interval(days => (privado.cfg_clientes('lgpd') ->> 'diasPrazo')::int) < now() + make_interval(days => (privado.cfg_clientes('lgpd') ->> 'diasAviso')::int)), '[]')
$$;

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
  -- clientes 3.1/3.7: voltar depois do prazo de "disponível" marca a interrupção (a conclusão conta como recuperada uma vez)
  update public.rascunhos_agendamento set etapa = v_etapa, etapa_indice = array_position(etapas, v_etapa), dados = v_d, atualizado_em = now(),
    interrompido = interrompido or atualizado_em < now() - make_interval(hours => (privado.cfg_clientes('recuperacao') ->> 'horasDisponivel')::int)
   where cliente_id = v_cli and situacao = 'ativo' returning * into r;
  if r.id is null then
    insert into public.rascunhos_agendamento (cliente_id, etapa, etapa_indice, dados, ficticio)
    values (v_cli, v_etapa, array_position(etapas, v_etapa), v_d, coalesce((select ficticio from public.clientes where id = v_cli), false))
    on conflict (cliente_id) where situacao = 'ativo' do update set etapa = excluded.etapa, etapa_indice = excluded.etapa_indice, dados = excluded.dados, atualizado_em = now()
    returning * into r;
  end if;
  return jsonb_build_object('id', r.id, 'etapa', r.etapa, 'atualizadoEm', r.atualizado_em);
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
    -- clientes 3.7: recuperada uma vez só, separando a espontânea da que veio depois de contato da equipe
    update public.rascunhos_agendamento set situacao = 'concluido', concluido_em = now(), pedido_id = v_p.id, atualizado_em = now(),
      recuperado_tipo = case when contatos > 0 then 'pos_contato'
        when interrompido or acao is not null or atualizado_em < now() - make_interval(hours => (privado.cfg_clientes('recuperacao') ->> 'horasDisponivel')::int) then 'espontanea' end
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

/** 14.1: alertas ativos de várias clientes de uma vez (Solicitações e Agenda e Escala mostram o ícone com o motivo). */
create or replace function public.alertas_clientes(p_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator();
begin
  perform privado.exigir_prime(s);
  if cardinality(p_ids) > 500 then perform privado.erro('DADOS_INVALIDOS', 'Até 500 clientes por vez'); end if;
  return (select coalesce(jsonb_object_agg(x.cid, privado.alertas_ativos(x.cid)), '{}')
            from (select distinct a.cliente_id cid from public.alertas_cliente a where a.ativo and a.cliente_id = any(p_ids)) x);
end $$;
revoke execute on function public.alertas_clientes(uuid[]) from public, anon;
grant execute on function public.alertas_clientes(uuid[]) to authenticated, service_role;
