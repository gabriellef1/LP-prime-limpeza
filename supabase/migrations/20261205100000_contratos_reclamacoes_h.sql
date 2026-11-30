-- Perfil da cliente: abas Contratos (seção 12) e Reclamações (seção 13), fase H. ADITIVA: tabela contratos_personalizados,
-- colunas NOVAS em ocorrencias (todas opcionais; as linhas antigas continuam válidas), funções novas. Nada de drop, rename
-- ou troca de tipo; nenhum dado existente é alterado (as colunas novas nascem nulas e a leitura deduz o que falta).

-- ---------------------------------------------------------------- contratos personalizados (12.3)
create table if not exists public.contratos_personalizados (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  pedido_id uuid references public.pedidos(id) on delete set null,
  titulo text not null,
  relacao text not null default 'complementa' check (relacao in ('complementa', 'substitui')),
  vigencia_inicio date, vigencia_fim date,
  observacoes text,
  situacao text not null default 'pendente' check (situacao in ('pendente', 'enviado', 'aceito', 'cancelado', 'substituido')),
  enviado_em timestamptz, aceito_em timestamptz,
  evidencias jsonb not null default '{}',
  criado_por uuid, criado_por_nome text, criado_em timestamptz not null default now(), historico jsonb not null default '[]'
);
create index if not exists contratos_personalizados_cliente_idx on public.contratos_personalizados (cliente_id);
alter table public.contratos_personalizados enable row level security;
alter table public.contratos_personalizados force row level security;

-- ---------------------------------------------------------------- reclamações: colunas novas em ocorrencias (13)
alter table public.ocorrencias add column if not exists origem text check (origem is null or origem in ('portal', 'interno', 'retorno'));
alter table public.ocorrencias add column if not exists canal text;
alter table public.ocorrencias add column if not exists recebido_em timestamptz;
alter table public.ocorrencias add column if not exists motivo text check (motivo is null or motivo in ('qualidade', 'atraso', 'conduta', 'nao_realizado', 'orientacao', 'dano', 'outros'));
alter table public.ocorrencias add column if not exists profissionais uuid[];
alter table public.ocorrencias add column if not exists resultado text check (resultado is null or resultado in ('procedente', 'parcial', 'improcedente', 'prazo'));
alter table public.ocorrencias add column if not exists resolucao text check (resolucao is null or resolucao in ('resolvida', 'parcial', 'nao_resolvida', 'nao_se_aplica'));
alter table public.ocorrencias add column if not exists gravidade text check (gravidade is null or gravidade in ('baixa', 'media', 'alta'));
alter table public.ocorrencias add column if not exists manifestacao_profissional text;
alter table public.ocorrencias add column if not exists apuracao text;
alter table public.ocorrencias add column if not exists conclusao_interna text;
alter table public.ocorrencias add column if not exists resposta_oficial text;
alter table public.ocorrencias add column if not exists encerrado_em timestamptz;
alter table public.ocorrencias add column if not exists registrado_por uuid;
alter table public.ocorrencias add column if not exists registrado_por_nome text;
-- notas internas (tratativas, quem fez cada passo): NUNCA no historico, que a cliente vê pelo listar_ocorrencias
alter table public.ocorrencias add column if not exists notas_internas jsonb not null default '[]';

-- motivo antigo (tipo) -> motivo novo, sem gravar nada: só na leitura
create or replace function privado.motivo_reclamacao(o public.ocorrencias) returns text
language sql immutable set search_path = '' as $$
  select coalesce(o.motivo, case o.tipo when 'dano' then 'dano' when 'item_nao_feito' then 'nao_realizado' when 'atraso' then 'atraso' when 'comportamento' then 'conduta' else 'outros' end)
$$;

-- ---------------------------------------------------------------- 12.2 contratos e aceites da cliente
create or replace function public.contratos_lista(p_cliente uuid, p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); v_tam int; v_pag int;
begin
  perform privado.exigir_prime(s);
  if not exists (select 1 from public.clientes where id = p_cliente) then perform privado.erro('NAO_ENCONTRADO', 'Cliente não encontrada'); end if;
  p := coalesce(p, '{}');
  v_tam := case when (p ->> 'tamanho') in ('15', '30', '50') then (p ->> 'tamanho')::int else 15 end;
  v_pag := greatest(coalesce(nullif(p ->> 'pagina', '')::int, 1), 1);
  return (
    with termos as (
      -- um Termo de Contratação por contratação (avulsa ou pacote); renovação e contratação interna pedem aceite novo
      select pe.id, 'termo' tipo, 'Termo de Contratação' titulo, coalesce(ac.versao_condicoes, pe.aceite_condicoes ->> 'versao') versao,
             case when privado.eh_pacote(pe) then 'PCT-' || lpad(coalesce(pe.numero_solicitacao, 0)::text, 5, '0') else 'Solicitação nº ' || pe.numero_solicitacao end vinculo, pe.id pedido_id,
             case when pe.historico -> 0 ->> 'ator' = 'cliente' then 'autoagendamento' else 'interno' end origem,
             case when ac.id is not null then ac.aceito_em else (pe.aceite_condicoes ->> 'linkEnviadoEm')::timestamptz end enviado_em, ac.aceito_em,
             case when pe.status in ('cancelado', 'recusado') then 'cancelado' when ac.id is not null then 'aceito' else 'pendente' end situacao,
             null::date vigencia_inicio, null::date vigencia_fim, null relacao, ac.id aceite_id, pe.criado_em
        from public.pedidos pe left join public.aceites_solicitacao ac on ac.pedido_id = pe.id
       where pe.cliente_id = p_cliente and pe.status <> 'rascunho' and pe.pacote ->> 'versao' = '3'),
    pers as (
      select c.id, 'personalizado' tipo, c.titulo, null versao,
             (select case when privado.eh_pacote(x) then 'PCT-' || lpad(coalesce(x.numero_solicitacao, 0)::text, 5, '0') else 'Solicitação nº ' || x.numero_solicitacao end from public.pedidos x where x.id = c.pedido_id) vinculo,
             c.pedido_id, 'interno' origem, c.enviado_em, c.aceito_em, c.situacao, c.vigencia_inicio, c.vigencia_fim, c.relacao, null::uuid aceite_id, c.criado_em
        from public.contratos_personalizados c where c.cliente_id = p_cliente),
    tudo as (select * from termos union all select * from pers),
    f as (select * from tudo
           where (coalesce(p ->> 'situacao', '') = '' or (p ->> 'situacao' = 'aceitos' and situacao = 'aceito') or (p ->> 'situacao' = 'pendentes' and situacao in ('pendente', 'enviado')) or situacao = p ->> 'situacao')
             and (coalesce(p ->> 'tipo', '') = '' or tipo = p ->> 'tipo')
             and (coalesce(p ->> 'origem', '') = '' or origem = p ->> 'origem'))
    select jsonb_build_object(
      'contagem', jsonb_build_object('todos', (select count(*) from tudo), 'aceitos', (select count(*) from tudo where situacao = 'aceito'), 'pendentes', (select count(*) from tudo where situacao in ('pendente', 'enviado')),
        'termos', (select count(*) from tudo where tipo = 'termo'), 'personalizados', (select count(*) from tudo where tipo = 'personalizado')),
      'total', (select count(*) from f),
      'itens', coalesce((select jsonb_agg(to_jsonb(x) order by x.criado_em desc) from (select * from f order by criado_em desc limit v_tam offset (v_pag - 1) * v_tam) x), '[]'),
      'pagina', v_pag, 'tamanho', v_tam));
end $$;

-- 12.4 evidências do aceite (o documento exato: versões e hash; IP só aproximado)
create or replace function public.evidencias_aceite(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); a public.aceites_solicitacao; c public.contratos_personalizados;
begin
  perform privado.exigir_prime(s);
  select * into a from public.aceites_solicitacao where id = p_id or pedido_id = p_id limit 1;
  if found then
    return jsonb_build_object('tipo', 'termo', 'aceitoEm', a.aceito_em, 'nome', a.nome, 'documento', a.documento, 'versaoCondicoes', a.versao_condicoes, 'versaoTermosUso', a.versao_termos_uso,
      'versaoPrivacidade', a.versao_privacidade, 'hash', a.hash_aceite, 'navegador', left(a.user_agent, 160), 'ipAproximado', a.ip_aproximado,
      'resumoCondicoes', (select x.resumo from public.condicoes_atendimento x where x.versao = a.versao_condicoes));
  end if;
  select * into c from public.contratos_personalizados where id = p_id;
  if found then return jsonb_build_object('tipo', 'personalizado', 'aceitoEm', c.aceito_em, 'evidencias', c.evidencias, 'historico', c.historico); end if;
  perform privado.erro('NAO_ENCONTRADO', 'Sem aceite registrado');
end $$;

create or replace function public.salvar_contrato_personalizado(p_cliente uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; c public.contratos_personalizados; v_ped uuid := nullif(p_dados ->> 'pedidoId', '')::uuid;
begin
  perform privado.exigir_admin(s);
  r := privado.idem_ler('salvar_contrato_personalizado', s, p_chave, jsonb_build_object('c', p_cliente, 'd', p_dados)); if r is not null then return r; end if;
  if not exists (select 1 from public.clientes where id = p_cliente and anonimizado_em is null) then perform privado.erro('NAO_ENCONTRADO', 'Cliente não encontrada'); end if;
  if char_length(trim(coalesce(p_dados ->> 'titulo', ''))) < 3 then perform privado.erro('DADOS_INVALIDOS', 'Informe o título', '{"titulo": "Informe o título"}'); end if;
  if v_ped is not null and not exists (select 1 from public.pedidos where id = v_ped and cliente_id = p_cliente) then perform privado.erro('DADOS_INVALIDOS', 'Contratação de outra cliente'); end if;
  if coalesce(p_dados ->> 'relacao', 'complementa') not in ('complementa', 'substitui') then perform privado.erro('DADOS_INVALIDOS', 'Relação inválida'); end if;
  if nullif(p_dados ->> 'vigenciaFim', '')::date < nullif(p_dados ->> 'vigenciaInicio', '')::date then perform privado.erro('DADOS_INVALIDOS', 'A vigência termina antes de começar'); end if;
  insert into public.contratos_personalizados (cliente_id, pedido_id, titulo, relacao, vigencia_inicio, vigencia_fim, observacoes, criado_por, criado_por_nome, historico)
  values (p_cliente, v_ped, left(trim(p_dados ->> 'titulo'), 120), coalesce(p_dados ->> 'relacao', 'complementa'), nullif(p_dados ->> 'vigenciaInicio', '')::date, nullif(p_dados ->> 'vigenciaFim', '')::date,
          nullif(left(trim(coalesce(p_dados ->> 'observacoes', '')), 1000), ''), nullif(s ->> 'id', '')::uuid, privado.nome_ator(s),
          jsonb_build_array(jsonb_build_object('acao', 'criado', 'em', now(), 'por', privado.nome_ator(s))))
  returning * into c;
  r := jsonb_build_object('id', c.id);
  perform privado.idem_gravar('salvar_contrato_personalizado', s, p_chave, jsonb_build_object('c', p_cliente, 'd', p_dados), r);
  return r;
end $$;

-- envio registrado (o link de aceite entra na fase I), aceite formalizado fora do sistema (com descrição da evidência), cancelar
create or replace function public.acao_contrato_personalizado(p_id uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; c public.contratos_personalizados; a text := p_dados ->> 'acao';
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('acao_contrato_personalizado', s, p_chave, jsonb_build_object('id', p_id, 'd', p_dados)); if r is not null then return r; end if;
  select * into c from public.contratos_personalizados where id = p_id for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Contrato não encontrado'); end if;
  if c.situacao in ('aceito', 'cancelado', 'substituido') then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Contrato já encerrado.'); end if;
  if a = 'registrar_envio' then
    update public.contratos_personalizados set situacao = 'enviado', enviado_em = now(), historico = historico || jsonb_build_array(jsonb_build_object('acao', 'enviado', 'canal', coalesce(p_dados ->> 'canal', 'whatsapp'), 'em', now(), 'por', privado.nome_ator(s))) where id = c.id;
  elsif a = 'registrar_aceite_externo' then
    perform privado.exigir_admin(s);
    if char_length(trim(coalesce(p_dados ->> 'evidencia', ''))) < 5 then perform privado.erro('DADOS_INVALIDOS', 'Descreva como o aceite foi formalizado', '{"evidencia": "Descreva a evidência"}'); end if;
    update public.contratos_personalizados set situacao = 'aceito', aceito_em = coalesce(nullif(p_dados ->> 'aceitoEm', '')::timestamptz, now()),
      evidencias = jsonb_build_object('forma', 'externa', 'descricao', left(trim(p_dados ->> 'evidencia'), 500), 'registradoPor', privado.nome_ator(s), 'registradoEm', now()),
      historico = historico || jsonb_build_array(jsonb_build_object('acao', 'aceite_externo', 'em', now(), 'por', privado.nome_ator(s))) where id = c.id;
  elsif a = 'cancelar' then
    perform privado.exigir_admin(s);
    update public.contratos_personalizados set situacao = 'cancelado', historico = historico || jsonb_build_array(jsonb_build_object('acao', 'cancelado', 'em', now(), 'por', privado.nome_ator(s), 'motivo', left(coalesce(p_dados ->> 'motivo', ''), 300))) where id = c.id;
  else perform privado.erro('DADOS_INVALIDOS', 'Ação desconhecida'); end if;
  r := jsonb_build_object('ok', true);
  perform privado.idem_gravar('acao_contrato_personalizado', s, p_chave, jsonb_build_object('id', p_id, 'd', p_dados), r);
  return r;
end $$;

-- ---------------------------------------------------------------- 13.6 reclamações da cliente
create or replace function privado.reclamacao_j(o public.ocorrencias) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', o.id, 'atendimentoId', o.atendimento_id, 'motivo', privado.motivo_reclamacao(o), 'descricao', o.descricao,
    'origem', coalesce(o.origem, 'portal'), 'canal', o.canal, 'recebidoEm', coalesce(o.recebido_em, o.criado_em), 'registradoEm', o.criado_em, 'registradoPorNome', o.registrado_por_nome,
    'situacao', case o.estado when 'resolvido' then 'encerrada' else o.estado end, 'resultado', o.resultado, 'resolucao', o.resolucao, 'gravidade', o.gravidade,
    'fotos', case when o.foto_path is not null then 1 else 0 end,
    'atendimento', (select jsonb_build_object('data', a.data, 'horaInicio', to_char(a.hora_inicio, 'HH24:MI'), 'duracaoMinutos', a.duracao_minutos, 'servico', coalesce(a.servico, pe.pacote ->> 'tipoServico'),
        'pacote', case when privado.eh_pacote(pe) then 'PCT-' || lpad(coalesce(pe.numero_solicitacao, 0)::text, 5, '0') end, 'imovel', coalesce(a.endereco ->> 'apelido', a.endereco ->> 'bairro'),
        'liberadaEm', (select h ->> 'em' from jsonb_array_elements(coalesce(a.historico, '[]')) h where h ->> 'para' = 'finalizado' order by h ->> 'em' desc limit 1), 'status', a.status)
      from public.atendimentos a join public.pedidos pe on pe.id = a.pedido_id where a.id = o.atendimento_id),
    'profissionais', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'nome', d.nome)) from public.diaristas d
        where d.id = any(coalesce(o.profissionais, (select array[a.diarista_id] from public.atendimentos a where a.id = o.atendimento_id and a.diarista_id is not null)))), '[]'),
    'manifestacaoProfissional', o.manifestacao_profissional, 'apuracao', o.apuracao, 'conclusaoInterna', o.conclusao_interna, 'respostaOficial', o.resposta_oficial,
    'encerradoEm', o.encerrado_em, 'historico', o.historico, 'notasInternas', o.notas_internas)
$$;

create or replace function public.reclamacoes_lista(p_cliente uuid, p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); v_tam int; v_pag int;
begin
  perform privado.exigir_prime(s);
  p := coalesce(p, '{}');
  v_tam := case when (p ->> 'tamanho') in ('15', '30', '50') then (p ->> 'tamanho')::int else 15 end;
  v_pag := greatest(coalesce(nullif(p ->> 'pagina', '')::int, 1), 1);
  return (
    with t as (select privado.reclamacao_j(o) j, coalesce(o.recebido_em, o.criado_em) rec from public.ocorrencias o where o.cliente_id = p_cliente),
    f as (select * from t
           where (coalesce(p ->> 'situacao', '') = '' or j ->> 'situacao' = p ->> 'situacao')
             and (coalesce(p ->> 'motivo', '') = '' or j ->> 'motivo' = p ->> 'motivo') and (coalesce(p ->> 'origem', '') = '' or j ->> 'origem' = p ->> 'origem')
             and (coalesce(p ->> 'resultado', '') = '' or j ->> 'resultado' = p ->> 'resultado') and (coalesce(p ->> 'resolucao', '') = '' or j ->> 'resolucao' = p ->> 'resolucao')
             and (coalesce(p ->> 'profissional', '') = '' or exists (select 1 from jsonb_array_elements(j -> 'profissionais') x where x ->> 'id' = p ->> 'profissional'))
             and (coalesce(p ->> 'fotos', '') = '' or (j ->> 'fotos')::int > 0)
             and (coalesce(p ->> 'de', '') = '' or rec::date >= (p ->> 'de')::date) and (coalesce(p ->> 'ate', '') = '' or rec::date <= (p ->> 'ate')::date))
    select jsonb_build_object(
      'contagem', jsonb_build_object('todas', (select count(*) from t), 'aberto', (select count(*) from t where j ->> 'situacao' = 'aberto'),
        'em_analise', (select count(*) from t where j ->> 'situacao' = 'em_analise'), 'encerrada', (select count(*) from t where j ->> 'situacao' = 'encerrada')),
      'total', (select count(*) from f),
      'itens', coalesce((select jsonb_agg(x.j order by x.rec desc) from (select j, rec from f order by rec desc limit v_tam offset (v_pag - 1) * v_tam) x), '[]'),
      'pagina', v_pag, 'tamanho', v_tam,
      'atendimentos', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'data', a.data, 'servico', a.servico, 'profissional', d.nome) order by a.data desc)
                                from public.atendimentos a join public.pedidos pe on pe.id = a.pedido_id left join public.diaristas d on d.id = a.diarista_id
                               where pe.cliente_id = p_cliente and a.data <= (now() at time zone 'America/Sao_Paulo')::date + 1 and a.status <> 'cancelado'), '[]')));
end $$;

-- 13.1 registro interno: data e hora do RECEBIMENTO separadas do registro no sistema; nada financeiro acontece sozinho
create or replace function public.registrar_reclamacao(p_cliente uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; a public.atendimentos; o public.ocorrencias; v_mot text := p_dados ->> 'motivo'; v_rec timestamptz;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('registrar_reclamacao', s, p_chave, jsonb_build_object('c', p_cliente, 'd', p_dados)); if r is not null then return r; end if;
  select a2.* into a from public.atendimentos a2 join public.pedidos pe on pe.id = a2.pedido_id where a2.id = nullif(p_dados ->> 'atendimentoId', '')::uuid and pe.cliente_id = p_cliente;
  if not found then perform privado.erro('DADOS_INVALIDOS', 'Escolha o atendimento', '{"atendimentoId": "Escolha o atendimento"}'); end if;
  if v_mot is null or v_mot not in ('qualidade', 'atraso', 'conduta', 'nao_realizado', 'orientacao', 'dano', 'outros') then perform privado.erro('DADOS_INVALIDOS', 'Escolha o motivo', '{"motivo": "Escolha o motivo"}'); end if;
  if char_length(trim(coalesce(p_dados ->> 'descricao', ''))) not between 10 and 1000 then perform privado.erro('DADOS_INVALIDOS', 'Descreva o relato (10 a 1000 caracteres)', '{"descricao": "Descreva o relato"}'); end if;
  v_rec := nullif(p_dados ->> 'recebidoEm', '')::timestamptz;
  if v_rec is null then perform privado.erro('DADOS_INVALIDOS', 'Informe quando a reclamação foi recebida', '{"recebidoEm": "Informe a data e a hora do recebimento"}'); end if;
  if v_rec > now() + interval '5 minutes' then perform privado.erro('DADOS_INVALIDOS', 'O recebimento não pode ser no futuro', '{"recebidoEm": "Data futura"}'); end if;
  if coalesce(p_dados ->> 'origem', 'interno') not in ('interno', 'retorno') then perform privado.erro('DADOS_INVALIDOS', 'Origem inválida'); end if;
  insert into public.ocorrencias (atendimento_id, cliente_id, tipo, descricao, estado, historico, origem, canal, recebido_em, motivo, profissionais, registrado_por, registrado_por_nome)
  values (a.id, p_cliente, case v_mot when 'dano' then 'dano' when 'nao_realizado' then 'item_nao_feito' when 'atraso' then 'atraso' when 'conduta' then 'comportamento' else 'outro' end,
          trim(p_dados ->> 'descricao'), 'aberto', jsonb_build_array(jsonb_build_object('para', 'aberto', 'em', now())),
          coalesce(p_dados ->> 'origem', 'interno'), nullif(left(coalesce(p_dados ->> 'canal', ''), 30), ''), v_rec, v_mot,
          case when a.diarista_id is not null then array[a.diarista_id] end, nullif(s ->> 'id', '')::uuid, privado.nome_ator(s))
  returning * into o;
  update public.ocorrencias set notas_internas = jsonb_build_array(jsonb_build_object('acao', 'registrada', 'em', now(), 'por', privado.nome_ator(s), 'canal', p_dados ->> 'canal')) where id = o.id;
  r := jsonb_build_object('id', o.id);
  perform privado.idem_gravar('registrar_reclamacao', s, p_chave, jsonb_build_object('c', p_cliente, 'd', p_dados), r);
  return r;
end $$;

-- 13.5/13.7 tratativa da reclamação: análise, manifestação, apuração, contatos, encerramento (resultado e resolução independentes)
create or replace function public.acao_reclamacao(p_id uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; o public.ocorrencias; a text := p_dados ->> 'acao'; v_txt text := left(trim(coalesce(p_dados ->> 'texto', '')), 2000);
  ev jsonb := jsonb_build_object('acao', p_dados ->> 'acao', 'em', now(), 'por', privado.nome_ator(s));
  marco jsonb := jsonb_build_object('evento', p_dados ->> 'acao', 'em', now());
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('acao_reclamacao', s, p_chave, jsonb_build_object('id', p_id, 'd', p_dados)); if r is not null then return r; end if;
  select * into o from public.ocorrencias where id = p_id for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Reclamação não encontrada'); end if;
  if o.estado = 'resolvido' and a <> 'complemento' then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Reclamação encerrada.'); end if;
  if a in ('manifestacao', 'apuracao', 'tratativa', 'complemento') and char_length(v_txt) < 3 then perform privado.erro('DADOS_INVALIDOS', 'Escreva o texto', '{"texto": "Escreva o texto"}'); end if;
  case a
    when 'analisar' then update public.ocorrencias set estado = 'em_analise', atualizado_em = now(), historico = historico || jsonb_build_array(jsonb_build_object('de', o.estado, 'para', 'em_analise', 'em', now())), notas_internas = notas_internas || jsonb_build_array(ev) where id = o.id;
    when 'manifestacao' then update public.ocorrencias set manifestacao_profissional = v_txt, atualizado_em = now(), notas_internas = notas_internas || jsonb_build_array(ev) where id = o.id;
    when 'apuracao' then update public.ocorrencias set apuracao = v_txt, atualizado_em = now(), notas_internas = notas_internas || jsonb_build_array(ev) where id = o.id;
    when 'tratativa' then update public.ocorrencias set atualizado_em = now(), notas_internas = notas_internas || jsonb_build_array(ev || jsonb_build_object('texto', v_txt)) where id = o.id;
    when 'complemento' then update public.ocorrencias set atualizado_em = now(), notas_internas = notas_internas || jsonb_build_array(ev || jsonb_build_object('texto', v_txt)) where id = o.id;
    when 'gravidade' then
      if coalesce(p_dados ->> 'gravidade', '') not in ('baixa', 'media', 'alta') then perform privado.erro('DADOS_INVALIDOS', 'Gravidade inválida'); end if;
      update public.ocorrencias set gravidade = p_dados ->> 'gravidade', atualizado_em = now(), notas_internas = notas_internas || jsonb_build_array(ev || jsonb_build_object('gravidade', p_dados ->> 'gravidade')) where id = o.id;
    when 'encerrar' then
      if coalesce(p_dados ->> 'resultado', '') not in ('procedente', 'parcial', 'improcedente', 'prazo') then perform privado.erro('DADOS_INVALIDOS', 'Escolha o resultado', '{"resultado": "Escolha o resultado"}'); end if;
      if coalesce(p_dados ->> 'resolucao', '') not in ('resolvida', 'parcial', 'nao_resolvida', 'nao_se_aplica') then perform privado.erro('DADOS_INVALIDOS', 'Escolha a resolução', '{"resolucao": "Escolha a resolução"}'); end if;
      update public.ocorrencias set estado = 'resolvido', resultado = p_dados ->> 'resultado', resolucao = p_dados ->> 'resolucao', encerrado_em = now(),
        conclusao_interna = nullif(left(trim(coalesce(p_dados ->> 'conclusao', '')), 2000), ''), resposta_oficial = nullif(left(trim(coalesce(p_dados ->> 'respostaOficial', '')), 2000), ''),
        atualizado_em = now(), notas_internas = notas_internas || jsonb_build_array(ev || jsonb_build_object('resultado', p_dados ->> 'resultado', 'resolucao', p_dados ->> 'resolucao')),
        -- pra cliente (13.10): só o encerramento e a resposta oficial; nada de apuração, manifestação ou conclusão interna
        historico = historico || jsonb_build_array(jsonb_build_object('de', o.estado, 'para', 'resolvido', 'em', now(), 'resposta', nullif(left(trim(coalesce(p_dados ->> 'respostaOficial', '')), 2000), '')))
       where id = o.id;
    else perform privado.erro('DADOS_INVALIDOS', 'Ação desconhecida');
  end case;
  r := jsonb_build_object('ok', true);
  perform privado.idem_gravar('acao_reclamacao', s, p_chave, jsonb_build_object('id', p_id, 'd', p_dados), r);
  return r;
end $$;

-- ---------------------------------------------------------------- permissões
do $$ declare f text; begin
  foreach f in array array['contratos_lista(uuid, jsonb)', 'evidencias_aceite(uuid)', 'salvar_contrato_personalizado(uuid, jsonb, text)', 'acao_contrato_personalizado(uuid, jsonb, text)',
                           'reclamacoes_lista(uuid, jsonb)', 'registrar_reclamacao(uuid, jsonb, text)', 'acao_reclamacao(uuid, jsonb, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
