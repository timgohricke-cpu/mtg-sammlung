-- MTG Sammlung · gemeinsame Live-Sammlung
-- Einmal im Supabase-Dashboard unter "SQL Editor" komplett einfügen und auf "Run" drücken.
-- Kann gefahrlos mehrmals ausgeführt werden (z. B. nach einem App-Update).
--
-- Sicherheitsmodell:
--  * Jedes Handy meldet sich anonym an (Authentication → "Allow anonymous sign-ins" einschalten).
--  * Eine gemeinsame Sammlung ("Raum") ist nur mit ihrem 16-stelligen Code (80 Bit Zufall) zu betreten.
--    Gespeichert wird nur der SHA-256-Hash des Codes.
--  * Lesen dürfen nur Mitglieder des Raums (Row Level Security).
--  * Schreiben geht ausschließlich über die Funktionen unten; sie prüfen Mitgliedschaft und alle Werte.
--  * Jede Änderung trägt eine Vorgangs-ID, doppelt gesendete Änderungen zählen nur einmal.
--  * Gemeinsame Sammlungen werden nie automatisch gelöscht (Dauerlink).

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  name text not null default 'Gemeinsame Sammlung' check (char_length(name) between 1 and 40),
  created_at timestamptz not null default now()
);

create table if not exists public.room_members (
  room uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null,
  label text not null default '' check (char_length(label) <= 40),
  joined_at timestamptz not null default now(),
  primary key (room, user_id)
);
create index if not exists room_members_user on public.room_members(user_id);

create table if not exists public.shared_cards (
  room uuid not null references public.rooms(id) on delete cascade,
  id text not null check (id ~ '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|basic:[A-Za-z -]{1,30})$'),
  nonfoil integer not null default 0 check (nonfoil between 0 and 9999),
  foil integer not null default 0 check (foil between 0 and 9999),
  etched integer not null default 0 check (etched between 0 and 9999),
  meta jsonb check (meta is null or (jsonb_typeof(meta) = 'object' and pg_column_size(meta) <= 2048)),
  rev bigint not null default 1,
  last_op uuid,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (room, id)
);

create table if not exists public.room_ops (
  op uuid primary key,
  room uuid not null references public.rooms(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists room_ops_created on public.room_ops(created_at);

alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.shared_cards enable row level security;
alter table public.room_ops enable row level security;

-- Realtime braucht für DELETE/UPDATE nichts weiter: es wird nie gelöscht, nur auf 0 gesetzt.

create or replace function public.mtg_is_member(p_room uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.room_members m where m.room = p_room and m.user_id = auth.uid());
$$;

create or replace function public.mtg_norm_code(p_code text) returns text
language sql immutable set search_path = '' as $$
  select upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
$$;

create or replace function public.mtg_hash(p_code text) returns text
language sql immutable set search_path = '' as $$
  select encode(extensions.digest(public.mtg_norm_code(p_code), 'sha256'), 'hex');
$$;

drop policy if exists rooms_read on public.rooms;
drop policy if exists members_read on public.room_members;
drop policy if exists cards_read on public.shared_cards;
create policy rooms_read on public.rooms for select to authenticated using (public.mtg_is_member(id));
create policy members_read on public.room_members for select to authenticated using (public.mtg_is_member(room));
create policy cards_read on public.shared_cards for select to authenticated using (public.mtg_is_member(room));
-- room_ops: keine Policy = für Apps unsichtbar.

revoke all on public.rooms, public.room_members, public.shared_cards, public.room_ops from anon, authenticated;
grant select on public.rooms, public.room_members, public.shared_cards to authenticated;

-- Neue gemeinsame Sammlung anlegen. Der Code wird auf dem Handy zufällig erzeugt.
create or replace function public.mtg_create_room(p_code text, p_name text, p_label text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_norm text := public.mtg_norm_code(p_code);
  v_name text := coalesce(nullif(left(btrim(coalesce(p_name, '')), 40), ''), 'Gemeinsame Sammlung');
  v_room uuid;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if char_length(v_norm) < 16 or char_length(v_norm) > 64 then raise exception 'invalid code' using errcode = '22023'; end if;
  if (select count(*) from public.room_members where user_id = v_uid) >= 5 then
    raise exception 'too many rooms' using errcode = '54000';
  end if;
  insert into public.rooms (code_hash, name) values (public.mtg_hash(v_norm), v_name) returning rooms.id into v_room;
  insert into public.room_members (room, user_id, label) values (v_room, v_uid, left(coalesce(p_label, ''), 40));
  return jsonb_build_object('id', v_room, 'name', v_name, 'members', 1);
end $$;

-- Mit Code beitreten (mehrfach aufrufbar, z. B. nach neuer Anmeldung).
create or replace function public.mtg_join_room(p_code text, p_label text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms;
  v_members int;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into v_room from public.rooms where code_hash = public.mtg_hash(p_code);
  if not found then raise exception 'room not found' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.room_members where room = v_room.id and user_id = v_uid)
     and (select count(*) from public.room_members where room = v_room.id) >= 10 then
    raise exception 'room full' using errcode = '54000';
  end if;
  insert into public.room_members (room, user_id, label) values (v_room.id, v_uid, left(coalesce(p_label, ''), 40))
    on conflict (room, user_id) do update set label = excluded.label;
  select count(*) into v_members from public.room_members where room = v_room.id;
  return jsonb_build_object('id', v_room.id, 'name', v_room.name, 'members', v_members);
end $$;

-- Verlassen. Die gemeinsame Sammlung bleibt IMMER erhalten (Dauerlink funktioniert weiter),
-- auch wenn gerade niemand verbunden ist.
create or replace function public.mtg_leave_room(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.room_members where room = p_room and user_id = auth.uid();
end $$;

-- Änderungen als Differenzen (+1, -1 …) übertragen. Gleichzeitige Änderungen gehen nie verloren.
-- p_items: [{ "id": "<scryfall-id>|basic:Plains", "nonfoil": 1, "foil": 0, "etched": 0, "meta": {…} }]
create or replace function public.mtg_push(p_room uuid, p_op uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_item jsonb;
  v_out jsonb := '[]'::jsonb;
  v_row public.shared_cards;
  v_new boolean;
  v_d int[];
  v_meta jsonb;
begin
  if v_uid is null or not public.mtg_is_member(p_room) then raise exception 'not a member' using errcode = '42501'; end if;
  if p_op is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 500 then
    raise exception 'invalid items' using errcode = '22023';
  end if;
  insert into public.room_ops (op, room) values (p_op, p_room) on conflict do nothing;
  v_new := found;
  for v_item in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object' or jsonb_typeof(v_item->'id') <> 'string' then
      raise exception 'invalid item' using errcode = '22023';
    end if;
    if v_new then
      v_d := array[coalesce((v_item->>'nonfoil')::int, 0), coalesce((v_item->>'foil')::int, 0), coalesce((v_item->>'etched')::int, 0)];
      if abs(v_d[1]) > 9999 or abs(v_d[2]) > 9999 or abs(v_d[3]) > 9999 then
        raise exception 'invalid delta' using errcode = '22023';
      end if;
      v_meta := case when jsonb_typeof(v_item->'meta') = 'object' then v_item->'meta' end;
      insert into public.shared_cards as c (room, id, nonfoil, foil, etched, meta, rev, last_op, updated_by, updated_at)
      values (p_room, v_item->>'id', least(9999, greatest(0, v_d[1])), least(9999, greatest(0, v_d[2])), least(9999, greatest(0, v_d[3])),
              v_meta, 1, p_op, v_uid, now())
      on conflict (room, id) do update set
        nonfoil = least(9999, greatest(0, c.nonfoil + v_d[1])),
        foil = least(9999, greatest(0, c.foil + v_d[2])),
        etched = least(9999, greatest(0, c.etched + v_d[3])),
        meta = coalesce(excluded.meta, c.meta),
        rev = c.rev + 1, last_op = p_op, updated_by = v_uid, updated_at = now()
      returning * into v_row;
    else
      select * into v_row from public.shared_cards where room = p_room and id = v_item->>'id';
      if not found then continue; end if;
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'id', v_row.id, 'nonfoil', v_row.nonfoil, 'foil', v_row.foil, 'etched', v_row.etched,
      'meta', v_row.meta, 'rev', v_row.rev, 'last_op', v_row.last_op));
  end loop;
  if random() < 0.01 then delete from public.room_ops where created_at < now() - interval '60 days'; end if;
  return v_out;
end $$;

revoke all on function public.mtg_is_member(uuid) from public, anon;
revoke all on function public.mtg_create_room(text, text, text) from public, anon;
revoke all on function public.mtg_join_room(text, text) from public, anon;
revoke all on function public.mtg_leave_room(uuid) from public, anon;
revoke all on function public.mtg_push(uuid, uuid, jsonb) from public, anon;
grant execute on function public.mtg_is_member(uuid) to authenticated;
grant execute on function public.mtg_create_room(text, text, text) to authenticated;
grant execute on function public.mtg_join_room(text, text) to authenticated;
grant execute on function public.mtg_leave_room(uuid) to authenticated;
grant execute on function public.mtg_push(uuid, uuid, jsonb) to authenticated;

-- Live-Updates einschalten
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'shared_cards') then
    alter publication supabase_realtime add table public.shared_cards;
  end if;
end $$;
