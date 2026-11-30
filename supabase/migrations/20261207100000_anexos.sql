-- Fechamento, item 1: uma estrutura só pra arquivos (fotos da reclamação, PDF do contrato personalizado, arquivo da NF e
-- comprovante de pagamento). ADITIVA: bucket privado "anexos" (limite de tamanho e tipos no próprio bucket), tabela
-- anexos e funções novas. O arquivo passa SEMPRE pela function documentos: tipo pelos bytes, tamanho e permissão conferidos
-- no servidor; caminho <contexto>/<cliente>/<uuid>.<ext> (nome original nunca vira caminho); leitura só por URL assinada curta.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('anexos', 'anexos', false, 5242880, array['image/jpeg', 'image/png', 'application/pdf'])
on conflict (id) do nothing;

create table if not exists public.anexos (
  id uuid primary key default gen_random_uuid(),
  contexto text not null check (contexto in ('reclamacao', 'contrato', 'nf', 'comprovante')),
  ref_id uuid not null,                  -- ocorrência, contrato personalizado, pedido (NF) ou cobrança (comprovante)
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  storage_path text unique,
  mime text not null check (mime in ('image/jpeg', 'image/png', 'application/pdf')),
  tamanho int not null check (tamanho between 1 and 5242880),
  nome_exibicao text,                    -- só pra mostrar (sem caminho); nunca usado no storage
  enviado_por uuid, enviado_por_tipo text not null check (enviado_por_tipo in ('cliente', 'prime')), enviado_por_nome text,
  visivel_cliente boolean not null default false,
  situacao text not null default 'reservado' check (situacao in ('reservado', 'ativo', 'removido')),
  criado_em timestamptz not null default now(), removido_em timestamptz
);
create index if not exists anexos_ref_idx on public.anexos (contexto, ref_id);
alter table public.anexos enable row level security;
alter table public.anexos force row level security;

-- de quem é o registro de referência (e se existe); null = não encontrado
create or replace function privado.anexo_dono(p_contexto text, p_ref uuid) returns uuid
language sql stable set search_path = '' as $$
  select case p_contexto
    when 'reclamacao' then (select o.cliente_id from public.ocorrencias o where o.id = p_ref)
    when 'contrato' then (select c.cliente_id from public.contratos_personalizados c where c.id = p_ref)
    when 'nf' then (select p.cliente_id from public.pedidos p where p.id = p_ref)
    when 'comprovante' then (select p.cliente_id from public.pagamentos g join public.pedidos p on p.id = g.pedido_id where g.id = p_ref)
  end
$$;

/**
 * Reserva o envio (chamada pela function com o token de quem envia): confere quem pode mandar o quê, o tipo permitido
 * no contexto e a cota (reclamação: até 5 fotos da cliente e até 5 da equipe). Devolve id e caminho.
 * Cliente: só foto da própria reclamação. Equipe: foto interna da reclamação (não aparece pra cliente); contrato
 * personalizado e NF só administração e atendimento conforme abaixo; comprovante pela equipe.
 */
create or replace function public.reservar_anexo(p_contexto text, p_ref uuid, p_mime text, p_tamanho int, p_nome text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); v_dono uuid; v_tipo text; v_n int; a public.anexos; v_ext text;
begin
  if p_contexto not in ('reclamacao', 'contrato', 'nf', 'comprovante') then perform privado.erro('DADOS_INVALIDOS', 'Contexto inválido'); end if;
  if p_mime not in ('image/jpeg', 'image/png', 'application/pdf') then perform privado.erro('DADOS_INVALIDOS', 'Formato não aceito: use JPG, PNG ou PDF'); end if;
  if p_tamanho is null or p_tamanho < 1 or p_tamanho > 5242880 then perform privado.erro('DADOS_INVALIDOS', 'Arquivo maior que 5 MB'); end if;
  if p_contexto = 'reclamacao' and p_mime = 'application/pdf' then perform privado.erro('DADOS_INVALIDOS', 'Na reclamação, envie fotos (JPG ou PNG)'); end if;
  if p_contexto = 'contrato' and p_mime <> 'application/pdf' then perform privado.erro('DADOS_INVALIDOS', 'O contrato vai em PDF'); end if;
  v_dono := privado.anexo_dono(p_contexto, p_ref);
  if v_dono is null then perform privado.erro('NAO_ENCONTRADO', 'Registro não encontrado'); end if;
  if s ->> 'ator' = 'cliente' then
    if p_contexto <> 'reclamacao' or (s ->> 'id')::uuid is distinct from v_dono then perform privado.erro('ATOR_SEM_PERMISSAO', 'Sem permissão'); end if;
    v_tipo := 'cliente';
  elsif s ->> 'ator' = 'prime' then
    if p_contexto = 'contrato' then perform privado.exigir_admin(s); end if;
    v_tipo := 'prime';
  else perform privado.erro('ATOR_SEM_PERMISSAO', 'Sem permissão'); end if;
  if p_contexto = 'reclamacao' then
    -- serializa a cota por reclamação (duas reservas ao mesmo tempo não passam de 5); reserva parada há mais de 10 min não conta
    perform pg_advisory_xact_lock(hashtextextended('anexo:' || p_ref::text, 0));
    select count(*) into v_n from public.anexos x where x.contexto = 'reclamacao' and x.ref_id = p_ref and x.enviado_por_tipo = v_tipo
       and (x.situacao = 'ativo' or (x.situacao = 'reservado' and x.criado_em > now() - interval '10 minutes'));
    if v_n >= 5 then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Esta reclamação já tem 5 fotos.'); end if;
    if v_tipo = 'cliente' and exists (select 1 from public.ocorrencias o where o.id = p_ref and o.estado = 'resolvido') then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Reclamação encerrada.'); end if;
  end if;
  v_ext := case p_mime when 'image/jpeg' then 'jpg' when 'image/png' then 'png' else 'pdf' end;
  insert into public.anexos (contexto, ref_id, cliente_id, mime, tamanho, nome_exibicao, enviado_por, enviado_por_tipo, enviado_por_nome, visivel_cliente)
  values (p_contexto, p_ref, v_dono, p_mime, p_tamanho, nullif(left(regexp_replace(coalesce(p_nome, ''), '[^[:alnum:] ._()-]', '', 'g'), 80), ''),
          case when v_tipo = 'prime' then nullif(s ->> 'id', '')::uuid else (select usuario_id from public.clientes where id = v_dono) end, v_tipo,
          case when v_tipo = 'prime' then privado.nome_ator(s) end,
          -- a cliente só vê o que ela mesma enviou (decisão da Gabs, 30/11): evidência da equipe, contrato, NF e comprovante não
          v_tipo = 'cliente')
  returning * into a;
  update public.anexos set storage_path = p_contexto || '/' || v_dono || '/' || a.id || '.' || v_ext where id = a.id returning * into a;
  return jsonb_build_object('id', a.id, 'path', a.storage_path);
end $$;

-- a function chama depois de gravar o arquivo no bucket (com a chave de serviço): reservado -> ativo
-- idempotente: confirmar de novo (resposta perdida) devolve o mesmo resultado. Reserva vencida (mais de 10 min, que já
-- não conta na cota) NÃO confirma: a vaga pode ter ido pra outra foto e ficariam 6 (revisão do Codex, 30/11).
create or replace function public.confirmar_anexo(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.anexos;
begin
  update public.anexos set situacao = 'ativo' where id = p_id
     and (situacao = 'ativo' or (situacao = 'reservado' and criado_em > now() - interval '10 minutes')) returning * into a;
  if not found then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'O envio demorou demais. Tente de novo.'); end if;
  return jsonb_build_object('id', a.id, 'contexto', a.contexto, 'refId', a.ref_id, 'mime', a.mime);
end $$;
-- a function desfaz uma reserva quando o envio falha (só se ainda estiver reservada; ativo nunca é desfeito por aqui)
create or replace function public.cancelar_reserva_anexo(p_id uuid) returns text
language sql security definer set search_path = '' as $$
  update public.anexos set situacao = 'removido', removido_em = now() where id = p_id and situacao = 'reservado' returning 'cancelado'
$$;
-- arquivo que subiu mas não confirmou e não pôde ser apagado na hora: a retenção (pg_cron) apaga e cancela depois de 1 hora
create or replace function public.anexos_reservas_vencidas(p_limite int) returns table (id uuid, storage_path text)
language sql stable security definer set search_path = '' as $$
  select a.id, a.storage_path from public.anexos a where a.situacao = 'reservado' and a.criado_em < now() - interval '1 hour' order by a.criado_em limit greatest(1, least(p_limite, 100))
$$;
create or replace function public.situacao_anexo(p_id uuid) returns text
language sql stable security definer set search_path = '' as $$ select situacao from public.anexos where id = p_id $$;
-- remoção em dois passos: a function apaga o arquivo e só então marca removido (erro no storage = nada muda, dá pra repetir)
create or replace function public.concluir_remocao_anexo(p_id uuid) returns void
language sql security definer set search_path = '' as $$ update public.anexos set situacao = 'removido', removido_em = now() where id = p_id and situacao = 'ativo' $$;
do $$ declare f text; begin
  foreach f in array array['confirmar_anexo(uuid)', 'cancelar_reserva_anexo(uuid)', 'situacao_anexo(uuid)', 'concluir_remocao_anexo(uuid)', 'anexos_reservas_vencidas(integer)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- quem pode abrir: a equipe abre tudo; a cliente só o que ela mesma enviou. Devolve o caminho pra URL assinada.
create or replace function public.abrir_anexo(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); a public.anexos;
begin
  select * into a from public.anexos where id = p_id and situacao = 'ativo';
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Arquivo não encontrado'); end if;
  if s ->> 'ator' = 'prime' then null;
  elsif s ->> 'ator' = 'cliente' and (s ->> 'id')::uuid = a.cliente_id and a.visivel_cliente and a.enviado_por_tipo = 'cliente' then null;
  else perform privado.erro('NAO_ENCONTRADO', 'Arquivo não encontrado'); end if;
  return jsonb_build_object('path', a.storage_path, 'mime', a.mime);
end $$;

create or replace function public.anexos_de(p_contexto text, p_ref uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); v_dono uuid := privado.anexo_dono(p_contexto, p_ref);
begin
  if s ->> 'ator' = 'cliente' then
    if v_dono is null or (s ->> 'id')::uuid is distinct from v_dono then return '[]'; end if;
  elsif s ->> 'ator' <> 'prime' then perform privado.erro('ATOR_SEM_PERMISSAO', 'Sem permissão'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'mime', a.mime, 'tamanho', a.tamanho, 'nome', a.nome_exibicao, 'enviadoPor', a.enviado_por_tipo,
      'enviadoPorNome', case when s ->> 'ator' = 'prime' then a.enviado_por_nome end, 'em', a.criado_em, 'visivelCliente', a.visivel_cliente) order by a.criado_em)
    from public.anexos a where a.contexto = p_contexto and a.ref_id = p_ref and a.situacao = 'ativo' and (s ->> 'ator' = 'prime' or (a.visivel_cliente and a.enviado_por_tipo = 'cliente'))), '[]');
end $$;

-- a administração tira um anexo: devolve o caminho; a function apaga o arquivo e conclui (concluir_remocao_anexo)
create or replace function public.remover_anexo(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); a public.anexos;
begin
  perform privado.exigir_admin(s);
  select * into a from public.anexos where id = p_id and situacao = 'ativo';
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Arquivo não encontrado'); end if;
  return jsonb_build_object('path', a.storage_path);
end $$;

-- a reclamação conta as fotos novas junto com a foto antiga do portal (fotoAntiga: abrir pela tela de Ocorrências)
create or replace function privado.reclamacao_j(o public.ocorrencias) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', o.id, 'atendimentoId', o.atendimento_id, 'motivo', privado.motivo_reclamacao(o), 'descricao', o.descricao,
    'origem', coalesce(o.origem, 'portal'), 'canal', o.canal, 'recebidoEm', coalesce(o.recebido_em, o.criado_em), 'registradoEm', o.criado_em, 'registradoPorNome', o.registrado_por_nome,
    'situacao', case o.estado when 'resolvido' then 'encerrada' else o.estado end, 'resultado', o.resultado, 'resolucao', o.resolucao, 'gravidade', o.gravidade,
    'fotos', (case when o.foto_path is not null then 1 else 0 end) + (select count(*) from public.anexos x where x.contexto = 'reclamacao' and x.ref_id = o.id and x.situacao = 'ativo')::int,
    'fotoAntiga', o.foto_path is not null,
    'atendimento', (select jsonb_build_object('data', a.data, 'horaInicio', to_char(a.hora_inicio, 'HH24:MI'), 'duracaoMinutos', a.duracao_minutos, 'servico', coalesce(a.servico, pe.pacote ->> 'tipoServico'),
        'pacote', case when privado.eh_pacote(pe) then 'PCT-' || lpad(coalesce(pe.numero_solicitacao, 0)::text, 5, '0') end, 'imovel', coalesce(a.endereco ->> 'apelido', a.endereco ->> 'bairro'),
        'liberadaEm', (select h ->> 'em' from jsonb_array_elements(coalesce(a.historico, '[]')) h where h ->> 'para' = 'finalizado' order by h ->> 'em' desc limit 1), 'status', a.status)
      from public.atendimentos a join public.pedidos pe on pe.id = a.pedido_id where a.id = o.atendimento_id),
    'profissionais', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'nome', d.nome)) from public.diaristas d
        where d.id = any(coalesce(o.profissionais, (select array[a.diarista_id] from public.atendimentos a where a.id = o.atendimento_id and a.diarista_id is not null)))), '[]'),
    'manifestacaoProfissional', o.manifestacao_profissional, 'apuracao', o.apuracao, 'conclusaoInterna', o.conclusao_interna, 'respostaOficial', o.resposta_oficial,
    'encerradoEm', o.encerrado_em, 'historico', o.historico, 'notasInternas', o.notas_internas)
$$;

do $$ declare f text; begin
  foreach f in array array['reservar_anexo(text, uuid, text, integer, text)', 'abrir_anexo(uuid)', 'anexos_de(text, uuid)', 'remover_anexo(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
