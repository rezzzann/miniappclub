const { Telegraf, Markup } = require('telegraf');
const { MongoClient } = require('mongodb');

const BOT_TOKEN = process.env.BOT_TOKEN;
const MONGODB_URI = process.env.MONGODB_URI;
const DATABASE_NAME = process.env.MONGODB_DATABASE || 'pokereza';
const ADMIN_ID = '644580351';
const TOTAL_SEATS = 8;

const TRAINING_URL = 'https://rezzzann.github.io/-/';
const MINI_APP_URL = 'https://rezzzann.github.io/miniappclub/';
const FULLGAME_URL = 'https://rezzzann.github.io/FULLGAME/';

const WELCOME_PHOTO =
  'AgACAgIAAxkBAAICeWsWh0vzlI4wsLXDgTeruNpxV4EWAAJ-I2sb_gOxSMpDdiGExZlnAQADAgADeQADPQQ';

if (!BOT_TOKEN || !MONGODB_URI) {
  throw new Error('Нужно настроить BOT_TOKEN и MONGODB_URI.');
}

const SEAT_PHOTOS = {
  1: 'AgACAgIAAxkBAAPZatuqwJi1v-ynoVwn2AW61jpsMFAAAv8iaxucGuFK0difV7hNtFcBAAMCAAN5AAM9BA',
  2: 'AgACAgIAAxkBAAPaatuqwGtA2ZymnoCpTdEFUm6b8MgAAyNrG5wa4Urq8LgvJ03IuwEAAwIAA3kAAz0E',
  3: 'AgACAgIAAxkBAAPbatuqwDHgHr-QId911qx2e3g0acoAAgEjaxucGuFKe4-tKg94H8ABAAMCAAN5AAM9BA',
  4: 'AgACAgIAAxkBAAPcatuqwD_N8hwGq1JAXtfmFXuZ57sAAgIjaxucGuFKDFZbKZcdQuEBAAMCAAN5AAM9BA',
  5: 'AgACAgIAAxkBAAPdatuqwOt3KmtwPhp0B0bF9Y5jTCYAAgMjaxucGuFK_iJOCf5ATPcBAAMCAAN5AAM9BA',
  6: 'AgACAgIAAxkBAAPeatuqwO0KKReB8urC1YSsUn8SjkkAAgQjaxucGuFKT0TnAX8XrywBAAMCAAN5AAM9BA',
  7: 'AgACAgIAAxkBAAPfatuqwJq4ocWf5ehE0pTDZriPfkYAAgUjaxucGuFKhCsXc_idQZoBAAMCAAN5AAM9BA',
  8: 'AgACAgIAAxkBAAPgatuqwILnUcSfYvvk5hZE6cZ7C3oAAgYjaxucGuFKaESoM1_WkeIBAAMCAAN5AAM9BA'
};

const bot = new Telegraf(BOT_TOKEN);
const client = new MongoClient(MONGODB_URI);

let players;
let slots;
let config;
let botSubscribers;
let broadcastCampaigns;
let broadcastDeliveries;

const isAdmin = ctx => String(ctx.from?.id) === ADMIN_ID;

const playerLabel = p =>
  p.username ? '@' + p.username : (p.name || 'Без имени');


// ---------------- POKEREZA TOURNAMENT API (PostgreSQL) ----------------
const express = require('express');
const { Pool } = require('pg');
const crypto = require('crypto');
const app = express();
let seasonResetPromise = null;
let seasonResetInterval = null;
let httpServer = null;
let shuttingDown = false;

const pgPool = new Pool({
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT || 5432),
  database: process.env.PGDATABASE,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});
const APP_ADMIN_TELEGRAM_ID = String(process.env.APP_ADMIN_TELEGRAM_ID || '');
const FRONTEND_ORIGIN = 'https://rezzzann.github.io';
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin === FRONTEND_ORIGIN || !origin) {
    res.setHeader('Access-Control-Allow-Origin', FRONTEND_ORIGIN);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Telegram-Init-Data');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '256kb' }));

function validateTelegramInitData(initData) {
  if (!BOT_TOKEN || typeof initData !== 'string' || !initData) throw new Error('Нет данных Telegram.');
  const params = new URLSearchParams(initData);
  const receivedHash = params.get('hash');
  if (!receivedHash || !/^[a-f0-9]{64}$/i.test(receivedHash)) throw new Error('Некорректная подпись Telegram.');
  params.delete('hash');
  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || authDate > Date.now()/1000 + 60 || Date.now()/1000 - authDate > 86400) throw new Error('Срок авторизации истёк. Открой Mini App заново.');
  const dataCheckString = [...params.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => `${k}=${v}`).join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const calculated = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest();
  const received = Buffer.from(receivedHash, 'hex');
  if (received.length !== calculated.length || !crypto.timingSafeEqual(received, calculated)) throw new Error('Не удалось подтвердить Telegram-аккаунт.');
  let user;
  try { user = JSON.parse(params.get('user') || 'null'); } catch { throw new Error('Некорректные данные пользователя Telegram.'); }
  if (!user || !user.id) throw new Error('Telegram не передал данные пользователя.');
  return { ...user, id: String(user.id) };
}

async function telegramAuth(req, res, next) {
  try {
    const raw = req.headers['x-telegram-init-data'] || req.body?.initData;
    const tgUser = validateTelegramInitData(raw);
    const role = APP_ADMIN_TELEGRAM_ID && tgUser.id === APP_ADMIN_TELEGRAM_ID ? 'admin' : 'player';
   const result = await pgPool.query(`
  INSERT INTO pokereza_users (
    telegram_id,
    username,
    first_name,
    last_name,
    photo_url,
    role,
    public_id
  )
  VALUES ($1,$2,$3,$4,$5,$6,$7)
  ON CONFLICT (telegram_id) DO UPDATE SET
    username=EXCLUDED.username,
    first_name=EXCLUDED.first_name,
    last_name=EXCLUDED.last_name,
    photo_url=EXCLUDED.photo_url,
    role=EXCLUDED.role,
    updated_at=NOW()
  RETURNING
    telegram_id,
    username,
    first_name,
    last_name,
    photo_url,
    role,
    rating_pts,
    balance_tj,
    nickname,
    nickname_changes,
    nickname_set_at,
    created_at,
    public_id
`, [
  tgUser.id,
  tgUser.username || null,
  tgUser.first_name || null,
  tgUser.last_name || null,
  tgUser.photo_url || null,
  role,
  crypto.randomUUID()
]);
    req.tgUser = tgUser;
    req.profile = result.rows[0];
    const winsResult = await pgPool.query(`
  SELECT
    COALESCE(
      u.wins_override,
      COUNT(r.id) FILTER (WHERE r.place = 1)::int
    )::int AS wins,
    u.wins_override
  FROM pokereza_users u
  LEFT JOIN pokereza_results r
    ON r.telegram_id = u.telegram_id
  WHERE u.telegram_id = $1
  GROUP BY u.telegram_id
`, [String(tgUser.id)]);

req.profile.wins = Number(winsResult.rows[0]?.wins || 0);
req.profile.wins_override =
  winsResult.rows[0]?.wins_override ?? null;
    req.isAppAdmin = req.profile.role === 'admin';
    next();
  } catch (e) { res.status(401).json({ ok:false, error:e.message || 'Ошибка авторизации Telegram.' }); }
}
function requireAppAdmin(req,res,next) { if (!req.isAppAdmin) return res.status(403).json({ok:false,error:'Недостаточно прав.'}); next(); }
function normalizeSeriesAwardRules(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};

  const readCoefficient = (key, fallback) => {
    const number = Number(source[key] ?? fallback);

    if (
      !Number.isFinite(number) ||
      number < 1 ||
      number > 10 ||
      Math.abs(number * 100 - Math.round(number * 100)) > 0.000001
    ) {
      throw new Error(
        'Коэффициенты должны быть от 1.00 до 10.00 с точностью до двух знаков.'
      );
    }

    return Number(number.toFixed(2));
  };

  return {
    first_place: readCoefficient('first_place', 2.00),
    second_place: readCoefficient('second_place', 1.50),
    third_place: readCoefficient('third_place', 1.20)
  };
}
async function resolveTournamentSeriesBinding(db, data) {
  const seasonId = data.seasonId == null || data.seasonId === ''
    ? null
    : Number(data.seasonId);

  const seriesId = data.seriesId == null || data.seriesId === ''
    ? null
    : Number(data.seriesId);

  const seriesOrder = data.seriesOrder == null || data.seriesOrder === ''
    ? null
    : Number(data.seriesOrder);

  if (
    (seasonId !== null && (!Number.isSafeInteger(seasonId) || seasonId <= 0)) ||
    (seriesId !== null && (!Number.isSafeInteger(seriesId) || seriesId <= 0))
  ) {
    throw new Error('Некорректный ID сезона или серии.');
  }

  if (seasonId === null && (seriesId !== null || seriesOrder !== null)) {
    throw new Error('Для привязки к серии сначала выбери сезон.');
  }

  if (seriesId === null && seriesOrder !== null) {
    throw new Error('Порядковый номер можно указать только для турнира в серии.');
  }

  if (seasonId === null) {
    return { seasonId: null, seriesId: null, seriesOrder: null };
  }

  const season = await db.query(
    `SELECT id, status
     FROM pokereza_seasons
     WHERE id = $1`,
    [seasonId]
  );

  if (!season.rowCount || season.rows[0].status === 'completed') {
    throw new Error('Сезон не найден или уже завершён.');
  }

  if (seriesId === null) {
    return { seasonId, seriesId: null, seriesOrder: null };
  }

  if (
    !Number.isSafeInteger(seriesOrder) ||
    seriesOrder < 1
  ) {
    throw new Error('Укажи корректный порядковый номер турнира в серии.');
  }

   const series = await db.query(
    `SELECT id, season_id, planned_tournaments, status
     FROM pokereza_series
     WHERE id = $1
     FOR UPDATE`,
    [seriesId]
  );

  if (!series.rowCount) {
    throw new Error('Серия не найдена.');
  }

  const row = series.rows[0];

  if (Number(row.season_id) !== seasonId) {
    throw new Error('Выбранная серия не относится к указанному сезону.');
  }

  if (row.status !== 'active') {
    throw new Error('Нельзя привязать турнир к завершённой серии.');
  }

  if (seriesOrder > Number(row.planned_tournaments)) {
    throw new Error('Порядковый номер превышает запланированное количество турниров серии.');
  }

  return { seasonId, seriesId, seriesOrder };
}

function profileJson(row) {
  return {
    telegram_id: row.telegram_id,
    public_id: row.public_id,
    username: row.username,
    first_name: row.first_name,
    last_name: row.last_name,
    photo_url: row.photo_url,
    nickname: row.nickname,
    nickname_changes: Number(row.nickname_changes || 0),
    nickname_set_at: row.nickname_set_at,
    role: row.role,
    rating_pts: Number(row.rating_pts),
    balance_tj: Number(row.balance_tj),
    wins: Number(row.wins || 0),
    created_at: row.created_at
  };
}

async function getPlayerChipStats(telegramId) {
  const result = await pgPool.query(`
    SELECT
      COUNT(*)::int AS participations,

      COUNT(*) FILTER (
        WHERE place = 1
      )::int AS wins,

      COALESCE(
        SUM(net_result::numeric),
        0
      )::text AS total_balance,

      COALESCE(
        SUM(net_result::numeric)
          FILTER (WHERE net_result > 0),
        0
      )::text AS earned,

      COALESCE(
        SUM(net_result::numeric * -1)
          FILTER (WHERE net_result < 0),
        0
      )::text AS lost

    FROM pokereza_tournament_chip_results
    WHERE telegram_id = $1
  `, [String(telegramId)]);

  const row = result.rows[0];

  const participations = Number(row.participations || 0);
  const wins = Number(row.wins || 0);

  const totalBalance = BigInt(row.total_balance || '0');
  const earned = BigInt(row.earned || '0');
  const lost = BigInt(row.lost || '0');

  return {
    balance: totalBalance > 0n
      ? totalBalance.toString()
      : '0',

    earned: earned.toString(),
    lost: lost.toString(),

    win_rate: participations > 0
      ? Math.round((wins / participations) * 1000) / 10
      : 0
  };
}

async function initPostgres() {
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS pokereza_users (
      telegram_id TEXT PRIMARY KEY, username TEXT, first_name TEXT, last_name TEXT, photo_url TEXT,
      role TEXT NOT NULL DEFAULT 'player' CHECK (role IN ('player','admin')),
      rating_pts BIGINT NOT NULL DEFAULT 0 CHECK (rating_pts >= 0),
      balance_tj BIGINT NOT NULL DEFAULT 0 CHECK (balance_tj >= 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS pokereza_tournaments (
      id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, date_label TEXT, start_time TIMESTAMPTZ NOT NULL,
      re_cost INTEGER NOT NULL DEFAULT 0, re_max INTEGER NOT NULL DEFAULT 0,
      addon_enabled BOOLEAN NOT NULL DEFAULT FALSE, addon_cost INTEGER NOT NULL DEFAULT 0,
      addon_chips INTEGER NOT NULL DEFAULT 0, addon_level INTEGER NOT NULL DEFAULT 4,
      addon_window INTEGER NOT NULL DEFAULT 5, tour_k NUMERIC(6,2) NOT NULL DEFAULT 1,
      players INTEGER NOT NULL DEFAULT 6,
starting_stack INTEGER DEFAULT 10000
  CHECK (starting_stack IS NULL OR starting_stack > 0),
description TEXT NOT NULL DEFAULT '', 
highlight_description TEXT NOT NULL DEFAULT '',
      published BOOLEAN NOT NULL DEFAULT FALSE, finished BOOLEAN NOT NULL DEFAULT FALSE,
      created_by TEXT REFERENCES pokereza_users(telegram_id), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), finished_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS pokereza_results (
      id BIGSERIAL PRIMARY KEY, tournament_id BIGINT NOT NULL REFERENCES pokereza_tournaments(id),
      telegram_id TEXT NOT NULL REFERENCES pokereza_users(telegram_id), place INTEGER NOT NULL,
      field_size INTEGER NOT NULL, tour_k NUMERIC(6,2) NOT NULL DEFAULT 1, points_awarded INTEGER NOT NULL, created_by TEXT NOT NULL REFERENCES pokereza_users(telegram_id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(tournament_id, telegram_id)
    );
    CREATE TABLE IF NOT EXISTS pokereza_achievements (
      id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, reward_tj INTEGER NOT NULL DEFAULT 0 CHECK (reward_tj >= 0),
      active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    
    CREATE TABLE IF NOT EXISTS pokereza_user_achievements (
      id BIGSERIAL PRIMARY KEY, achievement_id BIGINT NOT NULL REFERENCES pokereza_achievements(id),
      telegram_id TEXT NOT NULL REFERENCES pokereza_users(telegram_id), tournament_id BIGINT REFERENCES pokereza_tournaments(id),
      awarded_by TEXT NOT NULL REFERENCES pokereza_users(telegram_id), reward_tj INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS pokereza_tournament_registrations (
      id BIGSERIAL PRIMARY KEY,
      tournament_id BIGINT NOT NULL REFERENCES pokereza_tournaments(id) ON DELETE CASCADE,
      telegram_id TEXT NOT NULL REFERENCES pokereza_users(telegram_id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('registered','waitlist')),
      queue_position INTEGER,
      registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(tournament_id, telegram_id),
      CHECK ((status='registered' AND queue_position IS NULL) OR (status='waitlist' AND queue_position IS NOT NULL))
    );
    CREATE TABLE IF NOT EXISTS pokereza_tournament_player_limits (
  tournament_id BIGINT NOT NULL REFERENCES pokereza_tournaments(id),
  telegram_id TEXT NOT NULL REFERENCES pokereza_users(telegram_id),
  reentry_limit INTEGER NOT NULL DEFAULT 0 CHECK (reentry_limit >= 0),
  addon_allowed BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tournament_id, telegram_id)
);

CREATE TABLE IF NOT EXISTS pokereza_tournament_purchases (
  id BIGSERIAL PRIMARY KEY,
  tournament_id BIGINT NOT NULL REFERENCES pokereza_tournaments(id),
  telegram_id TEXT NOT NULL REFERENCES pokereza_users(telegram_id),
  purchase_type TEXT NOT NULL CHECK (purchase_type IN ('reentry','addon')),
  cost_tj INTEGER NOT NULL CHECK (cost_tj > 0),
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','rolled_back')),
  actor_telegram_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  rolled_back_at TIMESTAMPTZ,
  rolled_back_by TEXT,
balance_before BIGINT,
balance_after BIGINT,
audit_log_id BIGINT
);
ALTER TABLE pokereza_tournament_purchases
  ADD COLUMN IF NOT EXISTS balance_before BIGINT,
  ADD COLUMN IF NOT EXISTS balance_after BIGINT,
  ADD COLUMN IF NOT EXISTS audit_log_id BIGINT;
CREATE INDEX IF NOT EXISTS pokereza_tournament_purchases_history_idx
  ON pokereza_tournament_purchases(tournament_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS pokereza_tournament_purchases_player_idx
  ON pokereza_tournament_purchases(tournament_id, telegram_id, purchase_type, status);
  CREATE TABLE IF NOT EXISTS pokereza_tournament_chip_results (
  id BIGSERIAL PRIMARY KEY,

  tournament_id BIGINT NOT NULL
    REFERENCES pokereza_tournaments(id) ON DELETE CASCADE,

  telegram_id TEXT NOT NULL
    REFERENCES pokereza_users(telegram_id) ON DELETE CASCADE,

  place INTEGER NOT NULL CHECK (place > 0),

  starting_stack INTEGER NOT NULL
    CHECK (starting_stack > 0),

  reentry_count INTEGER NOT NULL DEFAULT 0
    CHECK (reentry_count >= 0),

  addon_count INTEGER NOT NULL DEFAULT 0
    CHECK (addon_count >= 0),

  chips_issued BIGINT NOT NULL
    CHECK (chips_issued >= 0),

  pool_chips BIGINT NOT NULL
    CHECK (pool_chips >= 0),

  net_result BIGINT NOT NULL,

  calculated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (tournament_id, telegram_id)
);

CREATE INDEX IF NOT EXISTS pokereza_tournament_chip_results_player_idx
  ON pokereza_tournament_chip_results(telegram_id, tournament_id);
    CREATE INDEX IF NOT EXISTS pokereza_users_rating_idx ON pokereza_users(rating_pts DESC);
    CREATE INDEX IF NOT EXISTS pokereza_tournaments_start_idx ON pokereza_tournaments(start_time);
    CREATE INDEX IF NOT EXISTS pokereza_results_user_idx ON pokereza_results(telegram_id);
    CREATE INDEX IF NOT EXISTS pokereza_reg_tournament_status_idx ON pokereza_tournament_registrations(tournament_id,status,queue_position,registered_at);
  `);
    // Однократный показ окна ранговой системы для каждого пользователя.
  await pgPool.query(`
    ALTER TABLE pokereza_users
      ADD COLUMN IF NOT EXISTS rank_system_seen
      BOOLEAN NOT NULL DEFAULT FALSE;
  `);
  // ============================================================
  // SEASONS AND SERIES — STAGE 1: DATABASE STRUCTURE
  // ============================================================

  await pgPool.query(`
    -- Отдельный сезонный баланс. Общий rating_pts не изменяем.
    ALTER TABLE pokereza_users
      ADD COLUMN IF NOT EXISTS season_pts BIGINT NOT NULL DEFAULT 0;

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'pokereza_users_season_pts_check'
          AND conrelid = 'pokereza_users'::regclass
      ) THEN
        ALTER TABLE pokereza_users
          ADD CONSTRAINT pokereza_users_season_pts_check
          CHECK (season_pts >= 0);
      END IF;
    END $$;

    -- Реестр миграций: защищает однократное копирование баланса.
    CREATE TABLE IF NOT EXISTS pokereza_schema_migrations (
      migration_key TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- Копируем общий рейтинг в сезонный только один раз.
    -- Если миграция уже выполнена, повторного копирования не будет.
    WITH migration AS (
      INSERT INTO pokereza_schema_migrations (migration_key)
      VALUES ('2026_12_season_pts_initial_copy')
      ON CONFLICT (migration_key) DO NOTHING
      RETURNING migration_key
    )
    UPDATE pokereza_users
    SET season_pts = rating_pts
    WHERE EXISTS (SELECT 1 FROM migration);

    -- Сезоны.
    CREATE TABLE IF NOT EXISTS pokereza_seasons (
      id BIGSERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      start_date DATE NOT NULL,
      end_date DATE NOT NULL,
      status TEXT NOT NULL DEFAULT 'planned'
        CHECK (status IN ('planned', 'active', 'completed')),
      points_reset_at TIMESTAMPTZ,
      created_by TEXT REFERENCES pokereza_users(telegram_id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK (end_date >= start_date)
    );

    CREATE INDEX IF NOT EXISTS pokereza_seasons_dates_idx
      ON pokereza_seasons(start_date, end_date);

    CREATE INDEX IF NOT EXISTS pokereza_seasons_status_idx
      ON pokereza_seasons(status, end_date);

    -- Исторические очки игроков отдельно по каждому сезону.
    -- Записи сохраняются после обнуления текущего сезонного баланса.
    CREATE TABLE IF NOT EXISTS pokereza_season_player_totals (
      season_id BIGINT NOT NULL
        REFERENCES pokereza_seasons(id) ON DELETE RESTRICT,
      telegram_id TEXT NOT NULL
        REFERENCES pokereza_users(telegram_id) ON DELETE RESTRICT,
      points_awarded BIGINT NOT NULL DEFAULT 0
        CHECK (points_awarded >= 0),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (season_id, telegram_id)
    );

    CREATE INDEX IF NOT EXISTS pokereza_season_player_totals_player_idx
      ON pokereza_season_player_totals(telegram_id, season_id);

    -- История спортивной оценки игрока отдельно по каждому сезону.
    CREATE TABLE IF NOT EXISTS pokereza_tournament_performance_results (
      id BIGSERIAL PRIMARY KEY,

      season_id BIGINT NOT NULL
        REFERENCES pokereza_seasons(id) ON DELETE RESTRICT,

      tournament_id BIGINT NOT NULL
        REFERENCES pokereza_tournaments(id) ON DELETE CASCADE,

      telegram_id TEXT NOT NULL
        REFERENCES pokereza_users(telegram_id) ON DELETE CASCADE,

      field_size INTEGER NOT NULL
        CHECK (field_size >= 2),

      place INTEGER,

      participated BOOLEAN NOT NULL,

      earned_points NUMERIC(10,2) NOT NULL DEFAULT 0
        CHECK (earned_points >= 0),

      base_points NUMERIC(10,2) NOT NULL
        CHECK (base_points > 0),

      calculated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CHECK (
        (participated = TRUE AND place IS NOT NULL AND place > 0)
        OR
        (participated = FALSE AND place IS NULL)
      ),

      UNIQUE (season_id, tournament_id, telegram_id)
    );

    CREATE INDEX IF NOT EXISTS pokereza_tournament_performance_player_idx
      ON pokereza_tournament_performance_results(telegram_id, season_id);

    CREATE INDEX IF NOT EXISTS pokereza_tournament_performance_tournament_idx
      ON pokereza_tournament_performance_results(tournament_id);
-- Маркер однократной инициализации первого сезона.
-- Уникальный singleton гарантирует, что инициализация
-- сможет выполниться только в одной транзакции.
CREATE TABLE IF NOT EXISTS pokereza_first_season_seed (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  season_id BIGINT NOT NULL UNIQUE
    REFERENCES pokereza_seasons(id) ON DELETE RESTRICT,
  seeded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Сохраняем точные остатки сезонных PTS перед обнулением.
CREATE TABLE IF NOT EXISTS pokereza_season_reset_players (
  season_id BIGINT NOT NULL
    REFERENCES pokereza_seasons(id) ON DELETE RESTRICT,
  telegram_id TEXT NOT NULL
    REFERENCES pokereza_users(telegram_id) ON DELETE RESTRICT,
  points_reset BIGINT NOT NULL CHECK (points_reset >= 0),
  reset_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (season_id, telegram_id)
);

CREATE INDEX IF NOT EXISTS pokereza_season_reset_players_player_idx
  ON pokereza_season_reset_players(telegram_id, season_id);

-- Функция первоначального заполнения исторических итогов.
CREATE OR REPLACE FUNCTION pokereza_seed_first_season_totals()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  claimed_season_id BIGINT;
BEGIN
  INSERT INTO pokereza_first_season_seed (
    singleton,
    season_id
  )
  VALUES (
    TRUE,
    NEW.id
  )
  ON CONFLICT (singleton) DO NOTHING
  RETURNING season_id INTO claimed_season_id;

  -- Только транзакция, успешно создавшая маркер,
  -- переносит стартовые балансы игроков.
  IF claimed_season_id IS NOT NULL THEN
    INSERT INTO pokereza_season_player_totals (
      season_id,
      telegram_id,
      points_awarded,
      updated_at
    )
    SELECT
      claimed_season_id,
      telegram_id,
      season_pts,
      NOW()
    FROM pokereza_users
    ON CONFLICT (season_id, telegram_id)
    DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

-- Установка триггера без дублирования при перезапуске сервера.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'pokereza_seed_first_season_totals_trigger'
      AND tgrelid = 'pokereza_seasons'::regclass
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER pokereza_seed_first_season_totals_trigger
    AFTER INSERT ON pokereza_seasons
    FOR EACH ROW
    EXECUTE FUNCTION pokereza_seed_first_season_totals();
  END IF;
END;
$$;



    -- Серии турниров внутри сезона.
    CREATE TABLE IF NOT EXISTS pokereza_series (
      id BIGSERIAL PRIMARY KEY,
      season_id BIGINT NOT NULL
        REFERENCES pokereza_seasons(id) ON DELETE RESTRICT,
      name TEXT NOT NULL,
      planned_tournaments INTEGER NOT NULL
        CHECK (planned_tournaments > 0),
      award_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
      status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'completed')),
      completed_at TIMESTAMPTZ,
      completed_by TEXT REFERENCES pokereza_users(telegram_id),
      created_by TEXT REFERENCES pokereza_users(telegram_id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (id, season_id)
    );

-- Минимальное количество турниров, в которых игрок
-- должен принять участие для выполнения условия серии.
ALTER TABLE pokereza_series
  ADD COLUMN IF NOT EXISTS required_participations
    INTEGER NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'pokereza_series_required_participations_check'
      AND conrelid = 'pokereza_series'::regclass
  ) THEN
    ALTER TABLE pokereza_series
      ADD CONSTRAINT pokereza_series_required_participations_check
      CHECK (
        required_participations >= 1
        AND required_participations <= planned_tournaments
      );
  END IF;
END $$;

-- Журнал итоговых наград за завершение серии.
-- Одна запись на игрока в каждой серии.
CREATE TABLE IF NOT EXISTS pokereza_series_rewards (
  id BIGSERIAL PRIMARY KEY,
  series_id BIGINT NOT NULL
    REFERENCES pokereza_series(id) ON DELETE RESTRICT,
  telegram_id TEXT NOT NULL
    REFERENCES pokereza_users(telegram_id) ON DELETE RESTRICT,

  final_place INTEGER NOT NULL CHECK (final_place > 0),
  participations INTEGER NOT NULL CHECK (participations >= 0),

  base_pts BIGINT NOT NULL CHECK (base_pts >= 0),
  base_tj BIGINT NOT NULL CHECK (base_tj >= 0),

  coefficient NUMERIC(4,2) NOT NULL
    CHECK (coefficient >= 1),

  bonus_pts BIGINT NOT NULL CHECK (bonus_pts >= 0),
  bonus_tj BIGINT NOT NULL CHECK (bonus_tj >= 0),

  awarded_by TEXT REFERENCES pokereza_users(telegram_id),
  awarded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (series_id, telegram_id)
);

CREATE INDEX IF NOT EXISTS pokereza_series_rewards_player_idx
  ON pokereza_series_rewards(telegram_id, awarded_at DESC);

    CREATE INDEX IF NOT EXISTS pokereza_series_season_idx
      ON pokereza_series(season_id, status);

    -- Привязка турниров к сезону и серии.
    ALTER TABLE pokereza_tournaments
      ADD COLUMN IF NOT EXISTS season_id BIGINT
        REFERENCES pokereza_seasons(id) ON DELETE RESTRICT,
      ADD COLUMN IF NOT EXISTS series_id BIGINT,
      ADD COLUMN IF NOT EXISTS series_order INTEGER;
-- Стартовый стек турнира.
-- Старым турнирам оставляем NULL.
-- Новым автоматически назначаем 10000.
ALTER TABLE pokereza_tournaments
  ADD COLUMN IF NOT EXISTS starting_stack INTEGER;

ALTER TABLE pokereza_tournaments
  ALTER COLUMN starting_stack DROP NOT NULL;

ALTER TABLE pokereza_tournaments
  ALTER COLUMN starting_stack SET DEFAULT 10000;
-- Изображение карточки турнира.
ALTER TABLE pokereza_tournaments
  ADD COLUMN IF NOT EXISTS image_key TEXT NOT NULL DEFAULT '';
  -- Выделенный золотым цветом текст описания турнира.
ALTER TABLE pokereza_tournaments
  ADD COLUMN IF NOT EXISTS highlight_description TEXT NOT NULL DEFAULT '';
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'pokereza_tournaments_starting_stack_check'
      AND conrelid = 'pokereza_tournaments'::regclass
  ) THEN
    ALTER TABLE pokereza_tournaments
      ADD CONSTRAINT pokereza_tournaments_starting_stack_check
      CHECK (starting_stack IS NULL OR starting_stack > 0);
  END IF;
END $$;
    CREATE INDEX IF NOT EXISTS pokereza_tournaments_season_idx
      ON pokereza_tournaments(season_id);

    CREATE UNIQUE INDEX IF NOT EXISTS pokereza_tournaments_series_order_uq
      ON pokereza_tournaments(series_id, series_order)
      WHERE series_id IS NOT NULL;

    -- Историческая привязка результата к сезону.
    -- Она не зависит от последующего изменения турнира.
    ALTER TABLE pokereza_results
      ADD COLUMN IF NOT EXISTS season_id BIGINT
        REFERENCES pokereza_seasons(id) ON DELETE RESTRICT,
      ADD COLUMN IF NOT EXISTS season_points_awarded BIGINT
        NOT NULL DEFAULT 0;

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'pokereza_results_season_points_check'
          AND conrelid = 'pokereza_results'::regclass
      ) THEN
        ALTER TABLE pokereza_results
          ADD CONSTRAINT pokereza_results_season_points_check
          CHECK (season_points_awarded >= 0);
      END IF;
    END $$;

    CREATE INDEX IF NOT EXISTS pokereza_results_season_player_idx
      ON pokereza_results(season_id, telegram_id);
  `);

  await pgPool.query(`
  INSERT INTO pokereza_tournament_player_limits
    (tournament_id,telegram_id,reentry_limit,addon_allowed)
  SELECT
    r.tournament_id,
    r.telegram_id,
    CASE WHEN t.re_cost > 0 THEN GREATEST(0,t.re_max) ELSE 0 END,
    (t.addon_enabled=TRUE AND t.addon_cost > 0)
  FROM pokereza_tournament_registrations r
  JOIN pokereza_tournaments t ON t.id=r.tournament_id
  WHERE r.status='registered'
  ON CONFLICT (tournament_id,telegram_id)
  DO UPDATE SET
    reentry_limit=EXCLUDED.reentry_limit,
    addon_allowed=EXCLUDED.addon_allowed,
    updated_at=NOW()
`);
  await pgPool.query(`
  ALTER TABLE pokereza_achievements
    ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'achievement',
    ADD COLUMN IF NOT EXISTS description TEXT,
    ADD COLUMN IF NOT EXISTS tournament_id BIGINT
      REFERENCES pokereza_tournaments(id) ON DELETE CASCADE;

  DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conname='pokereza_achievements_type_check'
        AND conrelid='pokereza_achievements'::regclass
    ) THEN
      ALTER TABLE pokereza_achievements
        ADD CONSTRAINT pokereza_achievements_type_check
        CHECK (type IN ('achievement','task'));
    END IF;
  END $$;
`);
  await pgPool.query(`
  ALTER TABLE pokereza_achievements
    ADD COLUMN IF NOT EXISTS task_code TEXT;

  CREATE UNIQUE INDEX IF NOT EXISTS
    pokereza_achievements_task_code_uq
  ON pokereza_achievements(tournament_id, task_code)
  WHERE type='task' AND task_code IS NOT NULL;

  UPDATE pokereza_achievements
  SET active=FALSE
  WHERE type='task'
    AND task_code IS NULL
    AND active=TRUE;
`);
  await pgPool.query(`ALTER TABLE pokereza_results ADD COLUMN IF NOT EXISTS tour_k NUMERIC(6,2) NOT NULL DEFAULT 1`);

  // Для старых результатов исходная сумма равна фактически начисленной.
await pgPool.query(`
  ALTER TABLE pokereza_results
  ADD COLUMN IF NOT EXISTS gross_points_awarded INTEGER,
  ADD COLUMN IF NOT EXISTS penalty_deducted_pts BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reentry_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS addon_count INTEGER NOT NULL DEFAULT 0;
`);

// Для старых результатов исходная сумма равна фактически начисленной.
await pgPool.query(`
  UPDATE pokereza_results
  SET gross_points_awarded=points_awarded
  WHERE gross_points_awarded IS NULL;
`);
  // Авторство сохраняется в истории, но не должно блокировать удаление аккаунта.
  await pgPool.query(`ALTER TABLE pokereza_results ALTER COLUMN created_by DROP NOT NULL`);
  await pgPool.query(`ALTER TABLE pokereza_user_achievements ALTER COLUMN awarded_by DROP NOT NULL`);
  await pgPool.query(`ALTER TABLE pokereza_users ADD COLUMN IF NOT EXISTS wins_override INTEGER NULL CHECK (wins_override IS NULL OR wins_override >= 0)`);
  // Публичный идентификатор профиля, не связанный с Telegram ID
await pgPool.query(`
  ALTER TABLE pokereza_users
  ADD COLUMN IF NOT EXISTS public_id UUID;

  CREATE UNIQUE INDEX IF NOT EXISTS pokereza_users_public_id_uq
  ON pokereza_users(public_id)
  WHERE public_id IS NOT NULL;
`);

// Присваиваем публичные ID существующим аккаунтам
const missingPublicIds = await pgPool.query(
  'SELECT telegram_id FROM pokereza_users WHERE public_id IS NULL'
);

for (const player of missingPublicIds.rows) {
  await pgPool.query(
    'UPDATE pokereza_users SET public_id=$1 WHERE telegram_id=$2 AND public_id IS NULL',
    [crypto.randomUUID(), player.telegram_id]
  );
}
    await pgPool.query(`
    ALTER TABLE pokereza_users
      ADD COLUMN IF NOT EXISTS nickname TEXT,
      ADD COLUMN IF NOT EXISTS nickname_changes INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS nickname_set_at TIMESTAMPTZ;

    CREATE UNIQUE INDEX IF NOT EXISTS pokereza_users_nickname_lower_uq
      ON pokereza_users (LOWER(nickname))
      WHERE nickname IS NOT NULL AND BTRIM(nickname) <> '';
  `);
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS pokereza_audit_log (
      id BIGSERIAL PRIMARY KEY,
      actor_telegram_id TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      target_telegram_id TEXT,
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      rollback_status TEXT NOT NULL DEFAULT 'active' CHECK (rollback_status IN ('active','rolled_back')),
      rolled_back_at TIMESTAMPTZ,
      rolled_back_by TEXT,
      rollback_of BIGINT REFERENCES pokereza_audit_log(id)
    );
    CREATE INDEX IF NOT EXISTS pokereza_audit_created_idx ON pokereza_audit_log(created_at DESC);
    CREATE INDEX IF NOT EXISTS pokereza_audit_target_idx ON pokereza_audit_log(target_telegram_id, created_at DESC);
  `);
  
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS pokereza_balance_history (
      id BIGSERIAL PRIMARY KEY,
      telegram_id TEXT NOT NULL REFERENCES pokereza_users(telegram_id) ON DELETE CASCADE,
      currency TEXT NOT NULL CHECK (currency IN ('PTS','TJ','SEASON_PTS')),
      amount BIGINT NOT NULL CHECK (amount <> 0),
      description TEXT NOT NULL DEFAULT 'Изменение баланса',
      tournament_id BIGINT,
      tournament_name TEXT,
      place INTEGER,
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
ALTER TABLE pokereza_balance_history
  DROP CONSTRAINT IF EXISTS pokereza_balance_history_currency_check;

ALTER TABLE pokereza_balance_history
  ADD CONSTRAINT pokereza_balance_history_currency_check
  CHECK (currency IN ('PTS','TJ','SEASON_PTS'));
    CREATE INDEX IF NOT EXISTS pokereza_balance_history_player_idx
      ON pokereza_balance_history(telegram_id, created_at DESC, id DESC);

    CREATE OR REPLACE FUNCTION pokereza_capture_balance_history()
    RETURNS TRIGGER AS $$
    DECLARE
      v_description TEXT;
      v_details JSONB;
      v_tournament_id BIGINT;
      v_tournament_name TEXT;
      v_place INTEGER;
    BEGIN
      v_description := COALESCE(
        NULLIF(current_setting('pokereza.balance_description', true), ''),
        'Изменение баланса'
      );

      v_details := COALESCE(
        NULLIF(current_setting('pokereza.balance_details', true), '')::jsonb,
        '{}'::jsonb
      );

      v_tournament_id :=
        NULLIF(current_setting('pokereza.balance_tournament_id', true), '')::BIGINT;

      v_tournament_name :=
        NULLIF(current_setting('pokereza.balance_tournament_name', true), '');

      v_place :=
        NULLIF(current_setting('pokereza.balance_place', true), '')::INTEGER;

      IF NEW.rating_pts IS DISTINCT FROM OLD.rating_pts THEN
        INSERT INTO pokereza_balance_history
          (telegram_id,currency,amount,description,tournament_id,tournament_name,place,details)
        VALUES
          (NEW.telegram_id,'PTS',NEW.rating_pts-OLD.rating_pts,
           v_description,v_tournament_id,v_tournament_name,v_place,v_details);
      END IF;

      IF NEW.balance_tj IS DISTINCT FROM OLD.balance_tj THEN
        INSERT INTO pokereza_balance_history
          (telegram_id,currency,amount,description,tournament_id,tournament_name,place,details)
        VALUES
          (NEW.telegram_id,'TJ',NEW.balance_tj-OLD.balance_tj,
           v_description,v_tournament_id,v_tournament_name,v_place,v_details);
      END IF;
IF NEW.season_pts IS DISTINCT FROM OLD.season_pts THEN
  INSERT INTO pokereza_balance_history
    (telegram_id,currency,amount,description,tournament_id,tournament_name,place,details)
  VALUES
    (NEW.telegram_id,'SEASON_PTS',NEW.season_pts-OLD.season_pts,
     v_description,v_tournament_id,v_tournament_name,v_place,v_details);
END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS pokereza_users_balance_history_trigger
      ON pokereza_users;

    CREATE TRIGGER pokereza_users_balance_history_trigger
      AFTER UPDATE OF rating_pts,balance_tj,season_pts ON pokereza_users
      FOR EACH ROW
      EXECUTE FUNCTION pokereza_capture_balance_history();
  `);
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS pokereza_triple_duels (
      id BIGSERIAL PRIMARY KEY,
      request_key TEXT NOT NULL UNIQUE,
      played_at TIMESTAMPTZ NOT NULL,
      season_id BIGINT NOT NULL
        REFERENCES pokereza_seasons(id) ON DELETE RESTRICT,
      winner_telegram_id TEXT NOT NULL
        REFERENCES pokereza_users(telegram_id),
      loser_one_telegram_id TEXT NOT NULL
        REFERENCES pokereza_users(telegram_id),
      loser_two_telegram_id TEXT NOT NULL
        REFERENCES pokereza_users(telegram_id),
      stake_tj BIGINT NOT NULL DEFAULT 0
        CHECK (stake_tj >= 0),
      pts_awarded INTEGER NOT NULL DEFAULT 60
        CHECK (pts_awarded = 60),
      created_by TEXT NOT NULL
        REFERENCES pokereza_users(telegram_id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CHECK (
        winner_telegram_id <> loser_one_telegram_id
        AND winner_telegram_id <> loser_two_telegram_id
        AND loser_one_telegram_id <> loser_two_telegram_id
      )
    );

    CREATE INDEX IF NOT EXISTS pokereza_triple_duels_winner_idx
      ON pokereza_triple_duels(winner_telegram_id, played_at DESC);
  `);
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS pokereza_penalties (
      id BIGSERIAL PRIMARY KEY,
      telegram_id TEXT NOT NULL REFERENCES pokereza_users(telegram_id),
      tournament_id BIGINT REFERENCES pokereza_tournaments(id),
tournament_name TEXT NOT NULL DEFAULT 'Турнир не указан',
      reason TEXT NOT NULL CHECK (reason IN (
        'Нарушение правил турнира',
        'Неспортивное поведение',
        'Иные нарушения'
      )),
      amount_pts BIGINT NOT NULL DEFAULT 0 CHECK (amount_pts >= 0),
      amount_tj BIGINT NOT NULL DEFAULT 0 CHECK (amount_tj >= 0),
      deducted_pts BIGINT NOT NULL DEFAULT 0 CHECK (deducted_pts >= 0),
      deducted_tj BIGINT NOT NULL DEFAULT 0 CHECK (deducted_tj >= 0),
      unpaid_pts BIGINT NOT NULL DEFAULT 0 CHECK (unpaid_pts >= 0),
      unpaid_tj BIGINT NOT NULL DEFAULT 0 CHECK (unpaid_tj >= 0),
      status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active','closed','cancelled')),
      created_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS pokereza_penalties_player_idx
      ON pokereza_penalties(telegram_id,status,created_at DESC);

    CREATE TABLE IF NOT EXISTS pokereza_penalty_settlements (
      id BIGSERIAL PRIMARY KEY,
      penalty_id BIGINT NOT NULL REFERENCES pokereza_penalties(id),
      result_id BIGINT REFERENCES pokereza_results(id) ON DELETE SET NULL,
      currency TEXT NOT NULL CHECK (currency IN ('PTS','TJ')),
      amount BIGINT NOT NULL CHECK (amount > 0),
      created_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS pokereza_penalty_settlements_result_idx
      ON pokereza_penalty_settlements(result_id);

    CREATE TABLE IF NOT EXISTS pokereza_notifications (
      id BIGSERIAL PRIMARY KEY,
      telegram_id TEXT NOT NULL REFERENCES pokereza_users(telegram_id),
      penalty_id BIGINT REFERENCES pokereza_penalties(id) ON DELETE SET NULL,
      type TEXT NOT NULL,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      is_read BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      read_at TIMESTAMPTZ
    );

    CREATE INDEX IF NOT EXISTS pokereza_notifications_player_idx
      ON pokereza_notifications(telegram_id,is_read,created_at DESC);
  `);
  await pgPool.query(`
  ALTER TABLE pokereza_penalties
    ALTER COLUMN tournament_id DROP NOT NULL;

  ALTER TABLE pokereza_penalties
    ADD COLUMN IF NOT EXISTS tournament_name TEXT;

  UPDATE pokereza_penalties p
  SET tournament_name = t.name
  FROM pokereza_tournaments t
  WHERE p.tournament_id = t.id
    AND p.tournament_name IS NULL;

  UPDATE pokereza_penalties
  SET tournament_name = 'Турнир не указан'
  WHERE tournament_name IS NULL;

  ALTER TABLE pokereza_penalties
    ALTER COLUMN tournament_name SET DEFAULT 'Турнир не указан',
    ALTER COLUMN tournament_name SET NOT NULL;
`);
  await pgPool.query(`
  ALTER TABLE pokereza_results
    ADD COLUMN IF NOT EXISTS penalty_id BIGINT
    REFERENCES pokereza_penalties(id);
`);
  await pgPool.query(`ALTER TABLE pokereza_audit_log ADD COLUMN IF NOT EXISTS rollback_status TEXT NOT NULL DEFAULT 'active';
    ALTER TABLE pokereza_audit_log ADD COLUMN IF NOT EXISTS rolled_back_at TIMESTAMPTZ;
    ALTER TABLE pokereza_audit_log ADD COLUMN IF NOT EXISTS rolled_back_by TEXT;
    ALTER TABLE pokereza_audit_log ADD COLUMN IF NOT EXISTS rollback_of BIGINT REFERENCES pokereza_audit_log(id);
    CREATE INDEX IF NOT EXISTS pokereza_audit_rollback_idx ON pokereza_audit_log(rollback_of);`);
  // Настройки приложения, сохраняемые между перезапусками сервера.
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS pokereza_app_settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_by TEXT
    );
  `);

  await pgPool.query(`
    INSERT INTO pokereza_app_settings (key, value)
    VALUES ('maintenance', '{"enabled":false}'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  `);
  const count = await pgPool.query('SELECT COUNT(*)::int AS n FROM pokereza_achievements');
  if (!count.rows[0].n) {
    await pgPool.query(`INSERT INTO pokereza_achievements(name,reward_tj) VALUES
      ('Попадание в топ-3',100),('Победа в турнире',200),('Первое участие в сезоне',100),('Пять турниров за сезон',150)`);
  }
}
async function syncTournamentPlayerLimits(db, tournamentId) {
  await db.query(`
    INSERT INTO pokereza_tournament_player_limits
      (tournament_id, telegram_id, reentry_limit, addon_allowed, updated_at)
    SELECT
      r.tournament_id,
      r.telegram_id,
      CASE WHEN t.re_cost > 0 THEN GREATEST(0, t.re_max) ELSE 0 END,
      (t.addon_enabled = TRUE AND t.addon_cost > 0),
      NOW()
    FROM pokereza_tournament_registrations r
    JOIN pokereza_tournaments t ON t.id = r.tournament_id
    WHERE r.tournament_id = $1
      AND r.status = 'registered'
    ON CONFLICT (tournament_id, telegram_id)
    DO UPDATE SET
      reentry_limit = EXCLUDED.reentry_limit,
      addon_allowed = EXCLUDED.addon_allowed,
      updated_at = NOW()
  `, [tournamentId]);
}

async function setBalanceHistoryContext(db, {
  description = 'Изменение баланса',
  tournamentId = null,
  tournamentName = null,
  place = null,
  details = {}
} = {}) {
  await db.query(
    `SELECT
      set_config('pokereza.balance_description',$1,true),
      set_config('pokereza.balance_tournament_id',$2,true),
      set_config('pokereza.balance_tournament_name',$3,true),
      set_config('pokereza.balance_place',$4,true),
      set_config('pokereza.balance_details',$5,true)`,
    [
      String(description),
      tournamentId == null ? '' : String(tournamentId),
      tournamentName == null ? '' : String(tournamentName),
      place == null ? '' : String(place),
      JSON.stringify(details || {})
    ]
  );
}

async function writeAudit(db, actor, action, entityType, entityId, targetTelegramId, details={}) {
  const result=await db.query(`INSERT INTO pokereza_audit_log
    (actor_telegram_id,action,entity_type,entity_id,target_telegram_id,details)
    VALUES($1,$2,$3,$4,$5,$6::jsonb) RETURNING id`,
    [String(actor),action,entityType,entityId==null?null:String(entityId),targetTelegramId==null?null:String(targetTelegramId),JSON.stringify(details)]);
  return Number(result.rows[0].id);
}

function calculateAwardedPoints(
  place,
  fieldSize,
  tourK,
  reentryCount = 0,
  addonCount = 0
) {
  const base = {
    1:280,2:240,3:205,4:175,5:150,
    6:130,7:115,8:100,9:90,10:80
  };

  const f = Math.max(4,Math.min(10,Number(fieldSize)||4));

  const fk = {
    4:1,5:1,6:1.2,7:1.35,
    8:1.5,9:1.75,10:2
  }[f] || 1;

  const p = Number(place);
  const multiplier = Number(tourK);
  const re = Math.max(0,Number(reentryCount)||0);
  const ad = Math.max(0,Number(addonCount)||0);

  if (
    !Number.isInteger(p) ||
    p < 1 ||
    p > f ||
    !Number.isFinite(multiplier) ||
    multiplier <= 0
  ) return 0;

  const purchaseBonus = 1 + re * 0.05 + ad * 0.10;

  return Math.round(
    (base[p] || 0) * fk * multiplier * purchaseBonus
  );
}

async function recalculateTournamentChipResults(db, tournamentId) {
  const tournament = await db.query(`
    SELECT id, finished, starting_stack
    FROM pokereza_tournaments
    WHERE id=$1
    FOR UPDATE
  `, [tournamentId]);

  if (!tournament.rowCount) {
    throw new Error('Турнир для расчёта фишек не найден.');
  }

  const t = tournament.rows[0];

  // Удаляем предыдущий расчёт.
  // Все действия выполняются внутри общей транзакции.
  await db.query(`
    DELETE FROM pokereza_tournament_chip_results
    WHERE tournament_id=$1
  `, [tournamentId]);

  if (!t.finished) {
    return {
      calculated: false,
      reason: 'not_finished'
    };
  }

  if (t.starting_stack == null) {
    return {
      calculated: false,
      reason: 'starting_stack_not_set'
    };
  }

  // Проверяем полный состав участников и соответствие результатов.
  const summary = await db.query(`
    WITH registered AS (
      SELECT telegram_id
      FROM pokereza_tournament_registrations
      WHERE tournament_id=$1
        AND status='registered'
    ),
    results AS (
      SELECT telegram_id, place
      FROM pokereza_results
      WHERE tournament_id=$1
    )
    SELECT
      (SELECT COUNT(*) FROM registered)::INTEGER
        AS registered_count,

      (SELECT COUNT(*) FROM results)::INTEGER
        AS results_count,

      COUNT(*) FILTER (
        WHERE registered.telegram_id IS NOT NULL
          AND results.telegram_id IS NULL
      )::INTEGER AS missing_results,

      COUNT(*) FILTER (
        WHERE registered.telegram_id IS NULL
          AND results.telegram_id IS NOT NULL
      )::INTEGER AS unregistered_results,

      COUNT(results.place)::INTEGER AS places_count,

      COUNT(DISTINCT results.place)::INTEGER
        AS unique_places,

      COUNT(*) FILTER (
        WHERE results.place=1
      )::INTEGER AS winners,

      MIN(results.place)::INTEGER AS min_place,
      MAX(results.place)::INTEGER AS max_place

    FROM registered
    FULL OUTER JOIN results
      ON results.telegram_id=registered.telegram_id
  `, [tournamentId]);

  const s = summary.rows[0];

  const registeredCount = Number(s.registered_count);
  const participants = Number(s.results_count);
  const missingResults = Number(s.missing_results);
  const unregisteredResults = Number(s.unregistered_results);
  const winners = Number(s.winners);
  const uniquePlaces = Number(s.unique_places);
  const minPlace = s.min_place == null ? null : Number(s.min_place);
  const maxPlace = s.max_place == null ? null : Number(s.max_place);

  if (registeredCount === 0 || participants === 0) {
    return {
      calculated: false,
      reason: 'no_results',
      registered: registeredCount,
      participants
    };
  }

  if (
    missingResults > 0 ||
    unregisteredResults > 0 ||
    registeredCount !== participants
  ) {
    return {
      calculated: false,
      reason: 'incomplete_results',
      registered: registeredCount,
      participants,
      missing_results: missingResults,
      unregistered_results: unregisteredResults
    };
  }

  if (winners !== 1) {
    return {
      calculated: false,
      reason: 'invalid_winner_count',
      participants,
      winners
    };
  }

  // Каждое место должно быть уникальным и идти от 1 до N.
  if (
    uniquePlaces !== participants ||
    minPlace !== 1 ||
    maxPlace !== participants
  ) {
    return {
      calculated: false,
      reason: 'invalid_places',
      participants,
      unique_places: uniquePlaces,
      min_place: minPlace,
      max_place: maxPlace
    };
  }

  const calculated = await db.query(`
    WITH player_inputs AS (
      SELECT
        r.tournament_id,
        r.telegram_id,
        r.place,

        COUNT(p.id) FILTER (
          WHERE p.purchase_type='reentry'
        )::INTEGER AS reentry_count,

        COUNT(p.id) FILTER (
          WHERE p.purchase_type='addon'
        )::INTEGER AS addon_count,

        t.starting_stack

      FROM pokereza_results r

      JOIN pokereza_tournament_registrations reg
        ON reg.tournament_id=r.tournament_id
        AND reg.telegram_id=r.telegram_id
        AND reg.status='registered'

      JOIN pokereza_tournaments t
        ON t.id=r.tournament_id

      LEFT JOIN pokereza_tournament_purchases p
        ON p.tournament_id=r.tournament_id
        AND p.telegram_id=r.telegram_id
        AND p.status='active'

      WHERE r.tournament_id=$1

      GROUP BY
        r.tournament_id,
        r.telegram_id,
        r.place,
        t.starting_stack
    ),

    player_chips AS (
      SELECT
        *,
        (
          starting_stack::BIGINT *
          (
            1::BIGINT
            + reentry_count::BIGINT
            + addon_count::BIGINT * 2::BIGINT
          )
        )::BIGINT AS chips_issued
      FROM player_inputs
    ),

    pool AS (
      SELECT
        COALESCE(SUM(chips_issued),0)::BIGINT AS pool_chips
      FROM player_chips
    )

    INSERT INTO pokereza_tournament_chip_results (
      tournament_id,
      telegram_id,
      place,
      starting_stack,
      reentry_count,
      addon_count,
      chips_issued,
      pool_chips,
      net_result
    )

    SELECT
      p.tournament_id,
      p.telegram_id,
      p.place,
      p.starting_stack,
      p.reentry_count,
      p.addon_count,
      p.chips_issued,
      pool.pool_chips,

      CASE
        WHEN p.place=1
          THEN pool.pool_chips-p.chips_issued
        ELSE -p.chips_issued
      END

    FROM player_chips p
    CROSS JOIN pool

    RETURNING *
  `, [tournamentId]);

  return {
    calculated: true,
    participants: calculated.rowCount,
    starting_stack: Number(t.starting_stack),
    pool_chips: calculated.rows[0].pool_chips
  };
}
function calculatePerformancePoints(place, fieldSize) {
  const count = Number(fieldSize);
  const position = Number(place);

  if (
    !Number.isInteger(count) ||
    count < 2 ||
    !Number.isInteger(position) ||
    position < 1 ||
    position > count
  ) {
    return 0;
  }

  const basePoints = {
    1: 5,
    2: 3,
    3: 2,
    4: 1
  };

  if (count <= 4) {
    return basePoints[position] || 0;
  }

  if (position <= 4) {
    return basePoints[position] + (count - 4) * 1.5;
  }

  return (count - position + 1) * 1.5;
}


async function recalculateTournamentPerformance(db, tournamentId) {
  const tournament = await db.query(`
    SELECT
      t.id,
      t.start_time,
      t.finished,
      s.id AS season_id,
      s.start_date,
      s.end_date
    FROM pokereza_tournaments t

    LEFT JOIN LATERAL (
      SELECT
        ps.id,
        ps.start_date,
        ps.end_date
      FROM pokereza_seasons ps
            WHERE
        (
          (
            t.season_id IS NOT NULL
            AND ps.id = t.season_id
          )
          OR
          t.season_id IS NULL
        )
        AND
        (t.start_time AT TIME ZONE 'Asia/Yekaterinburg')::date
          BETWEEN ps.start_date AND ps.end_date
      ORDER BY
        CASE WHEN ps.status = 'active' THEN 0 ELSE 1 END,
        ps.id DESC
      LIMIT 1
    ) s ON TRUE

    WHERE t.id = $1
    FOR UPDATE OF t
  `, [tournamentId]);

  if (!tournament.rowCount) {
    throw new Error('Турнир для расчёта оценки не найден.');
  }

  const t = tournament.rows[0];

   if (!t.finished) {
    return {
      calculated: false,
      reason: 'tournament_not_finished'
    };
  }

  if (t.season_id == null) {
    return {
      calculated: false,
      reason: 'season_not_found'
    };
  }

  const summary = await db.query(`
    WITH registered AS (
      SELECT telegram_id
      FROM pokereza_tournament_registrations
      WHERE tournament_id = $1
        AND status = 'registered'
    ),

    results AS (
      SELECT telegram_id, place
      FROM pokereza_results
      WHERE tournament_id = $1
    )

    SELECT
      (SELECT COUNT(*) FROM registered)::INTEGER
        AS registered_count,

      (SELECT COUNT(*) FROM results)::INTEGER
        AS results_count,

      (
        SELECT COUNT(*)
        FROM registered r
        LEFT JOIN results x
          ON x.telegram_id = r.telegram_id
        WHERE x.telegram_id IS NULL
      )::INTEGER AS missing_results,

      (
        SELECT COUNT(*)
        FROM results x
        LEFT JOIN registered r
          ON r.telegram_id = x.telegram_id
        WHERE r.telegram_id IS NULL
      )::INTEGER AS unregistered_results,

      COUNT(DISTINCT results.place)::INTEGER
        AS unique_places,

      COUNT(*) FILTER (
        WHERE results.place = 1
      )::INTEGER AS winners,

      MIN(results.place)::INTEGER AS min_place,
      MAX(results.place)::INTEGER AS max_place

    FROM results
  `, [tournamentId]);

  const s = summary.rows[0];

  const participants = Number(s.results_count);
  const registeredCount = Number(s.registered_count);

  if (
    participants < 2 ||
    registeredCount !== participants ||
    Number(s.missing_results) > 0 ||
    Number(s.unregistered_results) > 0 ||
    Number(s.unique_places) !== participants ||
    Number(s.winners) !== 1 ||
    Number(s.min_place) !== 1 ||
    Number(s.max_place) !== participants
  ) {
    const details = {
      tournament_id: Number(tournamentId),
      participants,
      registered_count: registeredCount,
      missing_results: Number(s.missing_results),
      unregistered_results: Number(s.unregistered_results),
      unique_places: Number(s.unique_places),
      winners: Number(s.winners),
      min_place: s.min_place == null ? null : Number(s.min_place),
      max_place: s.max_place == null ? null : Number(s.max_place)
    };

    console.warn(
      '[Performance] Оценка не пересчитана: неполные или некорректные результаты.',
      details
    );

    return {
      calculated: false,
      reason: 'incomplete_or_invalid_results',
      ...details
    };
  }

  // Учитываем только аккаунты, созданные до начала турнира.
  // Игроки, пришедшие позже, не получают штраф за пропуск.
  const players = await db.query(`
    SELECT
      u.telegram_id,
      r.place
    FROM pokereza_users u

    LEFT JOIN pokereza_results r
      ON r.telegram_id = u.telegram_id
      AND r.tournament_id = $1

    WHERE u.created_at <= $2

    ORDER BY u.created_at, u.telegram_id`,
      [tournamentId, t.start_time]);
  // Старые данные удаляем только после успешной проверки.
  await db.query(`
    DELETE FROM pokereza_tournament_performance_results
    WHERE tournament_id = $1
  `, [tournamentId]);
  const maxForWinner = calculatePerformancePoints(1, participants);

  // Пропуск — отдельная расчётная величина,
  // а не баллы последнего места.
  const absenceBase = participants <= 4 ? 1 : 1.5;

  for (const player of players.rows) {
    const participated = player.place != null;

    const earnedPoints = participated
      ? calculatePerformancePoints(player.place, participants)
      : 0;

    const basePoints = participated
      ? maxForWinner
      : absenceBase;

    await db.query(`
      INSERT INTO pokereza_tournament_performance_results (
        season_id,
        tournament_id,
        telegram_id,
        field_size,
        place,
        participated,
        earned_points,
        base_points,
        calculated_at
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
      ON CONFLICT (season_id, tournament_id, telegram_id)
      DO UPDATE SET
        field_size = EXCLUDED.field_size,
        place = EXCLUDED.place,
        participated = EXCLUDED.participated,
        earned_points = EXCLUDED.earned_points,
        base_points = EXCLUDED.base_points,
        calculated_at = NOW()
    `, [
      t.season_id,
      tournamentId,
      player.telegram_id,
      participants,
      participated ? Number(player.place) : null,
      participated,
      earnedPoints,
      basePoints
    ]);
  }

  return {
    calculated: true,
    season_id: Number(t.season_id),
    participants,
    players: players.rowCount
  };
}


async function getPlayerPerformanceStats(telegramId) {
  const result = await pgPool.query(`
    SELECT
      COALESCE(
        ROUND(
          SUM(p.earned_points)
          / NULLIF(SUM(p.base_points), 0)
          * 10,
          1
        ),
        0
      )::NUMERIC(4,1) AS score

    FROM pokereza_tournament_performance_results p

    JOIN pokereza_seasons s
      ON s.id = p.season_id

    WHERE p.telegram_id = $1
      AND s.status = 'active'
  `, [String(telegramId)]);

  return {
    score: Number(result.rows[0]?.score || 0)
  };
}
async function backfillTournamentPerformance() {
  const tournaments = await pgPool.query(`
    SELECT t.id
    FROM pokereza_tournaments t

    WHERE t.finished = TRUE

      AND NOT EXISTS (
        SELECT 1
        FROM pokereza_tournament_performance_results p
        WHERE p.tournament_id = t.id
      )

      AND EXISTS (
        SELECT 1
        FROM pokereza_seasons s
        WHERE
          (
            t.season_id IS NULL
            OR t.season_id = s.id
          )
          AND
          (t.start_time AT TIME ZONE 'Asia/Yekaterinburg')::date
            BETWEEN s.start_date AND s.end_date
      )

    ORDER BY t.start_time, t.id
  `);

  for (const tournament of tournaments.rows) {
    const c = await pgPool.connect();

    try {
      await c.query('BEGIN');

      await recalculateTournamentPerformance(
        c,
        tournament.id
      );

      await c.query('COMMIT');

    } catch (e) {
      await c.query('ROLLBACK');

      console.error(
        `Performance backfill failed for tournament ${tournament.id}:`,
        e
      );

    } finally {
      c.release();
    }
  }
}
async function applySeasonPointsDelta(db, seasonId, telegramId, delta) {
  if (seasonId == null || Number(delta) === 0) return;

  const amount = Number(delta);

  if (!Number.isSafeInteger(amount)) {
    throw new Error('Некорректное изменение сезонных PTS.');
  }

  const season = await db.query(`
    SELECT id,status,points_reset_at
    FROM pokereza_seasons
    WHERE id=$1
    FOR UPDATE
  `, [seasonId]);

  if (!season.rowCount) {
    throw new Error('Сезон результата не найден.');
  }

  const current = await db.query(`
    SELECT points_awarded
    FROM pokereza_season_player_totals
    WHERE season_id=$1 AND telegram_id=$2
    FOR UPDATE
  `, [seasonId,String(telegramId)]);

  const previousPoints = Number(
    current.rows[0]?.points_awarded || 0
  );

  const nextPoints = previousPoints + amount;

  if (nextPoints < 0) {
    throw new Error(
      'Недостаточно исторических сезонных PTS для корректировки результата.'
    );
  }

  await db.query(`
    INSERT INTO pokereza_season_player_totals (
      season_id,telegram_id,points_awarded,updated_at
    )
    VALUES($1,$2,$3,NOW())
    ON CONFLICT (season_id,telegram_id)
    DO UPDATE SET
      points_awarded=EXCLUDED.points_awarded,
      updated_at=NOW()
  `, [seasonId,String(telegramId),nextPoints]);

  // season_pts меняется только для действующего,
  // ещё не обнулённого сезона.
  if (
    season.rows[0].status === 'active' &&
    season.rows[0].points_reset_at == null
  ) {
    const updated = await db.query(`
      UPDATE pokereza_users
      SET season_pts=season_pts+$1,
          updated_at=NOW()
      WHERE telegram_id=$2
        AND season_pts+$1 >= 0
      RETURNING telegram_id
    `, [amount,String(telegramId)]);

    if (!updated.rowCount) {
      throw new Error(
        'Не удалось изменить текущий сезонный баланс игрока.'
      );
    }
  }
}

async function resetExpiredSeasons() {
  
  // Защита единого сезонного баланса от нескольких активных сезонов.
  const activeSeasonsCheck = await pgPool.query(`
    SELECT id, name
    FROM pokereza_seasons
    WHERE status = 'active'
    ORDER BY id
  `);

  if (activeSeasonsCheck.rowCount > 1) {
    console.error(
      'Season reset aborted: multiple active seasons detected.',
      activeSeasonsCheck.rows
    );
    return;
  }

  const candidates = await pgPool.query(`
    SELECT id
    FROM pokereza_seasons
    WHERE status = 'active'
      AND points_reset_at IS NULL
      AND (NOW() AT TIME ZONE 'Asia/Yekaterinburg')::date > end_date
    ORDER BY end_date, id
  `);

  for (const candidate of candidates.rows) {
    const c = await pgPool.connect();

    try {
      await c.query('BEGIN');

      // Блокируем сезон. Начисления и другие операции,
      // использующие applySeasonPointsDelta, дождутся завершения сброса.
      const seasonQuery = await c.query(`
        SELECT id, name, end_date, status, points_reset_at
        FROM pokereza_seasons
        WHERE id = $1
        FOR UPDATE
      `, [candidate.id]);

      if (!seasonQuery.rowCount) {
        await c.query('ROLLBACK');
        continue;
      }

      const season = seasonQuery.rows[0];

      // Повторная проверка после получения блокировки.
      const expired = await c.query(`
        SELECT
          (NOW() AT TIME ZONE 'Asia/Yekaterinburg')::date > $1::date
          AS is_expired
      `, [season.end_date]);

      if (
        season.status !== 'active' ||
        season.points_reset_at !== null ||
        !expired.rows[0].is_expired
      ) {
        await c.query('ROLLBACK');
        continue;
      }

      // Сохраняем точный баланс каждого игрока до обнуления.
      await c.query(`
        INSERT INTO pokereza_season_reset_players (
          season_id,
          telegram_id,
          points_reset,
          reset_at
        )
        SELECT
          $1,
          telegram_id,
          season_pts,
          NOW()
        FROM pokereza_users
        ON CONFLICT (season_id, telegram_id) DO NOTHING
      `, [season.id]);

     
      // Контекст для записи обнуления в историю SEASON_PTS.
      await c.query(`
        SELECT
          set_config(
            'pokereza.balance_description',
            $1,
            true
          ),
          set_config(
            'pokereza.balance_details',
            $2,
            true
          )
      `, [
        `Обнуление сезона «${season.name}»`,
        JSON.stringify({
          season_id: Number(season.id),
          season_name: season.name,
          operation: 'season_reset'
        })
      ]);

      // Обнуляем исключительно текущие сезонные PTS.
      // DB-триггер автоматически запишет списание в историю.
      await c.query(`
        UPDATE pokereza_users
        SET season_pts = 0,
            updated_at = NOW()
        WHERE season_pts <> 0
      `);

      // Создаём персональное уведомление каждому игроку,
      // включая игроков с нулевым остатком.
      await c.query(`
        INSERT INTO pokereza_notifications (
          telegram_id,
          type,
          payload
        )
        SELECT
          rp.telegram_id,
          'season.reset',
          jsonb_build_object(
            'season_id', rp.season_id,
            'season_name', $2,
            'points_reset', rp.points_reset,
            'message',
              'Сезон «' || $2 ||
              '» завершён. Обнулено сезонных PTS: ' ||
              rp.points_reset::text || '.'
          )
        FROM pokereza_season_reset_players rp
        WHERE rp.season_id = $1
      `, [season.id, season.name]);


      // Фиксируем завершение сезона.
      await c.query(`
        UPDATE pokereza_seasons
        SET status = 'completed',
            points_reset_at = NOW(),
            updated_at = NOW()
        WHERE id = $1
      `, [season.id]);

      await c.query('COMMIT');

      console.log(
        `Season ${season.id} (${season.name}) reset successfully.`
      );

    } catch (e) {
      await c.query('ROLLBACK');
      console.error(
        `Season reset failed for ${candidate.id}:`,
        e
      );
      throw e;
    } finally {
      c.release();
    }
  }
}

// ======================================================
// API УПРАВЛЕНИЯ СЕЗОНАМИ
// ======================================================

// Список сезонов для организатора.
app.get('/api/admin/seasons', telegramAuth, requireAppAdmin, async (req, res) => {
  try {
    const q = await pgPool.query(`
      SELECT
        s.*,
        COUNT(DISTINCT r.id)::INTEGER AS results_count,
        COUNT(DISTINCT t.id)::INTEGER AS tournaments_count
      FROM pokereza_seasons s
      LEFT JOIN pokereza_results r ON r.season_id = s.id
      LEFT JOIN pokereza_tournaments t ON t.season_id = s.id
      GROUP BY s.id
      ORDER BY s.start_date DESC, s.id DESC
    `);

    return res.json({
      ok: true,
      seasons: q.rows
    });
  } catch (e) {
    console.error('Get seasons:', e);
    return res.status(500).json({
      ok: false,
      error: 'Не удалось загрузить сезоны.'
    });
  }
});

// Создание нового сезона.
app.post('/api/admin/seasons', telegramAuth, requireAppAdmin, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const startDate = String(req.body?.startDate || '').trim();
  const endDate = String(req.body?.endDate || '').trim();

  const validDate = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

    const date = new Date(`${value}T00:00:00Z`);

    return Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value;
  };

  if (!name || name.length > 100) {
    return res.status(400).json({
      ok: false,
      error: 'Название сезона обязательно и не должно превышать 100 символов.'
    });
  }

  if (!validDate(startDate) || !validDate(endDate) || endDate < startDate) {
    return res.status(400).json({
      ok: false,
      error: 'Укажи корректные даты сезона. Дата окончания не может быть раньше даты начала.'
    });
  }

  try {
    const q = await pgPool.query(`
      INSERT INTO pokereza_seasons (
        name,
        start_date,
        end_date,
        status,
        created_by
      )
      VALUES ($1,$2::date,$3::date,'planned',$4)
      RETURNING *
    `, [
      name,
      startDate,
      endDate,
      String(req.tgUser.id)
    ]);

    return res.status(201).json({
      ok: true,
      season: q.rows[0]
    });
  } catch (e) {
    console.error('Create season:', e);
    return res.status(500).json({
      ok: false,
      error: 'Не удалось создать сезон.'
    });
  }
});


app.put('/api/admin/seasons/:id', telegramAuth, requireAppAdmin, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const startDate = String(req.body?.startDate || '').trim();
  const endDate = String(req.body?.endDate || '').trim();

  const validDate = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

    const date = new Date(`${value}T00:00:00Z`);

    return Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value;
  };

  if (!name || name.length > 100) {
    return res.status(400).json({
      ok: false,
      error: 'Название сезона обязательно и не должно превышать 100 символов.'
    });
  }

  if (!validDate(startDate) || !validDate(endDate) || endDate < startDate) {
    return res.status(400).json({
      ok: false,
      error: 'Укажи корректные даты сезона. Дата окончания не может быть раньше даты начала.'
    });
  }

  const c = await pgPool.connect();

  try {
    await c.query('BEGIN');

    // Синхронизация с активацией и другими изменениями сезонов.
    await c.query('SELECT pg_advisory_xact_lock(2026121501)');

    const current = await c.query(`
      SELECT *
      FROM pokereza_seasons
      WHERE id = $1
      FOR UPDATE
    `, [req.params.id]);

    if (!current.rowCount) {
      throw new Error('Сезон не найден.');
    }

    const season = current.rows[0];

    if (!['planned', 'active'].includes(season.status)) {
      throw new Error('Завершённый сезон редактировать нельзя.');
    }

    // Активный сезон обязан включать текущую дату.
    if (season.status === 'active') {
      const dateCheck = await c.query(`
        SELECT
          (NOW() AT TIME ZONE 'Asia/Yekaterinburg')::date
          BETWEEN $1::date AND $2::date AS is_in_range
      `, [startDate, endDate]);

      if (!dateCheck.rows[0].is_in_range) {
        throw new Error(
          'Даты активного сезона должны включать сегодняшний день по Екатеринбургу.'
        );
      }
    }

    // Не допускаем пересечения с другими запланированными и активными сезонами.
    const overlap = await c.query(`
      SELECT id, name
      FROM pokereza_seasons
      WHERE id <> $1
        AND status IN ('planned', 'active')
        AND daterange(start_date, end_date, '[]')
            && daterange($2::date, $3::date, '[]')
      LIMIT 1
    `, [season.id, startDate, endDate]);

    if (overlap.rowCount) {
      throw new Error(
        `Указанные даты пересекаются с сезоном «${overlap.rows[0].name}».`
      );
    }

    const updated = await c.query(`
      UPDATE pokereza_seasons
      SET
        name = $1,
        start_date = $2::date,
        end_date = $3::date,
        updated_at = NOW()
      WHERE id = $4
      RETURNING *
    `, [name, startDate, endDate, season.id]);

    await c.query('COMMIT');

    return res.json({
      ok: true,
      season: updated.rows[0]
    });

  } catch (e) {
    await c.query('ROLLBACK');

    return res.status(400).json({
      ok: false,
      error: e.message
    });
  } finally {
    c.release();
  }
});


// Активация сезона.
app.post('/api/admin/seasons/:id/activate', telegramAuth, requireAppAdmin, async (req, res) => {
  const c = await pgPool.connect();

  try {
    await c.query('BEGIN');

    // Не допускаем одновременную активацию разных сезонов.
    await c.query('SELECT pg_advisory_xact_lock(2026121501)');

    const seasonQuery = await c.query(`
      SELECT *
      FROM pokereza_seasons
      WHERE id = $1
      FOR UPDATE
    `, [req.params.id]);

    if (!seasonQuery.rowCount) {
      throw new Error('Сезон не найден.');
    }

    const season = seasonQuery.rows[0];

    if (season.status !== 'planned') {
      throw new Error('Активировать можно только запланированный сезон.');
    }

    const dateCheck = await c.query(`
      SELECT
        (NOW() AT TIME ZONE 'Asia/Yekaterinburg')::date
          BETWEEN $1::date AND $2::date AS is_in_range
    `, [season.start_date, season.end_date]);

    if (!dateCheck.rows[0].is_in_range) {
      throw new Error(
        'Сезон можно активировать только в период между датами его начала и окончания.'
      );
    }

    const active = await c.query(`
      SELECT id, name
      FROM pokereza_seasons
      WHERE status = 'active'
        AND id <> $1
      LIMIT 1
      FOR UPDATE
    `, [season.id]);

    if (active.rowCount) {
      throw new Error(
        `Сначала должен завершиться активный сезон «${active.rows[0].name}».`
      );
    }

    const overlap = await c.query(`
      SELECT id, name
      FROM pokereza_seasons
      WHERE id <> $1
        AND status IN ('planned','active')
        AND daterange(start_date, end_date, '[]')
            && daterange($2::date, $3::date, '[]')
      LIMIT 1
    `, [
      season.id,
      season.start_date,
      season.end_date
    ]);

    if (overlap.rowCount) {
      throw new Error(
        `Даты пересекаются с сезоном «${overlap.rows[0].name}».`
      );
    }

    const updated = await c.query(`
      UPDATE pokereza_seasons
      SET
        status = 'active',
        updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `, [season.id]);

    await c.query('COMMIT');

    return res.json({
      ok: true,
      season: updated.rows[0]
    });

  } catch (e) {
    await c.query('ROLLBACK');

    return res.status(400).json({
      ok: false,
      error: e.message
    });
  } finally {
    c.release();
  }
});
// ======================================================
// ПУБЛИЧНЫЙ API АКТИВНЫХ СЕРИЙ
// ======================================================

app.get('/api/series', telegramAuth, async (req, res) => {
  try {
    const q = await pgPool.query(`
      SELECT
        s.id,
        s.name,
        s.status,
        s.planned_tournaments,
        COUNT(DISTINCT t.id)
          FILTER (WHERE t.finished = TRUE)::INTEGER AS completed_tournaments
      FROM pokereza_series s
      JOIN pokereza_seasons se ON se.id = s.season_id
      LEFT JOIN pokereza_tournaments t ON t.series_id = s.id
      WHERE s.status = 'active'
        AND se.status IN ('planned', 'active')
      GROUP BY s.id
      ORDER BY s.created_at DESC, s.id DESC
    `);

    return res.json({
      ok: true,
      series: q.rows.map(row => ({
        id: Number(row.id),
        name: row.name,
        status: row.status,
        planned_tournaments: Number(row.planned_tournaments),
        completed_tournaments: Number(row.completed_tournaments)
      }))
    });

  } catch (e) {
    console.error('GET /api/series error:', e);

    return res.status(500).json({
      ok: false,
      error: 'Не удалось загрузить серии турниров.'
    });
  }
});
// ======================================================
// API УПРАВЛЕНИЯ СЕРИЯМИ
// ======================================================

// Список серий с прогрессом турниров и рейтингом игроков.
app.get('/api/admin/series', telegramAuth, requireAppAdmin, async (req, res) => {
  try {
    const seasonId = req.query.seasonId
      ? String(req.query.seasonId)
      : null;

    if (seasonId && !/^\d+$/.test(seasonId)) {
      return res.status(400).json({
        ok: false,
        error: 'Некорректный ID сезона.'
      });
    }

    const q = await pgPool.query(`
      SELECT
        s.id,
        s.season_id,
        s.name,
        s.planned_tournaments,
s.required_participations,
s.award_rules,
        s.status,
        s.completed_at,
        s.completed_by,
        s.created_at,
        s.updated_at,

        se.name AS season_name,

        COUNT(DISTINCT t.id)::INTEGER AS tournaments_count, COUNT(DISTINCT t.id) FILTER (   WHERE t.finished = TRUE )::INTEGER AS completed_tournaments,

        COALESCE(
          json_agg(
            json_build_object(
              'id', t.id,
              'name', t.name,
              'series_order', t.series_order,
              'start_time', t.start_time
            )
            ORDER BY t.series_order
          ) FILTER (WHERE t.id IS NOT NULL),
          '[]'::json
        ) AS tournaments

      FROM pokereza_series s
      JOIN pokereza_seasons se ON se.id = s.season_id
      LEFT JOIN pokereza_tournaments t ON t.series_id = s.id

      WHERE ($1::bigint IS NULL OR s.season_id = $1)

      GROUP BY s.id, se.name
      ORDER BY s.created_at DESC, s.id DESC
    `, [seasonId]);

    return res.json({
      ok: true,
      series: q.rows.map(row => ({
        ...row,
        id: Number(row.id),
        season_id: Number(row.season_id),
        planned_tournaments: Number(row.planned_tournaments),
        tournaments_count: Number(row.tournaments_count),
       progress: {
  completed: Number(row.completed_tournaments),
  planned: Number(row.planned_tournaments),
  assigned: Number(row.tournaments_count)
}
      }))
    });

  } catch (e) {
    console.error('Get series:', e);

    return res.status(500).json({
      ok: false,
      error: 'Не удалось загрузить серии.'
    });
  }
});

// Рейтинг игроков внутри серии: PTS за результаты и TJ за задания.

app.get('/api/admin/series/:id/leaderboard', telegramAuth, requireAppAdmin, async (req, res) => {
  const seriesId = String(req.params.id);

  if (!/^\d+$/.test(seriesId)) {
    return res.status(400).json({
      ok: false,
      error: 'Некорректный ID серии.'
    });
  }

  try {
    const series = await pgPool.query(`
      SELECT
        id,
        season_id,
        name,
        status,
        planned_tournaments,
        required_participations
      FROM pokereza_series
      WHERE id = $1
    `, [seriesId]);

    if (!series.rowCount) {
      return res.status(404).json({
        ok: false,
        error: 'Серия не найдена.'
      });
    }

    const q = await pgPool.query(`
      WITH points_by_player AS (
        SELECT
          r.telegram_id,
          SUM(r.points_awarded)::BIGINT AS series_pts,
          COUNT(DISTINCT r.tournament_id)::INTEGER AS tournaments_count
        FROM pokereza_results r
        JOIN pokereza_tournaments t
          ON t.id = r.tournament_id
        WHERE t.series_id = $1
        GROUP BY r.telegram_id
      ),

      tasks_by_player AS (
        SELECT
          ua.telegram_id,
          SUM(ua.reward_tj)::BIGINT AS tasks_tj,
          COUNT(ua.id)::INTEGER AS tasks_count
        FROM pokereza_user_achievements ua
        JOIN pokereza_achievements a
          ON a.id = ua.achievement_id
        JOIN pokereza_tournaments t
          ON t.id = ua.tournament_id
        WHERE t.series_id = $1
          AND a.type = 'task'
        GROUP BY ua.telegram_id
      ),

      ranked_players AS (
        SELECT
          u.telegram_id,
          COALESCE(
            NULLIF(BTRIM(u.nickname), ''),
            NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''),
            u.username,
            'Игрок'
          ) AS player_name,

          COALESCE(p.series_pts, 0)::BIGINT AS series_pts,
          COALESCE(p.tournaments_count, 0)::INTEGER AS tournaments_count,

          COALESCE(t.tasks_tj, 0)::BIGINT AS tasks_tj,
          COALESCE(t.tasks_count, 0)::INTEGER AS tasks_count

        FROM points_by_player p
        JOIN pokereza_users u
          ON u.telegram_id = p.telegram_id
        LEFT JOIN tasks_by_player t
          ON t.telegram_id = p.telegram_id
      )

      SELECT
        RANK() OVER (
          ORDER BY
            tournaments_count DESC,
            series_pts DESC
        )::INTEGER AS place,

        telegram_id,
        player_name,
        series_pts,
        tournaments_count,
        tasks_tj,
        tasks_count

      FROM ranked_players

      ORDER BY
        tournaments_count DESC,
        series_pts DESC,
        player_name ASC
    `, [seriesId]);

    const requiredParticipations = Number(
      series.rows[0].required_participations
    );

    const plannedTournaments = Number(
      series.rows[0].planned_tournaments
    );

    return res.json({
      ok: true,

      series: {
        id: Number(series.rows[0].id),
        season_id: Number(series.rows[0].season_id),
        name: series.rows[0].name,
        status: series.rows[0].status,
        planned_tournaments: plannedTournaments,
        required_participations: requiredParticipations
      },

      leaderboard: q.rows.map(row => ({
        place: Number(row.place),
        telegram_id: row.telegram_id,
        player_name: row.player_name,
        series_pts: Number(row.series_pts),
        tournaments_count: Number(row.tournaments_count),
        tasks_tj: Number(row.tasks_tj),
        tasks_count: Number(row.tasks_count),

        required_participations: requiredParticipations,
        participations_progress:
          `${Number(row.tournaments_count)}/${requiredParticipations}`,
        eligible:
          Number(row.tournaments_count) >= requiredParticipations
      }))
    });

  } catch (e) {
    console.error('Get series leaderboard:', e);

    return res.status(500).json({
      ok: false,
      error: 'Не удалось рассчитать рейтинг серии.'
    });
  }
});

 // Предварительный расчёт итоговых наград серии.
app.get('/api/admin/series/:id/reward-preview', telegramAuth, requireAppAdmin, async (req, res) => {
  const seriesId = String(req.params.id);

  if (!/^\d+$/.test(seriesId)) {
    return res.status(400).json({
      ok: false,
      error: 'Некорректный ID серии.'
    });
  }

  try {
    const series = await pgPool.query(`
      SELECT
        id,
        award_rules,
        season_id,
        name,
        status,
        planned_tournaments,
        required_participations
      FROM pokereza_series
      WHERE id = $1
    `, [seriesId]);

    if (!series.rowCount) {
      return res.status(404).json({
        ok: false,
        error: 'Серия не найдена.'
      });
    }

    if (series.rows[0].status !== 'active') {
      return res.status(400).json({
        ok: false,
        error: 'Серия уже завершена.'
      });
    }

    const requiredParticipations = Number(
      series.rows[0].required_participations
    );
const awardRules = normalizeSeriesAwardRules(
  series.rows[0].award_rules
);
    const q = await pgPool.query(`
      WITH points_by_player AS (
        SELECT
          r.telegram_id,
          SUM(r.points_awarded)::BIGINT AS base_pts,
          COUNT(DISTINCT r.tournament_id)::INTEGER AS participations
        FROM pokereza_results r
        JOIN pokereza_tournaments t
          ON t.id = r.tournament_id
        WHERE t.series_id = $1
        GROUP BY r.telegram_id
      ),

      tasks_by_player AS (
        SELECT
          ua.telegram_id,
          SUM(ua.reward_tj)::BIGINT AS base_tj,
          COUNT(ua.id)::INTEGER AS tasks_count
        FROM pokereza_user_achievements ua
        JOIN pokereza_achievements a
          ON a.id = ua.achievement_id
        JOIN pokereza_tournaments t
          ON t.id = ua.tournament_id
        WHERE t.series_id = $1
          AND a.type = 'task'
        GROUP BY ua.telegram_id
      ),

      players AS (
        SELECT
          u.telegram_id,
          COALESCE(
            NULLIF(BTRIM(u.nickname), ''),
            NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''),
            u.username,
            'Игрок'
          ) AS player_name,

          p.base_pts,
          p.participations,
          COALESCE(t.base_tj, 0)::BIGINT AS base_tj,
          COALESCE(t.tasks_count, 0)::INTEGER AS tasks_count,

          (p.participations >= $2)::BOOLEAN AS eligible

        FROM points_by_player p
        JOIN pokereza_users u
          ON u.telegram_id = p.telegram_id
        LEFT JOIN tasks_by_player t
          ON t.telegram_id = p.telegram_id
      ),

      ranked AS (
        SELECT
          *,
          CASE
            WHEN eligible THEN
              RANK() OVER (
                PARTITION BY eligible
                ORDER BY participations DESC, base_pts DESC
              )::INTEGER
            ELSE NULL
          END AS final_place
        FROM players
      ),

      calculated AS (
        SELECT
          *,
          CASE
  WHEN NOT eligible THEN 1.00
  WHEN final_place = 1 THEN $3::NUMERIC
  WHEN final_place = 2 THEN $4::NUMERIC
  WHEN final_place = 3 THEN $5::NUMERIC
  ELSE 1.00
END::NUMERIC(4,2) AS coefficient
        FROM ranked
      )

      SELECT
        *,
        GREATEST(
          0,
          ROUND(base_pts * coefficient) - base_pts
        )::BIGINT AS bonus_pts,

        GREATEST(
          0,
          ROUND(base_tj * coefficient) - base_tj
        )::BIGINT AS bonus_tj

      FROM calculated

      ORDER BY
        eligible DESC,
        final_place ASC NULLS LAST,
        participations DESC,
        base_pts DESC,
        player_name ASC
    `, [
  seriesId,
  requiredParticipations,
  awardRules.first_place,
  awardRules.second_place,
  awardRules.third_place
]);

    return res.json({
      ok: true,

      series: {
        id: Number(series.rows[0].id),
        season_id: Number(series.rows[0].season_id),
        name: series.rows[0].name,
        status: series.rows[0].status,
        planned_tournaments: Number(
          series.rows[0].planned_tournaments
        ),
        required_participations: requiredParticipations
      },

      rewards: q.rows.map(row => ({
        telegram_id: row.telegram_id,
        player_name: row.player_name,

        eligible: row.eligible,
        final_place: row.final_place == null
          ? null
          : Number(row.final_place),

        participations: Number(row.participations),

        base_pts: Number(row.base_pts),
        base_tj: Number(row.base_tj),

        coefficient: Number(row.coefficient),

        bonus_pts: Number(row.bonus_pts),
        bonus_tj: Number(row.bonus_tj),

        final_pts: Number(row.base_pts) + Number(row.bonus_pts),
        final_tj: Number(row.base_tj) + Number(row.bonus_tj),

        tasks_count: Number(row.tasks_count)
      }))
    });

  } catch (e) {
    console.error('Series reward preview:', e);

    return res.status(500).json({
      ok: false,
      error: 'Не удалось рассчитать предварительные награды серии.'
    });
  }
});

// Фактическое завершение серии и начисление бонусов.
app.post('/api/admin/series/:id/complete', telegramAuth, requireAppAdmin, async (req, res) => {
  const seriesId = Number(req.params.id);

  if (!Number.isSafeInteger(seriesId) || seriesId <= 0) {
    return res.status(400).json({
      ok: false,
      error: 'Некорректный ID серии.'
    });
  }

  const c = await pgPool.connect();

  try {
    await c.query('BEGIN');

    // 1. Блокируем серию.
    const seriesQuery = await c.query(`
      SELECT
        id,
        award_rules,
        season_id,
        name,
        status,
        planned_tournaments,
        required_participations
      FROM pokereza_series
      WHERE id=$1
      FOR UPDATE
    `, [seriesId]);

    if (!seriesQuery.rowCount) {
      throw new Error('Серия не найдена.');
    }

    const series = seriesQuery.rows[0];

    if (series.status !== 'active') {
      throw new Error('Серия уже завершена.');
    }

    const seasonId = Number(series.season_id);
    const requiredParticipations = Number(
      series.required_participations
    );
const awardRules = normalizeSeriesAwardRules(
  series.award_rules
);
    // 2. Блокируем турниры в постоянном порядке.
    // Порядок соответствует обработчику отката:
    // серия → турниры → сезон.
    const tournaments = await c.query(`
      SELECT id
      FROM pokereza_tournaments
      WHERE series_id=$1
      ORDER BY id
      FOR UPDATE
    `, [seriesId]);

    const tournamentIds = tournaments.rows.map(
      row => Number(row.id)
    );

    // 3. Блокируем сезон.
    const seasonQuery = await c.query(`
      SELECT id,name,status,points_reset_at
      FROM pokereza_seasons
      WHERE id=$1
      FOR UPDATE
    `, [seasonId]);

    if (!seasonQuery.rowCount) {
      throw new Error('Сезон серии не найден.');
    }

    const season = seasonQuery.rows[0];

    if (
      season.status !== 'active' ||
      season.points_reset_at != null
    ) {
      throw new Error(
        'Завершить серию можно только в активном, ещё не обнулённом сезоне.'
      );
    }

    // Защита от повторного или частично существующего начисления.
    const existingRewards = await c.query(`
      SELECT id
      FROM pokereza_series_rewards
      WHERE series_id=$1
      LIMIT 1
      FOR UPDATE
    `, [seriesId]);

    if (existingRewards.rowCount) {
      throw new Error(
        'Для этой серии уже существуют записи наград. Начисление остановлено.'
      );
    }

    // 4. Пересчитываем рейтинг и награды.
    // Формула полностью совпадает с reward-preview.
    const calculated = await c.query(`
      WITH points_by_player AS (
        SELECT
          r.telegram_id,
          SUM(r.points_awarded)::BIGINT AS base_pts,
          COUNT(DISTINCT r.tournament_id)::INTEGER AS participations
        FROM pokereza_results r
        JOIN pokereza_tournaments t
          ON t.id = r.tournament_id
        WHERE t.series_id = $1
        GROUP BY r.telegram_id
      ),

      tasks_by_player AS (
        SELECT
          ua.telegram_id,
          SUM(ua.reward_tj)::BIGINT AS base_tj,
          COUNT(ua.id)::INTEGER AS tasks_count
        FROM pokereza_user_achievements ua
        JOIN pokereza_achievements a
          ON a.id = ua.achievement_id
        JOIN pokereza_tournaments t
          ON t.id = ua.tournament_id
        WHERE t.series_id = $1
          AND a.type = 'task'
        GROUP BY ua.telegram_id
      ),

      players AS (
        SELECT
          u.telegram_id,

          COALESCE(
            NULLIF(BTRIM(u.nickname), ''),
            NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''),
            u.username,
            'Игрок'
          ) AS player_name,

          p.base_pts,
          p.participations,

          COALESCE(t.base_tj, 0)::BIGINT AS base_tj,
          COALESCE(t.tasks_count, 0)::INTEGER AS tasks_count,

          (p.participations >= $2)::BOOLEAN AS eligible

        FROM points_by_player p
        JOIN pokereza_users u
          ON u.telegram_id = p.telegram_id
        LEFT JOIN tasks_by_player t
          ON t.telegram_id = p.telegram_id
      ),

      ranked AS (
        SELECT
          *,
          CASE
            WHEN eligible THEN
              RANK() OVER (
                PARTITION BY eligible
                ORDER BY participations DESC, base_pts DESC
              )::INTEGER
            ELSE NULL
          END AS final_place
        FROM players
      ),

      calculated AS (
        SELECT
          *,
          CASE
  WHEN NOT eligible THEN 1.00
  WHEN final_place = 1 THEN $3::NUMERIC
  WHEN final_place = 2 THEN $4::NUMERIC
  WHEN final_place = 3 THEN $5::NUMERIC
  ELSE 1.00
END::NUMERIC(4,2) AS coefficient
        FROM ranked
      )

      SELECT
        *,
        GREATEST(
          0,
          ROUND(base_pts * coefficient) - base_pts
        )::BIGINT AS bonus_pts,

        GREATEST(
          0,
          ROUND(base_tj * coefficient) - base_tj
        )::BIGINT AS bonus_tj

      FROM calculated

      ORDER BY
        eligible DESC,
        final_place ASC NULLS LAST,
        participations DESC,
        base_pts DESC,
        player_name ASC
    `, [
  seriesId,
  requiredParticipations,
  awardRules.first_place,
  awardRules.second_place,
  awardRules.third_place
]);

    // В награждении участвуют только допущенные игроки.
    // Пустой список разрешён: серия всё равно завершится.
    const eligiblePlayers = calculated.rows.filter(
      row => row.eligible === true
    );

    // 5. Блокируем балансы игроков в постоянном порядке.
    const playerIds = eligiblePlayers.map(
      row => String(row.telegram_id)
    );

    const lockedUsers = await c.query(`
      SELECT
        telegram_id,
        rating_pts,
        balance_tj,
        season_pts
      FROM pokereza_users
      WHERE telegram_id = ANY($1::text[])
      ORDER BY telegram_id
      FOR UPDATE
    `, [playerIds]);

    if (lockedUsers.rowCount !== playerIds.length) {
      throw new Error(
        'Не удалось заблокировать балансы всех участников серии.'
      );
    }

    const usersById = new Map(
      lockedUsers.rows.map(row => [
        String(row.telegram_id),
        row
      ])
    );

    const rewardSnapshots = [];

    // 6. Начисляем награды каждому допущенному игроку.
    for (const row of eligiblePlayers) {
      const telegramId = String(row.telegram_id);

      const finalPlace = Number(row.final_place);
      const participations = Number(row.participations);

      const basePts = Number(row.base_pts);
      const baseTj = Number(row.base_tj);

      const coefficient = Number(row.coefficient);

      const bonusPts = Number(row.bonus_pts);
      const bonusTj = Number(row.bonus_tj);

      if (
        !Number.isSafeInteger(finalPlace) ||
        finalPlace < 1 ||
        !Number.isSafeInteger(participations) ||
        participations < requiredParticipations ||
        !Number.isSafeInteger(basePts) ||
        basePts < 0 ||
        !Number.isSafeInteger(baseTj) ||
        baseTj < 0 ||
        !Number.isFinite(coefficient) ||
        coefficient < 1 ||
        !Number.isSafeInteger(bonusPts) ||
        bonusPts < 0 ||
        !Number.isSafeInteger(bonusTj) ||
        bonusTj < 0
      ) {
        throw new Error(
          `Некорректные расчётные данные игрока ${telegramId}.`
        );
      }

      const before = usersById.get(telegramId);

      if (!before) {
        throw new Error(
          `Не найден заблокированный баланс игрока ${telegramId}.`
        );
      }

      // Контекст автоматической истории баланса.
      await setBalanceHistoryContext(c, {
        description: `Награда за серию «${series.name}»`,
        details: {
          operation: 'series_reward',
          series_id: seriesId,
          series_name: series.name,
          season_id: seasonId,
          final_place: finalPlace,
          participations,
          coefficient,
          bonus_pts: bonusPts,
          bonus_tj: bonusTj
        }
      });

      // Сначала начисляем сезонные PTS.
      if (bonusPts > 0) {
        await applySeasonPointsDelta(
          c,
          seasonId,
          telegramId,
          bonusPts
        );
      }

      // Общий PTS и TJ.
      // SEASON_PTS записывается отдельным вызовом выше.
      const updatedUser = await c.query(`
        UPDATE pokereza_users
        SET
          rating_pts = rating_pts + $1,
          balance_tj = balance_tj + $2,
          updated_at = NOW()
        WHERE telegram_id = $3
        RETURNING
          rating_pts,
          balance_tj,
          season_pts
      `, [bonusPts, bonusTj, telegramId]);

      if (!updatedUser.rowCount) {
        throw new Error(
          `Не удалось начислить награды игроку ${telegramId}.`
        );
      }

      // Сохраняем итоговую награду.
      const savedReward = await c.query(`
        INSERT INTO pokereza_series_rewards (
          series_id,
          telegram_id,
          final_place,
          participations,
          base_pts,
          base_tj,
          coefficient,
          bonus_pts,
          bonus_tj,
          awarded_by
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        RETURNING id
      `, [
        seriesId,
        telegramId,
        finalPlace,
        participations,
        basePts,
        baseTj,
        coefficient,
        bonusPts,
        bonusTj,
        String(req.tgUser.id)
      ]);

      const rewardId = Number(savedReward.rows[0].id);

      // Персональное уведомление игроку.
      const notificationPayload = {
        series_id: seriesId,
        series_name: series.name,
        season_id: seasonId,
        season_name: season.name,
        reward_id: rewardId,
        final_place: finalPlace,
        participations,
        required_participations: requiredParticipations,
        coefficient,
        bonus_pts: bonusPts,
        bonus_tj: bonusTj,

        message:
          `Серия «${series.name}» завершена. ` +
          `Твоё место: ${finalPlace}. ` +
          `Бонус: +${bonusPts} PTS и +${bonusTj} TJ.`
      };

      const notification = await c.query(`
        INSERT INTO pokereza_notifications (
          telegram_id,
          type,
          payload
        )
        VALUES ($1,'series.reward',$2::jsonb)
        RETURNING id
      `, [
        telegramId,
        JSON.stringify(notificationPayload)
      ]);

      const after = updatedUser.rows[0];

      // Полный снимок для безопасного последующего отката.
      rewardSnapshots.push({
        reward_id: rewardId,
        notification_id: Number(notification.rows[0].id),

        telegram_id: telegramId,

        final_place: finalPlace,
        participations,

        base_pts: basePts,
        base_tj: baseTj,

        coefficient,

        bonus_pts: bonusPts,
        bonus_tj: bonusTj,

        before: {
          rating_pts: Number(before.rating_pts),
          balance_tj: Number(before.balance_tj),
          season_pts: Number(before.season_pts)
        },

        after: {
          rating_pts: Number(after.rating_pts),
          balance_tj: Number(after.balance_tj),
          season_pts: Number(after.season_pts)
        }
      });
    }

    // 7. Завершаем серию.
    // Количество проведённых турниров не обязано
    // совпадать с плановым количеством.
    const completed = await c.query(`
      UPDATE pokereza_series
      SET
        status = 'completed',
        completed_at = NOW(),
        completed_by = $1,
        updated_at = NOW()
      WHERE id = $2
        AND status = 'active'
      RETURNING *
    `, [
      String(req.tgUser.id),
      seriesId
    ]);

    if (!completed.rowCount) {
      throw new Error(
        'Не удалось завершить серию. Её состояние изменилось.'
      );
    }

    // 8. Полная запись операции в аудит.
    // Структура снимка соответствует обработчику отката
    // series.completed.
    await writeAudit(
      c,
      req.tgUser.id,
      'series.completed',
      'series',
      seriesId,
      null,
      {
        series_id: seriesId,
        series_name: series.name,

        season_id: seasonId,
        season_name: season.name,

        planned_tournaments: Number(
          series.planned_tournaments
        ),

        required_participations: requiredParticipations,

        tournament_ids: tournamentIds,

        rewards: rewardSnapshots
      }
    );

    await c.query('COMMIT');

    return res.json({
      ok: true,
      series: completed.rows[0],
      rewards: rewardSnapshots,
      message: eligiblePlayers.length
        ? 'Серия завершена. Награды начислены.'
        : 'Серия завершена без наград: нет игроков, выполнивших условие участия.'
    });

  } catch (e) {
    await c.query('ROLLBACK');

    console.error('Complete series:', e);

    return res.status(400).json({
      ok: false,
      error: e.message
    });

  } finally {
    c.release();
  }
});


// Создание серии.
app.post('/api/admin/series', telegramAuth, requireAppAdmin, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const seasonId = Number(req.body?.seasonId);
  const plannedTournaments = Number(req.body?.plannedTournaments);
  const requiredParticipations = Number(
    req.body?.requiredParticipations ?? 1
  );
  const awardRules = req.body?.awardRules ?? {};

  if (!name || name.length > 100) {
    return res.status(400).json({
      ok: false,
      error: 'Название серии обязательно и не должно превышать 100 символов.'
    });
  }

  if (!Number.isSafeInteger(seasonId) || seasonId <= 0) {
    return res.status(400).json({
      ok: false,
      error: 'Выбери корректный сезон.'
    });
  }

  if (
    !Number.isSafeInteger(plannedTournaments) ||
    plannedTournaments < 1 ||
    plannedTournaments > 100
  ) {
    return res.status(400).json({
      ok: false,
      error: 'Количество турниров должно быть от 1 до 100.'
    });
  }

  if (
    !Number.isSafeInteger(requiredParticipations) ||
    requiredParticipations < 1 ||
    requiredParticipations > plannedTournaments
  ) {
    return res.status(400).json({
      ok: false,
      error: 'Минимальное количество участий должно быть от 1 до планового количества турниров.'
    });
  }

  if (
    !awardRules ||
    typeof awardRules !== 'object' ||
    Array.isArray(awardRules)
  ) {
    return res.status(400).json({
      ok: false,
      error: 'Правила наград должны быть объектом.'
    });
  }
  const normalizedAwardRules = normalizeSeriesAwardRules(awardRules);
  const c = await pgPool.connect();

  try {
    await c.query('BEGIN');

    const season = await c.query(`
      SELECT id, status
      FROM pokereza_seasons
      WHERE id = $1
      FOR UPDATE
    `, [seasonId]);

    if (!season.rowCount || season.rows[0].status === 'completed') {
      throw new Error('Сезон не найден или уже завершён.');
    }

    const q = await c.query(`
      INSERT INTO pokereza_series (
        season_id,
        name,
        planned_tournaments,
        required_participations,
        award_rules,
        created_by
      )
      VALUES ($1, $2, $3, $4, $5::jsonb, $6)
      RETURNING *
    `, [
      seasonId,
      name,
      plannedTournaments,
      requiredParticipations,
      JSON.stringify(normalizedAwardRules),
      String(req.tgUser.id)
    ]);

    await writeAudit(
      c,
      req.tgUser.id,
      'series.created',
      'series',
      q.rows[0].id,
      null,
      {
        season_id: seasonId,
        name,
        planned_tournaments: plannedTournaments,
        required_participations: requiredParticipations
      }
    );

    await c.query('COMMIT');

    return res.status(201).json({
      ok: true,
      series: q.rows[0]
    });

  } catch (e) {
    await c.query('ROLLBACK');

    console.error('Create series:', e);

    return res.status(400).json({
      ok: false,
      error: e.message
    });
  } finally {
    c.release();
  }
});


// Редактирование активной серии.
app.put('/api/admin/series/:id', telegramAuth, requireAppAdmin, async (req, res) => {
  const seriesId = String(req.params.id || '');
  const name = String(req.body?.name || '').trim();
  const plannedTournaments = Number(req.body?.plannedTournaments);
  const requiredParticipations = Number(
    req.body?.requiredParticipations ?? 1
  );
  const awardRules = req.body?.awardRules ?? {};

  if (!/^\d+$/.test(seriesId)) {
    return res.status(400).json({
      ok: false,
      error: 'Некорректный ID серии.'
    });
  }

  if (!name || name.length > 100) {
    return res.status(400).json({
      ok: false,
      error: 'Название серии обязательно и не должно превышать 100 символов.'
    });
  }

  if (
    !Number.isSafeInteger(plannedTournaments) ||
    plannedTournaments < 1 ||
    plannedTournaments > 100
  ) {
    return res.status(400).json({
      ok: false,
      error: 'Количество турниров должно быть от 1 до 100.'
    });
  }

  if (
    !Number.isSafeInteger(requiredParticipations) ||
    requiredParticipations < 1 ||
    requiredParticipations > plannedTournaments
  ) {
    return res.status(400).json({
      ok: false,
      error: 'Минимальное количество участий не может превышать план серии.'
    });
  }

  if (
    !awardRules ||
    typeof awardRules !== 'object' ||
    Array.isArray(awardRules)
  ) {
    return res.status(400).json({
      ok: false,
      error: 'Правила наград должны быть объектом.'
    });
  }
  const normalizedAwardRules = normalizeSeriesAwardRules(awardRules);
  const c = await pgPool.connect();

  try {
    await c.query('BEGIN');

    const current = await c.query(`
      SELECT id, required_participations
      FROM pokereza_series
      WHERE id = $1
        AND status = 'active'
      FOR UPDATE
    `, [seriesId]);

    if (!current.rowCount) {
      throw new Error('Серия не найдена или уже завершена.');
    }

       const assigned = await c.query(`
      SELECT
        COUNT(*)::INTEGER AS assigned_count,
        COALESCE(MAX(series_order), 0)::INTEGER AS max_series_order
      FROM pokereza_tournaments
      WHERE series_id = $1
    `, [seriesId]);

    const assignedCount = Number(assigned.rows[0].assigned_count);
    const maxSeriesOrder = Number(assigned.rows[0].max_series_order);

    if (
      plannedTournaments < assignedCount ||
      plannedTournaments < maxSeriesOrder
    ) {
      throw new Error(
        `К серии привязано турниров: ${assignedCount}. Максимальный порядковый номер: ${maxSeriesOrder}. Нельзя установить план меньше этих значений.`
      );
    }

    const q = await c.query(`
      UPDATE pokereza_series
      SET
        name = $1,
        planned_tournaments = $2,
        required_participations = $3,
        award_rules = $4::jsonb,
        updated_at = NOW()
      WHERE id = $5
        AND status = 'active'
      RETURNING *
    `, [
      name,
      plannedTournaments,
      requiredParticipations,
      JSON.stringify(normalizedAwardRules),
      seriesId
    ]);

    if (!q.rowCount) {
      throw new Error('Серия не найдена или уже завершена.');
    }

    await writeAudit(
      c,
      req.tgUser.id,
      'series.updated',
      'series',
      seriesId,
      null,
      {
        name,
        planned_tournaments: plannedTournaments,
        required_participations: requiredParticipations
      }
    );

    await c.query('COMMIT');

    return res.json({
      ok: true,
      series: q.rows[0]
    });

  } catch (e) {
    await c.query('ROLLBACK');

    console.error('Update series:', e);

    return res.status(400).json({
      ok: false,
      error: e.message
    });
  } finally {
    c.release();
  }
});


// Публичная проверка режима технических работ.
// Не требует Telegram-авторизации: вызывается до запуска Mini App.
app.get('/api/maintenance/status', async (req, res) => {
  try {
    const result = await pgPool.query(`
      SELECT value
      FROM pokereza_app_settings
      WHERE key = 'maintenance'
      LIMIT 1
    `);

    const enabled = result.rows[0]?.value?.enabled === true;

    return res.json({
      ok: true,
      maintenance: enabled
    });
  } catch (e) {
    console.error('Maintenance status:', e);
    return res.status(503).json({
      ok: false,
      error: 'Не удалось получить статус приложения.'
    });
  }
});

// Управление режимом — только для организатора.
app.put('/api/admin/maintenance', telegramAuth, requireAppAdmin, async (req, res) => {
  const enabled = req.body?.enabled;

  if (typeof enabled !== 'boolean') {
    return res.status(400).json({
      ok: false,
      error: 'Некорректное значение режима.'
    });
  }

  try {
    await pgPool.query(`
      INSERT INTO pokereza_app_settings (key, value, updated_at, updated_by)
      VALUES ('maintenance', $1::jsonb, NOW(), $2)
      ON CONFLICT (key) DO UPDATE SET
        value = EXCLUDED.value,
        updated_at = NOW(),
        updated_by = EXCLUDED.updated_by
    `, [
      JSON.stringify({ enabled }),
      String(req.tgUser.id)
    ]);

    return res.json({
      ok: true,
      maintenance: enabled
    });
  } catch (e) {
    console.error('Maintenance update:', e);
    return res.status(500).json({
      ok: false,
      error: 'Не удалось изменить режим технических работ.'
    });
  }
});
app.get('/api/health', async (req,res) => {
  try { await pgPool.query('SELECT 1'); res.json({ok:true,service:'pokereza-api',database:'connected'}); }
  catch(e) { res.status(503).json({ok:false,database:'disconnected'}); }
});
// Read-only check: validates Telegram initData but never creates or updates a profile.
app.post('/api/auth/telegram/check', async (req,res) => {
  let tgUser;
  try {
    const raw = req.headers['x-telegram-init-data'] || req.body?.initData;
    tgUser = validateTelegramInitData(raw);
  } catch (e) {
    return res.status(401).json({ok:false,error:e.message || 'Не удалось подтвердить Telegram-аккаунт.'});
  }

  try {
    const result = await pgPool.query(
      'SELECT 1 FROM pokereza_users WHERE telegram_id=$1 LIMIT 1',
      [String(tgUser.id)]
    );
    return res.json({ok:true,exists:result.rowCount > 0});
  } catch (e) {
    console.error('Telegram account check:',e);
    return res.status(500).json({ok:false,error:'Не удалось проверить профиль на сервере. Повтори попытку.'});
  }
});
app.post('/api/auth/telegram', telegramAuth, (req,res) => res.json({ok:true,user:profileJson(req.profile)}));
 app.get('/api/me', telegramAuth, async (req, res) => {   try {     const chipStats = await getPlayerChipStats(req.tgUser.id);     const performanceStats = await getPlayerPerformanceStats(req.tgUser.id);      const duelWins = await pgPool.query(`       SELECT COUNT(*)::INTEGER AS wins       FROM pokereza_triple_duels       WHERE winner_telegram_id=$1     `, [String(req.tgUser.id)]);      const seriesWins = await pgPool.query(`       SELECT COUNT(*)::INTEGER AS wins       FROM pokereza_series_rewards       WHERE telegram_id=$1         AND final_place=1     `, [String(req.tgUser.id)]);      res.json({       ok: true,       user: {         ...profileJson(req.profile),         chip_stats: chipStats,         performance_stats: performanceStats,         triple_duel_wins: Number(duelWins.rows[0]?.wins || 0),         series_wins: Number(seriesWins.rows[0]?.wins || 0)       }     });    } catch (e) {     console.error('Profile statistics:', e);      res.status(500).json({       ok: false,       error: 'Не удалось загрузить статистику профиля.'     });   } });
// Однократное разрешение показа окна ранговой системы.
app.post('/api/profile/rank-system-seen', telegramAuth, async (req, res) => {
  try {
    const result = await pgPool.query(`
      UPDATE pokereza_users
      SET rank_system_seen = TRUE
      WHERE telegram_id = $1
        AND rank_system_seen = FALSE
      RETURNING telegram_id
    `, [String(req.tgUser.id)]);

    return res.json({
      ok: true,
      show: result.rowCount === 1
    });
  } catch (e) {
    console.error('Rank system first view:', e);

    return res.status(500).json({
      ok: false,
      error: 'Не удалось проверить показ ранговой системы.'
    });
  }
});
app.get('/api/profile/balance-history', telegramAuth, async (req,res) => {
  try {
    const limitRaw = Number(req.query?.limit || 3);
    const limit = Math.max(
      1,
      Math.min(500, Number.isInteger(limitRaw) ? limitRaw : 3)
    );

    const result = await pgPool.query(`
      SELECT
        id,currency,amount,description,
        tournament_id,tournament_name,place,
        details,created_at
           FROM pokereza_balance_history
      WHERE telegram_id=$1
        AND currency <> 'SEASON_PTS'
      ORDER BY created_at DESC,id DESC
      LIMIT $2
    `, [String(req.tgUser.id),limit]);

    res.json({
      ok:true,
      history:result.rows.map(row => ({
        ...row,
        id:Number(row.id),
        amount:Number(row.amount),
        tournament_id:row.tournament_id == null
          ? null : Number(row.tournament_id),
        place:row.place == null ? null : Number(row.place)
      }))
    });

  } catch(e) {
    console.error('Balance history:',e);
    res.status(500).json({
      ok:false,
      error:'Не удалось загрузить историю баланса.'
    });
  }
});

app.post('/api/profile/nickname', telegramAuth, async (req, res) => {
  const nickname = String(req.body?.nickname || '').trim();

  if (nickname.length < 3 || nickname.length > 20) {
    return res.status(400).json({
      ok: false,
      error: 'Никнейм должен содержать от 3 до 20 символов.'
    });
  }

  if (!/^[A-Za-zА-Яа-яЁё0-9_]+$/.test(nickname)) {
    return res.status(400).json({
      ok: false,
      error: 'Разрешены русские и латинские буквы, цифры и знак _.'
    });
  }

  const c = await pgPool.connect();

  try {
    await c.query('BEGIN');

    const current = await c.query(
      `SELECT telegram_id, nickname, nickname_changes, balance_tj
       FROM pokereza_users
       WHERE telegram_id = $1
       FOR UPDATE`,
      [String(req.tgUser.id)]
    );

    if (!current.rowCount) {
      throw new Error('Профиль игрока не найден.');
    }

    const player = current.rows[0];
    const changes = Number(player.nickname_changes || 0);
    const oldNickname = player.nickname;

    if (
      oldNickname &&
      oldNickname.toLocaleLowerCase('ru-RU') === nickname.toLocaleLowerCase('ru-RU')
    ) {
      throw new Error('Этот никнейм уже установлен.');
    }

    const duplicate = await c.query(
      `SELECT telegram_id
       FROM pokereza_users
       WHERE LOWER(nickname) = LOWER($1)
         AND telegram_id <> $2
       LIMIT 1`,
      [nickname, String(req.tgUser.id)]
    );

    if (duplicate.rowCount) {
      throw new Error('Этот никнейм уже занят. Выбери другой.');
    }

    const cost = changes === 0 ? 0 : 1000;
    const balance = Number(player.balance_tj || 0);

    if (balance < cost) {
      throw new Error('Для смены никнейма необходимо 1000 TJ. Недостаточно жетонов.');
    }
if (cost > 0) {
  await setBalanceHistoryContext(c, {
    description: 'Смена никнейма',
    details: {
      old_nickname: oldNickname,
      new_nickname: nickname,
      cost_tj: cost
    }
  });
}
    const updated = await c.query(
      `UPDATE pokereza_users
       SET nickname = $1,
           nickname_changes = nickname_changes + 1,
           nickname_set_at = NOW(),
           balance_tj = balance_tj - $2,
           updated_at = NOW()
       WHERE telegram_id = $3
       RETURNING *`,
      [nickname, cost, String(req.tgUser.id)]
    );

    const wins = await c.query(
      `SELECT COALESCE(
         u.wins_override,
         COUNT(r.id) FILTER (WHERE r.place = 1)::int
       )::int AS wins
       FROM pokereza_users u
       LEFT JOIN pokereza_results r ON r.telegram_id = u.telegram_id
       WHERE u.telegram_id = $1
       GROUP BY u.telegram_id`,
      [String(req.tgUser.id)]
    );

    const profile = updated.rows[0];
    profile.wins = Number(wins.rows[0]?.wins || 0);

    await c.query('COMMIT');

    return res.json({
      ok: true,
      cost,
      user: profileJson(profile)
    });

  } catch (e) {
    await c.query('ROLLBACK');

    if (e.code === '23505') {
      return res.status(409).json({
        ok: false,
        error: 'Этот никнейм уже занят. Выбери другой.'
      });
    }

    return res.status(400).json({
      ok: false,
      error: e.message || 'Не удалось сохранить никнейм.'
    });

  } finally {
    c.release();
  }
});

// Сезонный рейтинг игроков.
// Использует исторические сезонные PTS.
// Общий рейтинг rating_pts не затрагивается.
app.get('/api/season/leaderboard', telegramAuth, async (req, res) => {
  try {
    const seasonQuery = await pgPool.query(`
      SELECT
        id,
        name,
        start_date,
        end_date,
        status
      FROM pokereza_seasons
      WHERE status = 'active'
      ORDER BY id DESC
    `);

    if (seasonQuery.rowCount > 1) {
      return res.status(409).json({
        ok: false,
        error: 'Обнаружено несколько активных сезонов.'
      });
    }

    if (!seasonQuery.rowCount) {
      return res.json({
        ok: true,
        season: null,
        players: []
      });
    }

    const season = seasonQuery.rows[0];

        const q = await pgPool.query(`
      WITH performance_rows AS (
        SELECT
          p.telegram_id,
          p.earned_points,
          p.base_points,
          ROW_NUMBER() OVER (
            PARTITION BY p.telegram_id
            ORDER BY t.start_time DESC, t.id DESC
          ) AS rn
        FROM pokereza_tournament_performance_results p
        JOIN pokereza_tournaments t
          ON t.id = p.tournament_id
        WHERE p.season_id = $1
      ),

      performance_totals AS (
        SELECT
          telegram_id,

          ROUND(
            COALESCE(
              SUM(earned_points) /
              NULLIF(SUM(base_points), 0) * 10,
              0
            ),
            1
          ) AS current_score,

          ROUND(
            COALESCE(
              SUM(earned_points) FILTER (WHERE rn > 1) /
              NULLIF(
                SUM(base_points) FILTER (WHERE rn > 1),
                0
              ) * 10,
              0
            ),
            1
          ) AS previous_score

        FROM performance_rows
        GROUP BY telegram_id
      ),

      performance AS (
        SELECT
          telegram_id,
          current_score,

          CASE
            WHEN current_score > previous_score THEN 'up'
            WHEN current_score < previous_score THEN 'down'
            ELSE NULL
          END AS performance_trend

        FROM performance_totals
      )

      SELECT
        u.public_id,
        u.nickname,
        u.photo_url,
        u.created_at,

        COALESCE(
          spt.points_awarded,
          0
        )::BIGINT AS season_pts,

        COALESCE(
          performance.current_score,
          0
        )::NUMERIC(4,1) AS performance_score,

        performance.performance_trend,

        COUNT(DISTINCT r.tournament_id)::INTEGER AS tournaments,

        COUNT(DISTINCT r.id)
          FILTER (WHERE r.place = 1)::INTEGER AS wins,

        COUNT(DISTINCT r.id)
          FILTER (WHERE r.place BETWEEN 1 AND 3)::INTEGER AS top3

      FROM pokereza_users u

      LEFT JOIN pokereza_season_player_totals spt
        ON spt.telegram_id = u.telegram_id
       AND spt.season_id = $1

      LEFT JOIN pokereza_results r
        ON r.telegram_id = u.telegram_id
       AND r.season_id = $1

      LEFT JOIN performance
        ON performance.telegram_id = u.telegram_id

      GROUP BY
        u.telegram_id,
        u.public_id,
        u.nickname,
        u.photo_url,
        u.created_at,
        spt.points_awarded,
        performance.current_score,
        performance.performance_trend

      ORDER BY
        season_pts DESC,
        tournaments DESC,
        u.created_at ASC

      LIMIT 100
    `, [season.id]);

    return res.json({
      ok: true,

      season: {
        id: Number(season.id),
        name: season.name,
        start_date: season.start_date,
        end_date: season.end_date,
        status: season.status
      },

      players: q.rows.map(row => ({
        public_id: row.public_id,
        nickname: row.nickname,
        photo_url: row.photo_url,
        season_pts: Number(row.season_pts),
                performance_score: Number(row.performance_score || 0),
        performance_trend: row.performance_trend || null,
        tournaments: Number(row.tournaments),
        wins: Number(row.wins),
        top3: Number(row.top3),
        created_at: row.created_at
      }))
    });

  } catch (e) {
    console.error('Season leaderboard:', e);

    return res.status(500).json({
      ok: false,
      error: 'Не удалось загрузить сезонный рейтинг.'
    });
  }
});

app.get('/api/leaderboard', telegramAuth, async (req,res) => {
  const q = await pgPool.query(`
    SELECT
      u.public_id,
      u.nickname,
      u.photo_url,
      u.rating_pts,
      u.balance_tj,
      u.created_at,
      COUNT(r.id)::int AS tournaments,
      COALESCE(
        u.wins_override,
        COUNT(r.id) FILTER (WHERE r.place=1)::int
      )::int AS wins,
      COUNT(r.id) FILTER (
        WHERE r.place BETWEEN 1 AND 3
      )::int AS top3
    FROM pokereza_users u
    LEFT JOIN pokereza_results r
      ON r.telegram_id=u.telegram_id
    GROUP BY u.telegram_id
    ORDER BY
      u.rating_pts DESC,
      tournaments DESC,
      u.created_at ASC
    LIMIT 100
  `);

  res.json({
    ok:true,
    players:q.rows.map(r => ({
      public_id:r.public_id,
      nickname:r.nickname,
      photo_url:r.photo_url,
      rating_pts:Number(r.rating_pts),
      balance_tj:Number(r.balance_tj),
      tournaments:Number(r.tournaments),
      wins:Number(r.wins),
      top3:Number(r.top3),
      created_at:r.created_at
    }))
  });
});
app.get('/api/players/:publicId', telegramAuth, async (req,res) => {
  try {
    const publicId=String(req.params.publicId || '');

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(publicId)) {
      return res.status(404).json({
        ok:false,
        error:'Профиль не найден.'
      });
    }

    const q=await pgPool.query(`
      SELECT
      u.telegram_id,
        u.nickname,
        u.photo_url,
        u.rating_pts,
        u.balance_tj,
        u.created_at,
                (
  SELECT COUNT(*)::INTEGER
  FROM pokereza_series_rewards sr
  WHERE sr.telegram_id=u.telegram_id
    AND sr.final_place=1
) AS series_wins,

(
  SELECT COUNT(*)::INTEGER
  FROM pokereza_triple_duels td
  WHERE td.winner_telegram_id=u.telegram_id
) AS triple_duel_wins,
        COUNT(r.id)::int AS tournaments,
        COALESCE(
          u.wins_override,
          COUNT(r.id) FILTER (WHERE r.place=1)::int
        )::int AS wins,
        COUNT(r.id) FILTER (
          WHERE r.place BETWEEN 1 AND 3
        )::int AS top3
      FROM pokereza_users u
      LEFT JOIN pokereza_results r
        ON r.telegram_id=u.telegram_id
      WHERE u.public_id=$1
      GROUP BY u.telegram_id
      LIMIT 1
    `,[publicId]);

    if (!q.rowCount) {
      return res.status(404).json({
        ok:false,
        error:'Профиль игрока не найден.'
      });
    }

    const p=q.rows[0];
const chipStats = await getPlayerChipStats(p.telegram_id);
    const performanceStats = await getPlayerPerformanceStats(p.telegram_id);
    res.json({
      ok:true,
      player:{
        nickname:p.nickname || 'Игрок',
        photo_url:p.photo_url,
        rating_pts:Number(p.rating_pts),
        balance_tj:Number(p.balance_tj),
        tournaments:Number(p.tournaments),
        wins:Number(p.wins),
                top3:Number(p.top3),
        series_wins:Number(p.series_wins || 0),
        triple_duel_wins:Number(p.triple_duel_wins || 0),
        chip_stats: chipStats,
        performance_stats: performanceStats,
        created_at:p.created_at
      }
    });

  } catch(e) {
    console.error('Public player profile:',e);

    res.status(500).json({
      ok:false,
      error:'Не удалось загрузить профиль игрока.'
    });
  }
});
app.get('/api/tournaments', telegramAuth, async (req,res) => {
  const q=await pgPool.query(`
   SELECT t.*,

      (
        SELECT s.name
        FROM pokereza_series s
        WHERE s.id = t.series_id
      ) AS series_name,

      (
        SELECT s.planned_tournaments
        FROM pokereza_series s
        WHERE s.id = t.series_id
      ) AS series_planned_tournaments,

      COUNT(r.id) FILTER (WHERE r.status='registered')::int AS registered_count,
      COUNT(r.id) FILTER (WHERE r.status='waitlist')::int AS waitlist_count,
      mine.status AS my_registration_status,
      mine.queue_position AS my_queue_position,
            COALESCE((
        SELECT json_agg(
          COALESCE(NULLIF(BTRIM(u.nickname), ''), 'Игрок')
          ORDER BY rr.registered_at ASC, rr.id ASC
        )
        FROM pokereza_tournament_registrations rr
        JOIN pokereza_users u ON u.telegram_id=rr.telegram_id
        WHERE rr.tournament_id=t.id AND rr.status='registered'
      ), '[]'::json) AS registered_nicknames,
      COALESCE((
        SELECT json_agg(
          COALESCE(NULLIF(BTRIM(u.nickname), ''), 'Игрок')
          ORDER BY rr.queue_position ASC, rr.registered_at ASC, rr.id ASC
        )
        FROM pokereza_tournament_registrations rr
        JOIN pokereza_users u ON u.telegram_id=rr.telegram_id
        WHERE rr.tournament_id=t.id AND rr.status='waitlist'
      ), '[]'::json) AS waitlist_nicknames
    FROM pokereza_tournaments t
    LEFT JOIN pokereza_tournament_registrations r ON r.tournament_id=t.id
    LEFT JOIN pokereza_tournament_registrations mine
      ON mine.tournament_id=t.id AND mine.telegram_id=$2
    WHERE ($1::boolean=TRUE OR t.published=TRUE)
    GROUP BY t.id,mine.status,mine.queue_position
    ORDER BY t.start_time DESC`,
    [!!req.isAppAdmin,String(req.tgUser.id)]);
  res.json({ok:true,tournaments:q.rows});
});

// Запись на опубликованный турнир. Блокировка строки турнира защищает лимит мест
// от одновременных регистраций с нескольких устройств.
app.post('/api/tournaments/:id/register', telegramAuth, async (req,res) => {
  const c=await pgPool.connect();
  try {
    await c.query('BEGIN');
    const t=await c.query(`SELECT id,name,start_time,published,finished,players
      FROM pokereza_tournaments WHERE id=$1 FOR UPDATE`,[req.params.id]);
    if(!t.rowCount) throw new Error('Турнир не найден.');
    const tournament=t.rows[0];
    const gate=await c.query('SELECT NOW() < $1::timestamptz AS before_start',[tournament.start_time]);
    if(!tournament.published || tournament.finished || !gate.rows[0].before_start)
      throw new Error('Регистрация на этот турнир уже закрыта.');
    const existing=await c.query(`SELECT status,queue_position FROM pokereza_tournament_registrations
      WHERE tournament_id=$1 AND telegram_id=$2`,[tournament.id,String(req.tgUser.id)]);
    if(existing.rowCount){
      const row=existing.rows[0];
      await c.query('COMMIT');
      return res.json({ok:true,already_registered:true,status:row.status,queue_position:row.queue_position});
    }
    const counts=await c.query(`SELECT
      COUNT(*) FILTER(WHERE status='registered')::int AS registered_count,
      COALESCE(MAX(queue_position) FILTER(WHERE status='waitlist'),0)::int AS last_queue
      FROM pokereza_tournament_registrations WHERE tournament_id=$1`,[tournament.id]);
    const capacity=Math.max(1,Number(tournament.players)||1);
    const hasSeat=counts.rows[0].registered_count<capacity;
    const status=hasSeat?'registered':'waitlist';
    const queuePosition=hasSeat?null:counts.rows[0].last_queue+1;
    const created=await c.query(`INSERT INTO pokereza_tournament_registrations
      (tournament_id,telegram_id,status,queue_position)
      VALUES($1,$2,$3,$4) RETURNING id,status,queue_position,registered_at`,
      [tournament.id,String(req.tgUser.id),status,queuePosition]);
    await writeAudit(c,req.tgUser.id,'registration.created','registration',tournament.id,String(req.tgUser.id),{
      tournament_id:tournament.id,tournament_name:tournament.name,registration_id:Number(created.rows[0].id),status,queue_position:queuePosition
    });
    if (status === 'registered') {
  await syncTournamentPlayerLimits(c, tournament.id);
}
    const updated=await c.query(`SELECT
      COUNT(*) FILTER(WHERE status='registered')::int AS registered_count,
      COUNT(*) FILTER(WHERE status='waitlist')::int AS waitlist_count
      FROM pokereza_tournament_registrations WHERE tournament_id=$1`,[tournament.id]);
    await c.query('COMMIT');
    res.status(201).json({ok:true,status,queue_position:queuePosition,
      registered_count:updated.rows[0].registered_count,waitlist_count:updated.rows[0].waitlist_count});
  } catch(e) {
    await c.query('ROLLBACK');
    res.status(400).json({ok:false,error:e.message});
  } finally { c.release(); }
});

// Ручная запись игрока организатором.
app.post('/api/admin/tournaments/:id/registrations', telegramAuth, requireAppAdmin, async (req,res) => {
  const c = await pgPool.connect();

  try {
    await c.query('BEGIN');

    const tournamentQuery = await c.query(
      `SELECT id,name,start_time,published,finished,players
       FROM pokereza_tournaments
       WHERE id=$1
       FOR UPDATE`,
      [req.params.id]
    );

    if (!tournamentQuery.rowCount) {
      throw new Error('Турнир не найден.');
    }

    const tournament = tournamentQuery.rows[0];
    const gate = await c.query(
      'SELECT NOW() < $1::timestamptz AS before_start',
      [tournament.start_time]
    );

    if (
      !tournament.published ||
      tournament.finished ||
      !gate.rows[0].before_start
    ) {
      throw new Error('Ручная запись доступна только на опубликованный турнир до его начала.');
    }

    const targetId = String(req.body?.telegramId || '').trim();

    
    if (!/^\d+$/.test(targetId)) {
      throw new Error('Выбери корректного игрока.');
    }

    const player = await c.query(
      'SELECT telegram_id FROM pokereza_users WHERE telegram_id=$1 FOR UPDATE',
      [targetId]
    );

    if (!player.rowCount) {
      throw new Error('Профиль выбранного игрока не найден.');
    }

    const existing = await c.query(
      `SELECT id FROM pokereza_tournament_registrations
       WHERE tournament_id=$1 AND telegram_id=$2`,
      [tournament.id,targetId]
    );

    if (existing.rowCount) {
      throw new Error('Этот игрок уже записан на данный турнир.');
    }

    const counts = await c.query(
      `SELECT
         COUNT(*) FILTER (WHERE status='registered')::int AS registered_count,
         COALESCE(MAX(queue_position) FILTER (WHERE status='waitlist'),0)::int AS last_queue
       FROM pokereza_tournament_registrations
       WHERE tournament_id=$1`,
      [tournament.id]
    );

    const capacity = Math.max(1,Number(tournament.players)||1);
    const hasSeat = counts.rows[0].registered_count < capacity;
    const status = hasSeat ? 'registered' : 'waitlist';
    const queuePosition = hasSeat ? null : counts.rows[0].last_queue + 1;

    const created = await c.query(
      `INSERT INTO pokereza_tournament_registrations
       (tournament_id,telegram_id,status,queue_position)
       VALUES($1,$2,$3,$4)
       RETURNING id,status,queue_position`,
      [tournament.id,targetId,status,queuePosition]
    );

    await writeAudit(
      c,
      req.tgUser.id,
      'registration.admin_created',
      'registration',
      tournament.id,
      targetId,
      {
        source: 'admin_manual',
        tournament_id: tournament.id,
        tournament_name: tournament.name,
        registration_id: Number(created.rows[0].id),
        status,
        queue_position: queuePosition
      }
    );
if (status === 'registered') {
  await syncTournamentPlayerLimits(c, tournament.id);
}
    await c.query('COMMIT');

    res.status(201).json({
      ok: true,
      status,
      queue_position: queuePosition,
      message: hasSeat
        ? 'Игрок успешно записан на турнир.'
        : 'Свободных мест нет. Игрок добавлен в лист ожидания.'
    });

  } catch(e) {
    await c.query('ROLLBACK');
    res.status(400).json({ok:false,error:e.message});
  } finally {
    c.release();
  }
});

// Отмена до старта. При освобождении основного места первый участник очереди
// автоматически переводится в основной список.
app.delete('/api/tournaments/:id/registration', telegramAuth, async (req,res) => {
  const c=await pgPool.connect();
  try {
    await c.query('BEGIN');
    const t=await c.query(`SELECT id,name,start_time,published,finished
      FROM pokereza_tournaments WHERE id=$1 FOR UPDATE`,[req.params.id]);
    if(!t.rowCount) throw new Error('Турнир не найден.');
    const tournament=t.rows[0];
    const gate=await c.query('SELECT NOW() < $1::timestamptz AS before_start',[tournament.start_time]);
    if(!tournament.published || tournament.finished || !gate.rows[0].before_start)
      throw new Error('Отменить запись можно только до начала турнира.');
    const mine=await c.query(`SELECT id,status FROM pokereza_tournament_registrations
      WHERE tournament_id=$1 AND telegram_id=$2 FOR UPDATE`,[tournament.id,String(req.tgUser.id)]);
    if(!mine.rowCount) throw new Error('У тебя нет записи на этот турнир.');
    const wasMain=mine.rows[0].status==='registered';
    if (wasMain) {
  const purchases = await c.query(`
    SELECT id
    FROM pokereza_tournament_purchases
    WHERE tournament_id=$1
      AND telegram_id=$2
    LIMIT 1
  `, [tournament.id,String(req.tgUser.id)]);

  if (purchases.rowCount) {
    throw new Error(
      'Нельзя отменить регистрацию: у игрока уже есть операции по реэнтри или аддону. Сначала организатор должен отменить покупки.'
    );
  }
}
    await c.query('DELETE FROM pokereza_tournament_registrations WHERE id=$1',[mine.rows[0].id]);
    let promoted=null;
    if(wasMain){
      const next=await c.query(`SELECT id,telegram_id FROM pokereza_tournament_registrations
        WHERE tournament_id=$1 AND status='waitlist'
        ORDER BY queue_position ASC,registered_at ASC,id ASC
        LIMIT 1 FOR UPDATE`,[tournament.id]);
      if(next.rowCount){
        await c.query(`UPDATE pokereza_tournament_registrations
          SET status='registered',queue_position=NULL,updated_at=NOW() WHERE id=$1`,[next.rows[0].id]);
        await syncTournamentPlayerLimits(c, tournament.id);
        promoted=next.rows[0].telegram_id;
        await writeAudit(c,req.tgUser.id,'registration.promoted','registration',tournament.id,promoted,{
          tournament_id:tournament.id,tournament_name:tournament.name,reason:'Освободилось место'
        });
      }
    }
    // Плотная нумерация очереди после удаления/перевода участника.
    await c.query(`WITH ordered AS (
      SELECT id,ROW_NUMBER() OVER(ORDER BY queue_position ASC,registered_at ASC,id ASC)::int AS pos
      FROM pokereza_tournament_registrations
      WHERE tournament_id=$1 AND status='waitlist'
    )
    UPDATE pokereza_tournament_registrations r
    SET queue_position=ordered.pos,updated_at=NOW()
    FROM ordered WHERE r.id=ordered.id`,[tournament.id]);
    await writeAudit(c,req.tgUser.id,'registration.cancelled','registration',tournament.id,String(req.tgUser.id),{
      tournament_id:tournament.id,tournament_name:tournament.name,was_main:wasMain,promoted_telegram_id:promoted
    });
    const counts=await c.query(`SELECT
      COUNT(*) FILTER(WHERE status='registered')::int AS registered_count,
      COUNT(*) FILTER(WHERE status='waitlist')::int AS waitlist_count
      FROM pokereza_tournament_registrations WHERE tournament_id=$1`,[tournament.id]);
    const promotedProfile=promoted?await c.query('SELECT first_name,last_name FROM pokereza_users WHERE telegram_id=$1',[promoted]):null;
    await c.query('COMMIT');
    res.json({ok:true,registered_count:counts.rows[0].registered_count,
      waitlist_count:counts.rows[0].waitlist_count,promoted_telegram_id:promoted,
      promoted_name:promotedProfile?.rows?.[0]?[promotedProfile.rows[0].first_name,promotedProfile.rows[0].last_name].filter(Boolean).join(' '):null});
  } catch(e) {
    await c.query('ROLLBACK');
    res.status(400).json({ok:false,error:e.message});
  } finally { c.release(); }
});

// Только фактически записанные участники доступны для ввода результатов.
app.get('/api/admin/tournaments/:id/participants', telegramAuth, requireAppAdmin, async (req,res) => {
 const q=await pgPool.query(`SELECT u.telegram_id,u.first_name,u.last_name,u.username,u.nickname,u.rating_pts,
      r.registered_at
    FROM pokereza_tournament_registrations r
    JOIN pokereza_users u ON u.telegram_id=r.telegram_id
    WHERE r.tournament_id=$1 AND r.status='registered'
    ORDER BY r.registered_at ASC,r.id ASC`,[req.params.id]);
  const totals = await pgPool.query(`
  SELECT
    COUNT(*) FILTER (
      WHERE purchase_type='reentry'
    )::int AS reentry_count,
    COUNT(*) FILTER (
      WHERE purchase_type='addon'
    )::int AS addon_count
  FROM pokereza_tournament_purchases
  WHERE tournament_id=$1
    AND status='active'
`,[req.params.id]);
  res.json({
  ok:true,
  players:q.rows,
  purchaseTotals:totals.rows[0]
});
});
// Список участников, доступных покупок и журнал операций.
app.get('/api/admin/tournaments/:id/purchases', telegramAuth, requireAppAdmin, async (req,res) => {
  const tournamentId = String(req.params.id);

  try {
    const tournament = await pgPool.query(`
      SELECT re_cost, re_max, addon_enabled, addon_cost
      FROM pokereza_tournaments
      WHERE id=$1
    `, [tournamentId]);

    if (!tournament.rowCount) {
      throw new Error('Турнир не найден.');
    }

    const players = await pgPool.query(`
      SELECT
        r.telegram_id,
        COALESCE(NULLIF(u.nickname,''), NULLIF(BTRIM(CONCAT_WS(' ',u.first_name,u.last_name)),''),'Игрок') AS nickname,
        u.balance_tj,
        COALESCE(l.reentry_limit,0) AS reentry_limit,
        COALESCE((
          SELECT COUNT(*)::int
          FROM pokereza_tournament_purchases p
          WHERE p.tournament_id=r.tournament_id
            AND p.telegram_id=r.telegram_id
            AND p.purchase_type='reentry'
            AND p.status='active'
        ),0) AS reentry_used,
        COALESCE(l.addon_allowed,FALSE) AS addon_allowed,
        EXISTS (
          SELECT 1
          FROM pokereza_tournament_purchases p
          WHERE p.tournament_id=r.tournament_id
            AND p.telegram_id=r.telegram_id
            AND p.purchase_type='addon'
            AND p.status='active'
        ) AS addon_used
      FROM pokereza_tournament_registrations r
      JOIN pokereza_users u ON u.telegram_id=r.telegram_id
      LEFT JOIN pokereza_tournament_player_limits l
        ON l.tournament_id=r.tournament_id
        AND l.telegram_id=r.telegram_id
      WHERE r.tournament_id=$1
        AND r.status='registered'
      ORDER BY r.registered_at ASC,r.id ASC
    `, [tournamentId]);

    const history = await pgPool.query(`
      SELECT
        p.id,
        p.telegram_id,
        COALESCE(NULLIF(u.nickname,''), 'Игрок') AS nickname,
        p.purchase_type,
        p.cost_tj,
        p.status,
        COALESCE(NULLIF(actor.nickname,''), 'Организатор') AS actor_nickname,
        p.created_at,
        p.rolled_back_at,
        COALESCE(NULLIF(rollback_actor.nickname,''), 'Организатор') AS rolled_back_by_nickname
      FROM pokereza_tournament_purchases p
      LEFT JOIN pokereza_users u ON u.telegram_id=p.telegram_id
      LEFT JOIN pokereza_users actor ON actor.telegram_id=p.actor_telegram_id
      LEFT JOIN pokereza_users rollback_actor ON rollback_actor.telegram_id=p.rolled_back_by
      WHERE p.tournament_id=$1
      ORDER BY p.created_at DESC,p.id DESC
    `, [tournamentId]);

    const t = tournament.rows[0];

    res.json({
      ok:true,
      settings:{
        re_cost:Number(t.re_cost),
        re_max:Number(t.re_max),
        addon_enabled:!!t.addon_enabled,
        addon_cost:Number(t.addon_cost)
      },
      players:players.rows.map(p => ({
        telegram_id:p.telegram_id,
        nickname:p.nickname,
        balance_tj:Number(p.balance_tj),
        reentry_limit:Number(p.reentry_limit),
        reentry_used:Number(p.reentry_used),
        reentry_remaining:Math.max(0,Number(p.reentry_limit)-Number(p.reentry_used)),
        addon_allowed:!!p.addon_allowed,
        addon_used:!!p.addon_used
      })),
      history:history.rows.map(p => ({
        id:Number(p.id),
        telegram_id:p.telegram_id,
        nickname:p.nickname,
        purchase_type:p.purchase_type,
        cost_tj:Number(p.cost_tj),
        status:p.status,
        actor_nickname:p.actor_nickname,
        created_at:p.created_at,
        rolled_back_at:p.rolled_back_at,
        rolled_back_by_nickname:p.rolled_back_by_nickname
      }))
    });

  } catch(e) {
    res.status(400).json({ok:false,error:e.message});
  }
});


// Списание TJ и регистрация покупки — одна транзакция PostgreSQL.
app.post('/api/admin/tournaments/:id/purchases', telegramAuth, requireAppAdmin, async (req,res) => {
  const c = await pgPool.connect();

  try {
    await c.query('BEGIN');

    const tournamentId = String(req.params.id);
    const targetId = String(req.body?.telegramId || '').trim();
    const type = String(req.body?.type || '');
    const key = String(req.body?.idempotencyKey || '').trim();

    if (!/^\d+$/.test(targetId)) {
      throw new Error('Не выбран участник.');
    }

    if (!['reentry','addon'].includes(type)) {
      throw new Error('Неизвестный тип покупки.');
    }

    if (key.length < 8 || key.length > 100) {
      throw new Error('Некорректный ключ операции.');
    }

    const tq = await c.query(
      'SELECT * FROM pokereza_tournaments WHERE id=$1 FOR UPDATE',
      [tournamentId]
    );

    if (!tq.rowCount) {
      throw new Error('Турнир не найден.');
    }

    const t = tq.rows[0];

    if (t.finished) {
      throw new Error('Завершённый турнир не принимает покупки.');
    }

    // Повтор запроса с тем же ключом не приводит к повторному списанию.
    const repeated = await c.query(`
      SELECT id,cost_tj
      FROM pokereza_tournament_purchases
      WHERE idempotency_key=$1
    `, [key]);

    if (repeated.rowCount) {
      if (
        Number(repeated.rows[0].id) &&
        String(repeated.rows[0].id)
      ) {
        await c.query('COMMIT');
        return res.json({
          ok:true,
          duplicate:true,
          purchase_id:Number(repeated.rows[0].id)
        });
      }
    }

    const registration = await c.query(`
      SELECT id
      FROM pokereza_tournament_registrations
      WHERE tournament_id=$1
        AND telegram_id=$2
        AND status='registered'
      FOR UPDATE
    `, [tournamentId,targetId]);

    if (!registration.rowCount) {
      throw new Error('Игрок не числится участником турнира.');
    }

    const limit = await c.query(`
      SELECT *
      FROM pokereza_tournament_player_limits
      WHERE tournament_id=$1 AND telegram_id=$2
      FOR UPDATE
    `, [tournamentId,targetId]);

    if (!limit.rowCount) {
      throw new Error('Для игрока не найдены лимиты покупок.');
    }

    const player = await c.query(`
      SELECT balance_tj
      FROM pokereza_users
      WHERE telegram_id=$1
      FOR UPDATE
    `, [targetId]);

    if (!player.rowCount) {
      throw new Error('Игрок не найден.');
    }

    const price = type === 'reentry'
      ? Number(t.re_cost)
      : Number(t.addon_cost);

    if (!Number.isInteger(price) || price <= 0) {
      throw new Error('Стоимость покупки не настроена.');
    }

    if (type === 'reentry') {
      const used = await c.query(`
        SELECT COUNT(*)::int AS n
        FROM pokereza_tournament_purchases
        WHERE tournament_id=$1
          AND telegram_id=$2
          AND purchase_type='reentry'
          AND status='active'
      `, [tournamentId,targetId]);

      if (Number(used.rows[0].n) >= Number(limit.rows[0].reentry_limit)) {
        throw new Error('Лимит реэнтри исчерпан.');
      }
    } else {
      if (!t.addon_enabled || !limit.rows[0].addon_allowed) {
        throw new Error('Аддон не предусмотрен условиями турнира.');
      }

      const used = await c.query(`
        SELECT id
        FROM pokereza_tournament_purchases
        WHERE tournament_id=$1
          AND telegram_id=$2
          AND purchase_type='addon'
          AND status='active'
        LIMIT 1
      `, [tournamentId,targetId]);

      if (used.rowCount) {
        throw new Error('Аддон уже использован.');
      }
    }

    if (Number(player.rows[0].balance_tj) < price) {
      throw new Error(
        'Недостаточно TJ. Доступно: ' +
        Number(player.rows[0].balance_tj) + ' TJ.'
      );
    }
const balanceBefore = Number(player.rows[0].balance_tj);
    await setBalanceHistoryContext(c, {
  description: type === 'reentry'
    ? 'Покупка реэнтри'
    : 'Покупка аддона',
  tournamentId: Number(tournamentId),
  tournamentName: t.name,
  details: {
    purchase_type: type,
    cost_tj: price
  }
});
    const debit = await c.query(`
      UPDATE pokereza_users
      SET balance_tj=balance_tj-$1,updated_at=NOW()
      WHERE telegram_id=$2 AND balance_tj >= $1
      RETURNING balance_tj
    `, [price,targetId]);

    if (!debit.rowCount) {
      throw new Error('Недостаточно TJ.');
    }

   const created = await c.query(`
  INSERT INTO pokereza_tournament_purchases
    (
      tournament_id,
      telegram_id,
      purchase_type,
      cost_tj,
      idempotency_key,
      actor_telegram_id,
      balance_before,
      balance_after
    )
  VALUES($1,$2,$3,$4,$5,$6,$7,$8)
  RETURNING id,created_at
`, [
  tournamentId,
  targetId,
  type,
  price,
  key,
  String(req.tgUser.id),
  balanceBefore,
  Number(debit.rows[0].balance_tj)
]);

  const auditId = await writeAudit(
  c,
  req.tgUser.id,
  'tournament.purchase.created',
  'tournament_purchase',
  created.rows[0].id,
  targetId,
  {
    tournament_id:Number(tournamentId),
    purchase_type:type,
    cost_tj:price,
    balance_before:balanceBefore,
    balance_after:Number(debit.rows[0].balance_tj)
  }
);

await c.query(`
  UPDATE pokereza_tournament_purchases
  SET audit_log_id=$1
  WHERE id=$2
`, [auditId,created.rows[0].id]);

    await c.query('COMMIT');

    res.status(201).json({
      ok:true,
      purchase_id:Number(created.rows[0].id),
      balance_tj:Number(debit.rows[0].balance_tj)
    });

  } catch(e) {
    await c.query('ROLLBACK');
    res.status(400).json({ok:false,error:e.message});
  } finally {
    c.release();
  }
});



// Безопасная отмена покупки с проверкой истории баланса.
app.post(
  '/api/admin/tournaments/:tournamentId/purchases/:purchaseId/rollback',
  telegramAuth,
  requireAppAdmin,
  async (req,res) => {
    const c = await pgPool.connect();

    try {
      await c.query('BEGIN');

      const tournamentId = String(req.params.tournamentId);
      const purchaseId = String(req.params.purchaseId);
const tournamentLock = await c.query(
  `SELECT id
   FROM pokereza_tournaments
   WHERE id=$1
   FOR UPDATE`,
  [tournamentId]
);

if (!tournamentLock.rowCount) {
  throw new Error('Турнир не найден.');
}
     const purchase = await c.query(`
        SELECT
          p.*,
          t.name AS tournament_name
        FROM pokereza_tournament_purchases p
        JOIN pokereza_tournaments t ON t.id=p.tournament_id
        WHERE p.id=$1 AND p.tournament_id=$2
        FOR UPDATE OF p
      `, [purchaseId,tournamentId]);

      if (!purchase.rowCount) {
        throw new Error('Покупка не найдена.');
      }

      const p = purchase.rows[0];

      if (p.status !== 'active') {
        throw new Error('Эта покупка уже отменена.');
      }

      // Для старых операций без снимков безопасный откат невозможен.
      if (
        p.balance_before === null ||
        p.balance_after === null ||
        p.audit_log_id === null
      ) {
        throw new Error(
          'Для этой покупки отсутствует снимок баланса. Безопасный возврат TJ невозможен.'
        );
      }

      // Блокируем баланс игрока на время проверки и возврата.
      const user = await c.query(`
        SELECT telegram_id,balance_tj
        FROM pokereza_users
        WHERE telegram_id=$1
        FOR UPDATE
      `, [p.telegram_id]);

      if (!user.rowCount) {
        throw new Error('Профиль игрока не найден.');
      }

      const currentBalance = Number(user.rows[0].balance_tj);
      const balanceBefore = Number(p.balance_before);
      const balanceAfter = Number(p.balance_after);

      // Проверяем, не было ли после покупки других операций,
      // способных изменить баланс TJ.
    
const laterOperations = await c.query(`
  SELECT a.id,a.action
  FROM pokereza_audit_log a
  LEFT JOIN pokereza_tournament_purchases later_purchase
    ON a.entity_type = 'tournament_purchase'
    AND a.entity_id = later_purchase.id::text
  WHERE a.id > $1
    AND a.target_telegram_id = $2
    AND a.action IN (
      'tournament.purchase.created',
      'tournament.purchase.rolled_back',
      'player.stats.updated',
      'penalty.created',
      'penalty.settled',
      'penalty.settlement.reversed',
      'tj.awarded',
      'audit.rollback'
    )
    AND (
      a.action NOT IN (
        'tournament.purchase.created',
        'tournament.purchase.rolled_back'
      )
      OR later_purchase.id IS NULL
      OR later_purchase.status <> 'rolled_back'
    )
  ORDER BY a.id ASC
  LIMIT 1
`, [p.audit_log_id,p.telegram_id]);

      if (laterOperations.rowCount) {
        throw new Error(
          'После покупки были другие операции с балансом TJ. Сначала необходимо разобраться с последующими операциями. Автоматический возврат запрещён.'
        );
      }

      // Баланс должен точно совпадать с состоянием сразу после покупки.
      if (currentBalance !== balanceAfter) {
        throw new Error(
          'Баланс TJ изменился после покупки. Автоматический возврат запрещён, чтобы не затронуть другие операции.'
        );
      }
await setBalanceHistoryContext(c, {
  description: p.purchase_type === 'reentry'
    ? 'Возврат за отмену реэнтри'
    : 'Возврат за отмену аддона',
  tournamentId: Number(tournamentId),
  tournamentName: p.tournament_name || 'Турнир',
  details: {
    purchase_id: Number(p.id),
    purchase_type: p.purchase_type,
    cost_tj: Number(p.cost_tj),
    rollback: true
  }
});
      // Возвращаем исходный баланс, а не просто прибавляем стоимость.
      const restored = await c.query(`
        UPDATE pokereza_users
        SET balance_tj=$1,
            updated_at=NOW()
        WHERE telegram_id=$2
          AND balance_tj=$3
        RETURNING balance_tj
      `, [balanceBefore,p.telegram_id,balanceAfter]);

      if (!restored.rowCount) {
        throw new Error(
          'Баланс изменился во время отмены. Операция прервана.'
        );
      }

      // Переводим покупку в отменённое состояние.
      // Счётчик использованных покупок рассчитывается по active.
      const rolledBack = await c.query(`
        UPDATE pokereza_tournament_purchases
        SET status='rolled_back',
            rolled_back_at=NOW(),
            rolled_back_by=$1
        WHERE id=$2
          AND status='active'
        RETURNING id
      `, [String(req.tgUser.id),purchaseId]);

      if (!rolledBack.rowCount) {
        throw new Error('Покупка уже была отменена.');
      }

      // Отдельная запись аудита отмены.
      await writeAudit(
        c,
        req.tgUser.id,
        'tournament.purchase.rolled_back',
        'tournament_purchase',
        purchaseId,
        p.telegram_id,
        {
          tournament_id:Number(tournamentId),
          purchase_type:p.purchase_type,
          cost_tj:Number(p.cost_tj),
          balance_before:currentBalance,
          balance_after:balanceBefore,
          original_audit_id:Number(p.audit_log_id)
        }
      );
await recalculateTournamentChipResults(
  c,
  tournamentId
);
      await c.query('COMMIT');

      res.json({
        ok:true,
        balance_tj:Number(restored.rows[0].balance_tj),
        message:'Покупка отменена. Исходный баланс восстановлен.'
      });

    } catch(e) {
      await c.query('ROLLBACK');
      res.status(400).json({ok:false,error:e.message});
    } finally {
      c.release();
    }
  }
);


app.post('/api/tournaments', telegramAuth, requireAppAdmin, async (req, res) => {
  const t = req.body || {};
  const c = await pgPool.connect();

  try {
    if (!String(t.name || '').trim()) {
      throw new Error('Укажи название турнира.');
    }

   await c.query('BEGIN');

// Если сезон не передан, автоматически назначаем активный.
let defaultSeasonId = t.seasonId || null;

if (!defaultSeasonId) {
  const activeSeason = await c.query(`
    SELECT id
    FROM pokereza_seasons
    WHERE status = 'active'
    ORDER BY id DESC
    LIMIT 1
  `);

  defaultSeasonId = activeSeason.rows[0]?.id || null;
}

const binding = await resolveTournamentSeriesBinding(c, {
  ...t,
  seasonId: defaultSeasonId
});
const q = await c.query(`
  INSERT INTO pokereza_tournaments (
    name, date_label, start_time,
re_cost, re_max,
addon_enabled, addon_cost,
addon_level, addon_window,
tour_k, players, description, highlight_description, created_by,
season_id, series_id, series_order,
image_key
  )
  VALUES (
    $1,$2,$3,$4,$5,$6,$7,$8,
$9,$10,$11,$12,$13,$14,$15,$16,$17,$18
  )
  RETURNING *
`, [
  t.name.trim(),
  t.date || '',
  new Date(t.startTime || Date.now()),
  t.reCost || 0,
  t.reMax || 0,
  !!t.addonEnabled,
  t.addonCost || 0,
  t.addonLevel || 4,
  t.addonWindow || 5,
  t.tourK || 1,
  t.players || 6,
  t.description || '',
  String(t.highlightDescription || ''),
  req.tgUser.id,
  binding.seasonId,
  binding.seriesId,
  binding.seriesOrder,
  String(t.imageKey || '')
]);


    await writeAudit(
      c,
      req.tgUser.id,
      'tournament.created',
      'tournament',
      q.rows[0].id,
      null,
      {
        name: q.rows[0].name,
        published: false,
        season_id: binding.seasonId,
        series_id: binding.seriesId,
        series_order: binding.seriesOrder
      }
    );

    await c.query('COMMIT');

    res.status(201).json({
      ok: true,
      tournament: q.rows[0]
    });

  } catch (e) {
    await c.query('ROLLBACK');
    res.status(400).json({ ok: false, error: e.message });
  } finally {
    c.release();
  }
});


app.put('/api/tournaments/:id', telegramAuth, requireAppAdmin, async (req, res) => {
  const t = req.body || {};
  const c = await pgPool.connect();

  try {
    await c.query('BEGIN');

    // Получаем прежнюю привязку.
    // Если клиент не передал новые поля, сохраняем существующие.
 const current = await c.query(`
  SELECT
    season_id,
    series_id,
    series_order,
    finished,
    starting_stack
  FROM pokereza_tournaments
  WHERE id = $1
  FOR UPDATE
`, [req.params.id]);

    if (!current.rowCount) {
      throw new Error('Турнир не найден.');
    }

    const old = current.rows[0];
    const startingStack =
  t.startingStack === null ||
  t.startingStack === undefined ||
  t.startingStack === ''
    ? (
        old.starting_stack == null
          ? null
          : Number(old.starting_stack)
      )
    : Number(t.startingStack);

if (
  startingStack !== null &&
  (
    !Number.isSafeInteger(startingStack) ||
    startingStack <= 0 ||
    startingStack > 2147483647
  )
) {
  throw new Error(
    'Стартовый стек должен быть положительным целым числом.'
  );
}

const oldStartingStack =
  old.starting_stack == null
    ? null
    : Number(old.starting_stack);

if (
  old.finished &&
  startingStack !== oldStartingStack
) {
  throw new Error(
    'Нельзя изменить стартовый стек завершённого турнира.'
  );
}
    if (old.series_id != null) {
      const oldSeries = await c.query(
        `SELECT status
         FROM pokereza_series
         WHERE id = $1
         FOR UPDATE`,
        [old.series_id]
      );

      if (oldSeries.rows[0]?.status === 'completed') {
        throw new Error(
          'Нельзя изменять турнир, привязанный к завершённой серии. Сначала необходимо отменить завершение серии.'
        );
      }
    }
    const binding = await resolveTournamentSeriesBinding(c, {
      seasonId: Object.prototype.hasOwnProperty.call(t, 'seasonId')
        ? t.seasonId
        : old.season_id,

      seriesId: Object.prototype.hasOwnProperty.call(t, 'seriesId')
        ? t.seriesId
        : old.series_id,

      seriesOrder: Object.prototype.hasOwnProperty.call(t, 'seriesOrder')
        ? t.seriesOrder
        : old.series_order
    });

   
const q = await c.query(`
  UPDATE pokereza_tournaments
  SET
    name=$1,
    date_label=$2,
    start_time=$3,
    re_cost=$4,
    re_max=$5,
    addon_enabled=$6,
    addon_cost=$7,
    addon_level=$8,
    addon_window=$9,
    tour_k=$10,
    players=$11,
    description=$12,
    season_id=$13,
    series_id=$14,
        series_order=$15,
    starting_stack=$16,
    image_key=$17,
    highlight_description=COALESCE($19, highlight_description)
  WHERE id=$18
  RETURNING *
`, [
  t.name,
  t.date || '',
  new Date(t.startTime || Date.now()),
  t.reCost || 0,
  t.reMax || 0,
  !!t.addonEnabled,
  t.addonCost || 0,
  t.addonLevel || 4,
  t.addonWindow || 5,
  t.tourK || 1,
  t.players || 6,
  t.description || '',
  binding.seasonId,
  binding.seriesId,
  binding.seriesOrder,
    startingStack,
  String(t.imageKey || ''),
  req.params.id,
  Object.prototype.hasOwnProperty.call(t, 'highlightDescription')
  ? String(t.highlightDescription || '')
  : null
]);


    await syncTournamentPlayerLimits(c, req.params.id);

    await writeAudit(
      c,
      req.tgUser.id,
      'tournament.updated',
      'tournament',
      req.params.id,
      null,
      {
        name: q.rows[0].name,
        starting_stack: q.rows[0].starting_stack,
        re_cost: q.rows[0].re_cost,
        re_max: q.rows[0].re_max,
        addon_enabled: q.rows[0].addon_enabled,
        addon_cost: q.rows[0].addon_cost,
        season_id: binding.seasonId,
        series_id: binding.seriesId,
        series_order: binding.seriesOrder
      }
    );

    await c.query('COMMIT');

    res.json({
      ok: true,
      tournament: q.rows[0]
    });

  } catch (e) {
    await c.query('ROLLBACK');
    res.status(400).json({ ok: false, error: e.message });
  } finally {
    c.release();
  }
});

app.post('/api/tournaments/:id/publish', telegramAuth, requireAppAdmin, async (req,res) => { const q=await pgPool.query('UPDATE pokereza_tournaments SET published=TRUE WHERE id=$1 RETURNING *',[req.params.id]); if(!q.rowCount)return res.status(404).json({ok:false,error:'Турнир не найден.'});await writeAudit(pgPool,req.tgUser.id,'tournament.published','tournament',req.params.id,null,{name:q.rows[0].name});res.json({ok:true,tournament:q.rows[0]}); });
app.post(
  '/api/tournaments/:id/finish',
  telegramAuth,
  requireAppAdmin,
  async (req, res) => {
    const c = await pgPool.connect();

    try {
      await c.query('BEGIN');

      const q = await c.query(`
        UPDATE pokereza_tournaments
        SET
          finished=TRUE,
          finished_at=NOW()
        WHERE id=$1
          AND published=TRUE
        RETURNING *
      `, [req.params.id]);

      if (!q.rowCount) {
        throw new Error(
          'Нельзя завершить неопубликованный или отсутствующий турнир.'
        );
      }

      const chipStats = await recalculateTournamentChipResults(
        c,
        req.params.id
      );
      const performanceStats = await recalculateTournamentPerformance(
        c,
        req.params.id
      );
      await writeAudit(
        c,
        req.tgUser.id,
        'tournament.finished',
        'tournament',
        req.params.id,
        null,
        {
          name: q.rows[0].name,
          chip_stats: chipStats
        }
      );

      await c.query('COMMIT');

            res.json({
        ok: true,
        tournament: q.rows[0],
        chipStats,
        performanceStats
      });

    } catch (e) {
      await c.query('ROLLBACK');

      res.status(400).json({
        ok: false,
        error: e.message
      });

    } finally {
      c.release();
    }
  }
);
app.post(
  '/api/admin/tournaments/:id/recalculate-chip-results',
  telegramAuth,
  requireAppAdmin,
  async (req, res) => {
    const c = await pgPool.connect();

    try {
      await c.query('BEGIN');

      const chipStats = await recalculateTournamentChipResults(
        c,
        req.params.id
      );
      const performanceStats = await recalculateTournamentPerformance(
        c,
        req.params.id
      );
      await c.query('COMMIT');

           res.json({
        ok: true,
        chipStats,
        performanceStats
      });

    } catch (e) {
      await c.query('ROLLBACK');

      res.status(400).json({
        ok: false,
        error: e.message
      });

    } finally {
      c.release();
    }
  }
);
// Начисление награды за Тройную дуэль.
app.post(
  '/api/admin/duels/triple/award',
  telegramAuth,
  requireAppAdmin,
  async (req, res) => {
    const requestKey = String(req.body?.requestKey || '').trim();
    const playedAtRaw = String(req.body?.playedAt || '').trim();
    const winnerId = String(req.body?.winnerTelegramId || '').trim();
    const losersRaw = req.body?.loserTelegramIds;
    const stakeTj = Number(req.body?.stakeTj ?? 0);

    if (!/^[A-Za-z0-9-]{8,80}$/.test(requestKey)) {
      return res.status(400).json({
        ok: false,
        error: 'Некорректный ключ операции. Повтори начисление.'
      });
    }

    const playedAt = new Date(playedAtRaw);

    if (!playedAtRaw || Number.isNaN(playedAt.getTime())) {
      return res.status(400).json({
        ok: false,
        error: 'Укажи корректные дату и время дуэли.'
      });
    }

    if (
      !Array.isArray(losersRaw) ||
      losersRaw.length !== 2
    ) {
      return res.status(400).json({
        ok: false,
        error: 'Для дуэли необходимо выбрать двух проигравших.'
      });
    }

    const loserIds = losersRaw.map(value => String(value || '').trim());
    const allIds = [winnerId, ...loserIds];

    if (
      allIds.some(id => !id) ||
      new Set(allIds).size !== 3
    ) {
      return res.status(400).json({
        ok: false,
        error: 'Выбери трёх разных зарегистрированных игроков.'
      });
    }

    if (
      !Number.isSafeInteger(stakeTj) ||
      stakeTj < 0 ||
      !Number.isSafeInteger(stakeTj * 2)
    ) {
      return res.status(400).json({
        ok: false,
        error: 'Ставка должна быть целым неотрицательным числом TJ.'
      });
    }

    const c = await pgPool.connect();

    try {
      await c.query('BEGIN');

      const duplicate = await c.query(
        `SELECT id
         FROM pokereza_triple_duels
         WHERE request_key=$1`,
        [requestKey]
      );

      if (duplicate.rowCount) {
        throw new Error('Эта дуэль уже была обработана.');
      }

      const season = await c.query(`
        SELECT id,name
        FROM pokereza_seasons
        WHERE status='active'
        ORDER BY id DESC
        LIMIT 1
        FOR UPDATE
      `);

      if (!season.rowCount) {
        throw new Error(
          'Нет активного сезона. Начисление PTS невозможно.'
        );
      }

      const locked = await c.query(`
        SELECT telegram_id,nickname,balance_tj,rating_pts,season_pts
        FROM pokereza_users
        WHERE telegram_id = ANY($1::text[])
        ORDER BY telegram_id
        FOR UPDATE
      `, [allIds]);

      if (locked.rowCount !== 3) {
        throw new Error(
          'Один или несколько выбранных игроков не найдены.'
        );
      }

      const players = new Map(
        locked.rows.map(player => [
          String(player.telegram_id),
          player
        ])
      );

      const winner = players.get(winnerId);
      const loserOne = players.get(loserIds[0]);
      const loserTwo = players.get(loserIds[1]);

      if (!winner || !loserOne || !loserTwo) {
        throw new Error('Не удалось проверить состав дуэли.');
      }
      const beforePlayers = new Map(
        locked.rows.map(player => [
          String(player.telegram_id),
          {
            rating_pts: Number(player.rating_pts),
            balance_tj: Number(player.balance_tj),
            season_pts: Number(player.season_pts)
          }
        ])
      );

      const seasonTotalBeforeQuery = await c.query(`
        SELECT points_awarded
        FROM pokereza_season_player_totals
        WHERE season_id=$1 AND telegram_id=$2
        FOR UPDATE
      `, [Number(season.rows[0].id), winnerId]);

      const seasonTotalBefore = Number(
        seasonTotalBeforeQuery.rows[0]?.points_awarded || 0
      );
      const stake = BigInt(stakeTj);

      if (
        BigInt(loserOne.balance_tj) < stake ||
        BigInt(loserTwo.balance_tj) < stake
      ) {
        const insufficient = [];

        if (BigInt(loserOne.balance_tj) < stake) {
          insufficient.push(
            loserOne.nickname || loserOne.telegram_id
          );
        }

        if (BigInt(loserTwo.balance_tj) < stake) {
          insufficient.push(
            loserTwo.nickname || loserTwo.telegram_id
          );
        }

        throw new Error(
          'Недостаточно TJ у проигравшего: ' +
          insufficient.join(', ') +
          '. Начисление отменено.'
        );
      }

      const duel = await c.query(`
        INSERT INTO pokereza_triple_duels (
          request_key,
          played_at,
          season_id,
          winner_telegram_id,
          loser_one_telegram_id,
          loser_two_telegram_id,
          stake_tj,
          pts_awarded,
          created_by
        )
        VALUES($1,$2,$3,$4,$5,$6,$7,60,$8)
        RETURNING id,played_at
      `, [
        requestKey,
        playedAt.toISOString(),
        Number(season.rows[0].id),
        winnerId,
        loserIds[0],
        loserIds[1],
        stakeTj,
        String(req.tgUser.id)
      ]);

      const duelId = Number(duel.rows[0].id);
      const winnerPrizeTj = stakeTj * 2;

      // История победителя: сезонные PTS, общие PTS и выигрыш TJ.
      await setBalanceHistoryContext(c, {
        description: 'Победа в Тройной дуэли',
        details: {
          operation: 'triple_duel_win',
          duel_id: duelId,
          pts: 60,
          season_pts: 60,
          stake_tj: stakeTj,
          won_tj: winnerPrizeTj
        }
      });

      await applySeasonPointsDelta(
        c,
        Number(season.rows[0].id),
        winnerId,
        60
      );

      const winnerUpdate = await c.query(`
        UPDATE pokereza_users
        SET rating_pts=rating_pts+60,
            balance_tj=balance_tj+$1,
            updated_at=NOW()
        WHERE telegram_id=$2
        RETURNING rating_pts,balance_tj
      `, [winnerPrizeTj,winnerId]);

      if (!winnerUpdate.rowCount) {
        throw new Error('Не удалось начислить награду победителю.');
      }

      // Списание ставки с первого проигравшего.
      if (stakeTj > 0) {
        await setBalanceHistoryContext(c, {
          description: 'Ставка в Тройной дуэли',
          details: {
            operation: 'triple_duel_bet_lost',
            duel_id: duelId,
            stake_tj: stakeTj,
            winner_telegram_id: winnerId
          }
        });

        const debitOne = await c.query(`
          UPDATE pokereza_users
          SET balance_tj=balance_tj-$1,
              updated_at=NOW()
          WHERE telegram_id=$2
            AND balance_tj >= $1
          RETURNING balance_tj
        `, [stakeTj,loserIds[0]]);

        if (!debitOne.rowCount) {
          throw new Error(
            'Недостаточно TJ у первого проигравшего.'
          );
        }

        // Списание ставки со второго проигравшего.
        await setBalanceHistoryContext(c, {
          description: 'Ставка в Тройной дуэли',
          details: {
            operation: 'triple_duel_bet_lost',
            duel_id: duelId,
            stake_tj: stakeTj,
            winner_telegram_id: winnerId
          }
        });

        const debitTwo = await c.query(`
          UPDATE pokereza_users
          SET balance_tj=balance_tj-$1,
              updated_at=NOW()
          WHERE telegram_id=$2
            AND balance_tj >= $1
          RETURNING balance_tj
        `, [stakeTj,loserIds[1]]);

        if (!debitTwo.rowCount) {
          throw new Error(
            'Недостаточно TJ у второго проигравшего.'
          );
        }
      }
      const afterPlayersQuery = await c.query(`
        SELECT telegram_id,balance_tj,rating_pts,season_pts
        FROM pokereza_users
        WHERE telegram_id = ANY($1::text[])
        ORDER BY telegram_id
      `, [allIds]);

      if (afterPlayersQuery.rowCount !== 3) {
        throw new Error(
          'Не удалось сохранить контрольные балансы участников.'
        );
      }

      const afterPlayers = Object.fromEntries(
        afterPlayersQuery.rows.map(player => [
          String(player.telegram_id),
          {
            rating_pts: Number(player.rating_pts),
            balance_tj: Number(player.balance_tj),
            season_pts: Number(player.season_pts)
          }
        ])
      );

      const seasonTotalAfterQuery = await c.query(`
        SELECT points_awarded
        FROM pokereza_season_player_totals
        WHERE season_id=$1 AND telegram_id=$2
      `, [Number(season.rows[0].id), winnerId]);

      const seasonTotalAfter = Number(
        seasonTotalAfterQuery.rows[0]?.points_awarded || 0
      );
      await writeAudit(
        c,
        req.tgUser.id,
        'triple_duel.awarded',
        'triple_duel',
        duelId,
        winnerId,
        {
          season_id: Number(season.rows[0].id),
          played_at: duel.rows[0].played_at,
          winner_telegram_id: winnerId,
          loser_telegram_ids: loserIds,
          pts_awarded: 60,
          season_pts_awarded: 60,
          stake_tj: stakeTj,
          winner_tj_awarded: winnerPrizeTj,
                    before_players: Object.fromEntries(beforePlayers),
          after_players: afterPlayers,
          season_total_before: seasonTotalBefore,
          season_total_after: seasonTotalAfter
        }
      );

      await c.query('COMMIT');

      return res.status(201).json({
        ok: true,
        duel_id: duelId,
        pts_awarded: 60,
        season_pts_awarded: 60,
        stake_tj: stakeTj,
        winner_tj_awarded: winnerPrizeTj
      });

    } catch (e) {
      await c.query('ROLLBACK');

      return res.status(400).json({
        ok: false,
        error: e.message || 'Не удалось начислить награду за дуэль.'
      });

    } finally {
      c.release();
    }
  }
);
app.get('/api/admin/players', telegramAuth, requireAppAdmin, async (req,res) => { const q=await pgPool.query(`SELECT u.telegram_id,u.username,u.first_name,u.last_name,u.nickname,u.rating_pts,u.balance_tj,u.wins_override,COALESCE(u.wins_override,COUNT(r.id) FILTER (WHERE r.place=1)::int)::int AS wins FROM pokereza_users u LEFT JOIN pokereza_results r ON r.telegram_id=u.telegram_id GROUP BY u.telegram_id ORDER BY u.first_name NULLS LAST,u.username NULLS LAST`);res.json({ok:true,players:q.rows.map(r=>({...r,rating_pts:Number(r.rating_pts),balance_tj:Number(r.balance_tj),wins:Number(r.wins)}))}); });
// Полное удаление профиля Mini App. MongoDB старого Telegram-бота рассадки не затрагивается.
app.delete('/api/admin/players/:telegramId', telegramAuth, requireAppAdmin, async (req,res) => {
  const targetId=String(req.params.telegramId||'').trim();
  if(!targetId) return res.status(400).json({ok:false,error:'Не указан Telegram ID игрока.'});
  if(targetId===String(req.tgUser.id)) return res.status(400).json({ok:false,error:'Нельзя удалить собственный аккаунт администратора.'});
  const c=await pgPool.connect();
  try {
    await c.query('BEGIN');
    const target=await c.query('SELECT telegram_id,role FROM pokereza_users WHERE telegram_id=$1 FOR UPDATE',[targetId]);
    if(!target.rowCount) throw new Error('Игрок не найден.');
    if(target.rows[0].role==='admin') throw new Error('Удаление аккаунтов администраторов запрещено.');
    // Сохраняем ID затронутых турниров, чтобы корректно освободить место и очередь.
    const registrations=await c.query(
      `SELECT r.tournament_id,r.status,t.players AS capacity
       FROM pokereza_tournament_registrations r
       JOIN pokereza_tournaments t ON t.id=r.tournament_id
       WHERE r.telegram_id=$1 FOR UPDATE OF r`,[targetId]);

        // Сначала удаляем погашения штрафов.
    await c.query(`
      DELETE FROM pokereza_penalty_settlements
      WHERE penalty_id IN (
        SELECT id
        FROM pokereza_penalties
        WHERE telegram_id=$1
      )
    `,[targetId]);

    // Удаляем уведомления игрока.
    await c.query(
      'DELETE FROM pokereza_notifications WHERE telegram_id=$1',
      [targetId]
    );

    // Удаляем результаты до штрафов, поскольку результаты могут ссылаться на них.
    await c.query(
      'DELETE FROM pokereza_results WHERE telegram_id=$1',
      [targetId]
    );

    // Удаляем личные достижения.
    await c.query(
      'DELETE FROM pokereza_user_achievements WHERE telegram_id=$1',
      [targetId]
    );

    // Теперь можно удалить историю штрафов.
    await c.query(
      'DELETE FROM pokereza_penalties WHERE telegram_id=$1',
      [targetId]
    );

    // Сохраняем чужие результаты/награды, отвязывая только автора или выдавшего их.
    await c.query('UPDATE pokereza_results SET created_by=NULL WHERE created_by=$1',[targetId]);
    await c.query('UPDATE pokereza_user_achievements SET awarded_by=NULL WHERE awarded_by=$1',[targetId]);
    await c.query('UPDATE pokereza_tournaments SET created_by=NULL WHERE created_by=$1',[targetId]);

    // Удаление регистраций каскадно удалит записи из очереди этого пользователя.
    await c.query('DELETE FROM pokereza_tournament_registrations WHERE telegram_id=$1',[targetId]);

    // Если игрок занимал основное место, переводим первого ожидающего в зарегистрированные.
    for(const reg of registrations.rows){
      if(reg.status==='registered'){
        const count=await c.query(
          `SELECT COUNT(*)::int AS n FROM pokereza_tournament_registrations
           WHERE tournament_id=$1 AND status='registered'`,[reg.tournament_id]);
        if(Number(count.rows[0].n)<Number(reg.capacity)){
          const next=await c.query(
            `SELECT id FROM pokereza_tournament_registrations
             WHERE tournament_id=$1 AND status='waitlist'
             ORDER BY queue_position ASC,registered_at ASC,id ASC
             LIMIT 1 FOR UPDATE`,[reg.tournament_id]);
          if(next.rowCount){
            await c.query(`UPDATE pokereza_tournament_registrations
              SET status='registered',queue_position=NULL,updated_at=NOW() WHERE id=$1`,[next.rows[0].id]);
            await syncTournamentPlayerLimits(c, reg.tournament_id);
          }
        }
      }
      await c.query(`WITH ranked AS (
        SELECT id,ROW_NUMBER() OVER(ORDER BY queue_position ASC,registered_at ASC,id ASC)::int AS pos
        FROM pokereza_tournament_registrations
        WHERE tournament_id=$1 AND status='waitlist'
      ) UPDATE pokereza_tournament_registrations r
        SET queue_position=ranked.pos,updated_at=NOW()
        FROM ranked WHERE r.id=ranked.id`,[reg.tournament_id]);
    }

    // Обезличиваем журнал: история операций остаётся, но ID и снимки данных игрока стираются.
    await c.query(`UPDATE pokereza_audit_log SET
      actor_telegram_id=CASE WHEN actor_telegram_id=$1 THEN '[deleted]' ELSE actor_telegram_id END,
      target_telegram_id=CASE WHEN target_telegram_id=$1 THEN NULL ELSE target_telegram_id END,
      rolled_back_by=CASE WHEN rolled_back_by=$1 THEN NULL ELSE rolled_back_by END,
      entity_id=CASE WHEN entity_type='player' AND entity_id=$1 THEN NULL ELSE entity_id END,
      details=CASE WHEN actor_telegram_id=$1 OR target_telegram_id=$1 OR rolled_back_by=$1
        THEN jsonb_build_object('redacted',true) ELSE details END
      WHERE actor_telegram_id=$1 OR target_telegram_id=$1 OR rolled_back_by=$1
         OR (entity_type='player' AND entity_id=$1)`,[targetId]);

    await c.query('DELETE FROM pokereza_users WHERE telegram_id=$1',[targetId]);
    // Не записываем удалённый Telegram ID в новую запись аудита.
    await writeAudit(c,req.tgUser.id,'player.deleted','player',null,null,{deleted:true,scope:'miniapp'});
    await c.query('COMMIT');
    res.json({ok:true,message:'Профиль Mini App и связанные персональные данные удалены.'});
  } catch(e) {
    await c.query('ROLLBACK');
    res.status(400).json({ok:false,error:e.message});
  } finally { c.release(); }
});

app.put('/api/admin/players/:telegramId/stats', telegramAuth, requireAppAdmin, async (req,res) => {
  const id=String(req.params.telegramId);
  const ratingPts=Number(req.body?.rating_pts);
  const balanceTj=Number(req.body?.balance_tj);
 const winsRaw = req.body?.wins;
const wins = winsRaw === null || winsRaw === ''
  ? null
  : Number(winsRaw);

if (
  !Number.isSafeInteger(ratingPts) || ratingPts < 0 ||
  !Number.isSafeInteger(balanceTj) || balanceTj < 0 ||
  (wins !== null && (!Number.isSafeInteger(wins) || wins < 0))
)
    return res.status(400).json({ok:false,error:'PTS, TJ и количество побед должны быть целыми неотрицательными числами.'});
  const c=await pgPool.connect();
  try {
    await c.query('BEGIN');
    const old=await c.query('SELECT rating_pts,balance_tj,wins_override FROM pokereza_users WHERE telegram_id=$1 FOR UPDATE',[id]);
    if(!old.rowCount) throw new Error('Игрок не найден.');
   const before=old.rows[0];

await setBalanceHistoryContext(c, {
  description: 'Ручная корректировка баланса организатором',
  details: {
    operation: 'manual_balance_adjustment',
    previous_pts: Number(before.rating_pts),
    new_pts: ratingPts,
    delta_pts: ratingPts - Number(before.rating_pts),
    previous_tj: Number(before.balance_tj),
    new_tj: balanceTj,
    delta_tj: balanceTj - Number(before.balance_tj)
  }
});

const updated = await c.query(`   UPDATE pokereza_users   SET rating_pts=$1,       balance_tj=$2,       wins_override=$3,       updated_at=NOW()   WHERE telegram_id=$4   RETURNING telegram_id,rating_pts,balance_tj,wins_override `, [ratingPts, balanceTj, wins, id]);
    await writeAudit(c,req.tgUser.id,'player.stats.updated','player',id,id,{
      before:{rating_pts:Number(before.rating_pts),balance_tj:Number(before.balance_tj),wins_override:before.wins_override},
      after: {
  rating_pts: ratingPts,
  balance_tj: balanceTj,
  wins_override: wins
}
    });
    await c.query('COMMIT');
    res.json({ok:true,player:{...updated.rows[0],rating_pts:Number(updated.rows[0].rating_pts),balance_tj:Number(updated.rows[0].balance_tj),wins}});
  } catch(e) { await c.query('ROLLBACK'); res.status(400).json({ok:false,error:e.message}); }
  finally { c.release(); }
});

app.get('/api/admin/players/:telegramId', telegramAuth, requireAppAdmin, async (req,res) => {
  const id=String(req.params.telegramId);
  const [u,r,a]=await Promise.all([
    pgPool.query(`SELECT u.telegram_id,u.username,u.first_name,u.last_name,u.nickname,u.photo_url,u.rating_pts,u.balance_tj,u.wins_override,u.created_at,
      COUNT(pr.id)::int AS tournaments,COALESCE(u.wins_override,COUNT(pr.id) FILTER(WHERE pr.place=1)::int)::int AS wins,
      COUNT(pr.id) FILTER(WHERE pr.place<=3)::int AS top3
      FROM pokereza_users u LEFT JOIN pokereza_results pr ON pr.telegram_id=u.telegram_id
      WHERE u.telegram_id=$1 GROUP BY u.telegram_id`,[id]),
    pgPool.query(`SELECT r.id,r.tournament_id,t.name AS tournament_name,r.place,r.field_size,r.tour_k,r.points_awarded,r.created_at
      FROM pokereza_results r JOIN pokereza_tournaments t ON t.id=r.tournament_id
      WHERE r.telegram_id=$1 ORDER BY r.created_at DESC`,[id]),
    pgPool.query(`SELECT id,achievement_id,tournament_id,reward_tj,created_at FROM pokereza_user_achievements WHERE telegram_id=$1 ORDER BY created_at DESC`,[id])
  ]);
  if(!u.rowCount)return res.status(404).json({ok:false,error:'Игрок не найден.'});
  res.json({ok:true,player:{...u.rows[0],rating_pts:Number(u.rows[0].rating_pts),balance_tj:Number(u.rows[0].balance_tj)},results:r.rows,achievements:a.rows});
});
app.get('/api/admin/results', telegramAuth, requireAppAdmin, async (req,res) => {
  const q=await pgPool.query(`SELECT r.id,r.tournament_id,t.name AS tournament_name,r.telegram_id,u.username,u.first_name,u.last_name,u.nickname,
    r.place,r.field_size,r.tour_k,r.points_awarded,r.created_by,r.created_at
    FROM pokereza_results r JOIN pokereza_tournaments t ON t.id=r.tournament_id
    JOIN pokereza_users u ON u.telegram_id=r.telegram_id ORDER BY r.created_at DESC LIMIT 500`);
  res.json({ok:true,results:q.rows});
});
app.get('/api/admin/audit-log', telegramAuth, requireAppAdmin, async (req,res) => {
  const limit=Math.max(1,Math.min(300,Number(req.query.limit)||100));
  const q=await pgPool.query(`SELECT l.*,a.nickname AS actor_nickname,a.username AS actor_username,a.first_name AS actor_first_name,a.last_name AS actor_last_name,u.nickname AS target_nickname,
    u.username AS target_username,u.first_name AS target_first_name,u.last_name AS target_last_name
    FROM pokereza_audit_log l LEFT JOIN pokereza_users a ON a.telegram_id=l.actor_telegram_id
    LEFT JOIN pokereza_users u ON u.telegram_id=l.target_telegram_id
    ORDER BY l.created_at DESC LIMIT $1`,[limit]);
  res.json({ok:true,entries:q.rows});
});
app.delete('/api/tournaments/:id', telegramAuth, requireAppAdmin, async (req,res) => {
  const id=String(req.params.id), c=await pgPool.connect();
  try {
    await c.query('BEGIN');
    const t=await c.query('SELECT * FROM pokereza_tournaments WHERE id=$1 FOR UPDATE',[id]);
    if(!t.rowCount) throw new Error('Турнир не найден.');
        if (t.rows[0].series_id != null) {
      const series = await c.query(
        `SELECT status
         FROM pokereza_series
         WHERE id=$1
         FOR UPDATE`,
        [t.rows[0].series_id]
      );

      if (series.rows[0]?.status === 'completed') {
        throw new Error(
          'Нельзя удалить турнир из завершённой серии. Сначала необходимо отменить завершение серии.'
        );
      }
    }
    const penalties = await c.query(
  'SELECT id FROM pokereza_penalties WHERE tournament_id=$1 LIMIT 1',
  [id]
);

if (penalties.rowCount) {
  throw new Error(
    'Нельзя удалить турнир, к которому привязаны штрафы. Сначала необходимо отдельно обработать их историю.'
  );
}
   const results=await c.query(`
  SELECT
    telegram_id,
    SUM(points_awarded)::bigint AS points
  FROM pokereza_results
  WHERE tournament_id=$1
  GROUP BY telegram_id
`, [id]);

const seasonResults = await c.query(`
  SELECT
    telegram_id,
    season_id,
    SUM(season_points_awarded)::bigint AS points
  FROM pokereza_results
  WHERE tournament_id=$1
    AND season_id IS NOT NULL
    AND season_points_awarded > 0
  GROUP BY telegram_id,season_id
`, [id]);

for (const row of results.rows) {
  await setBalanceHistoryContext(c, {
    description: `Списание PTS при удалении турнира: ${t.rows[0].name}`,
    tournamentId: Number(id),
    tournamentName: t.rows[0].name,
    details: {
      operation: 'tournament_deleted',
      currency: 'PTS',
      amount: Number(row.points)
    }
  });

  await c.query(
    'UPDATE pokereza_users SET rating_pts=GREATEST(0,rating_pts-$1),updated_at=NOW() WHERE telegram_id=$2',
    [Number(row.points),row.telegram_id]
  );
}

for (const row of seasonResults.rows) {
  await applySeasonPointsDelta(
    c,
    row.season_id,
    row.telegram_id,
    -Number(row.points)
  );
}

const awards=await c.query(
  'SELECT telegram_id,SUM(reward_tj)::bigint AS reward FROM pokereza_user_achievements WHERE tournament_id=$1 GROUP BY telegram_id',
  [id]
);

for(const row of awards.rows) {
  await setBalanceHistoryContext(c, {
    description: `Списание TJ при удалении турнира: ${t.rows[0].name}`,
    tournamentId: Number(id),
    tournamentName: t.rows[0].name,
    details: {
      operation: 'tournament_deleted',
      currency: 'TJ',
      amount: Number(row.reward)
    }
  });

  await c.query(
    'UPDATE pokereza_users SET balance_tj=GREATEST(0,balance_tj-$1),updated_at=NOW() WHERE telegram_id=$2',
    [Number(row.reward),row.telegram_id]
  );
}
    
// Удаляем покупки и лимиты, привязанные к этому турниру.
// Общий журнал pokereza_audit_log сохраняем.
await c.query(
  'DELETE FROM pokereza_tournament_purchases WHERE tournament_id=$1',
  [id]
);

await c.query(
  'DELETE FROM pokereza_tournament_player_limits WHERE tournament_id=$1',
  [id]
);

// Удаляем результаты и достижения турнира.
await c.query(
  'DELETE FROM pokereza_results WHERE tournament_id=$1',
  [id]
);

await c.query(
  'DELETE FROM pokereza_user_achievements WHERE tournament_id=$1',
  [id]
);

await writeAudit(
  c,
  req.tgUser.id,
  'tournament.deleted',
  'tournament',
  id,
  null,
  {
    name:t.rows[0].name,
    removedResults:results.rowCount,
    removedAchievementAwards:awards.rowCount
  }
);

// Удаляем сам турнир.
await c.query(
  'DELETE FROM pokereza_tournaments WHERE id=$1',
  [id]
);

    await c.query('COMMIT'); res.json({ok:true});
  } catch(e) { await c.query('ROLLBACK'); res.status(400).json({ok:false,error:e.message}); }
  finally { c.release(); }
});
app.put('/api/results/:id', telegramAuth, requireAppAdmin, async (req,res) => {
  const id=String(req.params.id), {place}=req.body||{}, c=await pgPool.connect();
  try {
    await c.query('BEGIN');
    const old=await c.query(`   SELECT     r.*, t.series_id,    t.players AS tournament_field_size,     t.tour_k AS tournament_tour_k,     t.name AS tournament_name   FROM pokereza_results r   JOIN pokereza_tournaments t     ON t.id = r.tournament_id   WHERE r.id = $1   FOR UPDATE OF t, r `, [id]);
    if(!old.rowCount) throw new Error('Результат не найден.');
    const seriesId = old.rows[0].series_id;

if (seriesId != null) {
  const seriesStatus = await c.query(
    'SELECT status FROM pokereza_series WHERE id=$1',
    [seriesId]
  );

  if (seriesStatus.rows[0]?.status === 'completed') {
    throw new Error(
      'Нельзя редактировать результат: серия этого турнира уже завершена.'
    );
  }
}
        const linkedPenalty = await c.query(`
      SELECT id
      FROM pokereza_penalty_settlements
      WHERE result_id=$1
      LIMIT 1
    `,[id]);

    if (linkedPenalty.rowCount) {
      throw new Error(
        'Нельзя редактировать результат, через который уже погашалась часть штрафа. Сначала требуется отдельная безопасная операция отмены.'
      );
    }
    const before = old.rows[0];

const fieldSize =
  Number(before.tournament_field_size) ||
  Number(before.field_size);

const tourK =
  Number(before.tournament_tour_k) ||
  Number(before.tour_k) ||
  1;

const points = calculateAwardedPoints(
  place,
  fieldSize,
  tourK,
  Number(before.reentry_count || 0),
  Number(before.addon_count || 0)
);

if (!points) {
  throw new Error(
    'Некорректное место, количество игроков или коэффициент.'
  );
}

const delta = points - Number(before.points_awarded);
const seasonDelta =
  before.season_id != null
    ? points - Number(before.season_points_awarded || 0)
    : 0;

if (before.season_id != null) {
  await applySeasonPointsDelta(
    c,
    before.season_id,
    before.telegram_id,
    seasonDelta
  );
}
await setBalanceHistoryContext(c, {
  description: `Корректировка результата турнира: ${before.tournament_name}`,
  tournamentId: Number(before.tournament_id),
  tournamentName: before.tournament_name,
  place: Number(place),
  details: {
    operation: 'result_edited',
    previous_place: Number(before.place),
    new_place: Number(place),
    previous_points: Number(before.points_awarded),
    new_points: points,
    delta_points: delta
  }
});

await c.query(
  'UPDATE pokereza_users SET rating_pts=GREATEST(0,rating_pts+$1),updated_at=NOW() WHERE telegram_id=$2',
  [delta,before.telegram_id]
);
    const updated=await c.query(`
  UPDATE pokereza_results
  SET place=$1,
      field_size=$2,
      tour_k=$3,
           points_awarded=$4,
      gross_points_awarded=$4,
      season_points_awarded=CASE
        WHEN season_id IS NOT NULL THEN $4
        ELSE season_points_awarded
      END,
      created_by=$5,
      created_at=NOW()
  WHERE id=$6
  RETURNING *
`,[
  Number(place),
  Number(fieldSize),
  Number(tourK),
  points,
  req.tgUser.id,
  id
]);
  await writeAudit(
  c,
  req.tgUser.id,
  'result.updated',
  'result',
  id,
  before.telegram_id,
  {
    tournament_id:before.tournament_id,
    tournament_name:before.tournament_name,
    before:{
      id:before.id,
      tournament_id:before.tournament_id,
      telegram_id:before.telegram_id,
      place:before.place,
      field_size:before.field_size,
      tour_k:Number(before.tour_k),
      points_awarded:Number(before.points_awarded),
      season_id:before.season_id,
      season_points_awarded:Number(before.season_points_awarded || 0),
      created_by:before.created_by
    },
    after:{
      id:Number(id),
      tournament_id:before.tournament_id,
      telegram_id:before.telegram_id,
      place:Number(place),
      field_size:Number(fieldSize),
      tour_k:Number(tourK),
      points_awarded:points,
      season_id:before.season_id,
      season_points_awarded:before.season_id != null ? points : Number(before.season_points_awarded || 0),
      created_by:String(req.tgUser.id)
    }
  }
);
    await recalculateTournamentChipResults(
  c,
  before.tournament_id
);
            const performanceStats = await recalculateTournamentPerformance(
      c,
      before.tournament_id
    );
    await c.query('COMMIT');     res.json({       ok: true,       result: updated.rows[0],       performanceStats     });
  } catch(e) { await c.query('ROLLBACK'); res.status(400).json({ok:false,error:e.message}); }
  finally { c.release(); }
});
app.delete('/api/results/:id', telegramAuth, requireAppAdmin, async (req,res) => {
  const id=String(req.params.id), c=await pgPool.connect();
  try {
    await c.query('BEGIN');
    const old=await c.query(`   SELECT     r.*,   t.series_id,  t.name AS tournament_name   FROM pokereza_results r   JOIN pokereza_tournaments t     ON t.id = r.tournament_id   WHERE r.id = $1   FOR UPDATE OF t, r `, [id]);
    if(!old.rowCount) throw new Error('Результат не найден.');
    const seriesId = old.rows[0].series_id;

if (seriesId != null) {
  const seriesStatus = await c.query(
    'SELECT status FROM pokereza_series WHERE id=$1',
    [seriesId]
  );

  if (seriesStatus.rows[0]?.status === 'completed') {
    throw new Error(
      'Нельзя удалить результат: серия этого турнира уже завершена.'
    );
  }
}
        const linkedPenalty = await c.query(`
      SELECT s.id,s.penalty_id,s.amount
      FROM pokereza_penalty_settlements s
      WHERE s.result_id=$1 AND s.currency='PTS'
      FOR UPDATE
    `,[id]);

    for (const settlement of linkedPenalty.rows) {
      const penalty = await c.query(`
        SELECT id,unpaid_pts,deducted_pts,unpaid_tj
        FROM pokereza_penalties
        WHERE id=$1
        FOR UPDATE
      `,[settlement.penalty_id]);

      if (!penalty.rowCount) {
        throw new Error('Связанный штраф не найден. Удаление остановлено.');
      }

      await c.query(`
        UPDATE pokereza_penalties
        SET unpaid_pts=unpaid_pts+$1,
            deducted_pts=GREATEST(0,deducted_pts-$1),
            status=CASE
              WHEN unpaid_pts+$1=0 AND unpaid_tj=0
              THEN 'closed'
              ELSE 'active'
            END,
            updated_at=NOW()
        WHERE id=$2
      `,[settlement.amount,settlement.penalty_id]);

      await writeAudit(
        c,req.tgUser.id,'penalty.settlement.reversed',
        'penalty',settlement.penalty_id,
        old.rows[0].telegram_id,{
          currency:'PTS',
          amount:Number(settlement.amount),
          result_id:Number(id)
        }
      );

      await c.query(
        'DELETE FROM pokereza_penalty_settlements WHERE id=$1',
        [settlement.id]
      );
    }
const r=old.rows[0];
if (r.season_id != null) {
  await applySeasonPointsDelta(
    c,
    r.season_id,
    r.telegram_id,
    -Number(r.season_points_awarded || 0)
  );
}
await setBalanceHistoryContext(c, {
  description: `Отмена результата турнира: ${r.tournament_name}`,
  tournamentId: Number(r.tournament_id),
  tournamentName: r.tournament_name,
  place: Number(r.place),
  details: {
    operation: 'result_deleted',
    previous_place: Number(r.place),
    removed_points: Number(r.points_awarded)
  }
});

await c.query(
  'UPDATE pokereza_users SET rating_pts=GREATEST(0,rating_pts-$1),updated_at=NOW() WHERE telegram_id=$2',
  [r.points_awarded,r.telegram_id]
);
    await writeAudit(c,req.tgUser.id,'result.deleted','result',id,r.telegram_id,{tournament_id:r.tournament_id,tournament_name:r.tournament_name,place:r.place,field_size:r.field_size,points_awarded:Number(r.points_awarded),before:{...r,points_awarded:Number(r.points_awarded),tour_k:Number(r.tour_k)}});
    await c.query('DELETE FROM pokereza_results WHERE id=$1',[id]);
    await recalculateTournamentChipResults(
  c,
  r.tournament_id
);
           const performanceStats = await recalculateTournamentPerformance(
      c,
      r.tournament_id
    );

    await c.query('COMMIT');

    res.json({
      ok: true,
      performanceStats
    });
  } catch(e) { await c.query('ROLLBACK'); res.status(400).json({ok:false,error:e.message}); }
  finally { c.release(); }
});
app.post('/api/results', telegramAuth, requireAppAdmin, async (req,res) => {
  const {
    tournamentId,
    telegramId,
    place,
    penaltyId,
    penaltyDeductionPts
  } = req.body || {};

  if (
    !tournamentId ||
    !telegramId ||
    !Number.isInteger(Number(place)) ||
    Number(place) < 1
  ) {
    return res.status(400).json({
      ok:false,
      error:'Проверь турнир, игрока и занятое место.'
    });
  }

  const deduction = Number(penaltyDeductionPts || 0);

  if (!Number.isSafeInteger(deduction) || deduction < 0) {
    return res.status(400).json({
      ok:false,
      error:'Некорректная сумма погашения штрафа.'
    });
  }

  if ((deduction > 0) !== !!penaltyId) {
    return res.status(400).json({
      ok:false,
      error:'Для погашения штрафа необходимо передать его ID и сумму.'
    });
  }

  const c = await pgPool.connect();

  try {
    await c.query('BEGIN');

    const t = await c.query(`
   SELECT id,name,players,tour_k,season_id,series_id
FROM pokereza_tournaments
WHERE id=$1
FOR UPDATE
    `,[tournamentId]);

    if (!t.rowCount) throw new Error('Турнир не найден.');
    const seriesId = t.rows[0].series_id;

if (seriesId != null) {
  const seriesStatus = await c.query(
    'SELECT status FROM pokereza_series WHERE id=$1',
    [seriesId]
  );

  if (seriesStatus.rows[0]?.status === 'completed') {
    throw new Error(
      'Нельзя добавить результат: серия этого турнира уже завершена.'
    );
  }
}

    const fieldSize = Number(t.rows[0].players);
    const tourK = Number(t.rows[0].tour_k) || 1;
    const purchaseTotals = await c.query(`
      SELECT
        COUNT(*) FILTER (WHERE purchase_type='reentry')::INTEGER AS reentry_count,
        COUNT(*) FILTER (WHERE purchase_type='addon')::INTEGER AS addon_count
      FROM pokereza_tournament_purchases
      WHERE tournament_id=$1
        AND status='active'
    `,[tournamentId]);

    const reentryCount = Number(
      purchaseTotals.rows[0].reentry_count || 0
    );

    const addonCount = Number(
      purchaseTotals.rows[0].addon_count || 0
    );
    const grossPoints = calculateAwardedPoints(
  place,
  fieldSize,
  tourK,
  reentryCount,
  addonCount
);

    if (!grossPoints) {
      throw new Error(
        'Место не соответствует количеству участников турнира.'
      );
    }

    if (deduction > grossPoints) {
      throw new Error(
        'Сумма погашения штрафа не может превышать начисление за результат.'
      );
    }

    const u = await c.query(`
      SELECT telegram_id,rating_pts
      FROM pokereza_users
      WHERE telegram_id=$1
      FOR UPDATE
    `,[String(telegramId)]);

    if (!u.rowCount) {
      throw new Error(
        'Игрок не найден. Сначала он должен войти в Mini App через Telegram.'
      );
    }

    const registration = await c.query(`
      SELECT status
      FROM pokereza_tournament_registrations
      WHERE tournament_id=$1 AND telegram_id=$2
      FOR UPDATE
    `,[tournamentId,String(telegramId)]);

    if (
      !registration.rowCount ||
      registration.rows[0].status !== 'registered'
    ) {
      throw new Error(
        'Результат можно внести только участнику, который записан на этот турнир и получил основное место.'
      );
    }

    const prev = await c.query(`
      SELECT *
      FROM pokereza_results
      WHERE tournament_id=$1 AND telegram_id=$2
      FOR UPDATE
    `,[tournamentId,String(telegramId)]);

    let result;
    let appliedPenalty = null;

    // Если результат уже существует, повторно погашать штраф нельзя.
    if (prev.rowCount) {
      const before = prev.rows[0];

      const previousSettlement = await c.query(`
        SELECT id
        FROM pokereza_penalty_settlements
        WHERE result_id=$1
        LIMIT 1
      `,[before.id]);

      if (
        deduction > 0 ||
        Number(before.penalty_deducted_pts || 0) > 0 ||
        previousSettlement.rowCount
      ) {
        throw new Error(
          'У этого результата уже есть история погашения штрафа. Изменение через повторное сохранение запрещено.'
        );
      }

      const delta = grossPoints - Number(before.points_awarded);
      const seasonDelta =
  before.season_id != null
    ? grossPoints - Number(before.season_points_awarded || 0)
    : 0;

if (before.season_id != null) {
  await applySeasonPointsDelta(
    c,
    before.season_id,
    telegramId,
    seasonDelta
  );
}
await setBalanceHistoryContext(c, {
  description: `Изменение результата турнира: ${t.rows[0].name}`,
  tournamentId: Number(tournamentId),
  tournamentName: t.rows[0].name,
  place: Number(place),
  details: {
    operation: 'result_updated',
    previous_place: Number(before.place),
    new_place: Number(place),
    previous_points: Number(before.points_awarded),
    new_points: grossPoints,
    delta_points: delta
  }
});
      await c.query(`
        UPDATE pokereza_users
        SET rating_pts=GREATEST(0,rating_pts+$1),
            updated_at=NOW()
        WHERE telegram_id=$2
      `,[delta,String(telegramId)]);

      result = await c.query(`
  UPDATE pokereza_results
  SET place=$1,
      field_size=$2,
      tour_k=$3,
      reentry_count=$4,
      addon_count=$5,
      points_awarded=$6,
      gross_points_awarded=$6,
            season_points_awarded=CASE
        WHEN season_id IS NOT NULL THEN $6
        ELSE season_points_awarded
      END,
      penalty_id=NULL,
      penalty_deducted_pts=0,
      created_by=$7,
      created_at=NOW()
  WHERE id=$8
  RETURNING *
`,[
  Number(place),
  fieldSize,
  tourK,
  reentryCount,
  addonCount,
  grossPoints,
  req.tgUser.id,
  before.id
]);

      await writeAudit(
        c,req.tgUser.id,'result.updated',
        'result',before.id,String(telegramId),{
          tournament_id:tournamentId,
          tournament_name:t.rows[0].name,
         before:{
  id:Number(before.id),
  tournament_id:before.tournament_id,
  telegram_id:before.telegram_id,
  place:Number(before.place),
  field_size:Number(before.field_size),
  tour_k:Number(before.tour_k),
  points_awarded:Number(before.points_awarded),
  season_id:before.season_id,
  season_points_awarded:Number(before.season_points_awarded || 0),
  created_by:before.created_by
},
after:{
  id:Number(before.id),
  tournament_id:before.tournament_id,
  telegram_id:before.telegram_id,
  place:Number(place),
  field_size:fieldSize,
  tour_k:tourK,
  points_awarded:grossPoints,
  season_id:before.season_id,
  season_points_awarded:before.season_id != null ? grossPoints : Number(before.season_points_awarded || 0),
  created_by:String(req.tgUser.id)
}
        }
      );

    } else {
      let netPoints = grossPoints;

      if (deduction > 0) {
        const penalty = await c.query(`
          SELECT *
          FROM pokereza_penalties
          WHERE id=$1
            AND telegram_id=$2
            AND status='active'
          FOR UPDATE
        `,[penaltyId,String(telegramId)]);

        if (!penalty.rowCount) {
          throw new Error(
            'Активный штраф этого игрока не найден.'
          );
        }

        const p = penalty.rows[0];

        if (Number(p.unpaid_pts) < deduction) {
          throw new Error(
            'Остаток PTS штрафа уже изменился. Обнови данные и попробуй снова.'
          );
        }

        netPoints = grossPoints - deduction;

        appliedPenalty = p;
      }
      const resultSeasonId = t.rows[0].season_id ?? null;

if (resultSeasonId != null) {
  await applySeasonPointsDelta(
    c,
    resultSeasonId,
    telegramId,
    netPoints
  );
}
await setBalanceHistoryContext(c, {
  description: `Результат турнира: ${t.rows[0].name}`,
  tournamentId: Number(tournamentId),
  tournamentName: t.rows[0].name,
  place: Number(place),
  details: {
    place: Number(place),
    gross_points: grossPoints,
    penalty_deduction: deduction,
    net_points: netPoints
  }
});
      await c.query(`
        UPDATE pokereza_users
        SET rating_pts=rating_pts+$1,
            updated_at=NOW()
        WHERE telegram_id=$2
      `,[netPoints,String(telegramId)]);

      result = await c.query(`
  INSERT INTO pokereza_results (
  tournament_id,telegram_id,place,
  field_size,tour_k,
  reentry_count,addon_count,
  points_awarded,gross_points_awarded,
  penalty_id,penalty_deducted_pts,created_by,
  season_id,season_points_awarded
)
VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
  RETURNING *
`,[
  tournamentId,
  String(telegramId),
  Number(place),
  fieldSize,
  tourK,
  reentryCount,
  addonCount,
  netPoints,
  grossPoints,
  appliedPenalty ? appliedPenalty.id : null,
  deduction,
  req.tgUser.id,
          resultSeasonId,
  resultSeasonId != null ? netPoints : 0
]);

      if (appliedPenalty) {
        await c.query(`
          UPDATE pokereza_penalties
          SET unpaid_pts=unpaid_pts-$1,
              deducted_pts=deducted_pts+$1,
              status=CASE
                WHEN unpaid_pts-$1=0 AND unpaid_tj=0
                THEN 'closed'
                ELSE 'active'
              END,
              updated_at=NOW()
          WHERE id=$2
        `,[deduction,appliedPenalty.id]);

        await c.query(`
          INSERT INTO pokereza_penalty_settlements (
            penalty_id,result_id,currency,amount,created_by
          )
          VALUES($1,$2,'PTS',$3,$4)
        `,[
          appliedPenalty.id,
          result.rows[0].id,
          deduction,
          req.tgUser.id
        ]);

        await writeAudit(
          c,req.tgUser.id,'penalty.settled',
          'penalty',appliedPenalty.id,String(telegramId),{
            currency:'PTS',
            amount:deduction,
            result_id:Number(result.rows[0].id),
            tournament_id:tournamentId,
            tournament_name:t.rows[0].name,
            remaining_pts:Number(appliedPenalty.unpaid_pts)-deduction
          }
        );
      }

      await writeAudit(
        c,req.tgUser.id,'result.created',
        'result',result.rows[0].id,String(telegramId),{
          tournament_id:tournamentId,
          tournament_name:t.rows[0].name,
          place:Number(place),
          field_size:fieldSize,
          gross_points_awarded:grossPoints,
          points_awarded:netPoints,
          penalty_id:appliedPenalty ? Number(appliedPenalty.id) : null,
          penalty_deducted_pts:deduction
        }
      );
    }
    await recalculateTournamentChipResults(
      c,
      tournamentId
    );
            const performanceStats = await recalculateTournamentPerformance(
      c,
      tournamentId
    );
    await c.query('COMMIT');

    res.json({
      ok:true,
      points_awarded:Number(result.rows[0].points_awarded),
      gross_points_awarded:grossPoints,
      penalty_deducted_pts:deduction,
      result:result.rows[0],
      performanceStats
    });

  } catch(e) {
    await c.query('ROLLBACK');
    res.status(400).json({ok:false,error:e.message});
  } finally {
    c.release();
  }
});
// ---------------- ШТРАФЫ И УВЕДОМЛЕНИЯ ----------------

const penaltyReasons = [
  'Нарушение правил турнира',
  'Неспортивное поведение',
  'Иные нарушения'
];

// Список непогашенных штрафов игрока.
app.get('/api/admin/players/:telegramId/penalties',
  telegramAuth, requireAppAdmin, async (req,res) => {
    const id = String(req.params.telegramId);

 const q = await pgPool.query(`
  SELECT p.*
  FROM pokereza_penalties p
  WHERE p.telegram_id=$1
  ORDER BY p.created_at DESC
`,[id]);
    res.json({
      ok:true,
      penalties:q.rows.map(p => ({
        ...p,
        amount_pts:Number(p.amount_pts),
        amount_tj:Number(p.amount_tj),
        deducted_pts:Number(p.deducted_pts),
        deducted_tj:Number(p.deducted_tj),
        unpaid_pts:Number(p.unpaid_pts),
        unpaid_tj:Number(p.unpaid_tj)
      }))
    });
  }
);

// Назначение штрафа и немедленное списание доступных балансов.
app.post('/api/admin/penalties',
  telegramAuth, requireAppAdmin, async (req,res) => {

    const telegramId = String(req.body?.telegramId || '').trim();
    const tournamentId = String(req.body?.tournamentId || '').trim();
    const reason = String(req.body?.reason || '').trim();
    const amountPts = Number(req.body?.amountPts ?? 0);
    const amountTj = Number(req.body?.amountTj ?? 0);

    if (!telegramId || !tournamentId)
      return res.status(400).json({ok:false,error:'Выбери игрока и турнир.'});

    if (!penaltyReasons.includes(reason))
      return res.status(400).json({ok:false,error:'Выбери основание штрафа.'});

    if (
      !Number.isSafeInteger(amountPts) || amountPts < 0 ||
      !Number.isSafeInteger(amountTj) || amountTj < 0 ||
      amountPts + amountTj <= 0
    ) {
      return res.status(400).json({
        ok:false,
        error:'Укажи корректную сумму PTS и/или TJ.'
      });
    }

    const c = await pgPool.connect();

    try {
      await c.query('BEGIN');

      const player = await c.query(`
        SELECT telegram_id,rating_pts,balance_tj
        FROM pokereza_users
        WHERE telegram_id=$1
        FOR UPDATE
      `,[telegramId]);

      if (!player.rowCount) throw new Error('Игрок не найден.');

     const tournament = await c.query(
  'SELECT id,name FROM pokereza_tournaments WHERE id=$1',
  [tournamentId]
);

if (!tournament.rowCount) {
  throw new Error('Выбранный турнир не найден.');
}

const tournamentName = tournament.rows[0].name;

const ptsBefore = Number(player.rows[0].rating_pts);
const tjBefore = Number(player.rows[0].balance_tj);

const deductedPts = Math.min(ptsBefore, amountPts);
const deductedTj = Math.min(tjBefore, amountTj);

const unpaidPts = amountPts - deductedPts;
const unpaidTj = amountTj - deductedTj;
await setBalanceHistoryContext(c, {
  description: `Штраф: ${reason}`,
  tournamentId: Number(tournamentId),
  tournamentName,
  details: {
    penalty: true,
    reason,
    amount_pts: deductedPts,
    amount_tj: deductedTj
  }
});
await c.query(`
  UPDATE pokereza_users
  SET rating_pts=rating_pts-$1,
      balance_tj=balance_tj-$2,
      updated_at=NOW()
  WHERE telegram_id=$3
`, [deductedPts, deductedTj, telegramId]);

const penalty = await c.query(`
  INSERT INTO pokereza_penalties (
    telegram_id,tournament_id,tournament_name,reason,
    amount_pts,amount_tj,
    deducted_pts,deducted_tj,
    unpaid_pts,unpaid_tj,created_by
  )
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
  RETURNING *
`, [
  telegramId,
  Number(tournamentId),
  tournamentName,
  reason,
  amountPts,
  amountTj,
  deductedPts,
  deductedTj,
  unpaidPts,
  unpaidTj,
  req.tgUser.id
]);

const p = penalty.rows[0];
      const payload = {
        penalty_id:Number(p.id),
        tournament_name:tournamentName,
        reason,
        amount_pts:amountPts,
        amount_tj:amountTj,
        deducted_pts:deductedPts,
        deducted_tj:deductedTj,
        unpaid_pts:unpaidPts,
        unpaid_tj:unpaidTj
      };

      await c.query(`
        INSERT INTO pokereza_notifications
          (telegram_id,penalty_id,type,payload)
        VALUES($1,$2,'penalty.created',$3::jsonb)
      `,[telegramId,p.id,JSON.stringify(payload)]);

      await writeAudit(
        c,req.tgUser.id,'penalty.created',
        'penalty',p.id,telegramId,{
          ...payload,
          balance_before:{rating_pts:ptsBefore,balance_tj:tjBefore},
          balance_after:{
            rating_pts:ptsBefore-deductedPts,
            balance_tj:tjBefore-deductedTj
          }
        }
      );

      await c.query('COMMIT');

      res.status(201).json({
        ok:true,
        penalty:{
          ...p,
          amount_pts:amountPts,
          amount_tj:amountTj,
          deducted_pts:deductedPts,
          deducted_tj:deductedTj,
          unpaid_pts:unpaidPts,
          unpaid_tj:unpaidTj
        }
      });

    } catch(e) {
      await c.query('ROLLBACK');
      res.status(400).json({ok:false,error:e.message});
    } finally {
      c.release();
    }
  }
);

// Ручное погашение остатка штрафа организатором.
// Для PTS основное погашение будет происходить через сохранение результата.
app.post('/api/admin/penalties/:id/settle',
  telegramAuth, requireAppAdmin, async (req,res) => {

    const id = String(req.params.id);
    const currency = String(req.body?.currency || '');
    const amount = Number(req.body?.amount);

    if (currency !== 'TJ' ||
        !Number.isSafeInteger(amount) || amount <= 0) {
      return res.status(400).json({
        ok:false,error:'Укажи валюту и положительную целую сумму.'
      });
    }

    const c = await pgPool.connect();

    try {
      await c.query('BEGIN');

      const penalty = await c.query(`
        SELECT * FROM pokereza_penalties
        WHERE id=$1 AND status='active'
        FOR UPDATE
      `,[id]);

      if (!penalty.rowCount) throw new Error('Активный штраф не найден.');

      const p = penalty.rows[0];
      const field = currency === 'PTS' ? 'unpaid_pts' : 'unpaid_tj';
      const balanceField = currency === 'PTS' ? 'rating_pts' : 'balance_tj';

      const unpaid = Number(p[field]);

      if (unpaid <= 0) throw new Error('У этого штрафа нет остатка по выбранной валюте.');

      const user = await c.query(`
        SELECT ${balanceField} AS balance
        FROM pokereza_users
        WHERE telegram_id=$1
        FOR UPDATE
      `,[p.telegram_id]);

      const balance = Number(user.rows[0].balance);
      const actual = Math.min(amount,unpaid,balance);

      if (actual <= 0) throw new Error('На балансе игрока недостаточно средств.');
await setBalanceHistoryContext(c, {
  description: `Погашение штрафа: ${p.reason || 'без указания причины'}`,
  tournamentId: p.tournament_id == null ? null : Number(p.tournament_id),
  tournamentName: p.tournament_name || null,
  details: {
    operation: 'penalty_settled',
    penalty_id: Number(p.id),
    currency,
    amount: actual
  }
});
      await c.query(`
        UPDATE pokereza_users
        SET ${balanceField}=${balanceField}-$1,updated_at=NOW()
        WHERE telegram_id=$2
      `,[actual,p.telegram_id]);

      await c.query(`
        UPDATE pokereza_penalties
        SET ${field}=${field}-$1,
            deducted_${currency.toLowerCase()}=deducted_${currency.toLowerCase()}+$1,
            status=CASE
              WHEN unpaid_pts - CASE WHEN $2='PTS' THEN $1 ELSE 0 END = 0
               AND unpaid_tj - CASE WHEN $2='TJ' THEN $1 ELSE 0 END = 0
              THEN 'closed' ELSE 'active' END,
            updated_at=NOW()
        WHERE id=$3
      `,[actual,currency,id]);

      await c.query(`
        INSERT INTO pokereza_penalty_settlements
          (penalty_id,currency,amount,created_by)
        VALUES($1,$2,$3,$4)
      `,[id,currency,actual,req.tgUser.id]);

      await writeAudit(c,req.tgUser.id,'penalty.settled',
        'penalty',id,p.telegram_id,{
          currency,amount:actual,
          tournament_id:p.tournament_id
        });

      await c.query('COMMIT');

      res.json({ok:true,settled:actual});

    } catch(e) {
      await c.query('ROLLBACK');
      res.status(400).json({ok:false,error:e.message});
    } finally {
      c.release();
    }
  }
);

// Уведомления игрока.
app.get('/api/my-notifications', telegramAuth, async (req,res) => {
  const q = await pgPool.query(`
    SELECT id,type,payload,is_read,created_at
    FROM pokereza_notifications
    WHERE telegram_id=$1
    ORDER BY created_at DESC,id DESC
  `,[String(req.tgUser.id)]);

  res.json({ok:true,notifications:q.rows});
});

// Отметить одно уведомление прочитанным.
app.post('/api/my-notifications/:id/read', telegramAuth, async (req,res) => {
  const q = await pgPool.query(`
    UPDATE pokereza_notifications
    SET is_read=TRUE,read_at=NOW()
    WHERE id=$1 AND telegram_id=$2
    RETURNING id
  `,[req.params.id,String(req.tgUser.id)]);

  if (!q.rowCount)
    return res.status(404).json({ok:false,error:'Уведомление не найдено.'});

  res.json({ok:true});
});
app.get('/api/achievements', telegramAuth, async (req,res) => {
const q = await pgPool.query(`
  SELECT id,name,description,reward_tj,type,tournament_id
  FROM pokereza_achievements
  WHERE active=TRUE
    AND type='achievement'
  ORDER BY id
`);
  res.json({ok:true,achievements:q.rows});
});
const POKEREZA_TASK_TYPES = [
  {
    code: 'ordinary',
    name: 'Обычное задание',
    reward: 100
  },
  {
    code: 'special',
    name: 'Особое задание',
    reward: 200
  },
  {
    code: 'challenge',
    name: 'Challenge',
    reward: 400
  }
];

async function ensureTournamentTaskTypes(db, tournamentId) {
  for (const task of POKEREZA_TASK_TYPES) {
    await db.query(`
      INSERT INTO pokereza_achievements
        (name, reward_tj, type, tournament_id, task_code, active)
      VALUES ($1, $2, 'task', $3, $4, TRUE)
      ON CONFLICT (tournament_id, task_code)
      WHERE type='task' AND task_code IS NOT NULL
      DO UPDATE SET
        name=EXCLUDED.name,
        reward_tj=EXCLUDED.reward_tj,
        active=TRUE
    `, [
      task.name,
      task.reward,
      tournamentId,
      task.code
    ]);
  }
}
app.get('/api/tasks', telegramAuth, requireAppAdmin, async (req, res) => {
  const tournamentId = String(req.query.tournamentId || '');

  if (!/^\d+$/.test(tournamentId)) {
    return res.status(400).json({
      ok: false,
      error: 'Выбери турнир для загрузки заданий.'
    });
  }

  await ensureTournamentTaskTypes(pgPool, tournamentId);

  const q = await pgPool.query(`
    SELECT id, name, reward_tj, type, tournament_id, task_code
    FROM pokereza_achievements
    WHERE active=TRUE
      AND type='task'
      AND tournament_id=$1
      AND task_code IS NOT NULL
    ORDER BY CASE task_code
      WHEN 'ordinary' THEN 1
      WHEN 'special' THEN 2
      WHEN 'challenge' THEN 3
      ELSE 99
    END
  `, [tournamentId]);

  res.json({
    ok: true,
    tasks: q.rows
  });
});

app.post('/api/achievements', telegramAuth, requireAppAdmin, async (req,res) => {
  const {   name,   description = '',   reward,   type = 'achievement',   tournamentId = null } = req.body || {};  const cleanDescription = String(description || '').trim();

  const cleanName = String(name || '').trim();
  const cleanType = type === 'task' ? 'task' : 'achievement';
  const linkedTournament = tournamentId ? String(tournamentId) : null;

  if (!cleanName) {
    return res.status(400).json({ok:false,error:'Укажи название.'});
  }

  if (cleanType === 'task' && !linkedTournament) {
    return res.status(400).json({
      ok:false,
      error:'Для задания необходимо выбрать турнир.'
    });
  }

  if (cleanType === 'achievement' && linkedTournament) {
    return res.status(400).json({
      ok:false,
      error:'Постоянное достижение не должно быть привязано к турниру.'
    });
  }
if (linkedTournament) {
  const tournamentCheck = await pgPool.query(
    'SELECT id FROM pokereza_tournaments WHERE id=$1',
    [linkedTournament]
  );

  if (!tournamentCheck.rowCount) {
    return res.status(404).json({
      ok:false,
      error:'Выбранный турнир не найден.'
    });
  }
}const q = await pgPool.query(`
  INSERT INTO pokereza_achievements
    (name,description,reward_tj,type,tournament_id)
  VALUES($1,$2,$3,$4,$5)
  RETURNING id,name,description,reward_tj,type,tournament_id
`, [
  cleanName,
  cleanDescription || null,
  Math.max(0,Number(reward)||0),
  cleanType,
  linkedTournament
]);

  res.status(201).json({ok:true,achievement:q.rows[0]});
});

app.put('/api/achievements/:id', telegramAuth, requireAppAdmin, async (req,res) => {
  const {   name,   description = '',   reward,   type,   tournamentId = null } = req.body || {};  const cleanDescription = String(description || '').trim();

  const cleanName = String(name || '').trim();
  const cleanType = type === 'task' ? 'task' : 'achievement';
  const linkedTournament = tournamentId ? String(tournamentId) : null;

  if (!cleanName) {
    return res.status(400).json({ok:false,error:'Укажи название.'});
  }

  if (cleanType === 'task' && !linkedTournament) {
    return res.status(400).json({
      ok:false,
      error:'Для задания необходимо выбрать турнир.'
    });
  }

  if (cleanType === 'achievement' && linkedTournament) {
    return res.status(400).json({
      ok:false,
      error:'Достижение не должно быть привязано к турниру.'
    });
  }
if (linkedTournament) {
  const tournamentCheck = await pgPool.query(
    'SELECT id FROM pokereza_tournaments WHERE id=$1',
    [linkedTournament]
  );

  if (!tournamentCheck.rowCount) {
    return res.status(404).json({
      ok:false,
      error:'Выбранный турнир не найден.'
    });
  }
}
  const existing = await pgPool.query(`
  SELECT id,type,tournament_id
  FROM pokereza_achievements
  WHERE id=$1 AND active=TRUE
`,[req.params.id]);

if (!existing.rowCount) {
  return res.status(404).json({
    ok:false,
    error:'Запись не найдена.'
  });
}

if (
  existing.rows[0].type !== cleanType ||
  String(existing.rows[0].tournament_id || '') !==
    String(linkedTournament || '')
) {
  const awarded = await pgPool.query(`
    SELECT id
    FROM pokereza_user_achievements
    WHERE achievement_id=$1
    LIMIT 1
  `,[req.params.id]);

  if (awarded.rowCount) {
    return res.status(409).json({
      ok:false,
      error:'Нельзя менять тип или турнир у уже выданной награды.'
    });
  }
}
  const q = await pgPool.query(`
   UPDATE pokereza_achievements
SET name=$1,
    description=$2,
    reward_tj=$3,
    type=$4,
    tournament_id=$5
WHERE id=$6 AND active=TRUE
RETURNING id,name,description,reward_tj,type,tournament_id`, 
                             [
  cleanName,
  cleanDescription || null,
  Math.max(0,Number(reward)||0),
  cleanType,
  linkedTournament,
  req.params.id
]);
  if (!q.rowCount) {
    return res.status(404).json({
      ok:false,error:'Запись не найдена.'
    });
  }

  res.json({ok:true,achievement:q.rows[0]});
});

app.delete('/api/achievements/:id', telegramAuth, requireAppAdmin, async (req,res) => {
  const q = await pgPool.query(`
    UPDATE pokereza_achievements
    SET active=FALSE
    WHERE id=$1
  `,[req.params.id]);

  res.json({ok:true});
});
app.post('/api/achievements/award', telegramAuth, requireAppAdmin, async (req, res) => {
  const {
    telegramId,
    achievementIds,
    taskCounts = {},
    tournamentId,
    penaltyId,
    penaltyDeductionTj,
    type = 'achievement'
  } = req.body || {};

  const targetId = String(telegramId || '');

  const ids = [...new Set(
    (Array.isArray(achievementIds) ? achievementIds : [])
      .map(Number)
      .filter(Number.isSafeInteger)
  )];

  const linkedTournament =
    tournamentId == null || tournamentId === ''
      ? null
      : String(tournamentId);

  if (type !== 'task' && type !== 'achievement') {
    return res.status(400).json({
      ok: false,
      error: 'Неизвестный тип награды.'
    });
  }

  const awardType = type;

  if (awardType === 'achievement' && linkedTournament) {
    return res.status(400).json({
      ok: false,
      error: 'Достижения начисляются без привязки к турниру.'
    });
  }

  if (awardType === 'task' && !linkedTournament) {
    return res.status(400).json({
      ok: false,
      error: 'Для начисления задания необходимо выбрать турнир.'
    });
  }

  const safeTaskCounts =
    taskCounts && typeof taskCounts === 'object' && !Array.isArray(taskCounts)
      ? taskCounts
      : {};

  const normalizedTaskCounts = {};
  let totalTaskCount = 0;

  for (const task of POKEREZA_TASK_TYPES) {
    const count = Number(safeTaskCounts[task.code] ?? 0);

    if (!Number.isSafeInteger(count) || count < 0 || count > 1000) {
      return res.status(400).json({
        ok: false,
        error: 'Проверь количество выполненных заданий.'
      });
    }

    normalizedTaskCounts[task.code] = count;
    totalTaskCount += count;
  }

  const unknownCodes = Object.keys(safeTaskCounts).filter(
    code => !POKEREZA_TASK_TYPES.some(task => task.code === code)
  );

  if (unknownCodes.length) {
    return res.status(400).json({
      ok: false,
      error: 'Передан неизвестный тип задания.'
    });
  }

  if (awardType === 'task' && ids.length) {
    return res.status(400).json({
      ok: false,
      error: 'Задания и достижения начисляются отдельно.'
    });
  }

  if (awardType === 'achievement' && totalTaskCount > 0) {
    return res.status(400).json({
      ok: false,
      error: 'Задания и достижения начисляются отдельно.'
    });
  }

  if (
    !targetId ||
    (awardType === 'task' ? totalTaskCount === 0 : !ids.length)
  ) {
    return res.status(400).json({
      ok: false,
      error: awardType === 'task'
        ? 'Укажи количество выполненных заданий.'
        : 'Выбери хотя бы одно достижение.'
    });
  }

  const deduction = Number(penaltyDeductionTj || 0);
  const selectedPenaltyId = penaltyId ? String(penaltyId) : null;

  if (
    !Number.isSafeInteger(deduction) ||
    deduction < 0 ||
    ((deduction > 0) !== !!selectedPenaltyId)
  ) {
    return res.status(400).json({
      ok: false,
      error: 'Некорректные данные погашения штрафа TJ.'
    });
  }

  const c = await pgPool.connect();

  try {
    await c.query('BEGIN');
const tournament = linkedTournament
      ? await c.query(
         `SELECT id,name,series_id
 FROM pokereza_tournaments
 WHERE id=$1
 FOR UPDATE`,
          [linkedTournament]
        )
      : { rowCount: 0, rows: [] };

    if (linkedTournament && !tournament.rowCount) {
      throw new Error('Выбранный турнир не найден.');
    }
if (
  awardType === 'task' &&
  tournament.rows[0].series_id != null
) {
  const seriesStatus = await c.query(
    'SELECT status FROM pokereza_series WHERE id=$1',
    [tournament.rows[0].series_id]
  );

  if (seriesStatus.rows[0]?.status === 'completed') {
    throw new Error(
      'Нельзя начислить задание: серия этого турнира уже завершена.'
    );
  }
}
    const tournamentName = tournament.rows[0]?.name || null;
    
    const user = await c.query(
      `SELECT telegram_id, balance_tj
       FROM pokereza_users
       WHERE telegram_id=$1
       FOR UPDATE`,
      [targetId]
    );

    if (!user.rowCount) {
      throw new Error('Игрок не найден в базе зарегистрированных пользователей.');
    }

    

    const achievementNames = [];
    const achievementAwardIds = [];
    const definitionIds = [];

    let total = 0;
    let awarded = 0;
    let duplicates = 0;

    if (awardType === 'task') {
      await ensureTournamentTaskTypes(c, linkedTournament);

      const selectedCodes = POKEREZA_TASK_TYPES
        .filter(task => normalizedTaskCounts[task.code] > 0)
        .map(task => task.code);

      const definitions = await c.query(`
        SELECT id, name, reward_tj, task_code
        FROM pokereza_achievements
        WHERE active=TRUE
          AND type='task'
          AND tournament_id=$1
          AND task_code=ANY($2::text[])
      `, [linkedTournament, selectedCodes]);

      const definitionsByCode = new Map(
        definitions.rows.map(row => [row.task_code, row])
      );

      for (const task of POKEREZA_TASK_TYPES) {
        const count = normalizedTaskCounts[task.code];

        if (!count) continue;

        const definition = definitionsByCode.get(task.code);

        if (!definition) {
          throw new Error('Не удалось найти выбранный тип задания.');
        }

        const reward = Number(definition.reward_tj);

        for (let i = 0; i < count; i++) {
          const award = await c.query(`
            INSERT INTO pokereza_user_achievements
              (achievement_id, telegram_id, tournament_id, awarded_by, reward_tj)
            VALUES ($1, $2, $3, $4, $5)
            RETURNING id
          `, [
            definition.id,
            targetId,
            linkedTournament,
            req.tgUser.id,
            reward
          ]);

          achievementAwardIds.push(Number(award.rows[0].id));
          definitionIds.push(Number(definition.id));
          achievementNames.push(definition.name);

          total += reward;
          awarded++;
        }
      }
    } else {
      for (const id of ids) {
        const a = await c.query(`
          SELECT id, name, reward_tj, type, tournament_id
          FROM pokereza_achievements
          WHERE id=$1 AND active=TRUE
        `, [id]);

        if (!a.rowCount) {
          throw new Error('Одно из выбранных достижений не найдено или отключено.');
        }

        if (a.rows[0].type !== 'achievement') {
          throw new Error('Тип выбранной награды не совпадает с типом начисления.');
        }

        const already = await c.query(`
          SELECT id
          FROM pokereza_user_achievements
          WHERE achievement_id=$1
            AND telegram_id=$2
            AND tournament_id IS NOT DISTINCT FROM $3
          LIMIT 1
        `, [id, targetId, linkedTournament]);

        if (already.rowCount) {
          duplicates++;
          continue;
        }

        const reward = Number(a.rows[0].reward_tj);

        const award = await c.query(`
          INSERT INTO pokereza_user_achievements
            (achievement_id, telegram_id, tournament_id, awarded_by, reward_tj)
          VALUES ($1, $2, $3, $4, $5)
          RETURNING id
        `, [
          id,
          targetId,
          linkedTournament,
          req.tgUser.id,
          reward
        ]);

        achievementAwardIds.push(Number(award.rows[0].id));
        definitionIds.push(Number(id));
        achievementNames.push(a.rows[0].name);

        total += reward;
        awarded++;
      }
    }

    if (awarded === 0) {
      throw new Error(
        awardType === 'task'
          ? 'Не удалось начислить задания.'
          : 'Эти достижения уже начислялись игроку. Баланс не изменён.'
      );
    }

    if (deduction > total) {
      throw new Error('Сумма списания не может превышать начисление TJ.');
    }

    let appliedPenalty = null;

    if (deduction > 0) {
      const penaltyQuery = await c.query(`
        SELECT *
        FROM pokereza_penalties
        WHERE id=$1
          AND telegram_id=$2
          AND status='active'
        FOR UPDATE
      `, [selectedPenaltyId, targetId]);

      if (!penaltyQuery.rowCount) {
        throw new Error('Активный штраф TJ не найден.');
      }

      appliedPenalty = penaltyQuery.rows[0];

      if (Number(appliedPenalty.unpaid_tj) < deduction) {
        throw new Error('Остаток штрафа TJ изменился. Обнови данные и повтори операцию.');
      }
    }

    const netReward = total - deduction;

    const taskSummary = POKEREZA_TASK_TYPES
      .filter(task => normalizedTaskCounts[task.code] > 0)
      .map(task => `${task.name} ×${normalizedTaskCounts[task.code]}`)
      .join(', ');

    const awardLabel = awarded === 1 ? 'достижение' : 'достижения';

    const historyDescription = awardType === 'task'
      ? `Награда за задания: ${taskSummary}`
      : `Награда за ${awardLabel}`;

    await setBalanceHistoryContext(c, {
      description: deduction > 0
        ? `${historyDescription} за вычетом погашения штрафа`
        : historyDescription,
      tournamentId: linkedTournament == null
        ? null
        : Number(linkedTournament),
      tournamentName,
      details: {
        award_type: awardType,
        operation: awardType === 'task'
          ? 'tasks_awarded'
          : 'achievements_awarded',
        award_ids: definitionIds,
        award_names: achievementNames,
        task_counts: awardType === 'task'
          ? normalizedTaskCounts
          : null,
        gross_reward_tj: total,
        penalty_deduction_tj: deduction,
        net_reward_tj: netReward,
        penalty_id: appliedPenalty
          ? Number(appliedPenalty.id)
          : null
      }
    });

    const updated = await c.query(`
      UPDATE pokereza_users
      SET balance_tj=balance_tj+$1,
          updated_at=NOW()
      WHERE telegram_id=$2
      RETURNING balance_tj
    `, [netReward, targetId]);

    let settlementId = null;

    if (deduction > 0) {
      const updatedPenalty = await c.query(`
        UPDATE pokereza_penalties
        SET unpaid_tj=unpaid_tj-$1,
            deducted_tj=deducted_tj+$1,
            status=CASE
              WHEN unpaid_pts=0 AND unpaid_tj-$1=0
              THEN 'closed'
              ELSE 'active'
            END,
            updated_at=NOW()
        WHERE id=$2
        RETURNING unpaid_tj
      `, [deduction, selectedPenaltyId]);

      const settlement = await c.query(`
        INSERT INTO pokereza_penalty_settlements
          (penalty_id, currency, amount, created_by)
        VALUES ($1, 'TJ', $2, $3)
        RETURNING id
      `, [selectedPenaltyId, deduction, req.tgUser.id]);

      settlementId = Number(settlement.rows[0].id);

      await writeAudit(
        c,
        req.tgUser.id,
        'penalty.settled',
        'penalty',
        selectedPenaltyId,
        targetId,
        {
          currency: 'TJ',
          amount: deduction,
          settlement_id: settlementId,
          source: 'tj.awarded',
          remaining_tj: Number(updatedPenalty.rows[0].unpaid_tj),
          tournament_id: linkedTournament,
          tournament_name: tournamentName
        }
      );
    }

    await writeAudit(
      c,
      req.tgUser.id,
      'tj.awarded',
      awardType,
      linkedTournament,
      targetId,
      {
        award_type: awardType,
        tournament_id: linkedTournament,
        tournament_name: tournamentName,
        award_ids: definitionIds,
        award_record_ids: achievementAwardIds,
        award_names: achievementNames,
        task_counts: awardType === 'task'
          ? normalizedTaskCounts
          : null,
        gross_reward_tj: total,
        reward_tj: netReward,
        penalty_id: appliedPenalty
          ? Number(appliedPenalty.id)
          : null,
        penalty_settlement_id: settlementId,
        penalty_deducted_tj: deduction,
        awarded_count: awarded,
        duplicate_count: duplicates,
        balance_before: Number(user.rows[0].balance_tj),
        balance_after: Number(updated.rows[0].balance_tj)
      }
    );

    await c.query('COMMIT');

    res.json({
      ok: true,
      gross_reward_tj: total,
      reward_tj: netReward,
      penalty_deducted_tj: deduction,
      balance_tj: Number(updated.rows[0].balance_tj),
      awarded_count: awarded,
      duplicate_count: duplicates
    });

  } catch (e) {
    await c.query('ROLLBACK');
    res.status(400).json({
      ok: false,
      error: e.message
    });
  } finally {
    c.release();
  }
});
app.get('/api/my-achievements', telegramAuth, async (req,res) => {
  const q = await pgPool.query(`
    SELECT
      ua.id AS award_id,
      ua.achievement_id,
      ua.tournament_id,
      ua.reward_tj,
      ua.created_at,
      a.name,
      a.type
    FROM pokereza_user_achievements ua
    JOIN pokereza_achievements a
      ON a.id=ua.achievement_id
    WHERE ua.telegram_id=$1
    ORDER BY ua.created_at DESC,ua.id DESC
  `,[String(req.tgUser.id)]);

  res.json({ok:true,awards:q.rows});
});
app.get('/api/my-results', telegramAuth, async (req,res) => { const q=await pgPool.query(`SELECT r.*,t.name AS tournament_name,t.start_time FROM pokereza_results r JOIN pokereza_tournaments t ON t.id=r.tournament_id WHERE r.telegram_id=$1 ORDER BY r.created_at DESC`,[req.tgUser.id]);res.json({ok:true,results:q.rows}); });

// Безопасный серверный откат: только при совпадении текущего состояния с состоянием
// после исходной операции. Все проверки и изменения выполняются в одной транзакции.
app.post('/api/admin/audit-log/:id/rollback', telegramAuth, requireAppAdmin, async (req,res) => {
  const c=await pgPool.connect();
  try {
    await c.query('BEGIN');
    const aq=await c.query(`SELECT * FROM pokereza_audit_log WHERE id=$1 FOR UPDATE`,[req.params.id]);
    if(!aq.rowCount) throw new Error('Запись журнала не найдена.');
    const a=aq.rows[0], d=a.details||{};
    if(a.rollback_status==='rolled_back') throw new Error('Эта операция уже отменена.');
    const prior=await c.query('SELECT id FROM pokereza_audit_log WHERE rollback_of=$1 LIMIT 1',[a.id]);
    if(prior.rowCount) throw new Error('Для этой операции уже существует запись об отмене.');
    let description='';
const chipRecalcTournamentId =
  d.tournament_id ??
  d.before?.tournament_id ??
  null;

if (
  ['result.created','result.updated','result.deleted'].includes(a.action) &&
  chipRecalcTournamentId != null
) {
  const tournamentLock = await c.query(
    `SELECT id
     FROM pokereza_tournaments
     WHERE id=$1
     FOR UPDATE`,
    [chipRecalcTournamentId]
  );

  if (!tournamentLock.rowCount) {
    throw new Error('Турнир для пересчёта фишек не найден.');
  }
}
if(
  a.action==='registration.created' ||
  a.action==='registration.admin_created'
) {
  const rid = Number(d.registration_id);
  if (!rid) throw new Error('В записи регистрации нет ID строки.');

  // Блокируем турнир, чтобы параллельная регистрация
  // не изменила очередь во время отката.
  const tournament = await c.query(
    'SELECT id,name FROM pokereza_tournaments WHERE id=$1 FOR UPDATE',
    [a.entity_id]
  );
  if (!tournament.rowCount) throw new Error('Турнир уже удалён.');

  // Если после исходной операции были другие действия
  // с регистрациями этого турнира, откат запрещается.
  const later = await c.query(
    `SELECT id FROM pokereza_audit_log
     WHERE id>$1 AND entity_type='registration' AND entity_id=$2
     LIMIT 1`,
    [a.id,String(a.entity_id)]
  );
  if (later.rowCount) {
    throw new Error(
      'После этой записи уже были операции с участниками или очередью. Сначала необходимо отменить последующие операции.'
    );
  }

  const reg = await c.query(
    `SELECT * FROM pokereza_tournament_registrations
     WHERE id=$1 AND tournament_id=$2 AND telegram_id=$3
     FOR UPDATE`,
    [rid,a.entity_id,a.target_telegram_id]
  );

  if (
    !reg.rowCount ||
    reg.rows[0].status !== d.status ||
    Number(reg.rows[0].queue_position || 0) !== Number(d.queue_position || 0)
  ) {
    throw new Error('Запись участника уже изменилась или отсутствует.');
  }

  const wasMain = reg.rows[0].status === 'registered';

  await c.query(
    'DELETE FROM pokereza_tournament_registrations WHERE id=$1',
    [rid]
  );

  // Если освободилось основное место, переводим туда
  // первого участника листа ожидания.
  if (wasMain) {
    const next = await c.query(
      `SELECT id,telegram_id FROM pokereza_tournament_registrations
       WHERE tournament_id=$1 AND status='waitlist'
       ORDER BY queue_position ASC,registered_at ASC,id ASC
       LIMIT 1 FOR UPDATE`,
      [a.entity_id]
    );

    if (next.rowCount) {
      await c.query(
        `UPDATE pokereza_tournament_registrations
         SET status='registered',queue_position=NULL,updated_at=NOW()
         WHERE id=$1`,
        [next.rows[0].id]
      );

      await writeAudit(
        c,req.tgUser.id,'registration.promoted',
        'registration',a.entity_id,next.rows[0].telegram_id,
        {
          tournament_id:a.entity_id,
          tournament_name:tournamentName,
          reason:'Освободилось место после отмены ручной записи'
        }
      );
    }
  }

  // Перенумеровываем оставшуюся очередь без пропусков.
  await c.query(
    `WITH ordered AS (
       SELECT id,
         ROW_NUMBER() OVER(
           ORDER BY queue_position ASC,registered_at ASC,id ASC
         )::int AS pos
       FROM pokereza_tournament_registrations
       WHERE tournament_id=$1 AND status='waitlist'
     )
     UPDATE pokereza_tournament_registrations r
     SET queue_position=ordered.pos,updated_at=NOW()
     FROM ordered
     WHERE r.id=ordered.id`,
    [a.entity_id]
  );

  description = a.action==='registration.admin_created'
    ? 'Отменена ручная запись игрока организатором'
    : 'Отменена регистрация игрока';
    } else if(a.action==='tournament.created') {
      const later=await c.query(`SELECT id FROM pokereza_audit_log WHERE id>$1 AND entity_type='tournament' AND entity_id=$2 LIMIT 1`,[a.id,String(a.entity_id)]);
      if(later.rowCount) throw new Error('После создания турнир уже изменялся. Сначала нужно отменить последующие операции.');
      const deps=await c.query(`SELECT
        (SELECT COUNT(*) FROM pokereza_tournament_registrations WHERE tournament_id=$1)::int AS registrations,
        (SELECT COUNT(*) FROM pokereza_results WHERE tournament_id=$1)::int AS results,
        (SELECT COUNT(*) FROM pokereza_user_achievements WHERE tournament_id=$1)::int AS awards`,[a.entity_id]);
      if(Number(deps.rows[0].registrations)+Number(deps.rows[0].results)+Number(deps.rows[0].awards)>0) throw new Error('У турнира уже есть регистрации, результаты или награды. Удаление через откат запрещено.');
      const del=await c.query('DELETE FROM pokereza_tournaments WHERE id=$1 RETURNING id',[a.entity_id]);
      if(!del.rowCount) throw new Error('Турнир уже удалён.');
      description='Удалён созданный турнир без связанных данных';
    } else if(a.action==='result.created') {
      const later=await c.query(`SELECT id FROM pokereza_audit_log WHERE id>$1 AND target_telegram_id=$2 AND action IN ('result.created','result.updated','result.deleted','player.stats.updated','tournament.deleted','audit.rollback') LIMIT 1`,[a.id,String(a.target_telegram_id)]); if(later.rowCount) throw new Error('После начисления PTS этому игроку были другие операции. Откат запрещён.');
      const q=await c.query('SELECT * FROM pokereza_results WHERE id=$1 FOR UPDATE',[a.entity_id]);
      if(!q.rowCount) throw new Error('Результат уже отсутствует. Откат не требуется или состояние изменилось.');
      const r=q.rows[0];
        const penaltySettlement = await c.query(
        'SELECT id FROM pokereza_penalty_settlements WHERE result_id=$1 LIMIT 1',
        [r.id]
      );

      if (penaltySettlement.rowCount) {
        throw new Error(
          'Результат связан с погашением штрафа. Используй удаление результата, чтобы восстановить остаток штрафа.'
        );
      }
  if (r.season_id != null) {
  await applySeasonPointsDelta(
    c,
    r.season_id,
    r.telegram_id,
    -Number(r.season_points_awarded || 0)
  );
}
      if(String(r.telegram_id)!==String(a.target_telegram_id)||Number(r.points_awarded)!==Number(d.points_awarded)||Number(r.place)!==Number(d.place)) throw new Error('Результат изменён после исходной операции. Сначала разберись с последующими изменениями.');
      await setBalanceHistoryContext(c, {   description: `Отмена начисления PTS за результат турнира: ${d.tournament_name || 'Турнир'}`,   tournamentId: Number(r.tournament_id),   tournamentName: d.tournament_name || null,   place: Number(r.place),   details: {     operation: 'rollback_result_created',     original_audit_id: Number(a.id),     removed_points: Number(r.points_awarded)   } });  await c.query(   'UPDATE pokereza_users SET rating_pts=rating_pts-$1,updated_at=NOW() WHERE telegram_id=$2 AND rating_pts >= $1',   [Number(r.points_awarded),r.telegram_id] );
      await c.query('DELETE FROM pokereza_results WHERE id=$1',[r.id]); description='Удалён результат и списаны начисленные PTS';
    } else if(a.action==='result.updated') {
      const later=await c.query(`SELECT id FROM pokereza_audit_log WHERE id>$1 AND target_telegram_id=$2 AND action IN ('result.created','result.updated','result.deleted','player.stats.updated','tournament.deleted','audit.rollback') LIMIT 1`,[a.id,String(a.target_telegram_id)]); if(later.rowCount) throw new Error('После изменения PTS этого игрока были другие операции. Откат запрещён.');
      const q=await c.query('SELECT * FROM pokereza_results WHERE id=$1 FOR UPDATE',[a.entity_id]);
      if(!q.rowCount||!d.before||!d.after) throw new Error('Недостаточно снимка результата для безопасного отката.');
      const r=q.rows[0], after=d.after, before=d.before;
       if (   Number(r.place) !== Number(after.place) ||   Number(r.field_size) !== Number(after.field_size) ||   Number(r.points_awarded) !== Number(after.points_awarded) ||   String(r.season_id ?? null) !== String(after.season_id ?? null) ||   Number(r.season_points_awarded || 0) !==     Number(after.season_points_awarded || 0) ) {   throw new Error(     'После изменения результат или его сезонные данные уже изменились. Откат запрещён.'   ); }
      const delta=Number(before.points_awarded)-Number(after.points_awarded);
const beforeSeasonId = before.season_id ?? null;
const afterSeasonId = after.season_id ?? null;

if (
  String(beforeSeasonId) !== String(afterSeasonId)
) {
  throw new Error(
    'Историческая привязка результата к сезону изменилась. Автоматический откат запрещён.'
  );
}

if (beforeSeasonId != null) {
  const seasonDelta =
    Number(before.season_points_awarded || 0) -
    Number(after.season_points_awarded || 0);

  await applySeasonPointsDelta(
    c,
    beforeSeasonId,
    r.telegram_id,
    seasonDelta
  );
}
if (delta !== 0) {
  await setBalanceHistoryContext(c, {
    description: `Откат корректировки результата турнира: ${d.tournament_name || 'Турнир'}`,
    tournamentId: Number(r.tournament_id),
    tournamentName: d.tournament_name || null,
    place: Number(before.place),
    details: {
      operation: 'rollback_result_updated',
      original_audit_id: Number(a.id),
      previous_points: Number(after.points_awarded),
      restored_points: Number(before.points_awarded),
      delta_points: delta
    }
  });
}

if(delta<0) {
  await c.query(
    'UPDATE pokereza_users SET rating_pts=rating_pts+$1,updated_at=NOW() WHERE telegram_id=$2',
    [Math.abs(delta),r.telegram_id]
  );
} else if(delta>0) {
  const u=await c.query(
    'UPDATE pokereza_users SET rating_pts=rating_pts-$1,updated_at=NOW() WHERE telegram_id=$2 AND rating_pts >= $1',
    [delta,r.telegram_id]
  );
  if(!u.rowCount) throw new Error('Недостаточно текущих PTS для обратного начисления.');
}
      await c.query(`   UPDATE pokereza_results   SET place=$1,       field_size=$2,       tour_k=$3,       points_awarded=$4,       season_id=$5,       season_points_awarded=$6,       created_by=$7   WHERE id=$8 `,[   before.place,   before.field_size,   before.tour_k,   before.points_awarded,   beforeSeasonId,   Number(before.season_points_awarded || 0),   before.created_by,   r.id ]); description='Восстановлены прежнее место и начисление PTS';
    } else if(a.action==='result.deleted') {
      const later=await c.query(`SELECT id FROM pokereza_audit_log WHERE id>$1 AND target_telegram_id=$2 AND action IN ('result.created','result.updated','result.deleted','player.stats.updated','tournament.deleted','audit.rollback') LIMIT 1`,[a.id,String(a.target_telegram_id)]);
      if(later.rowCount) throw new Error('После удаления PTS этого игрока были другие операции. Восстановление запрещено, чтобы не затронуть последующие начисления.');
      const b=d.before;
      if(!b||!b.id||!b.tournament_id||!b.telegram_id) throw new Error('Эта старая запись не содержит полного снимка удалённого результата.');
  if (
  Number(b.penalty_deducted_pts || 0) > 0 ||
  b.penalty_id
) {
  throw new Error(
    'Нельзя восстановить результат через общий откат: он участвовал в погашении штрафа. Остаток штрафа уже восстановлен при удалении результата.'
  );
}
      const exists=await c.query('SELECT id FROM pokereza_results WHERE id=$1 OR (tournament_id=$2 AND telegram_id=$3)',[b.id,b.tournament_id,b.telegram_id]);
      if(exists.rowCount) throw new Error('Для игрока уже существует результат этого турнира. Восстановление создало бы дубликат.');
      await c.query(`   INSERT INTO pokereza_results (     id,tournament_id,telegram_id,place,     field_size,tour_k,points_awarded,     created_by,created_at,     season_id,season_points_awarded   )   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) `,[   b.id,   b.tournament_id,   b.telegram_id,   b.place,   b.field_size,   b.tour_k,   b.points_awarded,   b.created_by,   b.created_at,   b.season_id ?? null,   Number(b.season_points_awarded || 0) ]);
  if (b.season_id != null) {
  await applySeasonPointsDelta(
    c,
    b.season_id,
    b.telegram_id,
    Number(b.season_points_awarded || 0)
  );
}    
  await setBalanceHistoryContext(c, {   description: `Восстановление PTS после отмены удаления результата: ${b.tournament_name || 'Турнир'}`,   tournamentId: Number(b.tournament_id),   tournamentName: b.tournament_name || null,   place: Number(b.place),   details: {     operation: 'rollback_result_deleted',     original_audit_id: Number(a.id),     restored_points: Number(b.points_awarded)   } });  const u=await c.query(   'UPDATE pokereza_users SET rating_pts=rating_pts+$1,updated_at=NOW() WHERE telegram_id=$2',   [Number(b.points_awarded),b.telegram_id] );
      if(!u.rowCount) throw new Error('Игрок для восстановления не найден.');
      await c.query(`SELECT setval(pg_get_serial_sequence('pokereza_results','id'),GREATEST((SELECT COALESCE(MAX(id),1) FROM pokereza_results),1))`); description='Восстановлен удалённый результат и начислены PTS';
    } else if(a.action==='player.stats.updated') {
      const later=await c.query(`SELECT id FROM pokereza_audit_log WHERE id>$1 AND target_telegram_id=$2 AND action IN ('result.created','result.updated','result.deleted','player.stats.updated','tj.awarded','audit.rollback') LIMIT 1`,[a.id,String(a.target_telegram_id)]); if(later.rowCount) throw new Error('После изменения статистики были другие операции с балансом или результатами. Откат запрещён.');
      const q=await c.query('SELECT rating_pts,balance_tj,wins_override FROM pokereza_users WHERE telegram_id=$1 FOR UPDATE',[a.target_telegram_id]);
      if(!q.rowCount||!d.before||!d.after) throw new Error('Нет полного снимка статистики.');
      const now=q.rows[0], after=d.after;
      if(Number(now.rating_pts)!==Number(after.rating_pts)||Number(now.balance_tj)!==Number(after.balance_tj)||Number(now.wins_override)!==Number(after.wins_override)) throw new Error('Статистика менялась после этой операции. Откат запрещён.');
      await setBalanceHistoryContext(c, {   description: 'Откат ручной корректировки баланса организатором',   details: {     operation: 'rollback_player_stats',     original_audit_id: Number(a.id),     previous_pts: Number(after.rating_pts),     restored_pts: Number(d.before.rating_pts),     delta_pts: Number(d.before.rating_pts) - Number(after.rating_pts),     previous_tj: Number(after.balance_tj),     restored_tj: Number(d.before.balance_tj),     delta_tj: Number(d.before.balance_tj) - Number(after.balance_tj)   } });  await c.query(   'UPDATE pokereza_users SET rating_pts=$1,balance_tj=$2,wins_override=$3,updated_at=NOW() WHERE telegram_id=$4',   [d.before.rating_pts,d.before.balance_tj,d.before.wins_override,a.target_telegram_id] ); description='Восстановлены прежние PTS, TJ и количество побед';
    } else if(a.action==='tj.awarded') {
      const later=await c.query(`   SELECT id   FROM pokereza_audit_log   WHERE id>$1     AND target_telegram_id=$2     AND action IN (       'tj.awarded',       'penalty.settled', 'penalty.settlement.reversed',      'player.stats.updated',       'tournament.deleted',       'audit.rollback'     )   LIMIT 1 `, [a.id,String(a.target_telegram_id)]);
      if(later.rowCount) throw new Error('После начисления были другие операции с балансом игрока. Откат TJ запрещён.');
      const q=await c.query('SELECT balance_tj FROM pokereza_users WHERE telegram_id=$1 FOR UPDATE',[a.target_telegram_id]);
      if(!q.rowCount||d.balance_after===undefined) throw new Error('Нет данных для безопасного отката начисления TJ.');
      if(Number(q.rows[0].balance_tj)!==Number(d.balance_after)) throw new Error('Баланс TJ изменился после начисления. Автоматический откат может затронуть другие операции, поэтому он запрещён.');
     const awardIds = Array.isArray(d.award_record_ids)
  ? d.award_record_ids
  : Array.isArray(d.achievement_award_ids)
    ? d.achievement_award_ids
    : [];

if (awardIds.length !== Number(d.awarded_count)) {
  throw new Error(
    'Для этой операции не сохранены точные ID выданных наград.'
  );
}

const del = await c.query(`
  DELETE FROM pokereza_user_achievements
  WHERE id=ANY($1::bigint[])
    AND telegram_id=$2
  RETURNING id
`,[awardIds,a.target_telegram_id]);

if (del.rowCount !== awardIds.length) {
  throw new Error(
    'Записи о наградах изменились. Откат остановлен.'
  );
}

const awardType = d.award_type === 'task' ? 'task' : 'achievement';

const awardLabel = awardType === 'task'
  ? 'задание'
  : 'достижение';

const awardLabelPlural = awardType === 'task'
  ? 'задания'
  : 'достижения';

await setBalanceHistoryContext(c, {
  description:
    `Отмена награды за ${Number(d.awarded_count) === 1
      ? awardLabel
      : awardLabelPlural}` +
    `${d.tournament_name ? `: ${d.tournament_name}` : ''}`,
  tournamentId: d.tournament_id == null
    ? null
    : Number(d.tournament_id),
  tournamentName: d.tournament_name || null,
  details: {
    operation: awardType === 'task'
      ? 'rollback_tasks_awarded'
      : 'rollback_achievements_awarded',
    original_audit_id: Number(a.id),
    removed_tj: Number(d.reward_tj),
    restored_penalty_tj: Number(d.penalty_deducted_tj || 0)
  }
});

await c.query(
  `UPDATE pokereza_users
   SET balance_tj=balance_tj-$1,updated_at=NOW()
   WHERE telegram_id=$2`,
  [Number(d.reward_tj),a.target_telegram_id]
);

description = awardType === 'task'
  ? 'Отменено начисление TJ и удалены связанные выдачи заданий'
  : 'Отменено начисление TJ и удалены связанные выдачи достижений';
      if (Number(d.penalty_deducted_tj || 0) > 0) {
        const settlementId = Number(d.penalty_settlement_id);
        const penaltyId = Number(d.penalty_id);

        if (!settlementId || !penaltyId) {
          throw new Error('Не найдены данные погашения штрафа для безопасного отката.');
        }

        const settlement = await c.query(`
          SELECT id,penalty_id,amount
          FROM pokereza_penalty_settlements
          WHERE id=$1
            AND penalty_id=$2
            AND currency='TJ'
          FOR UPDATE
        `, [settlementId,penaltyId]);

        if (!settlement.rowCount ||
            Number(settlement.rows[0].amount) !== Number(d.penalty_deducted_tj)) {
          throw new Error('Запись погашения штрафа изменилась. Откат запрещён.');
        }

    const restoredPenalty = await c.query(`
  UPDATE pokereza_penalties
  SET unpaid_tj=unpaid_tj+$1,
      deducted_tj=GREATEST(0,deducted_tj-$1),
      status=CASE
        WHEN unpaid_pts=0 AND unpaid_tj+$1=0 THEN 'closed'
        ELSE 'active'
      END,
      updated_at=NOW()
  WHERE id=$2
    AND telegram_id=$3
  RETURNING id
`, [
  Number(d.penalty_deducted_tj),
  penaltyId,
  a.target_telegram_id
]);

if (!restoredPenalty.rowCount) {
  throw new Error('Штраф не найден или принадлежит другому игроку. Откат остановлен.');
}

const deletedSettlement = await c.query(`
  DELETE FROM pokereza_penalty_settlements
  WHERE id=$1
    AND penalty_id=$2
    AND currency='TJ'
  RETURNING id
`, [settlementId,penaltyId]);

if (!deletedSettlement.rowCount) {
  throw new Error('Запись погашения штрафа не найдена. Откат остановлен.');
}
      }  
} else if(a.action==='penalty.created') {
      const penaltyId = Number(a.entity_id);
      const targetId = String(a.target_telegram_id || '');

      if (!penaltyId || !targetId) {
        throw new Error('В записи штрафа отсутствуют необходимые данные.');
      }

      // Блокируем профиль игрока и сам штраф.
      const user = await c.query(`
        SELECT rating_pts,balance_tj
        FROM pokereza_users
        WHERE telegram_id=$1
        FOR UPDATE
      `,[targetId]);

      if (!user.rowCount) {
        throw new Error('Игрок уже удалён. Откат штрафа отдельно не требуется.');
      }

      const penaltyQuery = await c.query(`
        SELECT *
        FROM pokereza_penalties
        WHERE id=$1 AND telegram_id=$2
        FOR UPDATE
      `,[penaltyId,targetId]);

      if (!penaltyQuery.rowCount) {
        throw new Error('Штраф уже отсутствует.');
      }

      const penalty = penaltyQuery.rows[0];

      if (penalty.status === 'cancelled') {
        throw new Error('Этот штраф уже отменён.');
      }

      // Нельзя отменять штраф, если по нему уже проводилось погашение.
      const settlements = await c.query(`
        SELECT id
        FROM pokereza_penalty_settlements
        WHERE penalty_id=$1
        LIMIT 1
      `,[penaltyId]);

      if (settlements.rowCount) {
        throw new Error(
          'По этому штрафу уже проводилось погашение. Сначала необходимо отменить связанные операции.'
        );
      }

      // Проверяем, не было ли после назначения штрафа других операций,
      // которые могли изменить баланс игрока или состояние штрафа.
      const later = await c.query(`
        SELECT id
        FROM pokereza_audit_log
        WHERE id>$1
          AND target_telegram_id=$2
          AND action IN (
            'penalty.created',
            'penalty.settled',
            'penalty.settlement.reversed',
            'result.created',
            'result.updated',
            'result.deleted',
            'player.stats.updated',
            'tj.awarded',
            'audit.rollback'
          )
        LIMIT 1
      `,[a.id,targetId]);

      if (later.rowCount) {
        throw new Error(
          'После назначения штрафа были другие операции с балансом или штрафами. Сначала отмени последующие операции.'
        );
      }

      const before = d.balance_before;
      const after = d.balance_after;

      if (!before || !after) {
        throw new Error('В журнале отсутствует снимок баланса для безопасного отката.');
      }

      const current = user.rows[0];

      // Баланс должен совпадать с состоянием сразу после назначения штрафа.
      if (
        Number(current.rating_pts) !== Number(after.rating_pts) ||
        Number(current.balance_tj) !== Number(after.balance_tj)
      ) {
        throw new Error(
          'Баланс игрока изменился после назначения штрафа. Автоматический откат запрещён.'
        );
      }
await setBalanceHistoryContext(c, {
  description: 'Возврат баланса при отмене штрафа',
  tournamentId: penalty.tournament_id == null ? null : Number(penalty.tournament_id),
  tournamentName: penalty.tournament_name || null,
  details: {
    operation: 'rollback_penalty_created',
    original_audit_id: Number(a.id),
    penalty_id: penaltyId,
    restored_pts: Number(before.rating_pts) - Number(after.rating_pts),
    restored_tj: Number(before.balance_tj) - Number(after.balance_tj)
  }
});
      // Возвращаем только реально списанные суммы.
      await c.query(`
        UPDATE pokereza_users
        SET rating_pts=$1,
            balance_tj=$2,
            updated_at=NOW()
        WHERE telegram_id=$3
      `,[
        Number(before.rating_pts),
        Number(before.balance_tj),
        targetId
      ]);

      // Отменяем штраф и обнуляем непогашенные остатки.
      await c.query(`
        UPDATE pokereza_penalties
        SET status='cancelled',
            unpaid_pts=0,
            unpaid_tj=0,
            updated_at=NOW()
        WHERE id=$1
      `,[penaltyId]);

      // Закрываем уведомление о назначении отменённого штрафа.
      await c.query(`
        UPDATE pokereza_notifications
        SET is_read=TRUE,
            read_at=COALESCE(read_at,NOW()),
            payload=payload || '{"cancelled":true}'::jsonb
        WHERE penalty_id=$1
      `,[penaltyId]);

      description =
        'Отменено назначение штрафа. Фактически списанные PTS и TJ возвращены игроку.';    

} else if (a.action === 'series.completed') {
  const seriesId = Number(d.series_id || a.entity_id);
  const seasonId = Number(d.season_id);
  const tournamentIds = Array.isArray(d.tournament_ids)
    ? d.tournament_ids.map(Number)
    : [];
  const rewards = Array.isArray(d.rewards) ? d.rewards : [];

  if (
    !Number.isSafeInteger(seriesId) || seriesId <= 0 ||
    !Number.isSafeInteger(seasonId) || seasonId <= 0 ||
    !tournamentIds.every(id => Number.isSafeInteger(id) && id > 0)
  ) {
    throw new Error(
      'В записи завершения серии отсутствует полный снимок для безопасного отката.'
    );
  }

  // Блокируем серию и проверяем её текущее состояние.
  const series = await c.query(`
    SELECT id,season_id,status,completed_at,completed_by
    FROM pokereza_series
    WHERE id=$1
    FOR UPDATE
  `, [seriesId]);

  if (
    !series.rowCount ||
    Number(series.rows[0].season_id) !== seasonId ||
    series.rows[0].status !== 'completed'
  ) {
    throw new Error('Серия уже изменилась или не находится в завершённом состоянии.');
  }

 

  // Блокируем все турниры серии в постоянном порядке.
  const tournaments = await c.query(`
    SELECT id
    FROM pokereza_tournaments
    WHERE series_id=$1
    ORDER BY id
    FOR UPDATE
  `, [seriesId]);

  const currentTournamentIds = tournaments.rows.map(
    row => Number(row.id)
  );

  if (
    currentTournamentIds.length !== tournamentIds.length ||
    currentTournamentIds.some(id => !tournamentIds.includes(id)) ||
    tournamentIds.some(id => !currentTournamentIds.includes(id))
  ) {
    throw new Error(
      'Состав турниров серии изменился после её завершения. Откат запрещён.'
    );
  }
 // После завершения сезона откат серии запрещён:
  // иначе пришлось бы менять уже зафиксированный снимок обнуления.
  const season = await c.query(`
    SELECT id,status,points_reset_at
    FROM pokereza_seasons
    WHERE id=$1
    FOR UPDATE
  `, [seasonId]);

  if (!season.rowCount || season.rows[0].points_reset_at) {
    throw new Error(
      'Сезон уже обнулён или недоступен. Безопасный откат наград серии невозможен.'
    );
  }
  // Проверяем, что результаты и задания не менялись после начисления.
  for (const reward of rewards) {
    const telegramId = String(reward.telegram_id || '');

    if (!telegramId) {
      throw new Error('В снимке наград отсутствует ID игрока.');
    }

    const totals = await c.query(`
      SELECT
        COALESCE((
          SELECT SUM(r.points_awarded)
          FROM pokereza_results r
          JOIN pokereza_tournaments t ON t.id=r.tournament_id
          WHERE t.series_id=$1 AND r.telegram_id=$2
        ),0)::BIGINT AS base_pts,

        (
          SELECT COUNT(DISTINCT r.tournament_id)
          FROM pokereza_results r
          JOIN pokereza_tournaments t ON t.id=r.tournament_id
          WHERE t.series_id=$1 AND r.telegram_id=$2
        )::INTEGER AS participations,

        COALESCE((
          SELECT SUM(ua.reward_tj)
          FROM pokereza_user_achievements ua
          JOIN pokereza_achievements ach ON ach.id=ua.achievement_id
          JOIN pokereza_tournaments t ON t.id=ua.tournament_id
          WHERE t.series_id=$1
            AND ua.telegram_id=$2
            AND ach.type='task'
        ),0)::BIGINT AS base_tj
    `, [seriesId, telegramId]);

    const currentTotals = totals.rows[0];

    if (
      Number(currentTotals.base_pts) !== Number(reward.base_pts) ||
      Number(currentTotals.base_tj) !== Number(reward.base_tj) ||
      Number(currentTotals.participations) !== Number(reward.participations)
    ) {
      throw new Error(
        `Результаты или задания игрока ${telegramId} изменились после завершения серии. Откат запрещён.`
      );
    }
  }

  // Проверяем точный состав записей о наградах.
  const rewardIds = rewards.map(row => Number(row.reward_id));

  if (
    rewardIds.some(id => !Number.isSafeInteger(id) || id <= 0) ||
    new Set(rewardIds).size !== rewardIds.length
  ) {
    throw new Error('В снимке серии отсутствуют корректные ID наград.');
  }

  const savedRewards = await c.query(`
    SELECT id,telegram_id,final_place,participations,
           base_pts,base_tj,coefficient,bonus_pts,bonus_tj
    FROM pokereza_series_rewards
    WHERE series_id=$1
    ORDER BY id
    FOR UPDATE
  `, [seriesId]);

  if (savedRewards.rowCount !== rewards.length) {
    throw new Error('Состав наград серии изменился. Откат запрещён.');
  }

  for (const reward of rewards) {
    const saved = savedRewards.rows.find(
      row => Number(row.id) === Number(reward.reward_id)
    );

    if (
      !saved ||
      String(saved.telegram_id) !== String(reward.telegram_id) ||
      Number(saved.final_place) !== Number(reward.final_place) ||
      Number(saved.participations) !== Number(reward.participations) ||
      Number(saved.base_pts) !== Number(reward.base_pts) ||
      Number(saved.base_tj) !== Number(reward.base_tj) ||
      Number(saved.coefficient) !== Number(reward.coefficient) ||
      Number(saved.bonus_pts) !== Number(reward.bonus_pts) ||
      Number(saved.bonus_tj) !== Number(reward.bonus_tj)
    ) {
      throw new Error('Запись награды игрока изменилась. Откат запрещён.');
    }
  }

  // Проверяем балансы всех игроков до внесения любых изменений.
  const lockedPlayers = new Map();

  for (const reward of rewards) {
    const telegramId = String(reward.telegram_id);
    const user = await c.query(`
      SELECT telegram_id,rating_pts,balance_tj,season_pts
      FROM pokereza_users
      WHERE telegram_id=$1
      FOR UPDATE
    `, [telegramId]);

    if (!user.rowCount || !reward.after) {
      throw new Error('Не найден игрок или снимок его баланса.');
    }

    const current = user.rows[0];

    if (
      Number(current.rating_pts) !== Number(reward.after.rating_pts) ||
      Number(current.balance_tj) !== Number(reward.after.balance_tj) ||
      Number(current.season_pts) !== Number(reward.after.season_pts)
    ) {
      throw new Error(
        `Баланс игрока ${telegramId} изменился после завершения серии. Откат запрещён.`
      );
    }

    lockedPlayers.set(telegramId, current);
  }

  // Отменяем только бонусы серии. Базовые турнирные начисления сохраняются.
  for (const reward of rewards) {
    const telegramId = String(reward.telegram_id);
    const bonusPts = Number(reward.bonus_pts);
    const bonusTj = Number(reward.bonus_tj);

    if (
      !Number.isSafeInteger(bonusPts) || bonusPts < 0 ||
      !Number.isSafeInteger(bonusTj) || bonusTj < 0
    ) {
      throw new Error('В снимке серии обнаружена некорректная сумма бонуса.');
    }

    await setBalanceHistoryContext(c, {
      description: `Отмена бонуса серии: ${d.series_name || 'Серия'}`,
      details: {
        operation: 'rollback_series_reward',
        series_id: seriesId,
        original_audit_id: Number(a.id),
        bonus_pts: bonusPts,
        bonus_tj: bonusTj
      }
    });

    if (bonusPts > 0) {
      await applySeasonPointsDelta(
        c,
        seasonId,
        telegramId,
        -bonusPts
      );
    }

    const updated = await c.query(`
      UPDATE pokereza_users
      SET
        rating_pts=rating_pts-$1,
        balance_tj=balance_tj-$2,
        updated_at=NOW()
      WHERE telegram_id=$3
        AND rating_pts >= $1
        AND balance_tj >= $2
      RETURNING telegram_id
    `, [bonusPts, bonusTj, telegramId]);

    if (!updated.rowCount) {
      throw new Error(
        `Не удалось безопасно отменить бонусы игрока ${telegramId}.`
      );
    }
  }

  // Закрываем уведомления о наградах, не удаляя историю.
  const notificationIds = rewards
    .map(row => Number(row.notification_id))
    .filter(id => Number.isSafeInteger(id) && id > 0);

  if (notificationIds.length) {
    const notifications = await c.query(`
      UPDATE pokereza_notifications
      SET
        is_read=TRUE,
        read_at=COALESCE(read_at,NOW()),
        payload=payload || '{"cancelled":true}'::jsonb
      WHERE id=ANY($1::bigint[])
        AND type='series.reward'
      RETURNING id
    `, [notificationIds]);

    if (notifications.rowCount !== notificationIds.length) {
      throw new Error(
        'Уведомления о наградах изменились. Откат остановлен.'
      );
    }
  }

  // Удаляем только проверенные записи наград.
  const deletedRewards = await c.query(`
    DELETE FROM pokereza_series_rewards
    WHERE series_id=$1
      AND id=ANY($2::bigint[])
    RETURNING id
  `, [seriesId, rewardIds]);

  if (deletedRewards.rowCount !== rewardIds.length) {
    throw new Error('Не удалось удалить все записи наград серии.');
  }

  // Возвращаем серии активный статус.
  await c.query(`
    UPDATE pokereza_series
    SET
      status='active',
      completed_at=NULL,
      completed_by=NULL,
      updated_at=NOW()
    WHERE id=$1
  `, [seriesId]);

  description =
    'Завершение серии отменено. Бонусные PTS и TJ возвращены, базовые начисления сохранены.';
} else if (a.action === 'triple_duel.awarded') {
  const duelId = Number(a.entity_id);
  const winnerId = String(d.winner_telegram_id || '');
  const loserIds = Array.isArray(d.loser_telegram_ids)
    ? d.loser_telegram_ids.map(String)
    : [];
  const stakeTj = Number(d.stake_tj);
  const ptsAwarded = Number(d.pts_awarded);
  const winnerTjAwarded = Number(d.winner_tj_awarded);
  const seasonId = Number(d.season_id);

  if (
    !Number.isSafeInteger(duelId) || duelId <= 0 ||
    !winnerId ||
    loserIds.length !== 2 ||
    loserIds.some(id => !id) ||
    new Set([winnerId, ...loserIds]).size !== 3 ||
    !Number.isSafeInteger(stakeTj) || stakeTj < 0 ||
    !Number.isSafeInteger(ptsAwarded) || ptsAwarded !== 60 ||
    !Number.isSafeInteger(winnerTjAwarded) ||
    winnerTjAwarded !== stakeTj * 2 ||
    !Number.isSafeInteger(seasonId) || seasonId <= 0
  ) {
    throw new Error(
      'В журнале отсутствуют корректные данные для отката Тройной дуэли.'
    );
  }

  const beforePlayers = d.before_players;
  const afterPlayers = d.after_players;
  const allPlayerIds = [winnerId, ...loserIds];

  if (
    !beforePlayers ||
    !afterPlayers ||
    allPlayerIds.some(id =>
      !beforePlayers[id] || !afterPlayers[id]
    )
  ) {
    throw new Error(
      'Нет контрольных балансов участников. Безопасный откат невозможен.'
    );
  }

  // Блокируем сезон до проверки его состояния.
  const seasonQuery = await c.query(`
    SELECT id,status,points_reset_at
    FROM pokereza_seasons
    WHERE id=$1
    FOR UPDATE
  `, [seasonId]);

  if (!seasonQuery.rowCount) {
    throw new Error('Сезон дуэли не найден. Откат запрещён.');
  }

  const season = seasonQuery.rows[0];

  if (
    season.status !== 'active' &&
    season.points_reset_at == null
  ) {
    throw new Error(
      'Сезон завершён, но ещё не обнулён. Откат дуэли временно запрещён.'
    );
  }

  // Проверяем, что запись дуэли всё ещё существует.
  const duelQuery = await c.query(`
    SELECT *
    FROM pokereza_triple_duels
    WHERE id=$1
    FOR UPDATE
  `, [duelId]);

  if (!duelQuery.rowCount) {
    throw new Error('Запись Тройной дуэли уже отсутствует.');
  }

  const duel = duelQuery.rows[0];

  if (
    String(duel.winner_telegram_id) !== winnerId ||
    String(duel.loser_one_telegram_id) !== loserIds[0] ||
    String(duel.loser_two_telegram_id) !== loserIds[1] ||
    Number(duel.stake_tj) !== stakeTj ||
    Number(duel.pts_awarded) !== ptsAwarded ||
    String(duel.season_id) !== String(seasonId)
  ) {
    throw new Error(
      'Данные дуэли изменились после начисления. Откат запрещён.'
    );
  }

  // Проверяем, что сезонные накопленные PTS не менялись.
  const seasonTotalQuery = await c.query(`
    SELECT points_awarded
    FROM pokereza_season_player_totals
    WHERE season_id=$1 AND telegram_id=$2
    FOR UPDATE
  `, [seasonId, winnerId]);

  const currentSeasonTotal = Number(
    seasonTotalQuery.rows[0]?.points_awarded || 0
  );

  if (
    !Number.isSafeInteger(Number(d.season_total_after)) ||
    currentSeasonTotal !== Number(d.season_total_after)
  ) {
    throw new Error(
      'Сезонные накопленные PTS победителя изменились после дуэли. Откат запрещён.'
    );
  }

  // Блокируем всех участников в одном порядке.
  const lockedPlayersQuery = await c.query(`
    SELECT telegram_id,balance_tj,rating_pts,season_pts
    FROM pokereza_users
    WHERE telegram_id=ANY($1::text[])
    ORDER BY telegram_id
    FOR UPDATE
  `, [allPlayerIds]);

  if (lockedPlayersQuery.rowCount !== 3) {
    throw new Error('Не удалось заблокировать всех участников дуэли.');
  }

  const currentPlayers = new Map(
    lockedPlayersQuery.rows.map(player => [
      String(player.telegram_id),
      player
    ])
  );

  // Сравниваем текущие значения с контрольным снимком после начисления.
  for (const telegramId of allPlayerIds) {
    const current = currentPlayers.get(telegramId);
    const expected = afterPlayers[telegramId];

    if (
      !current ||
      Number(current.rating_pts) !== Number(expected.rating_pts) ||
      Number(current.balance_tj) !== Number(expected.balance_tj)
    ) {
      throw new Error(
        `Баланс или PTS игрока ${telegramId} изменились после дуэли. Откат запрещён.`
      );
    }

    // До сезонного обнуления проверяем и текущий сезонный баланс.
    if (
      season.status === 'active' &&
      season.points_reset_at == null &&
      Number(current.season_pts) !== Number(expected.season_pts)
    ) {
      throw new Error(
        `Сезонные PTS игрока ${telegramId} изменились после дуэли. Откат запрещён.`
      );
    }
  }

  // Возвращаем сезонные накопленные PTS.
  await setBalanceHistoryContext(c, {
    description: 'Отмена победы в Тройной дуэли',
    details: {
      operation: 'rollback_triple_duel',
      duel_id: duelId,
      original_audit_id: Number(a.id),
      removed_season_pts: ptsAwarded
    }
  });

  await applySeasonPointsDelta(
    c,
    seasonId,
    winnerId,
    -ptsAwarded
  );

  // Снимаем с победителя общие PTS и выигранные TJ.
  await setBalanceHistoryContext(c, {
    description: 'Отмена победы в Тройной дуэли',
    details: {
      operation: 'rollback_triple_duel_winner',
      duel_id: duelId,
      original_audit_id: Number(a.id),
      removed_pts: ptsAwarded,
      removed_tj: winnerTjAwarded
    }
  });

  const winnerRollback = await c.query(`
    UPDATE pokereza_users
    SET rating_pts=rating_pts-$1,
        balance_tj=balance_tj-$2,
        updated_at=NOW()
    WHERE telegram_id=$3
      AND rating_pts >= $1
      AND balance_tj >= $2
    RETURNING telegram_id
  `, [ptsAwarded,winnerTjAwarded,winnerId]);

  if (!winnerRollback.rowCount) {
    throw new Error(
      'Не удалось безопасно снять награду с победителя.'
    );
  }

  // Возвращаем ставку первому проигравшему.
  if (stakeTj > 0) {
    await setBalanceHistoryContext(c, {
      description: 'Возврат ставки после отмены Тройной дуэли',
      details: {
        operation: 'rollback_triple_duel_bet',
        duel_id: duelId,
        original_audit_id: Number(a.id),
        restored_tj: stakeTj,
        winner_telegram_id: winnerId
      }
    });

    const loserOneRollback = await c.query(`
      UPDATE pokereza_users
      SET balance_tj=balance_tj+$1,
          updated_at=NOW()
      WHERE telegram_id=$2
      RETURNING telegram_id
    `, [stakeTj,loserIds[0]]);

    if (!loserOneRollback.rowCount) {
      throw new Error('Не удалось вернуть ставку первому проигравшему.');
    }

    // Возвращаем ставку второму проигравшему.
    await setBalanceHistoryContext(c, {
      description: 'Возврат ставки после отмены Тройной дуэли',
      details: {
        operation: 'rollback_triple_duel_bet',
        duel_id: duelId,
        original_audit_id: Number(a.id),
        restored_tj: stakeTj,
        winner_telegram_id: winnerId
      }
    });

    const loserTwoRollback = await c.query(`
      UPDATE pokereza_users
      SET balance_tj=balance_tj+$1,
          updated_at=NOW()
      WHERE telegram_id=$2
      RETURNING telegram_id
    `, [stakeTj,loserIds[1]]);

    if (!loserTwoRollback.rowCount) {
      throw new Error('Не удалось вернуть ставку второму проигравшему.');
    }
  }

  // Удаляем запись дуэли только после успешного возврата всех балансов.
  const deletedDuel = await c.query(`
    DELETE FROM pokereza_triple_duels
    WHERE id=$1
    RETURNING id
  `, [duelId]);

  if (!deletedDuel.rowCount) {
    throw new Error('Не удалось удалить запись отменённой дуэли.');
  }

  description =
    'Тройная дуэль отменена. Победителю сняты PTS и выигрыш TJ, обоим проигравшим возвращены ставки.';
} else {
  throw new Error('Для этой операции пока нет безопасного обработчика отката. Запись сохранена без изменений.');
}
if (
  ['result.created','result.updated','result.deleted'].includes(a.action) &&
  chipRecalcTournamentId != null
) {
  await recalculateTournamentChipResults(
    c,
    chipRecalcTournamentId
  );
}
    if (
  ['result.created','result.updated','result.deleted'].includes(a.action) &&
  chipRecalcTournamentId != null
) {
  await recalculateTournamentPerformance(
    c,
    chipRecalcTournamentId
  );
}
    await c.query(`UPDATE pokereza_audit_log SET rollback_status='rolled_back',rolled_back_at=NOW(),rolled_back_by=$1 WHERE id=$2`,[String(req.tgUser.id),a.id]);
    const rollbackAuditId=await writeAudit(c,req.tgUser.id,'audit.rollback','audit',a.id,a.target_telegram_id,{rollback_of:Number(a.id),original_action:a.action,description});
    await c.query('UPDATE pokereza_audit_log SET rollback_of=$1 WHERE id=$2',[a.id,rollbackAuditId]);
    await c.query('COMMIT');
    res.json({ok:true,rolled_back_id:Number(a.id),message:description});
  } catch(e) { await c.query('ROLLBACK'); res.status(400).json({ok:false,error:e.message}); }
  finally { c.release(); }
});

app.use('/api', (req,res)=>res.status(404).json({ok:false,error:'API endpoint not found.'}));
function shuffle(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }

  return array;
}

async function getSlots() {
  return slots.find({}).sort({ seat: 1 }).toArray();
}

async function getPlayers() {
  return players.find({}).sort({ seat: 1 }).toArray();
}

async function isDrawEnabled() {
  const setting = await config.findOne({ key: 'drawEnabled' });
  return setting?.value === true;
}

function drawKeyboard(enabled) {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback(
        enabled ? 'Выключить розыгрыш' : 'Включить розыгрыш',
        enabled ? 'draw_disable' : 'draw_enable'
      )
    ]
  ]);
}

async function getStatusText() {
  const allSlots = await getSlots();
  const occupied = allSlots.filter(s => s.status === 'taken');
  const free = allSlots.filter(s => s.status === 'free');
  const enabled = await isDrawEnabled();

  return (
    'Статус рассадки\n\n' +
    `Розыгрыш: ${enabled ? 'ВКЛЮЧЁН' : 'ВЫКЛЮЧЕН'}\n\n` +
    `Занято: ${occupied.length} из ${TOTAL_SEATS}\n` +
    `Свободно: ${free.length}\n\n` +
    'Занятые места: ' +
    (occupied.map(s => s.seat).join(', ') || 'нет') +
    '\nСвободные места: ' +
    (free.map(s => s.seat).join(', ') || 'нет')
  );
}
// Учёт пользователей, запустивших бота.
async function trackBotSubscriber(ctx) {
  if (!ctx.from?.id || ctx.chat?.type !== 'private') return;

  const now = new Date();
  const userId = String(ctx.from.id);

  await botSubscribers.updateOne(
    { userId },
    {
      $set: {
        chatId: String(ctx.chat.id),
        username: ctx.from.username || null,
        firstName: ctx.from.first_name || null,
        lastName: ctx.from.last_name || null,
        lastSeenAt: now,
        isBlocked: false
      },
      $setOnInsert: {
        firstStartedAt: now,
        createdAt: now
      }
    },
    { upsert: true }
  );
}
// Единый список получателей рассылки.
async function getBroadcastRecipients() {
  const [usersResult, legacyPlayers, subscribers] = await Promise.all([
    pgPool.query(`
      SELECT telegram_id, username, first_name, last_name
      FROM pokereza_users
      WHERE telegram_id IS NOT NULL
    `),
    players.find(
      {},
      { projection: { userId: 1, username: 1, name: 1 } }
    ).toArray(),
    botSubscribers.find({}).toArray()
  ]);

  const recipients = new Map();

  for (const user of usersResult.rows) {
    const userId = String(user.telegram_id);
    recipients.set(userId, {
      userId,
      chatId: userId,
      username: user.username || null,
      firstName: user.first_name || null,
      source: 'app'
    });
  }

  for (const player of legacyPlayers) {
    const userId = String(player.userId);
    if (!userId || userId === 'undefined') continue;

    if (!recipients.has(userId)) {
      recipients.set(userId, {
        userId,
        chatId: userId,
        username: player.username || null,
        firstName: player.name || null,
        source: 'players'
      });
    }
  }

  for (const subscriber of subscribers) {
    const userId = String(subscriber.userId);
    if (!userId || userId === 'undefined') continue;

    if (subscriber.isBlocked === true) {
      recipients.delete(userId);
      continue;
    }

    recipients.set(userId, {
      userId,
      chatId: String(subscriber.chatId || userId),
      username: subscriber.username || null,
      firstName: subscriber.firstName || null,
      source: 'bot_subscribers'
    });
  }

  return [...recipients.values()];
}
// Восстановление незавершённых рассылок после перезапуска.
async function recoverInterruptedBroadcasts() {
  const now = new Date();

  const interrupted = await broadcastDeliveries.updateMany(
    { status: 'sending' },
    {
      $set: {
        status: 'uncertain',
        updatedAt: now,
        lastError: 'Сервер перезапустился во время отправки. Результат доставки неизвестен.'
      }
    }
  );

  const campaigns = await broadcastCampaigns.updateMany(
    { status: 'sending' },
    {
      $set: {
        status: 'completed_with_errors',
        updatedAt: now,
        executionError: 'Рассылка была прервана перезапуском сервера. Неопределённые доставки требуют проверки.'
      }
    }
  );

  if (interrupted.modifiedCount || campaigns.modifiedCount) {
    console.log(
      'Broadcast recovery:',
      interrupted.modifiedCount,
      'uncertain deliveries,',
      campaigns.modifiedCount,
      'interrupted campaigns.'
    );
  }
}
// Главное приветствие с картинкой и меню.
// /start больше не записывает пользователя на турнир.
bot.start(async ctx => {
  const userId = String(ctx.from.id);

  try {
    await trackBotSubscriber(ctx);
  } catch (e) {
    console.error('Регистрация подписчика бота:', e);
  }

  try {
    const existing = await players.findOne({ userId });

        let message =
      '♠️ Добро пожаловать в Pokereza!\n\n' +
      'Здесь мы собираемся, чтобы играть в покер, участвовать в турнирах, соревноваться друг с другом и просто хорошо проводить время.\n\n' +
      'В приложении можно записываться на турниры, следить за рейтингом, смотреть свои результаты и собирать достижения.\n\n' +
      'Не умеешь играть в покер или хочешь подтянуть навыки? Загляни в обучение прямо в приложении!\n\n' +
      'Чтобы открыть приложение и записаться на турнир, нажми кнопку «ЗАПИСЬ» слева от поля ввода.';
    if (existing) {
      message +=
        `\n\n✅ Ты уже записан на турнир. Твоё место: ${existing.seat}.`;
    }

    return ctx.replyWithPhoto(WELCOME_PHOTO, {
      caption: message
    });
  } catch (e) {
    console.error('/start:', e);

        return ctx.reply(
      '♠️ Добро пожаловать в Pokereza!\n\n' +
      'Здесь мы собираемся, чтобы играть в покер, участвовать в турнирах, соревноваться друг с другом и просто хорошо проводить время.\n\n' +
      'В приложении можно записываться на турниры, следить за рейтингом, смотреть свои результаты и собирать достижения.\n\n' +
      'Не умеешь играть в покер или хочешь подтянуть навыки? Загляни в обучение прямо в приложении!\n\n' +
      'Чтобы открыть приложение и записаться на турнир, нажми кнопку «ЗАПИСЬ» слева от поля ввода.'
    );
  }
});

// Регистрация участника.
// Вызывается кнопкой или командой /join.
async function registerParticipant(ctx) {
  const userId = String(ctx.from.id);
  const username = ctx.from.username || '';

  const name = [
    ctx.from.first_name || '',
    ctx.from.last_name || ''
  ].join(' ').trim() || 'Без имени';

  try {
    await pgPool.query(`INSERT INTO pokereza_users(telegram_id,username,first_name,last_name,role)
      VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(telegram_id) DO UPDATE SET
        username=EXCLUDED.username,first_name=EXCLUDED.first_name,last_name=EXCLUDED.last_name,updated_at=NOW()`,
      [userId,username||null,ctx.from.first_name||'',ctx.from.last_name||'',userId===APP_ADMIN_TELEGRAM_ID?'admin':'player']);
    const existing = await players.findOne({ userId });

    if (existing) {
      return ctx.reply(
        `Ты уже записан!\n\nТвоё место: ${existing.seat} из ${TOTAL_SEATS}.`
      );
    }

    if (!(await isDrawEnabled())) {
      return ctx.reply(
        'Регистрация пока закрыта.\nДождись объявления организатора.'
      );
    }

    const allSlots = await getSlots();

    if (!allSlots.length) {
      return ctx.reply(
        'Места ещё не настроены. Обратись к организатору.'
      );
    }

    const freeSeats = shuffle(
      allSlots
        .filter(s => s.status === 'free')
        .map(s => s.seat)
    );

    let seat = null;

    for (const candidate of freeSeats) {
      const result = await slots.updateOne(
        { seat: candidate, status: 'free' },
        { $set: { status: 'taken', userId } }
      );

      if (result.modifiedCount === 1) {
        seat = candidate;
        break;
      }
    }

    if (seat === null) {
      return ctx.reply(
        'Все 8 мест уже заняты.'
      );
    }

    try {
      await players.insertOne({
        userId,
        username,
        name,
        seat,
        createdAt: new Date()
      });
    } catch (e) {
      await slots.updateOne(
        { seat, userId },
        { $set: { status: 'free', userId: null } }
      );

      if (e.code === 11000) {
        const saved = await players.findOne({ userId });

        if (saved) {
          return ctx.reply(
            `Ты уже записан! Твоё место: ${saved.seat}.`
          );
        }
      }

      throw e;
    }

    try {
      await ctx.replyWithPhoto(SEAT_PHOTOS[seat], {
        caption:
          `✅ Ты записан на турнир!\n\n` +
          `Твоё место: ${seat} из ${TOTAL_SEATS}.`
      });
    } catch (e) {
      console.error('Отправка фото:', e);

      await ctx.reply(
        `✅ Ты записан на турнир!\n\n` +
        `Твоё место: ${seat} из ${TOTAL_SEATS}.`
      );
    }

    const allPlayers = await getPlayers();

    if (allPlayers.length === TOTAL_SEATS) {
      const flag = await config.findOne({ key: 'finalSent' });

      if (flag?.value !== true) {
        const list = allPlayers
          .sort((a, b) => a.seat - b.seat)
          .map(p => `${p.seat}. ${playerLabel(p)}`)
          .join('\n');

        await bot.telegram.sendMessage(
          ADMIN_ID,
          'Все 8 мест заняты!\n\n' + list
        );

        await config.updateOne(
          { key: 'finalSent' },
          { $set: { value: true } },
          { upsert: true }
        );
      }
    }
  } catch (e) {
    console.error('Регистрация участника:', e);

    return ctx.reply(
      'Не удалось выполнить регистрацию. Попробуй позже.'
    );
  }
}

// Кнопка записи на турнир
bot.hears('🎟 Записаться на турнир', async ctx => {
  return registerParticipant(ctx);
});

// Команда /join
bot.command('join', async ctx => {
  return registerParticipant(ctx);
});

// Mini App Club и обучение открываются кнопками Web App.

// Первоначальное создание мест
bot.command('initseats', async ctx => {
  if (!isAdmin(ctx)) {
    return ctx.reply('Нет доступа.');
  }

  try {
    const count = await slots.countDocuments({});

    if (count > 0) {
      return ctx.reply(
        'Места уже созданы. Повторная настройка не нужна.'
      );
    }

    await slots.insertMany(
      Array.from({ length: TOTAL_SEATS }, (_, i) => ({
        seat: i + 1,
        status: 'free',
        userId: null
      }))
    );

    await config.updateOne(
      { key: 'finalSent' },
      { $set: { value: false } },
      { upsert: true }
    );

    return ctx.reply('Готово! Создано 8 мест.');
  } catch (e) {
    console.error('/initseats:', e);

    return ctx.reply(
      'Ошибка создания мест: ' + e.message
    );
  }
});

// Статус рассадки и управление розыгрышем
bot.command('status', async ctx => {
  if (!isAdmin(ctx)) {
    return ctx.reply('Нет доступа.');
  }

  try {
    const enabled = await isDrawEnabled();

    return ctx.reply(
      await getStatusText(),
      drawKeyboard(enabled)
    );
  } catch (e) {
    console.error('/status:', e);

    return ctx.reply('Ошибка статуса: ' + e.message);
  }
});

// Включение розыгрыша
bot.action('draw_enable', async ctx => {
  if (!isAdmin(ctx)) {
    return ctx.answerCbQuery('Нет доступа.', {
      show_alert: true
    });
  }

  try {
    await config.updateOne(
      { key: 'drawEnabled' },
      { $set: { value: true } },
      { upsert: true }
    );

    await ctx.answerCbQuery('Розыгрыш включён.');

    return ctx.editMessageText(
      await getStatusText(),
      drawKeyboard(true)
    );
  } catch (e) {
    console.error('Включение розыгрыша:', e);

    return ctx.answerCbQuery(
      'Не удалось включить розыгрыш.'
    );
  }
});

// Выключение розыгрыша
bot.action('draw_disable', async ctx => {
  if (!isAdmin(ctx)) {
    return ctx.answerCbQuery('Нет доступа.', {
      show_alert: true
    });
  }

  try {
    await config.updateOne(
      { key: 'drawEnabled' },
      { $set: { value: false } },
      { upsert: true }
    );

    await ctx.answerCbQuery('Розыгрыш выключен.');

    return ctx.editMessageText(
      await getStatusText(),
      drawKeyboard(false)
    );
  } catch (e) {
    console.error('Выключение розыгрыша:', e);

    return ctx.answerCbQuery(
      'Не удалось выключить розыгрыш.'
    );
  }
});

// Список участников
bot.command('players', async ctx => {
  if (!isAdmin(ctx)) {
    return ctx.reply('Нет доступа.');
  }

  try {
    const list = await getPlayers();

    if (!list.length) {
      return ctx.reply('Пока никто не записался.');
    }

    const text = list.map(p =>
      `${p.seat}. ${playerLabel(p)} — ID: ${p.userId}`
    ).join('\n');

    return ctx.reply(
      `Участники (${list.length} из ${TOTAL_SEATS}):\n\n${text}`
    );
  } catch (e) {
    console.error('/players:', e);

    return ctx.reply('Ошибка списка: ' + e.message);
  }
});

// Очистка рассадки
bot.command('clearplaces', async ctx => {
  if (!isAdmin(ctx)) {
    return ctx.reply('Нет доступа.');
  }

  try {
    await slots.updateMany(
      {},
      { $set: { status: 'free', userId: null } }
    );

    await players.deleteMany({});

    await config.updateOne(
      { key: 'finalSent' },
      { $set: { value: false } },
      { upsert: true }
    );

    return ctx.reply(
      'Готово! Все места очищены.\n' +
      'Свободно: 8 из 8.\n' +
      'Можно начинать рассадку заново.'
    );
  } catch (e) {
    console.error('/clearplaces:', e);

    return ctx.reply('Ошибка очистки: ' + e.message);
  }
});
// ---------------- УПРАВЛЕНИЕ РАССЫЛКАМИ ----------------

function parseBroadcastCommand(ctx, command) {
  const text = ctx.message?.text || '';
  const match = text.match(
    new RegExp(`^/${command}(?:@\\w+)?\\s+([a-zA-Z0-9_-]{3,64})(?:\\s+([\\s\\S]*))?$`)
  );

  return match
    ? { campaignId: match[1], value: (match[2] || '').trim() }
    : null;
}

// Создание новой кампании.
bot.command('bc_new', async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('Нет доступа.');

  const parsed = parseBroadcastCommand(ctx, 'bc_new');

  if (!parsed) {
    return ctx.reply('Формат: /bc_new campaign_id');
  }

  try {
    await broadcastCampaigns.insertOne({
      campaignId: parsed.campaignId,
      text: '',
      photoFileId: null,
      status: 'draft',
      createdAt: new Date(),
      updatedAt: new Date()
    });

    return ctx.reply(
      `Кампания ${parsed.campaignId} создана.\n\n` +
      `Теперь установи текст командой:\n` +
      `/bc_text ${parsed.campaignId} Текст сообщения\n\n` +
      `И при необходимости фото:\n` +
      `/bc_photo ${parsed.campaignId} FILE_ID`
    );
  } catch (e) {
    if (e.code === 11000) {
      return ctx.reply('Кампания с таким ID уже существует.');
    }

    console.error('/bc_new:', e);
    return ctx.reply('Ошибка создания кампании.');
  }
});

// Изменение текста кампании.
bot.command('bc_text', async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('Нет доступа.');

  const parsed = parseBroadcastCommand(ctx, 'bc_text');

  if (!parsed || !parsed.value) {
    return ctx.reply(
      'Формат:\n/bc_text campaign_id Текст сообщения'
    );
  }

  try {
    const existing = await broadcastCampaigns.findOne({
      campaignId: parsed.campaignId
    });

    if (!existing) return ctx.reply('Кампания не найдена.');

    const deliveryCount = await broadcastDeliveries.countDocuments({
  campaignId: parsed.campaignId
});

if (deliveryCount > 0) {
  return ctx.reply(
    'Нельзя менять содержание кампании после начала отправки. Создай новую кампанию с другим ID.'
  );
}
    await broadcastCampaigns.updateOne(
      { campaignId: parsed.campaignId },
      {
        $set: {
          text: parsed.value,
          updatedAt: new Date()
        }
      }
    );

    return ctx.reply('Текст кампании сохранён.');
  } catch (e) {
    console.error('/bc_text:', e);
    return ctx.reply('Ошибка сохранения текста.');
  }
});

// Изменение фотографии кампании.
bot.command('bc_photo', async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('Нет доступа.');

  const parsed = parseBroadcastCommand(ctx, 'bc_photo');

  if (!parsed || !parsed.value) {
    return ctx.reply(
      'Формат:\n/bc_photo campaign_id FILE_ID'
    );
  }

  try {
    const existing = await broadcastCampaigns.findOne({
      campaignId: parsed.campaignId
    });

    if (!existing) return ctx.reply('Кампания не найдена.');

    const deliveryCount = await broadcastDeliveries.countDocuments({
  campaignId: parsed.campaignId
});

if (deliveryCount > 0) {
  return ctx.reply(
    'Нельзя менять содержание кампании после начала отправки. Создай новую кампанию с другим ID.'
  );
}

    await broadcastCampaigns.updateOne(
      { campaignId: parsed.campaignId },
      {
        $set: {
          photoFileId: parsed.value,
          updatedAt: new Date()
        }
      }
    );

    return ctx.reply('Фото кампании сохранено.');
  } catch (e) {
    console.error('/bc_photo:', e);
    return ctx.reply('Ошибка сохранения фотографии.');
  }
});

// Предпросмотр кампании.
bot.command('bc_preview', async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('Нет доступа.');

  const parsed = parseBroadcastCommand(ctx, 'bc_preview');

  if (!parsed) {
    return ctx.reply('Формат: /bc_preview campaign_id');
  }

  try {
    const campaign = await broadcastCampaigns.findOne({
      campaignId: parsed.campaignId
    });

    if (!campaign) return ctx.reply('Кампания не найдена.');

    if (!campaign.text) {
      return ctx.reply('Сначала добавь текст через /bc_text.');
    }

    const recipients = await getBroadcastRecipients();

    const sent = await broadcastDeliveries.countDocuments({
      campaignId: parsed.campaignId,
      status: 'sent'
    });

    const failed = await broadcastDeliveries.countDocuments({
      campaignId: parsed.campaignId,
      status: 'failed'
    });

    await ctx.reply(
      `Предпросмотр кампании: ${campaign.campaignId}\n` +
      `Получателей: ${recipients.length}\n` +
      `Уже отправлено: ${sent}\n` +
      `Ошибок: ${failed}`
    );

    if (campaign.photoFileId) {
      if (campaign.text.length <= 1024) {
        return ctx.replyWithPhoto(campaign.photoFileId, {
          caption: campaign.text
        });
      }

      await ctx.replyWithPhoto(campaign.photoFileId);
    }

    return ctx.reply(campaign.text);
  } catch (e) {
    console.error('/bc_preview:', e);
    return ctx.reply('Ошибка предпросмотра.');
  }
});

 // Статистика массовой рассылки.
bot.command('bc_status', async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('Нет доступа.');

  const parsed = parseBroadcastCommand(ctx, 'bc_status');

  if (!parsed) {
    return ctx.reply('Формат: /bc_status campaign_id');
  }

  try {
    const campaign = await broadcastCampaigns.findOne({
      campaignId: parsed.campaignId
    });

    if (!campaign) return ctx.reply('Кампания не найдена.');

    const recipients = await getBroadcastRecipients();

    const [sent, failed, uncertain, sending] = await Promise.all([
      broadcastDeliveries.countDocuments({
        campaignId: parsed.campaignId,
        status: 'sent'
      }),
      broadcastDeliveries.countDocuments({
        campaignId: parsed.campaignId,
        status: 'failed'
      }),
      broadcastDeliveries.countDocuments({
        campaignId: parsed.campaignId,
        status: 'uncertain'
      }),
      broadcastDeliveries.countDocuments({
        campaignId: parsed.campaignId,
        status: 'sending'
      })
    ]);

    const pending = Math.max(
      0,
      recipients.length - sent - failed - uncertain - sending
    );

    return ctx.reply(
      `СТАТИСТИКА РАССЫЛКИ\n\n` +
      `Кампания: ${campaign.campaignId}\n` +
      `Статус: ${campaign.status}\n\n` +
      `Всего получателей: ${recipients.length}\n` +
      `Успешно отправлено: ${sent}\n` +
      `Ошибки доставки: ${failed}\n` +
      `Неопределённый результат: ${uncertain}\n` +
      `В процессе отправки: ${sending}\n` +
      `Ожидают отправки: ${pending}\n\n` +
      `Завершена: ${
        campaign.completedAt
          ? new Date(campaign.completedAt).toLocaleString('ru-RU', {
              timeZone: 'Asia/Yekaterinburg'
            })
          : 'Нет'
      }`
    );
  } catch (e) {
    console.error('/bc_status:', e);
    return ctx.reply('Ошибка получения статистики рассылки.');
  }
});

// Запрос на запуск рассылки.
bot.command('bc_send', async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('Нет доступа.');

  const parsed = parseBroadcastCommand(ctx, 'bc_send');

  if (!parsed) {
    return ctx.reply('Формат: /bc_send campaign_id');
  }

  try {
    const campaign = await broadcastCampaigns.findOne({
      campaignId: parsed.campaignId
    });

    if (!campaign) return ctx.reply('Кампания не найдена.');
    if (!campaign.text) return ctx.reply('Сначала добавь текст кампании.');

    if (campaign.status === 'sending') {
      return ctx.reply('Эта кампания уже отправляется.');
    }

    const recipients = await getBroadcastRecipients();

    const sent = await broadcastDeliveries.countDocuments({
      campaignId: campaign.campaignId,
      status: 'sent'
    });

    const failed = await broadcastDeliveries.countDocuments({
      campaignId: campaign.campaignId,
      status: 'failed'
    });

    const remaining = recipients.filter(
      user => !user.isBlocked
    ).length;

    if (!remaining) {
      return ctx.reply('Нет доступных получателей.');
    }

    await ctx.reply(
      `ПОДТВЕРЖДЕНИЕ РАССЫЛКИ\n\n` +
      `Кампания: ${campaign.campaignId}\n` +
      `Получателей сейчас: ${remaining}\n` +
      `Уже доставлено: ${sent}\n` +
      `Предыдущие ошибки: ${failed}\n\n` +
      `После подтверждения начнётся отправка.`,
      Markup.inlineKeyboard([
        [
          Markup.button.callback(
            'Подтвердить отправку',
            `bc_send:${campaign._id.toString()}`
          )
        ],
        [
          Markup.button.callback(
            'Отмена',
            `bc_cancel:${campaign._id.toString()}`
          )
        ]
      ])
    );
  } catch (e) {
    console.error('/bc_send:', e);
    return ctx.reply('Ошибка подготовки рассылки.');
  }
});

// Отмена подтверждения.
bot.action(/^bc_cancel:([a-f0-9]{24})$/, async ctx => {
  if (!isAdmin(ctx)) {
    return ctx.answerCbQuery('Нет доступа.', { show_alert: true });
  }

  await ctx.answerCbQuery('Рассылка отменена.');
  return ctx.editMessageText('Рассылка отменена. Сообщения не отправлялись.');
});

// Подтверждение и выполнение рассылки.

// Подтверждение и выполнение рассылки.
bot.action(/^bc_send:([a-f0-9]{24})$/, async ctx => {
  if (!isAdmin(ctx)) {
    return ctx.answerCbQuery('Нет доступа.', { show_alert: true });
  }

  const campaignObjectId = new (require('mongodb').ObjectId)(
    ctx.match[1]
  );

  try {
    const lock = await broadcastCampaigns.updateOne(
      {
        _id: campaignObjectId,
        status: { $in: ['draft', 'completed', 'completed_with_errors'] }
      },
      {
        $set: {
          status: 'sending',
          sendingStartedAt: new Date(),
          updatedAt: new Date()
        }
      }
    );

    if (!lock.modifiedCount) {
      await ctx.answerCbQuery(
        'Кампания уже отправляется или недоступна.',
        { show_alert: true }
      );
      return;
    }

    const campaign = await broadcastCampaigns.findOne({
      _id: campaignObjectId
    });

    if (campaign.photoFileId && campaign.text.length > 1024) {
      await broadcastCampaigns.updateOne(
        { _id: campaignObjectId },
        { $set: { status: 'draft', updatedAt: new Date() } }
      );

      await ctx.answerCbQuery('Слишком длинный текст.', {
        show_alert: true
      });

      return ctx.reply(
        'Текст с фотографией должен быть не длиннее 1024 символов. Сократи текст или убери фотографию.'
      );
    }

    await ctx.answerCbQuery('Рассылка запущена.');
    await ctx.editMessageText(
      `Рассылка ${campaign.campaignId} запущена.`
    );

    const recipients = await getBroadcastRecipients();

    let sent = 0;
    let failed = 0;
    let skipped = 0;
    let uncertain = 0;

    for (const recipient of recipients) {
      const userId = recipient.userId;
      const chatId = recipient.chatId;

      const previous = await broadcastDeliveries.findOne({
        campaignId: campaign.campaignId,
        userId
      });

      if (
        previous?.status === 'sent' ||
        previous?.status === 'uncertain' ||
        previous?.status === 'sending'
      ) {
        skipped++;

        if (
          previous.status === 'uncertain' ||
          previous.status === 'sending'
        ) {
          uncertain++;
        }

        continue;
      }

      await broadcastDeliveries.updateOne(
        { campaignId: campaign.campaignId, userId },
        {
          $set: {
            status: 'sending',
            updatedAt: new Date(),
            lastError: null
          },
          $setOnInsert: {
            createdAt: new Date()
          },
          $inc: { attempts: 1 }
        },
        { upsert: true }
      );

      try {
        if (campaign.photoFileId) {
          await bot.telegram.sendPhoto(
            chatId,
            campaign.photoFileId,
            { caption: campaign.text }
          );
        } else {
          await bot.telegram.sendMessage(chatId, campaign.text);
        }

        await broadcastDeliveries.updateOne(
          { campaignId: campaign.campaignId, userId },
          {
            $set: {
              status: 'sent',
              sentAt: new Date(),
              updatedAt: new Date()
            },
            $unset: { lastError: '' }
          }
        );

        sent++;
      } catch (e) {
        const errorMessage = String(e.description || e.message || e)
          .slice(0, 1000);

        // Если Telegram вернул конкретную ошибку API,
        // доставку можно безопасно считать неуспешной.
        // Если ответа Telegram нет, результат неизвестен:
        // повторно такому пользователю не отправляем.
        const hasTelegramResponse = Boolean(e.response?.error_code);

        const deliveryStatus = hasTelegramResponse
          ? 'failed'
          : 'uncertain';

        await broadcastDeliveries.updateOne(
          { campaignId: campaign.campaignId, userId },
          {
            $set: {
              status: deliveryStatus,
              lastError: errorMessage,
              updatedAt: new Date()
            }
          }
        );

        if (
          e.response?.error_code === 403 ||
          /bot was blocked|user is deactivated/i.test(errorMessage)
        ) {
          await botSubscribers.updateOne(
            { userId },
            {
              $set: {
                isBlocked: true,
                blockedAt: new Date()
              }
            },
            { upsert: true }
          );
        }

        if (deliveryStatus === 'failed') {
          failed++;
        } else {
          uncertain++;
        }

        console.error(
          `Broadcast ${campaign.campaignId}, user ${userId}:`,
          errorMessage
        );
      }

      await new Promise(resolve => setTimeout(resolve, 40));
    }

    const finalStatus = failed > 0 || uncertain > 0
      ? 'completed_with_errors'
      : 'completed';

    await broadcastCampaigns.updateOne(
      { _id: campaignObjectId },
      {
        $set: {
          status: finalStatus,
          completedAt: new Date(),
          updatedAt: new Date(),
          lastStats: { sent, failed, skipped, uncertain }
        }
      }
    );

    return ctx.reply(
      `РАССЫЛКА ЗАВЕРШЕНА\n\n` +
      `Кампания: ${campaign.campaignId}\n` +
      `Успешно отправлено: ${sent}\n` +
      `Ошибок Telegram: ${failed}\n` +
      `Пропущено: ${skipped}\n` +
      `Неопределённый результат: ${uncertain}\n\n` +
      `Неопределённые доставки автоматически повторяться не будут.`
    );
  } catch (e) {
    console.error('Broadcast execution:', e);

    await broadcastCampaigns.updateOne(
      { _id: campaignObjectId, status: 'sending' },
      {
        $set: {
          status: 'completed_with_errors',
          updatedAt: new Date(),
          executionError: String(e.message || e).slice(0, 1000)
        }
      }
    );

    return ctx.reply(
      'Рассылка остановлена из-за системной ошибки. Проверь журнал сервера.'
    );
  }
});


// Справка
bot.command('help', async ctx => {
  const userCommands =
    'Команды участника:\n\n' +
    '/start — открыть главное меню\n' +
    '/join — записаться на турнир\n' +
    '/help — список команд';

  if (!isAdmin(ctx)) {
    return ctx.reply(userCommands);
  }

  return ctx.reply(
    'Команды Pokereza:\n\n' +
    'Для участников:\n' +
    '/start — открыть главное меню\n' +
    '/join — записаться на турнир\n' +
    '/help — список команд\n\n' +
    'Для организатора:\n' +
    '/status — статус мест и управление розыгрышем\n' +
    '/players — участники, username и Telegram ID\n' +
    '/initseats — первоначальное создание мест\n' +
    '/clearplaces — очистить рассадку\n\n' +
        'РАССЫЛКИ:\n' +
    '/bc_new — создать кампанию\n' +
    '/bc_text — изменить текст\n' +
    '/bc_photo — изменить фотографию\n' +
    '/bc_preview — предпросмотр\n\n' +
    '/bc_status — статистика отправки кампании\n' +
    '/bc_send — запустить рассылку с подтверждением\n\n' +
    'Дополнительно:\n' +
    'Отправь фотографию боту — он вернёт FILE_ID.'
  );
});

// Получение FILE_ID фотографии
bot.on('photo', async ctx => {
  try {
    const photos = ctx.message.photo;

    await ctx.reply(
      'FILE_ID:\n\n' + photos[photos.length - 1].file_id
    );
  } catch (e) {
    console.error('photo:', e);

    await ctx.reply('Ошибка: ' + e.message);
  }
});

async function runSeasonResetCheck(label) {
  if (shuttingDown) return;
  if (seasonResetPromise) return seasonResetPromise;

  seasonResetPromise = resetExpiredSeasons()
    .catch(e => console.error(label, e))
    .finally(() => {
      seasonResetPromise = null;
    });

  return seasonResetPromise;
}
async function main() {
  await client.connect();
  await initPostgres();
    await backfillTournamentPerformance();
  // Меню команд Telegram для организатора.
  await bot.telegram.setMyCommands(
    [
      { command: 'start', description: 'Открыть Pokereza' },
      { command: 'help', description: 'Справка и список команд' },
      { command: 'bc_new', description: 'Создать рассылку' },
      { command: 'bc_text', description: 'Изменить текст рассылки' },
      { command: 'bc_photo', description: 'Изменить фото рассылки' },
      { command: 'bc_preview', description: 'Предпросмотр рассылки' },
      { command: 'bc_status', description: 'Статистика рассылки' },
      { command: 'bc_send', description: 'Запустить рассылку' }
    ],
    {
      scope: {
        type: 'chat',
        chat_id: Number(ADMIN_ID)
      },
      language_code: 'ru'
    }
  );
  // Проверяем просроченные сезоны сразу после запуска сервера.
 await runSeasonResetCheck('Initial season reset check failed:');

  // Повторная проверка каждую минуту.
 seasonResetInterval = setInterval(() => {
  runSeasonResetCheck('Scheduled season reset check failed:');
}, 60 * 1000);

seasonResetInterval.unref();



  const port = Number(process.env.PORT || 80);

  httpServer = app.listen(port, '0.0.0.0', () => {   console.log(`Pokereza API listening on ${port}`); });

  const db = client.db(DATABASE_NAME);

  players = db.collection('players');
  slots = db.collection('slots');
  config = db.collection('config');
botSubscribers = db.collection('bot_subscribers');
  broadcastCampaigns = db.collection('broadcast_campaigns');
broadcastDeliveries = db.collection('broadcast_deliveries');

await broadcastCampaigns.createIndex(
  { campaignId: 1 },
  { unique: true }
);

await broadcastDeliveries.createIndex(
  { campaignId: 1, userId: 1 },
  { unique: true }
);

await broadcastDeliveries.createIndex(
  { campaignId: 1, status: 1 }
);
  await botSubscribers.createIndex(
  { userId: 1 },
  { unique: true }
);
  await players.createIndex(
    { userId: 1 },
    { unique: true }
  );

  await slots.createIndex(
    { seat: 1 },
    { unique: true }
  );

  await config.createIndex(
    { key: 1 },
    { unique: true }
  );
await recoverInterruptedBroadcasts();
await bot.launch();


console.log('Pokereza bot started.');
}

main().catch(e => {
  console.error('Startup error:', e);
  process.exit(1);
});

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log(`Shutting down: ${signal}`);

  if (seasonResetInterval) {
    clearInterval(seasonResetInterval);
  }

  try {
    bot.stop(signal);
  } catch (e) {
    console.error('Bot shutdown:', e);
  }

  if (httpServer) {
    await new Promise(resolve => httpServer.close(resolve));
  }

  // Дожидаемся завершения текущей проверки сезона.
  if (seasonResetPromise) {
    await seasonResetPromise;
  }

  await Promise.allSettled([
    client.close(),
    pgPool.end()
  ]);

  console.log('Shutdown complete.');
}

process.once('SIGINT', () => {
  shutdown('SIGINT').catch(console.error);
});

process.once('SIGTERM', () => {
  shutdown('SIGTERM').catch(console.error);
});
