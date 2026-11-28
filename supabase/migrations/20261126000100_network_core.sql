create extension if not exists pgcrypto;

create table public.networks (
    id uuid primary key default gen_random_uuid(),
    name text not null check (length(trim(name)) > 0),
    network_type text not null default 'family' check (length(trim(network_type)) > 0),
    created_by uuid not null references auth.users(id) on delete restrict,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table public.app_admins (
    user_id uuid primary key references auth.users(id) on delete cascade,
    created_at timestamptz not null default now()
);

create table public.network_members (
    network_id uuid not null references public.networks(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    role text not null check (role in ('owner', 'editor', 'viewer')),
    created_at timestamptz not null default now(),
    primary key (network_id, user_id)
);

create table public.nodes (
    id uuid primary key default gen_random_uuid(),
    network_id uuid not null references public.networks(id) on delete cascade,
    label text not null check (length(trim(label)) > 0),
    node_type text not null check (length(trim(node_type)) > 0),
    properties jsonb not null default '{}'::jsonb check (jsonb_typeof(properties) = 'object'),
    position jsonb not null default '{}'::jsonb check (jsonb_typeof(position) = 'object'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (network_id, id)
);

create table public.edges (
    id uuid primary key default gen_random_uuid(),
    network_id uuid not null references public.networks(id) on delete cascade,
    source_id uuid not null,
    target_id uuid not null,
    relation_type text not null check (length(trim(relation_type)) > 0),
    properties jsonb not null default '{}'::jsonb check (jsonb_typeof(properties) = 'object'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    check (source_id <> target_id),
    foreign key (network_id, source_id) references public.nodes(network_id, id) on delete cascade,
    foreign key (network_id, target_id) references public.nodes(network_id, id) on delete cascade
);

create index network_members_user_id_idx on public.network_members(user_id);
create index nodes_network_id_idx on public.nodes(network_id);
create index edges_network_id_idx on public.edges(network_id);
create index edges_source_id_idx on public.edges(source_id);
create index edges_target_id_idx on public.edges(target_id);
create index nodes_properties_idx on public.nodes using gin(properties);
create index edges_properties_idx on public.edges using gin(properties);

create function public.is_app_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
    select exists (
        select 1 from public.app_admins
        where user_id = (select auth.uid())
    );
$$;

create function public.is_network_member(target_network_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
    select exists (
        select 1 from public.network_members
        where network_id = target_network_id
          and user_id = (select auth.uid())
    );
$$;

create function public.can_edit_network(target_network_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
    select public.is_app_admin() or exists (
        select 1 from public.network_members
        where network_id = target_network_id
          and user_id = (select auth.uid())
          and role in ('owner', 'editor')
    );
$$;

create function public.owns_network(target_network_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
    select public.is_app_admin()
        or exists (
            select 1 from public.network_members
            where network_id = target_network_id
              and user_id = (select auth.uid())
              and role = 'owner'
        )
        or exists (
            select 1 from public.networks
            where id = target_network_id
              and created_by = (select auth.uid())
        );
$$;

revoke all on function public.is_app_admin() from public, anon;
revoke all on function public.is_network_member(uuid) from public, anon;
revoke all on function public.can_edit_network(uuid) from public, anon;
revoke all on function public.owns_network(uuid) from public, anon;
grant execute on function public.is_app_admin() to authenticated;
grant execute on function public.is_network_member(uuid) to authenticated;
grant execute on function public.can_edit_network(uuid) to authenticated;
grant execute on function public.owns_network(uuid) to authenticated;

alter table public.networks enable row level security;
alter table public.app_admins enable row level security;
alter table public.network_members enable row level security;
alter table public.nodes enable row level security;
alter table public.edges enable row level security;

grant select, insert, update, delete on public.networks to authenticated;
grant select, insert, update, delete on public.app_admins to authenticated;
grant select, insert, update, delete on public.network_members to authenticated;
grant select, insert, update, delete on public.nodes to authenticated;
grant select, insert, update, delete on public.edges to authenticated;
revoke all on public.networks, public.app_admins, public.network_members, public.nodes, public.edges from anon;

create policy networks_select on public.networks
    for select to authenticated
    using (public.is_network_member(id) or public.is_app_admin());
create policy networks_insert on public.networks
    for insert to authenticated
    with check (created_by = (select auth.uid()));
create policy networks_update on public.networks
    for update to authenticated
    using (public.can_edit_network(id)) with check (public.can_edit_network(id));
create policy networks_delete on public.networks
    for delete to authenticated
    using (public.owns_network(id));

create policy app_admins_select on public.app_admins
    for select to authenticated
    using (user_id = (select auth.uid()) or public.is_app_admin());
create policy app_admins_admin_write on public.app_admins
    for all to authenticated
    using (public.is_app_admin()) with check (public.is_app_admin());

create policy network_members_select on public.network_members
    for select to authenticated
    using (user_id = (select auth.uid()) or public.owns_network(network_id));
create policy network_members_insert on public.network_members
    for insert to authenticated
    with check (
        public.owns_network(network_id)
        or (
            user_id = (select auth.uid())
            and role = 'owner'
            and exists (
                select 1 from public.networks
                where id = network_id and created_by = (select auth.uid())
            )
        )
    );
create policy network_members_update on public.network_members
    for update to authenticated
    using (public.owns_network(network_id)) with check (public.owns_network(network_id));
create policy network_members_delete on public.network_members
    for delete to authenticated
    using (public.owns_network(network_id));

create policy nodes_select on public.nodes
    for select to authenticated
    using (public.is_network_member(network_id) or public.is_app_admin());
create policy nodes_insert on public.nodes
    for insert to authenticated
    with check (public.can_edit_network(network_id));
create policy nodes_update on public.nodes
    for update to authenticated
    using (public.can_edit_network(network_id)) with check (public.can_edit_network(network_id));
create policy nodes_delete on public.nodes
    for delete to authenticated
    using (public.can_edit_network(network_id));

create policy edges_select on public.edges
    for select to authenticated
    using (public.is_network_member(network_id) or public.is_app_admin());
create policy edges_insert on public.edges
    for insert to authenticated
    with check (public.can_edit_network(network_id));
create policy edges_update on public.edges
    for update to authenticated
    using (public.can_edit_network(network_id)) with check (public.can_edit_network(network_id));
create policy edges_delete on public.edges
    for delete to authenticated
    using (public.can_edit_network(network_id));