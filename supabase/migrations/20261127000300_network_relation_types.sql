begin;

create table public.network_relation_types (
    id uuid primary key default gen_random_uuid(),
    network_id uuid not null references public.networks(id) on delete cascade,
    name text not null check (length(trim(name)) > 0),
    category text not null check (category in ('parent_child', 'current_marriage', 'former_marriage', 'other')),
    directed boolean not null default false,
    is_system boolean not null default false,
    sort_order integer not null default 100,
    created_at timestamptz not null default now(),
    unique (network_id, name)
);

create index network_relation_types_network_sort_idx
    on public.network_relation_types(network_id, sort_order, name);

alter table public.network_relation_types enable row level security;
grant select, insert, update, delete on public.network_relation_types to authenticated;
revoke all on public.network_relation_types from anon;

create policy network_relation_types_select on public.network_relation_types
    for select to authenticated
    using (public.is_network_member(network_id) or public.is_app_admin());
create policy network_relation_types_insert on public.network_relation_types
    for insert to authenticated
    with check (public.owns_network(network_id));
create policy network_relation_types_update on public.network_relation_types
    for update to authenticated
    using (public.owns_network(network_id))
    with check (public.owns_network(network_id));
create policy network_relation_types_delete on public.network_relation_types
    for delete to authenticated
    using (public.owns_network(network_id) and not is_system);

insert into public.network_relation_types (network_id, name, category, directed, is_system, sort_order)
select networks.id, defaults.name, defaults.category, defaults.directed, true, defaults.sort_order
from public.networks as networks
cross join (values
    ('Elternteil von', 'parent_child', true, 10),
    ('Ehepartner', 'current_marriage', false, 20),
    ('Ehemaliger Ehepartner', 'former_marriage', false, 30)
) as defaults(name, category, directed, sort_order)
where networks.network_type = 'family'
on conflict (network_id, name) do nothing;

update public.edges
set relation_type = case relation_type
    when 'verheiratet' then 'Ehepartner'
    when 'ehemalige Partnerschaft' then 'Ehemaliger Ehepartner'
    else relation_type
end
where relation_type in ('verheiratet', 'ehemalige Partnerschaft');

commit;