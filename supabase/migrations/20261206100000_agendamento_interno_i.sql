-- Fase I: agendamento pela equipe (mesma cotação do autoagendamento), aceite do Termo por link e as pendências do
-- "Precisa de você" que faltavam (clientes 15.4 e pacotes 11.1). ADITIVA: tabela aceites_link e funções novas;
-- painel_pendencias e painel_resumo passam a somar privado.pendencias_i(). Nada de drop, rename ou troca de tipo.

-- ---------------------------------------------------------------- link de aceite (token só em hash; mostrado uma vez)
create table if not exists public.aceites_link (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references public.pedidos(id) on delete cascade,
  token_hash text not null unique,
  criado_em timestamptz not null default now(),
  expira_em timestamptz not null default now() + interval '7 days',
  invalidado_em timestamptz,
  usado_em timestamptz,
  criado_por uuid, criado_por_nome text
);
create index if not exists aceites_link_pedido_idx on public.aceites_link (pedido_id);
alter table public.aceites_link enable row level security;
alter table public.aceites_link force row level security;

-- ---------------------------------------------------------------- criação do pedido pela equipe
-- Mesma montagem e cotação do solicitar_v3 (v3_montar + cotar_v3 com a cliente "logada"), sem ticket e sem aceite: o Termo
-- fica pendente até a cliente aceitar pelo link. Endereço novo só como salvo (pacote não aceita eventual).
create or replace function privado.v3_interno(p_cliente uuid, p_dados jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c public.clientes; q jsonb; m jsonb; v_ped jsonb; v_cfg jsonb; v_ctx jsonb;
begin
  select * into c from public.clientes where id = p_cliente;
  if not found or c.anonimizado_em is not null then perform privado.erro('NAO_ENCONTRADO', 'Cliente não encontrada'); end if;
  q := jsonb_build_object('modo', 'logada', 'clienteId', c.id);
  m := privado.v3_montar(p_dados, q);
  v_ped := m -> 'pedido';
  if c.tipo = 'empresa' and v_ped ->> 'segmento' is distinct from 'empresa' then perform privado.erro('DADOS_INVALIDOS', 'Cadastro de empresa: escolha atendimento empresarial.'); end if;
  v_cfg := privado.cfg_v3();
  v_ctx := privado.v3_contexto(q, v_ped ->> 'cupom') || jsonb_build_object('agora', privado.agora_hm_sp());
  return jsonb_build_object('m', m, 'cot', privado.cotar_v3(v_ped, privado.v3_ctx_publico(v_ctx), v_cfg), 'ctx', v_ctx, 'cfg', v_cfg, 'cliente', to_jsonb(c));
end $$;

create or replace function public.cotar_interno(p_cliente uuid, p_dados jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator();
begin
  perform privado.exigir_prime(s);
  return privado.v3_interno(p_cliente, p_dados) -> 'cot';
end $$;

create or replace function public.solicitar_interno(p_cliente uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; x jsonb; m jsonb; v_cot jsonb; v_ctx jsonb; v_cfg jsonb; v_ped jsonb; c public.clientes; v_p public.pedidos; v_e public.enderecos;
  v_ref text; v_novo jsonb; v_ids jsonb := '{}'; v_at jsonb; v_rf jsonb; v_orig jsonb; v_end_id uuid; v_car jsonb; v_calc jsonb; v_tem_principal boolean; v_cupom_id uuid; v_cond_id uuid;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('solicitar_interno', s, p_chave, jsonb_build_object('c', p_cliente, 'd', p_dados)); if r is not null then return r; end if;
  perform 1 from public.clientes where id = p_cliente for update;
  x := privado.v3_interno(p_cliente, p_dados);
  m := x -> 'm'; v_cot := x -> 'cot'; v_ctx := x -> 'ctx'; v_cfg := x -> 'cfg'; v_ped := m -> 'pedido';
  select * into c from public.clientes where id = p_cliente;
  -- o valor que a equipe viu na cotação é obrigatório (mesma regra do autoagendamento)
  if (p_dados ->> 'valorEsperadoCentavos') is null or (p_dados ->> 'valorEsperadoCentavos')::numeric is distinct from (v_cot ->> 'totalCentavos')::numeric then
    perform privado.erro('CONDICAO_NAO_ATENDIDA', 'O valor foi atualizado. Confira a cotação antes de criar.', jsonb_build_object('valor', (v_cot ->> 'totalCentavos')::bigint, 'precoMudou', true));
  end if;
  if coalesce((v_cot #>> '{duracao,insuficiente}')::boolean, false) and not coalesce((v_cot #>> '{duracao,ciente}')::boolean, false) then
    perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Confirme a ciência da duração escolhida.', '{"cienteDuracao": "Confirme a ciência da duração"}');
  end if;
  for v_ref, v_novo in select k, v from jsonb_each(m -> 'novos') z(k, v) loop
    if v_novo ->> 'uso' is distinct from 'salvar' then perform privado.erro('DADOS_INVALIDOS', 'Pela equipe, endereço novo entra como imóvel salvo da cliente.'); end if;
    v_tem_principal := exists (select 1 from public.enderecos e where e.cliente_id = c.id and e.principal and e.ativo);
    insert into public.enderecos (cliente_id, cep, logradouro, numero, complemento, bairro, cidade, uf, ponto_referencia, tipo_imovel, tipo_imovel_outro, apelido, uso_unico, ativo, principal, origem, ficticio, empresa_razao_social, empresa_cnpj)
    values (c.id, v_novo ->> 'cep', v_novo ->> 'logradouro', v_novo ->> 'numero', v_novo ->> 'complemento', v_novo ->> 'bairro', v_novo ->> 'cidade', v_novo ->> 'uf', v_novo ->> 'pontoReferencia',
            v_novo ->> 'tipoImovel', nullif(v_novo ->> 'tipoImovelOutro', ''), v_novo ->> 'apelido', false, true, not v_tem_principal, 'importado', c.ficticio,
            nullif(v_novo ->> 'empresaRazaoSocial', ''), nullif(v_novo ->> 'empresaCnpj', ''))
    returning * into v_e;
    v_ids := v_ids || jsonb_build_object(v_ref, v_e.id);
  end loop;
  v_cupom_id := case when coalesce((v_cot #>> '{cupom,aplicado}')::boolean, false) then (v_ctx #>> '{cupom,_id}')::uuid end;
  v_cond_id := case when (v_cot ->> 'condicaoAplicada')::boolean then (v_ctx #>> '{condicao,_id}')::uuid end;
  insert into public.pedidos (cliente_id, pacote, status, historico, total_centavos, ficticio, endereco, aceite_condicoes, modalidade, cupom_id, condicao_comercial_id, pacote_endereco_novo, faturamento)
  values (c.id, v_cot || jsonb_build_object('tipoCliente', v_cot ->> 'segmento', 'tipoServico', v_cot #>> '{atendimentos,0,servico}', 'duracaoHoras', (v_cot #>> '{atendimentos,0,duracaoMinutos}')::int / 60,
            'quantidadeDiarias', jsonb_array_length(v_cot -> 'atendimentos'), 'modoPagamento', 'v3', 'horasExtras', 0, 'origemContratacao', 'interno'),
          'solicitado', jsonb_build_array(jsonb_build_object('de', 'rascunho', 'para', 'solicitado', 'evento', 'solicitar_interno', 'em', privado.agora_iso(), 'ator', 'prime')),
          (v_cot ->> 'totalCentavos')::bigint, c.ficticio, (select r2 -> 'endereco' from jsonb_array_elements(m -> 'refs') with ordinality z(r2, o) order by o limit 1) - 'uso' - 'id',
          jsonb_build_object('versao', privado.versao_condicoes(), 'pendente', true), v_cot ->> 'modalidade', v_cupom_id, v_cond_id, false, v_ctx ? 'faturamento')
  returning * into v_p;
  for v_at in select y from jsonb_array_elements(v_cot -> 'atendimentos') y loop
    v_orig := v_ped -> 'atendimentos' -> ((v_at ->> 'posicao')::int);
    v_rf := m -> 'refs' -> ((v_at ->> 'posicao')::int);
    v_end_id := case when v_rf ->> 'ref' like 'salvo:%' then substr(v_rf ->> 'ref', 7)::uuid else (v_ids ->> (v_rf ->> 'ref'))::uuid end;
    v_car := case when jsonb_typeof(v_orig -> 'caracteristicas') = 'object' then v_orig -> 'caracteristicas' end;
    v_calc := case when v_car is not null and v_at ->> 'servico' = 'passadoria' then privado.v3_passadoria_calculo(v_car, v_cfg) end;
    if v_calc is not null then v_car := v_car || jsonb_build_object('calculo', v_calc); end if;
    insert into public.atendimentos (pedido_id, sequencia, data, turno, hora_inicio, duracao_minutos, status, valor_dia_centavos, taxa_dia_centavos, deslocada,
                                     endereco_id, endereco, servico, caracteristicas, local_refeicao, duracao_recomendada_horas, justificativa, taxas, itens)
    values (v_p.id, (v_at ->> 'sequencia')::int, (v_at ->> 'data')::date, null, (v_at ->> 'horaInicio')::time, (v_at ->> 'duracaoMinutos')::int, 'agendado',
            (v_at ->> 'valorCentavos')::bigint, coalesce((v_at #>> '{taxas,sabado}')::bigint, 0) + coalesce((v_at #>> '{taxas,feriado}')::bigint, 0), false,
            v_end_id, (v_rf -> 'endereco') - 'uso' - 'id', v_at ->> 'servico', v_car, (v_orig -> 'localRefeicao') = 'true'::jsonb, (v_at ->> 'duracaoRecomendadaHoras')::int,
            nullif(left(trim(coalesce(v_orig ->> 'justificativa', '')), 500), ''), v_at -> 'taxas', v_at -> 'itens');
  end loop;
  perform privado.evento('pedido_criado', jsonb_build_object('pedidoId', v_p.id, 'clienteId', c.id));
  r := jsonb_build_object('pedido', jsonb_build_object('id', v_p.id, 'numero', v_p.numero_solicitacao), 'totalCentavos', v_p.total_centavos);
  perform privado.idem_gravar('solicitar_interno', s, p_chave, jsonb_build_object('c', p_cliente, 'd', p_dados), r);
  return r;
end $$;

-- ---------------------------------------------------------------- link de aceite
-- Gera um token novo (os anteriores do pedido deixam de valer) e devolve UMA vez; no banco fica só o hash.
create or replace function public.gerar_link_aceite(p_pedido uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); pe public.pedidos; v_tok text; l public.aceites_link;
begin
  perform privado.exigir_prime(s);
  select * into pe from public.pedidos where id = p_pedido for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Contratação não encontrada'); end if;
  if pe.status in ('cancelado', 'recusado', 'rascunho') then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Contratação cancelada.'); end if;
  if exists (select 1 from public.aceites_solicitacao a where a.pedido_id = pe.id) then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Esta contratação já tem aceite.'); end if;
  update public.aceites_link set invalidado_em = now() where pedido_id = pe.id and usado_em is null and invalidado_em is null;
  v_tok := encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.aceites_link (pedido_id, token_hash, criado_por, criado_por_nome)
  values (pe.id, encode(extensions.digest(v_tok, 'sha256'), 'hex'), nullif(s ->> 'id', '')::uuid, privado.nome_ator(s)) returning * into l;
  update public.pedidos set aceite_condicoes = coalesce(aceite_condicoes, '{}') || jsonb_build_object('linkEnviadoEm', now()) where id = pe.id;
  return jsonb_build_object('token', v_tok, 'expiraEm', l.expira_em);
end $$;

-- O que a página pública mostra com um token válido: só o necessário pra aceitar (primeiro nome, serviço, datas, valor e
-- versão dos termos). Token inválido, usado ou vencido: erro, sem dizer qual.
create or replace function privado.link_valido(p_token text) returns public.aceites_link
language plpgsql stable security definer set search_path = '' as $$
declare l public.aceites_link;
begin
  if coalesce(p_token, '') !~ '^[0-9a-f]{48}$' then perform privado.erro('LINK_INVALIDO', 'Link inválido ou vencido. Peça um novo à Prime.'); end if;
  select * into l from public.aceites_link where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  if not found or l.usado_em is not null or l.invalidado_em is not null or l.expira_em < now() then perform privado.erro('LINK_INVALIDO', 'Link inválido ou vencido. Peça um novo à Prime.'); end if;
  return l;
end $$;

create or replace function public.ver_aceite(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare l public.aceites_link; pe public.pedidos; c public.clientes;
begin
  l := privado.link_valido(p_token);
  select * into pe from public.pedidos where id = l.pedido_id;
  select * into c from public.clientes where id = pe.cliente_id;
  return jsonb_build_object('primeiroNome', split_part(c.nome, ' ', 1), 'modalidade', pe.modalidade, 'servico', coalesce((select a.servico from public.atendimentos a where a.pedido_id = pe.id order by a.sequencia limit 1), pe.pacote ->> 'tipoServico', ''),
    'datas', coalesce((select jsonb_agg(jsonb_build_object('data', a.data, 'horaInicio', to_char(a.hora_inicio, 'HH24:MI'), 'duracaoMinutos', a.duracao_minutos, 'bairro', a.endereco ->> 'bairro') order by a.data)
                       from public.atendimentos a where a.pedido_id = pe.id and a.status <> 'cancelado'), '[]'),
    'totalCentavos', pe.total_centavos, 'versaoCondicoes', privado.versao_condicoes(), 'versaoLegal', privado.versao_legal(), 'expiraEm', l.expira_em);
end $$;

create or replace function public.aceitar_link(p_token text, p_dados jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l public.aceites_link; pe public.pedidos; c public.clientes; v_cond text := privado.versao_condicoes(); v_legal text := privado.versao_legal(); v_hdr jsonb; v_hash text;
begin
  l := privado.link_valido(p_token);
  -- mesma ordem de bloqueio do gerar_link_aceite (pedido, depois link) e revalidação sob bloqueio (revisão do Codex)
  perform 1 from public.pedidos where id = l.pedido_id for update;
  select * into l from public.aceites_link where id = l.id for update;
  if l.usado_em is not null or l.invalidado_em is not null or l.expira_em < now() then perform privado.erro('LINK_INVALIDO', 'Link inválido ou vencido. Peça um novo à Prime.'); end if;
  if (p_dados -> 'leuTermos') is distinct from 'true'::jsonb then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Leia e aceite os Termos de Contratação.', '{"aceite": "Leia e aceite os Termos de Contratação"}'); end if;
  if p_dados ->> 'condicoes' is distinct from v_cond or p_dados ->> 'legal' is distinct from v_legal then
    perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Os Termos de Contratação mudaram. Leia a versão nova e aceite de novo.', '{"aceite": "Versão nova dos termos"}');
  end if;
  select * into pe from public.pedidos where id = l.pedido_id;
  if pe.status in ('cancelado', 'recusado') then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Esta contratação foi cancelada.'); end if;
  if exists (select 1 from public.aceites_solicitacao a where a.pedido_id = pe.id) then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Esta contratação já tem aceite.'); end if;
  select * into c from public.clientes where id = pe.cliente_id;
  v_hdr := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}');
  v_hash := encode(extensions.digest(jsonb_build_object('pedido', pe.numero_solicitacao, 'cliente', c.id, 'nome', c.nome, 'documento', c.documento,
    'condicoes', jsonb_build_object('versao', v_cond, 'sha256', (select texto_sha256 from public.condicoes_atendimento where versao = v_cond)),
    'legal', jsonb_build_object('versao', v_legal, 'sha256', (select texto_sha256 from public.documentos_legais where versao = v_legal)),
    'link', l.id, 'em', privado.agora_iso())::text, 'sha256'), 'hex');
  insert into public.aceites_solicitacao (pedido_id, cliente_id, nome, documento, whatsapp, versao_condicoes, versao_termos_uso, versao_privacidade, hash_aceite, user_agent, ip_aproximado)
  values (pe.id, c.id, c.nome, c.documento, c.telefone, v_cond, v_legal, v_legal, v_hash, left(v_hdr ->> 'user-agent', 400),
          left(coalesce(v_hdr ->> 'cf-connecting-ip', split_part(v_hdr ->> 'x-forwarded-for', ',', 1)), 64));
  update public.aceites_link set usado_em = now() where id = l.id;
  update public.pedidos set aceite_condicoes = coalesce(aceite_condicoes, '{}') - 'pendente' || jsonb_build_object('versao', v_cond, 'em', privado.agora_iso(), 'porLink', true) where id = pe.id;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- 15.4 pendências que faltavam (mesmo formato da tela Início)
create or replace function privado.pendencias_i() returns jsonb
language plpgsql stable set search_path = '' as $$
declare hoje date := (now() at time zone 'America/Sao_Paulo')::date; v jsonb := '[]';
begin
  -- Termo de Contratação pendente (contratação pela equipe ou renovação ainda sem aceite)
  v := v || coalesce((select jsonb_agg(jsonb_build_object('id', 'trm:' || pe.id, 'tipo', 'termo_pendente', 'categoria', 'contratos', 'urgente', exists (select 1 from public.atendimentos a where a.pedido_id = pe.id and a.data <= hoje + 2 and a.status <> 'cancelado'),
          'titulo', 'Termo pendente: ' || split_part(c.nome, ' ', 1), 'sub', case when privado.eh_pacote(pe) then 'PCT-' || lpad(coalesce(pe.numero_solicitacao, 0)::text, 5, '0') else 'Solicitação nº ' || pe.numero_solicitacao end
            || case when pe.aceite_condicoes ? 'linkEnviadoEm' then ' · link gerado' else ' · link não gerado' end,
          'ref', jsonb_build_object('pedidoId', pe.id, 'clienteId', c.id), 'em', pe.criado_em))
     from public.pedidos pe join public.clientes c on c.id = pe.cliente_id
    where pe.pacote ->> 'versao' = '3' and pe.status in ('solicitado', 'disponibilidade_confirmada', 'aguardando_pagamento', 'confirmado')
      and not exists (select 1 from public.aceites_solicitacao a where a.pedido_id = pe.id)
      and exists (select 1 from public.atendimentos a where a.pedido_id = pe.id and a.data >= hoje and a.status <> 'cancelado')), '[]');
  -- falha no envio de cobrança (último envio da cobrança em aberto falhou)
  v := v || coalesce((select jsonb_agg(jsonb_build_object('id', 'fec:' || g.id, 'tipo', 'falha_envio_cobranca', 'categoria', 'financeiro', 'urgente', true, 'titulo', 'Falha no envio da cobrança: ' || split_part(c.nome, ' ', 1),
          'sub', e.canal || coalesce(' · ' || e.detalhe, ''), 'ref', jsonb_build_object('pagamentoId', g.id, 'clienteId', c.id), 'em', e.em))
     from public.pagamentos g join public.pedidos pe on pe.id = g.pedido_id join public.clientes c on c.id = pe.cliente_id
     join lateral (select * from public.cobrancas_envios x where x.pagamento_id = g.id order by x.em desc limit 1) e on true
    where g.status = 'pendente' and e.situacao = 'falha'), '[]');
  -- 2ª parcela do pacote pendente perto da 3ª diária (marco nos próximos 3 dias)
  v := v || coalesce((select jsonb_agg(jsonb_build_object('id', 'p2:' || g.id, 'tipo', 'segunda_parcela', 'categoria', 'financeiro', 'urgente', g.marco_data <= hoje + 1,
          'titulo', '2ª parcela antes da 3ª diária: ' || split_part(c.nome, ' ', 1), 'sub', 'PCT-' || lpad(coalesce(pe.numero_solicitacao, 0)::text, 5, '0') || ' · 3ª diária em ' || to_char(g.marco_data, 'DD/MM'),
          'ref', jsonb_build_object('pedidoId', pe.id, 'pagamentoId', g.id), 'em', g.marco_data))
     from public.pagamentos g join public.pedidos pe on pe.id = g.pedido_id join public.clientes c on c.id = pe.cliente_id
    where g.parcela = 'metade_2' and g.status = 'pendente' and g.marco_data between hoje and hoje + 3), '[]');
  -- retorno negativo de atendimento (nota até 3 nos últimos 7 dias, sem reclamação aberta): sinal pra análise, não reclamação
  v := v || coalesce((select jsonb_agg(jsonb_build_object('id', 'neg:' || av.id, 'tipo', 'avaliacao_negativa', 'categoria', 'ocorrencias', 'urgente', false,
          'titulo', 'Retorno negativo: ' || split_part(c.nome, ' ', 1), 'sub', 'nota ' || replace(to_char(av.nota_final, 'FM0.0'), '.', ',') || ' · ' || to_char(a.data, 'DD/MM'),
          'ref', jsonb_build_object('atendimentoId', a.id, 'clienteId', c.id), 'em', av.criado_em))
     from public.avaliacoes av join public.atendimentos a on a.id = av.atendimento_id join public.pedidos pe on pe.id = a.pedido_id join public.clientes c on c.id = pe.cliente_id
    where av.nota_final <= 3 and av.criado_em > now() - interval '7 days' and not exists (select 1 from public.ocorrencias o where o.atendimento_id = a.id)), '[]');
  -- oportunidades de recuperação disponíveis: um item só, com a quantidade (não um por cadastro)
  v := v || coalesce((select case when n > 0 then jsonb_build_array(jsonb_build_object('id', 'recd', 'tipo', 'recuperacao_disponivel', 'categoria', 'solicitacoes', 'urgente', false,
          'titulo', n || case when n = 1 then ' oportunidade de recuperação disponível' else ' oportunidades de recuperação disponíveis' end, 'sub', 'Cadastros e solicitações que pararam no meio',
          'ref', '{}'::jsonb, 'em', now())) end
     from (select count(*) n from public.rascunhos_agendamento ra join public.clientes c on c.id = ra.cliente_id
            where ra.situacao = 'ativo' and not privado.nao_prospectar(c.id)
              and privado.situacao_recuperacao(ra, now(), privado.cfg_clientes('recuperacao'), false, coalesce(c.telefone ~ '^[0-9]{10,11}$', false)) = 'disponivel') x), '[]');
  return v;
end $$;

-- painel_pendencias e painel_resumo passam a incluir as de pacotes (fase G + pendências da fase I)
create or replace function public.painel_pendencias() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); l jsonb;
begin
  perform privado.exigir_prime(s);
  l := privado.painel_pendencias_lista() || privado.pendencias_definitivo() || privado.pendencias_pacotes() || privado.pendencias_financeiro() || privado.pendencias_i();
  return jsonb_build_object('itens', (select coalesce(jsonb_agg(x order by (x ->> 'urgente')::boolean desc, x ->> 'em'), '[]') from jsonb_array_elements(l) x),
    'urgentes', (select count(*) from jsonb_array_elements(l) x where (x ->> 'urgente')::boolean));
end $$;

create or replace function public.painel_resumo()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare s jsonb := privado.ator(); l jsonb;
begin
  perform privado.exigir_prime(s);
  l := privado.painel_pendencias_lista() || privado.pendencias_definitivo() || privado.pendencias_pacotes() || privado.pendencias_financeiro() || privado.pendencias_i();
  return jsonb_build_object('solicitacoesNovas', (select count(*) from public.pedidos where status = 'solicitado'),
    'pendencias', jsonb_array_length(l), 'urgentes', (select count(*) from jsonb_array_elements(l) x where (x ->> 'urgente')::boolean));
end $$;

-- ---------------------------------------------------------------- permissões
do $$ declare f text; begin
  foreach f in array array['cotar_interno(uuid, jsonb)', 'solicitar_interno(uuid, jsonb, text)', 'gerar_link_aceite(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  -- a página pública do aceite: só com o token (sem login)
  foreach f in array array['ver_aceite(text)', 'aceitar_link(text, jsonb)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
