-- Módulo Profissionais, bloco D1 (spec da Isa 03/12/2026, seções 03 e 04): Equipe. Só aditiva.
-- Situação cadastral separada de disponibilidade (4.4), data de início (tempo de atuação, 4.1), perfil de execução,
-- restrições (medo e alergia, 9.5) e a busca por nome, CPF, telefone, cidade e bairro com ou sem máscara (4.3).
-- Regras espelhadas em src/domain/profissionais.js (paridade).

alter table public.diaristas add column if not exists situacao_cadastral text
  check (situacao_cadastral is null or situacao_cadastral in ('ativa', 'afastada', 'inativa', 'bloqueada'));
alter table public.diaristas add column if not exists data_inicio date;
alter table public.diaristas add column if not exists perfil_execucao text
  check (perfil_execucao is null or perfil_execucao in ('agil', 'muito_agil', 'equilibrada', 'detalhista'));
alter table public.diaristas add column if not exists restricoes jsonb not null default '{}'::jsonb
  check (jsonb_typeof(restricoes) = 'object');

create or replace function privado.situacao_cadastral(p_status text, p_gravada text, p_realizadas bigint) returns text
language sql immutable set search_path = '' as $$
  select case when p_status = 'pendente' then 'em_avaliacao' when p_status = 'reprovada' then 'reprovada' when p_status <> 'aprovada' then null
              when p_gravada is not null then p_gravada when coalesce(p_realizadas, 0) > 0 then 'ativa' else 'aprovada_sem_inicio' end
$$;

create or replace function public.painel_profissionais(p_filtro jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); f jsonb := coalesce(p_filtro, '{}'); v_hoje date := privado.hoje_sp();
  v_busca text := lower(trim(coalesce(f ->> 'busca', ''))); v_dig text := regexp_replace(coalesce(f ->> 'busca', ''), '\D', '', 'g');
  v_itens jsonb;
begin
  perform privado.exigir_prime(s);
  with base as (
    select d.*, (select count(*) from public.atendimentos a where a.diarista_id = d.id and a.status in ('finalizado', 'avaliado')) as realizadas,
           (select min(a.data) from public.atendimentos a where a.diarista_id = d.id and a.status in ('finalizado', 'avaliado')) as primeira
      from public.diaristas d
     where d.status <> 'rascunho' and (nullif(f ->> 'status', '') is null or d.status = f ->> 'status')
       and (v_busca = '' or lower(d.nome) like '%' || v_busca || '%'
            or lower(coalesce(d.endereco ->> 'cidade', '')) like '%' || v_busca || '%' or lower(coalesce(d.endereco ->> 'bairro', '')) like '%' || v_busca || '%'
            or (length(v_dig) >= 3 and (d.cpf like '%' || v_dig || '%' or d.telefone like '%' || v_dig || '%')))
  ), linhas as (
    select b.*, privado.situacao_cadastral(b.status, b.situacao_cadastral, b.realizadas) as situacao from base b
  )
  select jsonb_build_object(
    'contagens', (select jsonb_build_object('todas', count(*)) || coalesce((select jsonb_object_agg(situacao, n) from (select situacao, count(*) as n from linhas where situacao is not null group by situacao) z), '{}') from linhas),
    'itens', coalesce((select jsonb_agg(x order by x ->> 'ordem', x ->> 'nome') from (
      select jsonb_build_object('id', d.id, 'nome', d.nome, 'telefone', d.telefone, 'chavePix', d.chave_pix, 'status', d.status, 'habilidades', to_jsonb(d.habilidades), 'disponibilidade', d.disponibilidade,
        'ordem', case d.status when 'pendente' then '0' when 'aprovada' then '1' else '2' end,
        'situacao', d.situacao, 'cidade', d.endereco ->> 'cidade', 'bairro', d.endereco ->> 'bairro', 'perfilExecucao', d.perfil_execucao, 'restricoes', d.restricoes,
        'dataInicio', coalesce(d.data_inicio, d.primeira), 'diariasRealizadas', d.realizadas, 'acessoPortal', d.usuario_id is not null,
        'ocorrenciasAbertas', (select count(*) from public.ocorrencias o where d.id = any(coalesce(o.profissionais, '{}')) and o.estado not in ('resolvido', 'encerrada', 'arquivado')),
        'diariasSemana', (select count(*) from public.atendimentos a where a.diarista_id = d.id and a.status <> 'cancelado' and a.data between v_hoje and v_hoje + 6),
        'hojeStandby', d.status = 'aprovada' and jsonb_typeof(d.disponibilidade -> 'dias') = 'array' and (d.disponibilidade -> 'dias') @> to_jsonb(extract(dow from v_hoje)::int)
                       and not exists (select 1 from public.atendimentos a where a.diarista_id = d.id and a.data = v_hoje and a.status <> 'cancelado')
                       and not exists (select 1 from public.bloqueios_profissional b where b.diarista_id = d.id and v_hoje between b.de and b.ate),
        'bloqueadaHoje', exists (select 1 from public.bloqueios_profissional b where b.diarista_id = d.id and v_hoje between b.de and b.ate),
        'documentosVencidos', (select count(*) from public.documentos x where x.diarista_id = d.id and x.excluido_em is null and x.valido_ate < v_hoje
                                 and not exists (select 1 from public.documentos y where y.diarista_id = x.diarista_id and y.tipo = x.tipo and y.excluido_em is null and y.criado_em > x.criado_em)),
        'mediaAvaliacoes', (select round(avg(v.nota_final), 1) from public.avaliacoes v join public.atendimentos a on a.id = v.atendimento_id where a.diarista_id = d.id),
        'avaliacoes', (select count(*) from public.avaliacoes v join public.atendimentos a on a.id = v.atendimento_id where a.diarista_id = d.id)) x
      from linhas d where nullif(f ->> 'situacao', '') is null or d.situacao = f ->> 'situacao') y), '[]'))
  into v_itens;
  return v_itens;
end $$;
