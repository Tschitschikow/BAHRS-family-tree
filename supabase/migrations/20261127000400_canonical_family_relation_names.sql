begin;

update public.network_relation_types
set name = 'ist Elternteil von', sort_order = 40
where network_id = '742f199e-69ff-4fe4-baf0-daf8262df06a'
  and name = 'Elternteil von'
  and category = 'parent_child';

update public.network_relation_types
set name = 'ist verheiratet mit', sort_order = 10
where network_id = '742f199e-69ff-4fe4-baf0-daf8262df06a'
  and name = 'Ehepartner'
  and category = 'current_marriage';

update public.network_relation_types
set name = 'ist geschieden von', sort_order = 20
where network_id = '742f199e-69ff-4fe4-baf0-daf8262df06a'
  and name = 'Ehemaliger Ehepartner'
  and category = 'former_marriage';

insert into public.network_relation_types (network_id, name, category, directed, is_system, sort_order)
values (
    '742f199e-69ff-4fe4-baf0-daf8262df06a',
    'ist Kind von',
    'parent_child',
    true,
    true,
    30
)
on conflict (network_id, name) do nothing;

update public.edges
set relation_type = case relation_type
    when 'Elternteil von' then 'ist Elternteil von'
    when 'Ehepartner' then 'ist verheiratet mit'
    when 'Ehemaliger Ehepartner' then 'ist geschieden von'
    else relation_type
end
where network_id = '742f199e-69ff-4fe4-baf0-daf8262df06a'
  and relation_type in ('Elternteil von', 'Ehepartner', 'Ehemaliger Ehepartner');

commit;