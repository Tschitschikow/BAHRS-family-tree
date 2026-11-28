begin;

alter table public.nodes rename column label to display_name;
alter table public.nodes rename column properties to extra_properties;

alter table public.nodes
    add column excel_id text,
    add column family_name text,
    add column given_name text,
    add column sex text,
    add column maiden_name text,
    add column birth_date date,
    add column death_date date,
    add column profession text,
    add column birth_place text,
    add column death_place text,
    add column birth_date_estimated boolean,
    add column death_date_estimated boolean;

update public.nodes
set excel_id = nullif(extra_properties ->> 'id', ''),
    display_name = coalesce(nullif(extra_properties ->> 'display_name', ''), display_name),
    family_name = nullif(extra_properties ->> 'family_name', ''),
    given_name = nullif(extra_properties ->> 'given_name', ''),
    sex = nullif(extra_properties ->> 'sex', ''),
    maiden_name = nullif(extra_properties ->> 'maiden_name', ''),
    birth_date = nullif(extra_properties ->> 'birth_date', '')::date,
    death_date = nullif(extra_properties ->> 'death_date', '')::date,
    profession = nullif(extra_properties ->> 'profession', ''),
    birth_place = nullif(extra_properties ->> 'birth_place', ''),
    death_place = nullif(extra_properties ->> 'death_place', ''),
    birth_date_estimated = case extra_properties ->> 'birth_date_estimated'
        when 'true' then true when '1' then true
        when 'false' then false when '0' then false
        else null
    end,
    death_date_estimated = case extra_properties ->> 'death_date_estimated'
        when 'true' then true when '1' then true
        when 'false' then false when '0' then false
        else null
    end,
    extra_properties = extra_properties - array[
        'id', 'display_name', 'family_name', 'given_name', 'sex', 'maiden_name',
        'birth_date', 'death_date', 'profession', 'birth_place', 'death_place',
        'birth_date_estimated', 'death_date_estimated'
    ]
where network_id = '742f199e-69ff-4fe4-baf0-daf8262df06a';

create unique index nodes_network_excel_id_unique
    on public.nodes (network_id, excel_id)
    where excel_id is not null;

create index nodes_network_family_name_idx
    on public.nodes (network_id, family_name);

commit;