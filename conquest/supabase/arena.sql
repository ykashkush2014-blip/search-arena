-- Arena: matchmaking only. Nothing about the match itself is stored here.
--
-- The two players are connected browser-to-browser (WebRTC); this database does
-- exactly two things: it holds the queue of players looking for an opponent, and
-- it carries the few kilobytes of WebRTC setup text between them. No game state,
-- no ownership grid, no result, no ratings.

create extension if not exists pgcrypto;

-- One row per waiting player (per tab: the same player in two tabs is two
-- waiting players, otherwise he could be paired with himself).
create table if not exists public.arena_queue (
  id bigserial primary key,
  player_id text not null,
  tab_id text not null,
  name text not null default '',
  rating int not null default 1000,
  at timestamptz not null default now(),
  unique (player_id, tab_id)
);

-- A player who closed the tab never comes back to clean up: expire his row as
-- soon as it is older than the search can plausibly last.
create index if not exists arena_queue_at on public.arena_queue (at);

-- One row per matched pair. `host` is the player whose browser runs the match
-- (and therefore sends the offer); `guest` answers it.
create table if not exists public.arena_match (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  host text not null,
  guest text not null,
  -- The tab each side searched from. Two tabs of one browser are two waiting
  -- players (that is what tab_id exists for), so the player id alone does not
  -- identify side of a match.
  host_tab text not null default '',
  guest_tab text not null default '',
  host_rating int not null default 1000,
  guest_rating int not null default 1000,
  offer text,
  answer text,
  host_ready boolean not null default false
);

alter table public.arena_match add column if not exists host_tab text not null default '';
alter table public.arena_match add column if not exists guest_tab text not null default '';

create index if not exists arena_match_created on public.arena_match (created_at);

alter table public.arena_queue enable row level security;
alter table public.arena_match enable row level security;

-- The client is anonymous, so the policies are deliberately narrow for a queue:
-- anyone may queue, anyone may look at the queue (it carries no secret), and the
-- pairing itself is done by the function below, not by the client.
drop policy if exists arena_queue_read on public.arena_queue;
create policy arena_queue_read on public.arena_queue for select using (true);

drop policy if exists arena_queue_insert on public.arena_queue;
create policy arena_queue_insert on public.arena_queue for insert with check (true);

drop policy if exists arena_queue_update on public.arena_queue;
create policy arena_queue_update on public.arena_queue for update using (true) with check (true);

drop policy if exists arena_queue_delete on public.arena_queue;
create policy arena_queue_delete on public.arena_queue for delete using (true);

drop policy if exists arena_match_read on public.arena_match;
create policy arena_match_read on public.arena_match for select using (true);

drop policy if exists arena_match_update on public.arena_match;
create policy arena_match_update on public.arena_match for update using (true) with check (true);

drop policy if exists arena_match_delete on public.arena_match;
create policy arena_match_delete on public.arena_match for delete using (true);

-- Pairing, in one atomic call.
--
-- Who is host: the player who was already waiting (the older row) offers, the
-- player who just arrived answers. That is also the fairer choice — the player
-- who has been staring at a spinner does not have to wait for a full WebRTC
-- handshake on top of it.
--
-- Locking: `for update skip locked` on the waiting rows means two browsers
-- calling this in the same millisecond take different rows instead of both
-- grabbing the same opponent. If the other player's row is already locked, we
-- simply skip it and try again on the next poll.
create or replace function public.arena_try_match(p_player text, p_tab text)
returns table (id uuid, host text, guest text, host_rating int, guest_rating int, offer text, answer text, host_ready boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  me record;
  other record;
  new_id uuid;
begin
  -- Expire the dead: a tab that closed mid-search must never be matched.
  delete from public.arena_queue where at < now() - interval '90 seconds';

  -- Finished handshakes are only needed for the seconds the offer/answer is in
  -- flight. Clearing them here keeps the live-match window meaningful.
  delete from public.arena_match where created_at < now() - interval '1 day';

  -- But `at` is a heartbeat, not the moment the search began: a player who is
  -- still polling keeps proving he is alive. Without this, two players who are
  -- both waiting for more than 90 seconds would silently fall out of the queue
  -- and could never meet each other — the search would only ever work for
  -- whoever happened to press the button within a minute and a half of the
  -- other. Refreshing here makes the window "90 s since you last asked", which
  -- is what the expiry check already means.
  update public.arena_queue
     set at = now()
   where player_id = p_player and tab_id = p_tab;

  -- "Have I already been paired?" MUST be asked before "am I still queued?".
  --
  -- Pairing deletes both players' queue rows the moment it creates the match, so
  -- the first player to poll again finds no row of his own — and the old order
  -- returned at exactly that point, so he was never told about the match that
  -- had just been made for him. One side went to the countdown and sat on
  -- "أوصّل الخط بينكما…" waiting for an offer from a player who was never told
  -- he had an opponent; that player kept searching, alone, in a queue he was no
  -- longer in. That is precisely the pair of screens in the report.
  --
  -- Keyed on the tab, not just the player: the host is the older queue row, so a
  -- player with two tabs can be host in one and guest in the other, and keying
  -- on the player id alone made each tab wait for a message only the other tab
  -- could send. A match is reusable only while this side has not yet filled in
  -- its own half of the handshake, and only while it is recent.
  return query
    select m.id, m.host, m.guest, m.host_rating, m.guest_rating, m.offer, m.answer, m.host_ready
      from public.arena_match m
     where ((m.host = p_player and m.host_tab = p_tab and m.offer is null)
         or (m.guest = p_player and m.guest_tab = p_tab and m.answer is null))
       and m.created_at >= now() - interval '2 minutes'
     order by m.created_at desc
     limit 1;
  if found then
    return;
  end if;

  select * into me from public.arena_queue
   where player_id = p_player and tab_id = p_tab;

  -- Not in the queue and not in a match: a retried poll after a cancel, or a
  -- tab that expired. Nothing to do.
  if not found then
    return;
  end if;

  -- A player polling from a tab that is not part of the match he is in (a stale
  -- tab, a reload) must not be glued to it: clear his queue row's association by
  -- simply continuing below — the pairing rules below decide on live rows only.

  -- Take the oldest waiting opponent, skipping rows another poller has locked.
  --
  -- The `not exists` guard is what stops the same pair meeting twice; it looks
  -- only at matches that are still *live*. Without the age limit, one finished
  -- match would exclude a player from the queue forever — a row left behind by a
  -- closed tab would silently make ranked play impossible for him.
  --
  -- And only a row that is *currently* polling is a candidate. The cleanup above keeps
  -- dead rows for 90 s, but a row that stopped asking is a tab that is closed,
  -- asleep, or throttled in the background — it cannot open a WebRTC connection
  -- and it cannot send the offer, so pairing with it hands the live player a
  -- match that is dead on arrival: the "found" panel sits on "connecting…"
  -- while the other player is still (correctly) searching. That is exactly the
  -- state two players end up stuck in when one of them tabbed away.
  select * into other from public.arena_queue q
   where q.player_id <> p_player
     and q.at >= now() - interval '20 seconds'
     and not exists (
       select 1 from public.arena_match m
        where ((m.host = q.player_id and m.host_tab = q.tab_id)
            or (m.guest = q.player_id and m.guest_tab = q.tab_id))
          and m.created_at >= now() - interval '10 minutes'
     )
   order by q.at asc
   for update skip locked
   limit 1;

  if not found then
    -- Nobody waiting: the player stays in the queue and polls again.
    return;
  end if;

  insert into public.arena_match (host, guest, host_tab, guest_tab, host_rating, guest_rating)
  values (other.player_id, me.player_id, other.tab_id, me.tab_id, other.rating, me.rating)
  returning arena_match.id into new_id;

  -- Both leave the queue; the match row is now their meeting point.
  delete from public.arena_queue
   where (player_id = me.player_id and tab_id = me.tab_id)
      or (player_id = other.player_id and tab_id = other.tab_id);

  return query
    select m.id, m.host, m.guest, m.host_rating, m.guest_rating, m.offer, m.answer, m.host_ready
      from public.arena_match m
     where m.id = new_id;
end;
$$;

grant execute on function public.arena_try_match(text, text) to anon, authenticated;
grant select, insert, update, delete on public.arena_queue to anon, authenticated;
grant select, update, delete on public.arena_match to anon, authenticated;
