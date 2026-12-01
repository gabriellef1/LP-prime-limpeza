-- Rodada 30/11/2026, itens 3 (LGPD, resposta 1) e 4 (Não prospectar, resposta 2). ADITIVA (só funções redefinidas).
-- 3: prazo por tipo de pedido (Configurações da Prime > Prazos e valores; vazio = prazo geral), usado na lista e na
--    pendência nova do "Precisa de você" (do aviso em diante; vencido é urgente). Regra igual a src/domain/prazos-valores.js.
-- 4: o atendimento também aplica e retira "Não prospectar"; motivo opcional; o histórico (quem, quando, ação, motivo)
--    continua em alertas_cliente e agora traz o nome de quem fez.

create or replace function privado.lgpd_prazo_dias(p_tipo text) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(privado.cfg_clientes('lgpd') #>> array['porTipo', p_tipo], '')::int, (privado.cfg_clientes('lgpd') ->> 'diasPrazo')::int, 15)
$$;
/** no_prazo | proximo | vencido | concluido (igual a situacaoPrazoLgpd em JS). */
create or replace function privado.lgpd_situacao_prazo(p_recebido timestamptz, p_tipo text, p_concluido boolean, p_agora timestamptz) returns text
language sql stable security definer set search_path = '' as $$
  select case when p_concluido then 'concluido'
    when p_recebido + make_interval(days => privado.lgpd_prazo_dias(p_tipo)) < p_agora then 'vencido'
    when p_recebido + make_interval(days => privado.lgpd_prazo_dias(p_tipo)) < p_agora + make_interval(days => coalesce((privado.cfg_clientes('lgpd') ->> 'diasAviso')::int, 3)) then 'proximo'
    else 'no_prazo' end
$$;

-- redefinida a partir de 20261130100000_clientes_d.sql: limite pelo prazo do tipo
create or replace function public.lgpd_lista(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); cfg jsonb := privado.cfg_clientes('lgpd'); v_ini timestamptz := date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
begin
  perform privado.exigir_prime(s);
  return (with x as (
      select t.*, coalesce(c.nome, d.nome) nome, coalesce(c.telefone, d.telefone) telefone, coalesce(c.email, d.email) email,
        t.criado_em + make_interval(days => privado.lgpd_prazo_dias(t.tipo)) limite, t.estado <> 'aberto' concluido
        from public.pedidos_titular t
        left join public.clientes c on t.titular_tipo = 'cliente' and c.id = t.titular_id
        left join public.diaristas d on t.titular_tipo = 'diarista' and d.id = t.titular_id
    ), y as (
      select x.*, privado.lgpd_situacao_prazo(criado_em, tipo, concluido, now()) prazo,
        case when concluido then 'concluido' when em_analise_em is not null then 'em_analise' else 'pendente' end sit from x
    )
    select jsonb_build_object(
      'indicadores', jsonb_build_object('pendentes', count(*) filter (where sit = 'pendente'), 'emAnalise', count(*) filter (where sit = 'em_analise'),
        'prazoProximo', count(*) filter (where prazo in ('proximo', 'vencido')), 'concluidosMes', count(*) filter (where concluido and coalesce(executado_em, atualizado_em) >= v_ini)),
      'itens', coalesce(jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'telefone', telefone, 'email', email, 'titularTipo', titular_tipo, 'tipo', tipo, 'estado', estado,
          'situacao', sit, 'recebidoEm', criado_em, 'limite', limite, 'prazo', prazo, 'prazoDias', privado.lgpd_prazo_dias(tipo), 'responsavel', (select email from auth.users u where u.id = y.responsavel),
          'providencias', providencias, 'motivo', motivo, 'resposta', resposta) order by concluido, limite)
        filter (where coalesce(p ->> 'situacao', '') = '' or sit = p ->> 'situacao' or (p ->> 'situacao' = 'prazo' and prazo in ('proximo', 'vencido'))), '[]'),
      'prazos', cfg)
    from y);
end $$;

-- pendências desta rodada (a 10 acrescenta o adicional de alimentação redefinindo esta função)
create or replace function privado.pendencias_rodada() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_agg(jsonb_build_object('id', 'lgpd:' || t.id, 'tipo', 'lgpd_prazo', 'categoria', 'lgpd', 'urgente', sp = 'vencido',
      'titulo', 'Pedido de dados (LGPD): ' || split_part(coalesce(c.nome, d.nome, 'Titular'), ' ', 1),
      'sub', case t.tipo when 'acesso' then 'Acesso aos dados' else 'Exclusão dos dados' end || case when sp = 'vencido' then ' · venceu em ' else ' · vence em ' end
        || to_char((t.criado_em + make_interval(days => privado.lgpd_prazo_dias(t.tipo))) at time zone 'America/Sao_Paulo', 'DD/MM'),
      'ref', jsonb_build_object('pedidoTitularId', t.id, 'clienteId', c.id), 'em', t.criado_em + make_interval(days => privado.lgpd_prazo_dias(t.tipo))))
    from (select t.*, privado.lgpd_situacao_prazo(t.criado_em, t.tipo, t.estado <> 'aberto', now()) sp from public.pedidos_titular t where t.estado = 'aberto') t
    left join public.clientes c on t.titular_tipo = 'cliente' and c.id = t.titular_id
    left join public.diaristas d on t.titular_tipo = 'diarista' and d.id = t.titular_id
   where t.sp in ('proximo', 'vencido')), '[]')
$$;

-- redefinida a partir de 20261206100000_agendamento_interno_i.sql: + pendências da rodada 30/11
create or replace function public.painel_pendencias() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); l jsonb;
begin
  perform privado.exigir_prime(s);
  l := privado.painel_pendencias_lista() || privado.pendencias_definitivo() || privado.pendencias_pacotes() || privado.pendencias_financeiro() || privado.pendencias_i() || privado.pendencias_rodada();
  return jsonb_build_object('itens', (select coalesce(jsonb_agg(x order by (x ->> 'urgente')::boolean desc, x ->> 'em'), '[]') from jsonb_array_elements(l) x),
    'urgentes', (select count(*) from jsonb_array_elements(l) x where (x ->> 'urgente')::boolean));
end $$;

-- redefinidas a partir de 20261130100000_clientes_d.sql: "Não prospectar" pela equipe toda (resposta 2), motivo opcional
create or replace function public.definir_alerta_cliente(p_cliente uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; v_tipo text := p_dados ->> 'tipo'; v_motivo text := regexp_replace(trim(coalesce(p_dados ->> 'motivo', '')), '\s+', ' ', 'g'); a public.alertas_cliente;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('definirAlertaCliente', s, p_chave, jsonb_build_object('cliente', p_cliente, 'dados', p_dados));
  if r is not null then return r; end if;
  if coalesce(v_tipo, '') not in ('atencao', 'ocorrencia_grave', 'nao_prospectar') then perform privado.erro('DADOS_INVALIDOS', 'Escolha o tipo do alerta'); end if;
  if v_tipo = 'nao_prospectar' and v_motivo = '' then v_motivo := 'Motivo não informado'; end if;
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

create or replace function public.retirar_alerta_cliente(p_id uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; a public.alertas_cliente;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('retirarAlertaCliente', s, p_chave, jsonb_build_object('id', p_id, 'dados', p_dados));
  if r is not null then return r; end if;
  select * into a from public.alertas_cliente where id = p_id and ativo for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Alerta não encontrado ou já retirado'); end if;
  update public.alertas_cliente set ativo = false, retirado_por = auth.uid(), retirado_em = now(), retirado_motivo = nullif(left(trim(coalesce(p_dados ->> 'motivo', '')), 500), '')
   where id = p_id returning * into a;
  r := jsonb_build_object('id', a.id, 'ativo', false);
  perform privado.idem_gravar('retirarAlertaCliente', s, p_chave, jsonb_build_object('id', p_id, 'dados', p_dados), r);
  return r;
end $$;

create or replace function public.alertas_do_cliente(p_cliente uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator();
begin
  perform privado.exigir_prime(s);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'tipo', a.tipo, 'motivo', a.motivo, 'ativo', a.ativo, 'criadoEm', a.criado_em,
      'criadoPor', (select coalesce(u.raw_user_meta_data ->> 'nome', u.email) from auth.users u where u.id = a.criado_por), 'retiradoEm', a.retirado_em, 'retiradoMotivo', a.retirado_motivo,
      'retiradoPor', (select coalesce(u.raw_user_meta_data ->> 'nome', u.email) from auth.users u where u.id = a.retirado_por)) order by a.criado_em desc), '[]')
    from public.alertas_cliente a where a.cliente_id = p_cliente);
end $$;
