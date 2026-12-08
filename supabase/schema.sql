
-- =========================================================
-- NIVA COMPLETE DATABASE SCHEMA
-- React + Vite + Supabase
-- Updated: policy conflicts, permissions and PIN functions
-- =========================================================

-- 1. EXTENSIONS
create extension if not exists pgcrypto;

-- =========================================================
-- 2. TABLES
-- =========================================================

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null,
  full_name text not null default '',
  role text not null check (role in ('customer','vendor')),
  created_at timestamptz not null default now()
);

create table if not exists public.temporary_identities (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  code text not null unique,
  order_reference text,
  delivery_landmark text,
  display_name text not null default 'NIVA Customer',
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.identity_shares (
  id uuid primary key default gen_random_uuid(),
  identity_id uuid not null references public.temporary_identities(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  vendor_id uuid not null references public.profiles(id) on delete cascade,
  permissions jsonb not null default
    '{"display_name":true,"order_reference":true,"delivery_landmark":false}'::jsonb,
  revoked boolean not null default false,
  created_at timestamptz not null default now(),
  unique(identity_id,vendor_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  identity_id uuid not null references public.temporary_identities(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1500),
  created_at timestamptz not null default now()
);

create table if not exists public.handover_pins (
  id uuid primary key default gen_random_uuid(),
  identity_id uuid not null unique references public.temporary_identities(id) on delete cascade,
  pin_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.handover_events (
  id uuid primary key default gen_random_uuid(),
  identity_id uuid not null references public.temporary_identities(id) on delete cascade,
  verified_by uuid not null references public.profiles(id),
  verified_at timestamptz not null default now()
);

-- =========================================================
-- 3. AUTH USER TRIGGER
-- =========================================================

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  insert into public.profiles(id,email,full_name,role)
  values (
    new.id,
    lower(new.email),
    coalesce(new.raw_user_meta_data->>'full_name',''),
    case
      when new.raw_user_meta_data->>'role' = 'vendor'
      then 'vendor'
      else 'customer'
    end
  )
  on conflict (id)
  do update set email = excluded.email;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_niva on auth.users;

create trigger on_auth_user_created_niva
after insert on auth.users
for each row
execute procedure public.handle_new_user();

-- =========================================================
-- 4. FIND VENDOR BY EMAIL
-- =========================================================

create or replace function public.find_vendor_by_email(p_email text)
returns uuid
language sql
stable
security definer
set search_path = public, extensions
as $$
  select id
  from public.profiles
  where lower(email) = lower(p_email)
    and role = 'vendor'
  limit 1;
$$;

grant execute on function public.find_vendor_by_email(text)
to authenticated;

-- =========================================================
-- 5. ENABLE ROW LEVEL SECURITY
-- =========================================================

alter table public.profiles enable row level security;
alter table public.temporary_identities enable row level security;
alter table public.identity_shares enable row level security;
alter table public.messages enable row level security;
alter table public.handover_pins enable row level security;
alter table public.handover_events enable row level security;

-- =========================================================
-- 6. REMOVE OLD POLICIES
-- =========================================================

drop policy if exists "profile self read" on public.profiles;
drop policy if exists "profile self update" on public.profiles;

drop policy if exists "owner manages identities" on public.temporary_identities;
drop policy if exists "shared vendor reads active identity" on public.temporary_identities;

drop policy if exists "owner sees shares" on public.identity_shares;
drop policy if exists "vendor sees own shares" on public.identity_shares;
drop policy if exists "owner creates shares" on public.identity_shares;
drop policy if exists "owner updates shares" on public.identity_shares;

drop policy if exists "participants read messages" on public.messages;
drop policy if exists "participants send messages" on public.messages;

drop policy if exists "owner manages pins" on public.handover_pins;
drop policy if exists "owner manages handover events" on public.handover_events;

-- =========================================================
-- 7. PROFILE POLICIES
-- =========================================================

create policy "profile self read"
on public.profiles
for select
to authenticated
using (id = auth.uid());

create policy "profile self update"
on public.profiles
for update
to authenticated
using (id = auth.uid())
with check (id = auth.uid());

-- =========================================================
-- 8. TEMPORARY IDENTITY POLICIES
-- =========================================================

create policy "owner manages identities"
on public.temporary_identities
for all
to authenticated
using (owner_id = auth.uid())
with check (owner_id = auth.uid());

-- =========================================================
-- 9. IDENTITY SHARING POLICIES
-- =========================================================

create policy "owner sees shares"
on public.identity_shares
for select
to authenticated
using (owner_id = auth.uid());

create policy "vendor sees own shares"
on public.identity_shares
for select
to authenticated
using (vendor_id = auth.uid());

create policy "owner creates shares"
on public.identity_shares
for insert
to authenticated
with check (
  owner_id = auth.uid()
  and exists (
    select 1
    from public.temporary_identities ti
    where ti.id = identity_id
      and ti.owner_id = auth.uid()
      and ti.revoked_at is null
      and ti.expires_at > now()
  )
  and exists (
    select 1
    from public.profiles p
    where p.id = vendor_id
      and p.role = 'vendor'
  )
);

create policy "owner updates shares"
on public.identity_shares
for update
to authenticated
using (owner_id = auth.uid())
with check (owner_id = auth.uid());

-- =========================================================
-- 10. IDENTITY ACCESS FUNCTION
-- =========================================================

create or replace function public.can_access_identity(
  p_identity_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1
    from public.temporary_identities ti
    where ti.id = p_identity_id
      and ti.revoked_at is null
      and ti.expires_at > now()
      and (
        ti.owner_id = auth.uid()
        or exists (
          select 1
          from public.identity_shares s
          where s.identity_id = ti.id
            and s.vendor_id = auth.uid()
            and s.revoked = false
        )
      )
  );
$$;

-- =========================================================
-- 11. VENDOR SHARED IDENTITIES
-- =========================================================

create or replace function public.get_vendor_shared_identities()
returns table (
  id uuid,
  code text,
  expires_at timestamptz,
  revoked_at timestamptz,
  display_name text,
  order_reference text,
  delivery_landmark text,
  share_id uuid,
  permissions jsonb
)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select
    ti.id,
    ti.code,
    ti.expires_at,
    ti.revoked_at,

    case
      when coalesce((s.permissions->>'display_name')::boolean,false)
      then ti.display_name
      else null
    end,

    case
      when coalesce((s.permissions->>'order_reference')::boolean,false)
      then ti.order_reference
      else null
    end,

    case
      when coalesce((s.permissions->>'delivery_landmark')::boolean,false)
      then ti.delivery_landmark
      else null
    end,

    s.id,
    s.permissions

  from public.temporary_identities ti
  join public.identity_shares s
    on s.identity_id = ti.id

  where s.vendor_id = auth.uid()
    and s.revoked = false
    and ti.revoked_at is null
    and ti.expires_at > now();
$$;

grant execute on function public.get_vendor_shared_identities()
to authenticated;

-- =========================================================
-- 12. CHAT POLICIES
-- =========================================================

create policy "participants read messages"
on public.messages
for select
to authenticated
using (public.can_access_identity(identity_id));

create policy "participants send messages"
on public.messages
for insert
to authenticated
with check (
  sender_id = auth.uid()
  and public.can_access_identity(identity_id)
);

-- =========================================================
-- 13. HANDOVER POLICIES
-- =========================================================

create policy "owner manages pins"
on public.handover_pins
for select
to authenticated
using (
  exists (
    select 1
    from public.temporary_identities ti
    where ti.id = identity_id
      and ti.owner_id = auth.uid()
  )
);

create policy "owner manages handover events"
on public.handover_events
for select
to authenticated
using (
  exists (
    select 1
    from public.temporary_identities ti
    where ti.id = identity_id
      and ti.owner_id = auth.uid()
  )
);

-- =========================================================
-- 14. CREATE HANDOVER PIN
-- =========================================================

create or replace function public.create_handover_pin(
  p_identity_id uuid,
  p_pin text
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin

  if not exists (
    select 1
    from public.temporary_identities
    where id = p_identity_id
      and owner_id = auth.uid()
      and revoked_at is null
      and expires_at > now()
  ) then
    raise exception 'Identity unavailable';
  end if;

  if p_pin !~ '^[0-9]{6}$' then
    raise exception 'PIN must be six digits';
  end if;

  insert into public.handover_pins(
    identity_id,
    pin_hash,
    expires_at,
    used_at
  )
  values (
    p_identity_id,
    extensions.crypt(
      p_pin,
      extensions.gen_salt('bf')
    ),
    now() + interval '15 minutes',
    null
  )
  on conflict (identity_id)
  do update set
    pin_hash = excluded.pin_hash,
    expires_at = excluded.expires_at,
    used_at = null;

end;
$$;

-- =========================================================
-- 15. VERIFY HANDOVER PIN
-- =========================================================

create or replace function public.verify_handover_pin(
  p_identity_id uuid,
  p_pin text
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_owner uuid;
  v_ok boolean;
begin

  select ti.owner_id
  into v_owner
  from public.temporary_identities ti
  join public.identity_shares s
    on s.identity_id = ti.id
  where ti.id = p_identity_id
    and s.vendor_id = auth.uid()
    and s.revoked = false
    and ti.revoked_at is null
    and ti.expires_at > now();

  if v_owner is null then
    return false;
  end if;

  update public.handover_pins hp
  set used_at = now()
  where hp.identity_id = p_identity_id
    and hp.used_at is null
    and hp.expires_at > now()
    and hp.pin_hash = extensions.crypt(
      p_pin,
      hp.pin_hash
    )
  returning true into v_ok;

  if coalesce(v_ok, false) then

    insert into public.handover_events(
      identity_id,
      verified_by
    )
    values (
      p_identity_id,
      auth.uid()
    );

    return true;
  end if;

  return false;

end;
$$;

grant execute on function public.create_handover_pin(uuid,text)
to authenticated;

grant execute on function public.verify_handover_pin(uuid,text)
to authenticated;

-- =========================================================
-- 16. DATABASE PERMISSIONS
-- =========================================================

grant usage on schema public to authenticated;

grant select, insert, update, delete
on table
  public.profiles,
  public.temporary_identities,
  public.identity_shares,
  public.messages,
  public.handover_pins,
  public.handover_events
to authenticated;

-- =========================================================
-- 17. REALTIME CHAT
-- =========================================================

do $$
begin
  alter publication supabase_realtime
  add table public.messages;

exception
  when duplicate_object then null;
  when undefined_object then null;
end;
$$;

-- =========================================================
-- 18. VERIFY TABLES
-- =========================================================

select table_name
from information_schema.tables
where table_schema = 'public'
and table_name in (
  'profiles',
  'temporary_identities',
  'identity_shares',
  'messages',
  'handover_pins',
  'handover_events'
)
order by table_name;
