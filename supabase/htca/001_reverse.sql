-- Reverse auf der eigenen Supabase (htca): eigenes Schema "reverse".
-- Wiederholbar. Eingespielt von apps/supabase-apps.sh im Projekt netcup-server.
-- Das Schema "reverse" muss dort zu den freigegebenen Schemas der REST-Schnittstelle
-- (PGRST_DB_SCHEMAS) hinzugefügt werden, sonst antwortet der Server "Invalid schema: reverse".
--
-- In der Datenbank steht nur, wer die App benutzen darf. Aufnahmen bleiben auf dem Gerät
-- und werden nie hochgeladen.
--
-- Zugriff nur über die Funktionen unten (rpc). Die Tabellen selbst sind für anon und
-- authenticated gesperrt: Niemand kann sie direkt lesen oder ändern.
--   start()                 jede Anmeldung: merkt die Zeit, sagt ob freigeschaltet
--   anfrage_stellen()       Zugang mit dem eigenen Google-Konto anfragen
--   anfrage_zurueckziehen() eigene Anfrage löschen
--   betreiber_liste()       Admin: alle Konten und Anfragen
--   zulassen()              Admin: Konto freischalten (aus einer Anfrage oder von Hand)
--   ablehnen()              Admin: Anfrage löschen
--   entfernen()             Admin: Konto löschen
--   betreiber_setzen()      Admin: Admin-Recht geben oder nehmen
create schema if not exists reverse;

create table if not exists reverse.konten (
  mail text primary key check (mail = lower(mail) and position('@' in mail) > 1 and char_length(mail) <= 200),
  name text not null default '' check (char_length(name) <= 80),
  bild text check (bild is null or char_length(bild) <= 600),
  betreiber boolean not null default false,
  von text,                                   -- wer freigeschaltet hat
  angelegt timestamptz not null default now(),
  zuletzt timestamptz,                        -- letzte Anmeldung (jeder Start der App)
  vorher timestamptz,                         -- Anmeldung davor (mindestens 15 Minuten früher)
  anmeldungen integer not null default 0
);
create table if not exists reverse.anfragen (
  mail text primary key check (mail = lower(mail) and position('@' in mail) > 1 and char_length(mail) <= 200),
  name text not null default '' check (char_length(name) <= 80),
  bild text check (bild is null or char_length(bild) <= 600),
  nachricht text not null default '' check (char_length(nachricht) <= 300),
  at timestamptz not null default now()
);
alter table reverse.konten enable row level security;
alter table reverse.anfragen enable row level security;

-- Fester Admin (kann nicht entfernt werden). Google meldet manche Konten als @googlemail.com,
-- andere als @gmail.com, deshalb beide Schreibweisen.
create or replace function reverse.inhaber() returns text[]
  language sql immutable set search_path = ''
  as $$ select array['jochen.gilzem@googlemail.com', 'jochen.gilzem@gmail.com'] $$;

create or replace function reverse.mail() returns text
  language sql stable set search_path = ''
  as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

-- Nur Anmeldungen über Google zählen
create or replace function reverse.mail_ok() returns boolean
  language sql stable set search_path = ''
  as $$ select reverse.mail() <> ''
            and coalesce(auth.jwt() -> 'app_metadata' ->> 'provider', '') = 'google'
            and coalesce(auth.role(), '') = 'authenticated' $$;

create or replace function reverse.ist_betreiber() returns boolean
  language sql stable security definer set search_path = ''
  as $$ select reverse.mail_ok() and (
          reverse.mail() = any (reverse.inhaber())
          or exists (select 1 from reverse.konten k where k.mail = reverse.mail() and k.betreiber)) $$;

create or replace function reverse.ist_frei() returns boolean
  language sql stable security definer set search_path = ''
  as $$ select reverse.mail_ok() and (
          reverse.mail() = any (reverse.inhaber())
          or exists (select 1 from reverse.konten k where k.mail = reverse.mail())) $$;

create or replace function reverse.pruefe_betreiber() returns void
  language plpgsql stable security definer set search_path = ''
  as $$ begin
    if not reverse.ist_betreiber() then raise exception 'kein-betreiber' using errcode = '42501'; end if;
  end $$;

-- Jede Anmeldung: Zeit merken. Antwort: { frei, betreiber, mail, name, vorher, angefragt }
create or replace function reverse.start(p_name text default '', p_bild text default null) returns jsonb
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  m text := reverse.mail();
  k reverse.konten;
  a reverse.anfragen;
  n text := left(btrim(coalesce(p_name, '')), 80);
  b text := case when p_bild ~ '^https://[a-z0-9.-]+\.googleusercontent\.com/' then left(p_bild, 600) end;
begin
  if not reverse.mail_ok() then raise exception 'keine-anmeldung' using errcode = '42501'; end if;
  if m = any (reverse.inhaber()) then
    insert into reverse.konten (mail, name, betreiber, von) values (m, n, true, 'fest') on conflict (mail) do nothing;
  end if;
  update reverse.konten set
      vorher = case when zuletzt is not null and zuletzt < now() - interval '15 minutes' then zuletzt else vorher end,
      anmeldungen = anmeldungen + case when zuletzt is null or zuletzt < now() - interval '15 minutes' then 1 else 0 end,
      zuletzt = now(),
      name = case when name = '' then n else name end,
      bild = coalesce(b, bild)
    where mail = m returning * into k;
  if found then
    delete from reverse.anfragen where mail = m;
    return jsonb_build_object('frei', true, 'betreiber', k.betreiber or m = any (reverse.inhaber()),
      'mail', m, 'name', k.name, 'vorher', k.vorher, 'anmeldungen', k.anmeldungen);
  end if;
  select * into a from reverse.anfragen where mail = m;
  return jsonb_build_object('frei', false, 'mail', m, 'name', n, 'angefragt', a.at, 'nachricht', a.nachricht);
end $$;

create or replace function reverse.anfrage_stellen(p_name text, p_nachricht text default '', p_bild text default null) returns jsonb
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  m text := reverse.mail();
  n text := left(btrim(coalesce(p_name, '')), 80);
  b text := case when p_bild ~ '^https://[a-z0-9.-]+\.googleusercontent\.com/' then left(p_bild, 600) end;
begin
  if not reverse.mail_ok() then raise exception 'keine-anmeldung' using errcode = '42501'; end if;
  if reverse.ist_frei() then return jsonb_build_object('frei', true); end if;
  if n = '' then raise exception 'name-fehlt' using errcode = '22023'; end if;
  insert into reverse.anfragen (mail, name, bild, nachricht, at)
    values (m, n, b, left(btrim(coalesce(p_nachricht, '')), 300), now())
    on conflict (mail) do update set name = excluded.name, bild = excluded.bild, nachricht = excluded.nachricht;
  return jsonb_build_object('frei', false, 'angefragt', now());
end $$;

create or replace function reverse.anfrage_zurueckziehen() returns void
  language sql volatile security definer set search_path = ''
  as $$ delete from reverse.anfragen where mail = reverse.mail() and reverse.mail_ok() $$;

create or replace function reverse.betreiber_liste() returns jsonb
  language plpgsql stable security definer set search_path = ''
  as $$ begin
    perform reverse.pruefe_betreiber();
    return jsonb_build_object(
      'konten', coalesce((select jsonb_agg(jsonb_build_object('mail', k.mail, 'name', k.name, 'bild', k.bild,
          'betreiber', k.betreiber or k.mail = any (reverse.inhaber()), 'fest', k.mail = any (reverse.inhaber()),
          'von', k.von, 'angelegt', k.angelegt, 'zuletzt', k.zuletzt, 'anmeldungen', k.anmeldungen)
        order by k.zuletzt desc nulls last, k.angelegt desc) from reverse.konten k), '[]'::jsonb),
      'anfragen', coalesce((select jsonb_agg(jsonb_build_object('mail', a.mail, 'name', a.name, 'bild', a.bild,
          'nachricht', a.nachricht, 'at', a.at) order by a.at) from reverse.anfragen a), '[]'::jsonb));
  end $$;

create or replace function reverse.zulassen(p_mail text, p_name text default '') returns void
  language plpgsql volatile security definer set search_path = ''
  as $$
declare
  m text := lower(btrim(coalesce(p_mail, '')));
  a reverse.anfragen;
begin
  perform reverse.pruefe_betreiber();
  if m !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(m) > 200 then raise exception 'mail-ungueltig' using errcode = '22023'; end if;
  select * into a from reverse.anfragen where mail = m;
  insert into reverse.konten (mail, name, bild, von)
    values (m, left(coalesce(nullif(btrim(coalesce(p_name, '')), ''), a.name, ''), 80), a.bild, reverse.mail())
    on conflict (mail) do update set name = case when btrim(coalesce(p_name, '')) <> '' then left(btrim(p_name), 80) else reverse.konten.name end;
  delete from reverse.anfragen where mail = m;
end $$;

create or replace function reverse.ablehnen(p_mail text) returns void
  language plpgsql volatile security definer set search_path = ''
  as $$ begin
    perform reverse.pruefe_betreiber();
    delete from reverse.anfragen where mail = lower(btrim(coalesce(p_mail, '')));
  end $$;

create or replace function reverse.entfernen(p_mail text) returns void
  language plpgsql volatile security definer set search_path = ''
  as $$
declare m text := lower(btrim(coalesce(p_mail, '')));
begin
  perform reverse.pruefe_betreiber();
  if m = any (reverse.inhaber()) or m = reverse.mail() then raise exception 'betreiber-bleibt' using errcode = '42501'; end if;
  delete from reverse.konten where mail = m;
end $$;

create or replace function reverse.betreiber_setzen(p_mail text, p_an boolean) returns void
  language plpgsql volatile security definer set search_path = ''
  as $$
declare m text := lower(btrim(coalesce(p_mail, '')));
begin
  perform reverse.pruefe_betreiber();
  if m = any (reverse.inhaber()) or m = reverse.mail() then raise exception 'betreiber-bleibt' using errcode = '42501'; end if;
  update reverse.konten set betreiber = coalesce(p_an, false) where mail = m;
end $$;

-- Rechte: Tabellen gesperrt, nur die Funktionen für Angemeldete
revoke all on schema reverse from anon, public;
revoke all on all tables in schema reverse from anon, authenticated, public;
revoke all on all functions in schema reverse from anon, authenticated, public;
grant usage on schema reverse to authenticated, service_role;
grant all on all tables in schema reverse to service_role;
grant execute on function reverse.start(text, text), reverse.anfrage_stellen(text, text, text),
  reverse.anfrage_zurueckziehen(), reverse.betreiber_liste(), reverse.zulassen(text, text),
  reverse.ablehnen(text), reverse.entfernen(text), reverse.betreiber_setzen(text, boolean),
  reverse.ist_frei(), reverse.ist_betreiber(), reverse.mail(), reverse.mail_ok(), reverse.inhaber(),
  reverse.pruefe_betreiber()
  to authenticated, service_role;

-- REST-Schnittstelle (PostgREST) die neuen und geänderten Funktionen sofort kennen lassen
notify pgrst, 'reload schema';
