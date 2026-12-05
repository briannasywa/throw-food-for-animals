-- Zoo Toss: balance and health analytics (read-only).
-- Paste one query at a time into Supabase → SQL Editor. They read public.saves (one row per player per mode;
-- `data` is the same JSON the game keeps in localStorage), auth.users, public.leaderboard and
-- public.client_errors. See docs/operations.md.

-- 1. Players per mode: total, signed in (wallet / Google) vs guests, active in the last 24 h and 7 days
select s.mode,
       count(*)                                                   as players,
       count(*) filter (where not u.is_anonymous)                 as signed_in,
       count(*) filter (where s.updated_at > now() - interval '24 hours') as active_24h,
       count(*) filter (where s.updated_at > now() - interval '7 days')   as active_7d
from public.saves s
join auth.users u on u.id = s.user_id
group by s.mode
order by s.mode;

-- 2. How far players get (hard mode): farthest zone reached
--    0 Lobby · 1 Farm · 2 Jungle · 3 Toxic · 4 Lava · 5 Glow Sea · 6 Christmas · 7 Frost · 8 Galaxy
select coalesce((data->>'maxReachedZoneIndex')::int, 0) as zone_index,
       count(*)                                         as players
from public.saves
where mode = 'hard'
group by 1
order by 1;

-- 3. Progress spread (hard mode): median and 90th percentile of Power, catches and total cash earned
select percentile_cont(0.5) within group (order by coalesce((data->>'power')::numeric, 0))        as power_median,
       percentile_cont(0.9) within group (order by coalesce((data->>'power')::numeric, 0))        as power_p90,
       percentile_cont(0.5) within group (order by coalesce((data->>'totalCatches')::numeric, 0)) as catches_median,
       percentile_cont(0.9) within group (order by coalesce((data->>'totalCatches')::numeric, 0)) as catches_p90,
       percentile_cont(0.5) within group (order by coalesce((data->>'totalEarned')::numeric, 0))  as earned_median,
       percentile_cont(0.9) within group (order by coalesce((data->>'totalEarned')::numeric, 0))  as earned_p90
from public.saves
where mode = 'hard';

-- 4. Rebirths (hard mode)
select coalesce((data->>'rebirthCount')::int, 0) as rebirths,
       count(*)                                  as players
from public.saves
where mode = 'hard'
group by 1
order by 1;

-- 5. Achievements: how many players unlocked each one (0.19.0+)
select a.id        as achievement,
       count(*)    as players
from public.saves s
cross join lateral jsonb_array_elements_text(coalesce(s.data->'achievements', '[]'::jsonb)) as a(id)
where s.mode = 'hard'
group by a.id
order by players desc;

-- 6. Stuck players: active in the last 7 days but still in the Lobby with few catches
select count(*) as stuck_players
from public.saves
where mode = 'hard'
  and updated_at > now() - interval '7 days'
  and coalesce((data->>'maxReachedZoneIndex')::int, 0) = 0
  and coalesce((data->>'totalCatches')::int, 0) < 10;

-- 7. USDC shop: players whose save has credited on-chain purchases
select count(*) filter (where coalesce(data->'web3Synced', '{}'::jsonb) <> '{}'::jsonb) as players_with_usdc_items,
       sum(coalesce((data->>'web3PowerBuys')::int, 0))                                  as power_boosts_credited
from public.saves
where mode = 'hard';

-- 8. Leaderboard top 10 by catches (0.19.0+)
select name, catches, rebirths, achievements, best_distance, updated_at
from public.leaderboard
order by catches desc
limit 10;

-- 9. Most common browser errors in the last 7 days (0.19.0+)
select version, message, count(*) as reports, count(distinct user_id) as players, max(created_at) as last_seen
from public.client_errors
where created_at > now() - interval '7 days'
group by version, message
order by reports desc
limit 30;
