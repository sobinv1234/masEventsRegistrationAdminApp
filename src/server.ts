import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  createHash,
  createHmac,
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import { chmodSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import type { DatabaseSync as SqliteDatabase } from 'node:sqlite';
import { neon, type NeonQueryFunction } from '@neondatabase/serverless';
import nodemailer, { type Transporter } from 'nodemailer';
import { membershipDirectory } from './membership-directory';
import {
  getRenewedMembershipType,
  isMembershipRenewed,
} from './renewed-memberships';
import {
  mergeMembershipProfile,
  type MembershipLookupDetails,
  type MembershipProfile,
} from './membership-profile';
import type { NewMembershipApplication } from './membership-application';
import {
  getMembershipNames,
  getMembershipPhoneNumbers,
  membershipFamilyDirectory,
} from './membership-family-directory';

const browserDistFolder = join(import.meta.dirname, '../browser');
const require = createRequire(import.meta.url);
const registrationGames = ['Carroms', 'Chess', 'PlayStation', 'Cards'] as const;
// MAS Christmas and New Year 2027
const christmasEventId = 'christmas-new-year-2027';

const christmasFeePence = 2000;
const christmasHeadcountLimit = 200;
const christmasEventDate = '2027-01-09';

class ChristmasHeadcountLimitError extends Error {}

function calculateChristmasFee(
  paidAttendees: number
): number {

  if (!Number.isSafeInteger(paidAttendees) ||
      paidAttendees < 0) {
    throw new Error('Invalid attendee count');
  }

  const total = paidAttendees * christmasFeePence;

  if (!Number.isSafeInteger(total)) {
    throw new Error('Invalid registration total');
  }

  return total;
}

function normalizeChristmasMembershipId(
  value: unknown
): string {

  if (typeof value !== 'string' &&
      typeof value !== 'number') {
    throw new Error('Invalid membership ID');
  }

  const membershipId = String(value).trim();

  if (!/^[0-9]+$/.test(membershipId)) {
    throw new Error(
      'Membership ID must contain numbers only'
    );
  }

  const normalizedId =
    membershipId.replace(/^0+(?=\d)/, '');

  if (normalizedId === '0') {
    throw new Error('Invalid membership ID');
  }

  return normalizedId;
}

async function validateChristmasMembership(
  value: unknown
): Promise<string> {

  const membershipId =
    normalizeChristmasMembershipId(value);

  const isRenewed =
    await isMembershipRenewedCurrent(membershipId);

  if (!isRenewed) {
    throw new Error(
      'A current MAS membership is required'
    );
  }
  return membershipId;
}
type Game = (typeof registrationGames)[number];
type GameChoice = { game: Game; category: string };
type Registration = {
  id: string;
  createdAt: string;
  name: string;
  membershipNumber: string;
  age: number;
  phone: string;
  email: string;
  guardian: string;
  paymentConfirmed: boolean;
  games: GameChoice[];
  emailSent: boolean;
};
type ChristmasRegistration = {
  id: string;
  eventId: string;
  createdAt: string;
  membershipId: string;
  fullName: string;
  mobileNumber: string;
  email: string;
  paidAttendees: number;
  childrenUnder5: number;
  paymentReference: string;
  paymentConfirmed: boolean;
  amountDuePence: number;
  amountReceivedPence: number;
  paymentVerified: boolean;
  verifiedAt: string | null;
};
type RegistrationInput = Omit<Registration, 'id' | 'createdAt' | 'games' | 'emailSent'> & {
  games: Game[];
};
type RegistrationClearSchedule = {
  requestedAt: string;
  scheduledFor: string;
};
type MembershipRenewal = MembershipProfile;
type MembershipApplicationInput = Omit<NewMembershipApplication, 'id' | 'createdAt'>;
type AdminAccount = {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: 'admin';
  status: 'pending' | 'approved';
  passwordHash: string;
  tokenVersion: number;
};
type AdminAccountRow = {
  id: unknown;
  email_normalized: unknown;
  password_hash: unknown;
  profile_data: unknown;
  role: unknown;
  status: unknown;
  token_version: unknown;
  approval_token_hash: unknown;
  approval_expires_at: unknown;
  reset_token_hash: unknown;
  reset_expires_at: unknown;
};
type JwtClaims = {
  sub: string;
  role: 'admin';
  ver: number;
  iat: number;
  exp: number;
};
type ContactDetailsUpdate = {
  id: string;
  createdAt: string;
  phone: string;
  membershipNumber: string;
  membershipType: 'individual' | 'family';
  name: string;
  email: string;
  address: string;
  keralaHomeAddress: string;
  spouseName: string;
  spouseAge: number | null;
  spousePhone: string;
  children: { name: string; age: number | null }[];
  consent: true;
};

function getSsrAllowedHosts(): string[] {
  const allowedHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
  const configuredHosts = [
    ['PUBLIC_APP_URL', process.env['PUBLIC_APP_URL']],
    ['VERCEL_URL', process.env['VERCEL_URL']],
    ['VERCEL_PROJECT_PRODUCTION_URL', process.env['VERCEL_PROJECT_PRODUCTION_URL']],
  ] as const;

  for (const [name, value] of configuredHosts) {
    if (!value) {
      continue;
    }
    let url: URL;
    try {
      url = new URL(
        name === 'PUBLIC_APP_URL' || value.includes('://')
          ? value
          : `https://${value}`,
      );
    } catch (error) {
      throw new Error(`${name} must be a valid site URL or hostname.`, { cause: error });
    }
    if (
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    ) {
      throw new Error(`${name} must be an HTTPS origin (HTTP is allowed for localhost).`);
    }
    allowedHosts.add(url.hostname);
  }
  return [...allowedHosts];
}

const app = express();
const angularApp = new AngularNodeAppEngine({
  allowedHosts: getSsrAllowedHosts(),
});
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: false, limit: '2kb' }));
app.use((req, _res, next) => {
  const routeAlias = req.query['__route'];
  const authRouteAliases: Record<string, string> = {
    'admin-auth-login': '/api/admin/auth/login',
    'admin-auth-register': '/api/admin/auth/register',
    'admin-auth-forgot': '/api/admin/auth/forgot-password',
    'admin-auth-approve': '/api/admin/auth/approve',
    'admin-auth-reset': '/api/admin/auth/reset-password',
  };
  const authPath =
    req.path === '/api/admin/members' && typeof routeAlias === 'string'
      ? authRouteAliases[routeAlias]
      : undefined;
  const path = authPath ??
    (
    req.method === 'POST' &&
    req.path === '/api/admin/membership-renewals' &&
    routeAlias === 'new-membership'
      ? '/api/membership-applications'
      : req.method === 'POST' &&
        req.path === '/api/admin/membership-renewals' &&
        routeAlias === 'membership-renewals'
        ? '/api/membership-renewals'
      : req.method === 'POST' &&
    req.path === '/api/christmas-registration' &&
    routeAlias === 'registrations'
      ? '/api/registrations'
      : req.method === 'POST' &&
          req.path === '/api/christmas-registration' &&
          (routeAlias === 'membership-lookup' ||
            routeAlias === 'membership-phone-lookup')
        ? `/api/${routeAlias}`
      : req.path === '/api/admin/contact-details-updates' &&
          routeAlias === 'clear-schedule'
        ? '/api/admin/contact-details-updates/clear-schedule'
        : null
    );

  if (path) {
    req.url = path;
  }
  next();
});

let database: SqliteDatabase | undefined;
let neonSql: NeonQueryFunction<false, false> | undefined;
let neonSchemaReady: Promise<void> | undefined;

function getSqliteDatabase(): SqliteDatabase {
  if (process.env['VERCEL'] && !process.env['DATABASE_URL']) {
    throw new Error('DATABASE_URL is required for durable registration storage on Vercel.');
  }
  if (database) {
    return database;
  }
  const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

  const databasePath = resolve(
    process.env['REGISTRATION_DB_PATH'] ||
      join(process.cwd(), 'data', 'registrations.sqlite'),
  );
  mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 });
  database = new DatabaseSync(databasePath);
  database.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS registrations (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      registration_data TEXT NOT NULL,
      email_sent INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS registration_clear_schedule (
      schedule_key TEXT PRIMARY KEY,
      requested_at TEXT NOT NULL,
      scheduled_for TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS membership_renewals (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      renewal_data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS membership_applications (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      application_data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS membership_number_sequence (
      sequence_key TEXT PRIMARY KEY,
      last_number INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_users (
      id TEXT PRIMARY KEY,
      email_normalized TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      profile_data TEXT NOT NULL,
      role TEXT NOT NULL,
      status TEXT NOT NULL,
      token_version INTEGER NOT NULL DEFAULT 0,
      approval_token_hash TEXT,
      approval_expires_at TEXT,
      reset_token_hash TEXT,
      reset_expires_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS membership_directory_profiles (
      membership_number TEXT PRIMARY KEY,
      profile_data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS membership_renewal_status (
      membership_number TEXT PRIMARY KEY,
      renewed BOOLEAN NOT NULL
    );
    CREATE TABLE IF NOT EXISTS membership_renewal_clear_schedule (
      schedule_key TEXT PRIMARY KEY,
      requested_at TEXT NOT NULL,
      scheduled_for TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS contact_details_updates (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      update_data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS contact_details_clear_schedule (
      schedule_key TEXT PRIMARY KEY,
      requested_at TEXT NOT NULL,
      scheduled_for TEXT NOT NULL
    )
  `);
  chmodSync(databasePath, 0o600);
  return database;
}

function getNeonSql(): NeonQueryFunction<false, false> {
  const connectionString = process.env['DATABASE_URL'];
  if (!connectionString) {
    throw new Error('DATABASE_URL is not configured.');
  }
  neonSql ??= neon(connectionString);
  return neonSql;
}

function getAdminJwtSecret(): Buffer | null {
  const secret = process.env['JWT_SECRET'];
  return secret && Buffer.byteLength(secret) >= 32
    ? Buffer.from(secret)
    : null;
}

function getPublicAppUrl(): string | null {
  const configuredUrl = process.env['PUBLIC_APP_URL'];
  const vercelHost =
    process.env['VERCEL_ENV'] === 'production'
      ? process.env['VERCEL_PROJECT_PRODUCTION_URL'] || process.env['VERCEL_URL']
      : process.env['VERCEL_URL'] || process.env['VERCEL_PROJECT_PRODUCTION_URL'];
  const localPort = process.env['PORT'] || '4000';
  const value = configuredUrl
    ? configuredUrl
    : process.env['VERCEL'] && vercelHost
      ? `https://${vercelHost}`
      : !process.env['VERCEL'] && /^\d{1,5}$/.test(localPort)
        ? `http://localhost:${localPort}`
        : '';
  if (!value) {
    return null;
  }
  try {
    const url = new URL(value);
    if (
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      (url.protocol !== 'https:' &&
        !(
          !process.env['VERCEL'] &&
          url.protocol === 'http:' &&
          url.hostname === 'localhost'
        ))
    ) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

async function ensureNeonSchema(): Promise<void> {
  if (!neonSchemaReady) {
    neonSchemaReady = getNeonSql()`CREATE TABLE IF NOT EXISTS registrations (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      registration_data TEXT NOT NULL,
      email_sent BOOLEAN NOT NULL DEFAULT FALSE
    )`
      .then(() =>
        getNeonSql()`CREATE TABLE IF NOT EXISTS registration_clear_schedule (
          schedule_key TEXT PRIMARY KEY,
          requested_at TEXT NOT NULL,
          scheduled_for TEXT NOT NULL
        )`,
      )
      .then(() =>
        getNeonSql()`CREATE TABLE IF NOT EXISTS membership_renewals (
          id TEXT PRIMARY KEY,
          created_at TEXT NOT NULL,
          renewal_data TEXT NOT NULL
        )`,
      )
      .then(() =>
        getNeonSql()`CREATE TABLE IF NOT EXISTS membership_applications (
          id TEXT PRIMARY KEY,
          created_at TEXT NOT NULL,
          application_data TEXT NOT NULL
        )`,
      )
      .then(() =>
        getNeonSql()`CREATE TABLE IF NOT EXISTS membership_number_sequence (
          sequence_key TEXT PRIMARY KEY,
          last_number INTEGER NOT NULL
        )`,
      )
      .then(() =>
        getNeonSql()`CREATE TABLE IF NOT EXISTS admin_users (
          id TEXT PRIMARY KEY,
          email_normalized TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          profile_data TEXT NOT NULL,
          role TEXT NOT NULL,
          status TEXT NOT NULL,
          token_version INTEGER NOT NULL DEFAULT 0,
          approval_token_hash TEXT,
          approval_expires_at TEXT,
          reset_token_hash TEXT,
          reset_expires_at TEXT,
          created_at TEXT NOT NULL
        )`,
      )
      .then(() =>
        getNeonSql()`CREATE TABLE IF NOT EXISTS membership_renewal_clear_schedule (
          schedule_key TEXT PRIMARY KEY,
          requested_at TEXT NOT NULL,
          scheduled_for TEXT NOT NULL
        )`,
      )
      .then(() =>
        getNeonSql()`CREATE TABLE IF NOT EXISTS membership_directory_profiles (
          membership_number TEXT PRIMARY KEY,
          profile_data TEXT NOT NULL
        )`,
      )
      .then(() =>
        getNeonSql()`CREATE TABLE IF NOT EXISTS membership_renewal_status (
          membership_number TEXT PRIMARY KEY,
          renewed BOOLEAN NOT NULL
        )`,
      )
      .then(() =>
        getNeonSql()`CREATE TABLE IF NOT EXISTS contact_details_updates (
          id TEXT PRIMARY KEY,
          created_at TEXT NOT NULL,
          update_data TEXT NOT NULL
        )`,
      )
      .then(() =>
        getNeonSql()`CREATE TABLE IF NOT EXISTS contact_details_clear_schedule (
          schedule_key TEXT PRIMARY KEY,
          requested_at TEXT NOT NULL,
          scheduled_for TEXT NOT NULL
        )`,
      )
      .then(() => undefined)
      .catch((error: unknown) => {
        neonSchemaReady = undefined;
        throw error;
      });
  }
  await neonSchemaReady;
}

function readAdminAccount(row: AdminAccountRow, key: Buffer): AdminAccount {
  const profile = decryptJson(String(row['profile_data']), key);
  if (
    !isRecord(profile) ||
    typeof profile['name'] !== 'string' ||
    typeof profile['email'] !== 'string' ||
    typeof profile['phone'] !== 'string' ||
    row['role'] !== 'admin' ||
    (row['status'] !== 'pending' && row['status'] !== 'approved')
  ) {
    throw new Error('Stored admin account data is invalid.');
  }
  return {
    id: String(row['id']),
    name: profile['name'],
    email: profile['email'],
    phone: profile['phone'],
    role: 'admin',
    status: row['status'],
    passwordHash: String(row['password_hash']),
    tokenVersion: Number(row['token_version']),
  };
}

async function getAdminAccountByEmail(email: string): Promise<AdminAccount | null> {
  const key = getEncryptionKey();
  if (!key) {
    throw new Error('Admin account encryption is not configured.');
  }
  let row: AdminAccountRow | undefined;
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`
      SELECT * FROM admin_users WHERE email_normalized = ${email} LIMIT 1
    `;
    row = rows[0] as AdminAccountRow | undefined;
  } else {
    row = getSqliteDatabase()
      .prepare('SELECT * FROM admin_users WHERE email_normalized = ? LIMIT 1')
      .get(email) as AdminAccountRow | undefined;
  }
  return row ? readAdminAccount(row, key) : null;
}

async function getAdminAccountById(id: string): Promise<AdminAccount | null> {
  const key = getEncryptionKey();
  if (!key) {
    throw new Error('Admin account encryption is not configured.');
  }
  let row: AdminAccountRow | undefined;
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`
      SELECT * FROM admin_users WHERE id = ${id} LIMIT 1
    `;
    row = rows[0] as AdminAccountRow | undefined;
  } else {
    row = getSqliteDatabase()
      .prepare('SELECT * FROM admin_users WHERE id = ? LIMIT 1')
      .get(id) as AdminAccountRow | undefined;
  }
  return row ? readAdminAccount(row, key) : null;
}

async function savePendingAdminAccount(
  account: AdminAccount,
  approvalTokenHash: string,
  approvalExpiresAt: string,
): Promise<void> {
  const key = getEncryptionKey();
  if (!key) {
    throw new Error('Admin account encryption is not configured.');
  }
  const profileData = encryptJson(
    { name: account.name, email: account.email, phone: account.phone },
    key,
  );
  const createdAt = new Date().toISOString();
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    await getNeonSql()`INSERT INTO admin_users (
      id, email_normalized, password_hash, profile_data, role, status,
      token_version, approval_token_hash, approval_expires_at, created_at
    ) VALUES (
      ${account.id}, ${account.email.toLowerCase()}, ${account.passwordHash},
      ${profileData}, 'admin', 'pending', 0, ${approvalTokenHash},
      ${approvalExpiresAt}, ${createdAt}
    )`;
    return;
  }
  getSqliteDatabase()
    .prepare(
      `INSERT INTO admin_users (
        id, email_normalized, password_hash, profile_data, role, status,
        token_version, approval_token_hash, approval_expires_at, created_at
      ) VALUES (?, ?, ?, ?, 'admin', 'pending', 0, ?, ?, ?)`,
    )
    .run(
      account.id,
      account.email.toLowerCase(),
      account.passwordHash,
      profileData,
      approvalTokenHash,
      approvalExpiresAt,
      createdAt,
    );
}

async function deleteAdminAccount(id: string): Promise<void> {
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    await getNeonSql()`DELETE FROM admin_users WHERE id = ${id}`;
    return;
  }
  getSqliteDatabase().prepare('DELETE FROM admin_users WHERE id = ?').run(id);
}

async function approveAdminAccount(tokenHash: string): Promise<boolean> {
  const now = new Date().toISOString();
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`UPDATE admin_users
      SET status = 'approved', approval_token_hash = NULL, approval_expires_at = NULL
      WHERE approval_token_hash = ${tokenHash}
        AND status = 'pending'
        AND approval_expires_at > ${now}
      RETURNING id`;
    return rows.length > 0;
  }
  const result = getSqliteDatabase()
    .prepare(
      `UPDATE admin_users
       SET status = 'approved', approval_token_hash = NULL, approval_expires_at = NULL
       WHERE approval_token_hash = ? AND status = 'pending' AND approval_expires_at > ?`,
    )
    .run(tokenHash, now);
  return result.changes > 0;
}

async function setAdminResetToken(
  email: string,
  tokenHash: string,
  expiresAt: string,
): Promise<boolean> {
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`UPDATE admin_users
      SET reset_token_hash = ${tokenHash}, reset_expires_at = ${expiresAt}
      WHERE email_normalized = ${email} AND status = 'approved'
      RETURNING id`;
    return rows.length > 0;
  }
  const result = getSqliteDatabase()
    .prepare(
      `UPDATE admin_users SET reset_token_hash = ?, reset_expires_at = ?
       WHERE email_normalized = ? AND status = 'approved'`,
    )
    .run(tokenHash, expiresAt, email);
  return result.changes > 0;
}

async function clearAdminResetToken(
  email: string,
  tokenHash: string,
): Promise<void> {
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    await getNeonSql()`UPDATE admin_users
      SET reset_token_hash = NULL, reset_expires_at = NULL
      WHERE email_normalized = ${email} AND reset_token_hash = ${tokenHash}`;
    return;
  }
  getSqliteDatabase()
    .prepare(
      `UPDATE admin_users
       SET reset_token_hash = NULL, reset_expires_at = NULL
       WHERE email_normalized = ? AND reset_token_hash = ?`,
    )
    .run(email, tokenHash);
}

async function updateAdminPassword(
  tokenHash: string,
  passwordHash: string,
): Promise<boolean> {
  const now = new Date().toISOString();
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`UPDATE admin_users
      SET password_hash = ${passwordHash}, token_version = token_version + 1,
          reset_token_hash = NULL, reset_expires_at = NULL
      WHERE reset_token_hash = ${tokenHash}
        AND reset_expires_at > ${now}
        AND status = 'approved'
      RETURNING id`;
    return rows.length > 0;
  }
  const result = getSqliteDatabase()
    .prepare(
      `UPDATE admin_users
       SET password_hash = ?, token_version = token_version + 1,
           reset_token_hash = NULL, reset_expires_at = NULL
       WHERE reset_token_hash = ? AND reset_expires_at > ? AND status = 'approved'`,
    )
    .run(passwordHash, tokenHash, now);
  return result.changes > 0;
}

async function ensureChristmasSchema(): Promise<void> {
  if (process.env['DATABASE_URL']) {
    await getNeonSql()`CREATE TABLE IF NOT EXISTS christmas_registrations (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      membership_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      registration_data TEXT NOT NULL,
      paid_attendees INTEGER NOT NULL,
      children_under5 INTEGER NOT NULL,
      amount_due_pence INTEGER NOT NULL,
      amount_received_pence INTEGER NOT NULL DEFAULT 0,
      payment_verified BOOLEAN NOT NULL DEFAULT FALSE,
      verified_at TEXT,
      UNIQUE (event_id, membership_id)
    )`;
    return;
  }

  getSqliteDatabase().exec(`CREATE TABLE IF NOT EXISTS christmas_registrations (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    membership_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    registration_data TEXT NOT NULL,
    paid_attendees INTEGER NOT NULL,
    children_under5 INTEGER NOT NULL,
    amount_due_pence INTEGER NOT NULL,
    amount_received_pence INTEGER NOT NULL DEFAULT 0,
    payment_verified BOOLEAN NOT NULL DEFAULT FALSE,
    verified_at TEXT,
    UNIQUE (event_id, membership_id)
  )`);
}
async function saveChristmasRegistration(
  registration: ChristmasRegistration,
  key: Buffer,
): Promise<void> {
  await ensureChristmasSchema();

  const encodedData = encryptJson(
    registration,
    key,
  );
  const registrationHeadcount =
    registration.paidAttendees + registration.childrenUnder5;

  if (process.env['DATABASE_URL']) {
    const inserted = await getNeonSql()`
    WITH capacity_lock AS (
      SELECT pg_advisory_xact_lock(
        hashtext('christmas-new-year-2027')
      )
    )
    INSERT INTO christmas_registrations (
      id,
      event_id,
      membership_id,
      created_at,
      registration_data,
      paid_attendees,
      children_under5,
      amount_due_pence,
      amount_received_pence,
      payment_verified,
      verified_at
    )
    SELECT
      ${registration.id},
      ${registration.eventId},
      ${registration.membershipId},
      ${registration.createdAt},
      ${encodedData},
      ${registration.paidAttendees},
      ${registration.childrenUnder5},
      ${registration.amountDuePence},
      ${registration.amountReceivedPence},
      ${registration.paymentVerified},
      ${registration.verifiedAt}
    FROM capacity_lock
    WHERE COALESCE(
      (
        SELECT SUM(paid_attendees + children_under5)
        FROM christmas_registrations
      ),
      0
    ) + ${registrationHeadcount} <= ${christmasHeadcountLimit}
    RETURNING id
    `;
    if (inserted.length === 0) {
      throw new ChristmasHeadcountLimitError(
        'The Christmas and New Year event has reached its 200-person headcount limit.'
      );
    }
    return;
  }

  const database = getSqliteDatabase();
  database.exec('BEGIN');
  try {
    const headcountRow = database
      .prepare(
        `SELECT COALESCE(
          SUM(paid_attendees + children_under5),
          0
        ) AS headcount
        FROM christmas_registrations`,
      )
      .get() as { headcount: number };
    const currentHeadcount = Number(headcountRow.headcount);

    if (currentHeadcount + registrationHeadcount > christmasHeadcountLimit) {
      throw new ChristmasHeadcountLimitError(
        'The Christmas and New Year event has reached its 200-person headcount limit.'
      );
    }

    database
      .prepare(
        `INSERT INTO christmas_registrations (
          id,
          event_id,
          membership_id,
          created_at,
          registration_data,
          paid_attendees,
          children_under5,
          amount_due_pence,
          amount_received_pence,
          payment_verified,
          verified_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        registration.id,
        registration.eventId,
        registration.membershipId,
        registration.createdAt,
        encodedData,
        registration.paidAttendees,
        registration.childrenUnder5,
        registration.amountDuePence,
        registration.amountReceivedPence,
        registration.paymentVerified ? 1 : 0,
        registration.verifiedAt,
      );
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
function hasPersistentStorageConfigured(): boolean {
  return Boolean(process.env['DATABASE_URL']) || !process.env['VERCEL'];
}

type StoredRegistrationRow = {
  registration_data: unknown;
  email_sent: unknown;
};

async function saveRegistration(registration: Registration, key: Buffer): Promise<void> {
  const encodedRegistration = encryptRegistration(registration, key);
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    await getNeonSql()`INSERT INTO registrations
      (id, created_at, registration_data)
      VALUES (${registration.id}, ${registration.createdAt}, ${encodedRegistration})`;
    return;
  }

  getSqliteDatabase()
    .prepare(
      `INSERT INTO registrations
        (id, created_at, registration_data)
       VALUES (?, ?, ?)`,
    )
    .run(registration.id, registration.createdAt, encodedRegistration);
}

async function setEmailSent(registrationId: string): Promise<void> {
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    await getNeonSql()`UPDATE registrations SET email_sent = TRUE WHERE id = ${registrationId}`;
    return;
  }

  getSqliteDatabase()
    .prepare('UPDATE registrations SET email_sent = 1 WHERE id = ?')
    .run(registrationId);
}

async function getRegistrations(): Promise<StoredRegistrationRow[]> {
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`SELECT registration_data, email_sent
      FROM registrations
      ORDER BY created_at DESC
      LIMIT 500`;
    return rows.map((row) => ({
      registration_data: row['registration_data'],
      email_sent: row['email_sent'],
    }));
  }

  return getSqliteDatabase()
    .prepare(
      `SELECT registration_data, email_sent
       FROM registrations
       ORDER BY created_at DESC
       LIMIT 500`,
    )
    .all()
    .map((row) => ({
      registration_data: row['registration_data'],
      email_sent: row['email_sent'],
    }));
}

async function saveMembershipRenewal(
  renewal: MembershipRenewal,
  key: Buffer,
): Promise<void> {
  const existingRenewals = await getMembershipRenewals(key);
  const matchingRenewals = existingRenewals.filter(
    (existing) => existing.membershipNumber === renewal.membershipNumber,
  );
  const storedRenewal: MembershipRenewal = {
    ...renewal,
    id: matchingRenewals[0]?.id ?? renewal.id,
  };
  const renewalData = encryptJson(storedRenewal, key);
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    if (matchingRenewals.length > 0) {
      await getNeonSql()`UPDATE membership_renewals
        SET created_at = ${renewal.createdAt}, renewal_data = ${renewalData}
        WHERE id = ${storedRenewal.id}`;
      for (const duplicate of matchingRenewals.slice(1)) {
        await getNeonSql()`DELETE FROM membership_renewals
          WHERE id = ${duplicate.id}`;
      }
    } else {
      await getNeonSql()`INSERT INTO membership_renewals
        (id, created_at, renewal_data)
        VALUES (${storedRenewal.id}, ${storedRenewal.createdAt}, ${renewalData})`;
    }
    await setMembershipRenewalStatus(renewal.membershipNumber, true);
    return;
  }

  const db = getSqliteDatabase();
  if (matchingRenewals.length > 0) {
    db.prepare(
      `UPDATE membership_renewals
       SET created_at = ?, renewal_data = ?
       WHERE id = ?`,
    ).run(storedRenewal.createdAt, renewalData, storedRenewal.id);
    for (const duplicate of matchingRenewals.slice(1)) {
      db.prepare('DELETE FROM membership_renewals WHERE id = ?').run(duplicate.id);
    }
  } else {
    db.prepare(
      `INSERT INTO membership_renewals (id, created_at, renewal_data)
       VALUES (?, ?, ?)`,
    ).run(storedRenewal.id, storedRenewal.createdAt, renewalData);
  }
  await setMembershipRenewalStatus(renewal.membershipNumber, true);
}

async function saveMembershipApplication(
  application: NewMembershipApplication,
  key: Buffer,
): Promise<void> {
  const applicationData = encryptJson(application, key);
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    await getNeonSql()`INSERT INTO membership_applications
      (id, created_at, application_data)
      VALUES (${application.id}, ${application.createdAt}, ${applicationData})`;
    return;
  }
  getSqliteDatabase()
    .prepare(
      `INSERT INTO membership_applications (id, created_at, application_data)
       VALUES (?, ?, ?)`,
    )
    .run(application.id, application.createdAt, applicationData);
}

async function allocateMembershipNumber(): Promise<string> {
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`INSERT INTO membership_number_sequence
      (sequence_key, last_number)
      VALUES ('membership', 525)
      ON CONFLICT (sequence_key)
      DO UPDATE SET last_number = membership_number_sequence.last_number + 1
      RETURNING last_number`;
    return String(rows[0]?.['last_number']);
  }

  const result = getSqliteDatabase()
    .prepare(
      `INSERT INTO membership_number_sequence (sequence_key, last_number)
       VALUES ('membership', 525)
       ON CONFLICT(sequence_key)
       DO UPDATE SET last_number = last_number + 1
       RETURNING last_number`,
    )
    .get();
  return String(result?.['last_number']);
}

async function getMembershipApplications(
  key: Buffer,
): Promise<NewMembershipApplication[]> {
  let rows: Record<string, unknown>[];
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    rows = await getNeonSql()`SELECT application_data
      FROM membership_applications
      ORDER BY created_at DESC
      LIMIT 1000`;
  } else {
    rows = getSqliteDatabase()
      .prepare(
        `SELECT application_data
         FROM membership_applications
         ORDER BY created_at DESC
         LIMIT 1000`,
      )
      .all();
  }
  return rows.map((row) =>
    decryptMembershipApplication(String(row['application_data']), key),
  );
}

async function getMembershipDirectoryProfiles(
  key: Buffer,
): Promise<Map<string, MembershipRenewal>> {
  let rows: Record<string, unknown>[];
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    rows = await getNeonSql()`SELECT membership_number, profile_data
      FROM membership_directory_profiles`;
  } else {
    rows = getSqliteDatabase()
      .prepare(
        `SELECT membership_number, profile_data
         FROM membership_directory_profiles`,
      )
      .all();
  }

  return new Map(
    rows.map((row) => [
      String(row['membership_number']),
      decryptMembershipRenewal(String(row['profile_data']), key),
    ]),
  );
}

async function getMembershipDirectoryProfile(
  key: Buffer,
  membershipNumber: string,
): Promise<MembershipRenewal | undefined> {
  const normalizedMembershipNumber = membershipNumber.trim().replace(/^0+(?=\d)/, '');
  let row: Record<string, unknown> | undefined;
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`SELECT profile_data
      FROM membership_directory_profiles
      WHERE membership_number = ${normalizedMembershipNumber}
      LIMIT 1`;
    row = rows[0];
  } else {
    row = getSqliteDatabase()
      .prepare(
        `SELECT profile_data
         FROM membership_directory_profiles
         WHERE membership_number = ?
         LIMIT 1`,
      )
      .get(normalizedMembershipNumber);
  }

  return row
    ? decryptMembershipRenewal(String(row['profile_data']), key)
    : undefined;
}

async function hasRenewalProfile(membershipNumber: string): Promise<boolean> {
  const normalizedMembershipNumber = membershipNumber.trim().replace(/^0+(?=\d)/, '');
  if (!hasPersistentStorageConfigured()) {
    return false;
  }

  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`SELECT membership_number
      FROM membership_directory_profiles
      WHERE membership_number = ${normalizedMembershipNumber}
      LIMIT 1`;
    return rows.length > 0;
  }

  return Boolean(
    getSqliteDatabase()
      .prepare(
        `SELECT membership_number
         FROM membership_directory_profiles
         WHERE membership_number = ?
         LIMIT 1`,
      )
      .get(normalizedMembershipNumber),
  );
}

async function getMembershipRenewalStatus(
  membershipNumber: string,
): Promise<boolean | null> {
  const normalizedMembershipNumber = membershipNumber.trim().replace(/^0+(?=\d)/, '');
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`SELECT renewed
      FROM membership_renewal_status
      WHERE membership_number = ${normalizedMembershipNumber}
      LIMIT 1`;
    const status = rows[0]?.['renewed'];
    return status === undefined ? null : status === true;
  }

  const row = getSqliteDatabase()
    .prepare(
      `SELECT renewed
       FROM membership_renewal_status
       WHERE membership_number = ?
       LIMIT 1`,
    )
    .get(normalizedMembershipNumber);
  return row ? Number(row['renewed']) === 1 : null;
}

async function setMembershipRenewalStatus(
  membershipNumber: string,
  renewed: boolean,
): Promise<void> {
  const normalizedMembershipNumber = membershipNumber.trim().replace(/^0+(?=\d)/, '');
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    await getNeonSql()`INSERT INTO membership_renewal_status
      (membership_number, renewed)
      VALUES (${normalizedMembershipNumber}, ${renewed})
      ON CONFLICT (membership_number)
      DO UPDATE SET renewed = EXCLUDED.renewed`;
    return;
  }

  getSqliteDatabase()
    .prepare(
      `INSERT INTO membership_renewal_status (membership_number, renewed)
       VALUES (?, ?)
       ON CONFLICT(membership_number)
       DO UPDATE SET renewed = excluded.renewed`,
    )
    .run(normalizedMembershipNumber, renewed ? 1 : 0);
}

async function removeMembershipDirectoryProfile(
  membershipNumber: string,
): Promise<void> {
  const normalizedMembershipNumber = membershipNumber.trim().replace(/^0+(?=\d)/, '');
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    await getNeonSql()`DELETE FROM membership_directory_profiles
      WHERE membership_number = ${normalizedMembershipNumber}`;
    return;
  }

  getSqliteDatabase()
    .prepare(
      `DELETE FROM membership_directory_profiles
       WHERE membership_number = ?`,
    )
    .run(normalizedMembershipNumber);
}

async function isMembershipRenewedCurrent(membershipNumber: string): Promise<boolean> {
  if (!hasPersistentStorageConfigured()) {
    return isMembershipRenewed(membershipNumber);
  }

  const status = await getMembershipRenewalStatus(membershipNumber);
  if (status !== null) {
    return status;
  }

  const normalizedMembershipNumber = membershipNumber.trim().replace(/^0+(?=\d)/, '');
  const key = getEncryptionKey();
  if (
    key &&
    (await getMembershipRenewals(key)).some(
      (renewal) =>
        renewal.membershipNumber.trim().replace(/^0+(?=\d)/, '') ===
        normalizedMembershipNumber,
    )
  ) {
    return true;
  }

  if (await hasRenewalProfile(normalizedMembershipNumber)) {
    return false;
  }
  return isMembershipRenewed(normalizedMembershipNumber);
}

async function saveMembershipDirectoryProfile(
  renewal: MembershipRenewal,
  key: Buffer,
): Promise<void> {
  const profiles = await getMembershipDirectoryProfiles(key);
  const profile =
    profiles.has(renewal.membershipNumber)
      ? mergeMembershipProfile(
          profiles.get(renewal.membershipNumber)!,
          renewal,
        )
      : renewal;
  const profileData = encryptJson(profile, key);
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    await getNeonSql()`INSERT INTO membership_directory_profiles
      (membership_number, profile_data)
      VALUES (${renewal.membershipNumber}, ${profileData})
      ON CONFLICT (membership_number)
      DO UPDATE SET profile_data = EXCLUDED.profile_data`;
    return;
  }

  getSqliteDatabase()
    .prepare(
      `INSERT INTO membership_directory_profiles (membership_number, profile_data)
       VALUES (?, ?)
       ON CONFLICT(membership_number)
       DO UPDATE SET profile_data = excluded.profile_data`,
    )
    .run(renewal.membershipNumber, profileData);
}

async function getMembershipRenewals(key: Buffer): Promise<MembershipRenewal[]> {
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`SELECT renewal_data
      FROM membership_renewals
      ORDER BY created_at DESC
      LIMIT 1000`;
    return rows.map((row) =>
      decryptMembershipRenewal(String(row['renewal_data']), key),
    );
  }

  return getSqliteDatabase()
    .prepare(
      `SELECT renewal_data
       FROM membership_renewals
       ORDER BY created_at DESC
       LIMIT 1000`,
    )
    .all()
    .map((row) =>
      decryptMembershipRenewal(String(row['renewal_data']), key),
    );
}

async function removeMembershipRenewal(renewalId: string): Promise<boolean> {
    const key = getEncryptionKey();
    if (!key) {
      throw new Error('Membership renewal storage encryption is not configured.');
    }
    const renewal = (await getMembershipRenewals(key)).find(
      (existing) => existing.id === renewalId,
    );
    if (!renewal) {
      return false;
    }

    if (process.env['DATABASE_URL']) {
      await ensureNeonSchema();
      const rows = await getNeonSql()`DELETE FROM membership_renewals
        WHERE id = ${renewalId}
        RETURNING id`;
      if (rows.length === 0) {
        return false;
      }
    } else {
      const result = getSqliteDatabase()
        .prepare('DELETE FROM membership_renewals WHERE id = ?')
        .run(renewalId);
      if (result.changes === 0) {
        return false;
      }
    }

    await setMembershipRenewalStatus(renewal.membershipNumber, false);
    await removeMembershipDirectoryProfile(renewal.membershipNumber);
    return true;
}

async function getMembershipRenewalClearSchedule(): Promise<RegistrationClearSchedule | null> {
    if (process.env['DATABASE_URL']) {
      await ensureNeonSchema();
      const rows = await getNeonSql()`SELECT requested_at, scheduled_for
        FROM membership_renewal_clear_schedule
        WHERE schedule_key = 'all'
        LIMIT 1`;
      const row = rows[0];
      return row
        ? {
            requestedAt: String(row['requested_at']),
            scheduledFor: String(row['scheduled_for']),
          }
        : null;
    }

    const row = getSqliteDatabase()
      .prepare(
        `SELECT requested_at, scheduled_for
         FROM membership_renewal_clear_schedule
         WHERE schedule_key = ?`,
      )
      .get('all');
    return row
      ? {
          requestedAt: String(row['requested_at']),
          scheduledFor: String(row['scheduled_for']),
        }
      : null;
}

async function scheduleMembershipRenewalClear(): Promise<RegistrationClearSchedule | null> {
    const requestedAt = new Date();
    const schedule: RegistrationClearSchedule = {
      requestedAt: requestedAt.toISOString(),
      scheduledFor: new Date(
        requestedAt.getTime() + 10 * 24 * 60 * 60 * 1000,
      ).toISOString(),
    };

    if (process.env['DATABASE_URL']) {
      await ensureNeonSchema();
      const rows = await getNeonSql()`INSERT INTO membership_renewal_clear_schedule
        (schedule_key, requested_at, scheduled_for)
        VALUES ('all', ${schedule.requestedAt}, ${schedule.scheduledFor})
        ON CONFLICT (schedule_key) DO NOTHING
        RETURNING requested_at, scheduled_for`;
      const row = rows[0];
      return row
        ? {
            requestedAt: String(row['requested_at']),
            scheduledFor: String(row['scheduled_for']),
          }
        : null;
    }

    const result = getSqliteDatabase()
      .prepare(
        `INSERT OR IGNORE INTO membership_renewal_clear_schedule
          (schedule_key, requested_at, scheduled_for)
         VALUES (?, ?, ?)`,
      )
      .run('all', schedule.requestedAt, schedule.scheduledFor);
    return result.changes > 0 ? schedule : null;
}

async function cancelMembershipRenewalClear(): Promise<boolean> {
    if (process.env['DATABASE_URL']) {
      await ensureNeonSchema();
      const rows = await getNeonSql()`DELETE FROM membership_renewal_clear_schedule
        WHERE schedule_key = 'all'
        RETURNING schedule_key`;
      return rows.length > 0;
    }

    const result = getSqliteDatabase()
      .prepare(
        'DELETE FROM membership_renewal_clear_schedule WHERE schedule_key = ?',
      )
      .run('all');
    return result.changes > 0;
}

async function clearMembershipRenewalsIfDue(): Promise<number> {
    const now = new Date().toISOString();
    if (process.env['DATABASE_URL']) {
      await ensureNeonSchema();
      const rows = await getNeonSql()`WITH due_schedule AS MATERIALIZED (
          SELECT schedule_key, requested_at
          FROM membership_renewal_clear_schedule
          WHERE schedule_key = 'all' AND scheduled_for <= ${now}
          FOR UPDATE
        ),
        deleted AS (
          DELETE FROM membership_renewals
          USING due_schedule
          WHERE membership_renewals.created_at <= due_schedule.requested_at
          RETURNING membership_renewals.id
        ),
        removed_schedule AS (
          DELETE FROM membership_renewal_clear_schedule
          USING due_schedule
          WHERE membership_renewal_clear_schedule.schedule_key = due_schedule.schedule_key
          RETURNING membership_renewal_clear_schedule.schedule_key
        )
        SELECT COUNT(*)::int AS deleted_count FROM deleted`;
      return Number(rows[0]?.['deleted_count'] ?? 0);
    }

    const localDatabase = getSqliteDatabase();
    localDatabase.exec('BEGIN IMMEDIATE');
    try {
      const schedule = localDatabase
        .prepare(
          `SELECT requested_at, scheduled_for
           FROM membership_renewal_clear_schedule
           WHERE schedule_key = ?`,
        )
        .get('all');
      if (!schedule || String(schedule['scheduled_for']) > now) {
        localDatabase.exec('COMMIT');
        return 0;
      }

      const result = localDatabase
        .prepare('DELETE FROM membership_renewals WHERE created_at <= ?')
        .run(String(schedule['requested_at']));
      localDatabase
        .prepare(
          'DELETE FROM membership_renewal_clear_schedule WHERE schedule_key = ?',
        )
        .run('all');
      localDatabase.exec('COMMIT');
      return Number(result.changes);
    } catch (error) {
      localDatabase.exec('ROLLBACK');
      throw error;
    }
}

async function saveContactDetailsUpdate(
    update: ContactDetailsUpdate,
    key: Buffer,
): Promise<void> {
    const updateData = encryptJson(update, key);
    if (process.env['DATABASE_URL']) {
      await ensureNeonSchema();
      await getNeonSql()`INSERT INTO contact_details_updates
        (id, created_at, update_data)
        VALUES (${update.id}, ${update.createdAt}, ${updateData})`;
      return;
    }
    getSqliteDatabase()
      .prepare(
        `INSERT INTO contact_details_updates (id, created_at, update_data)
         VALUES (?, ?, ?)`,
      )
      .run(update.id, update.createdAt, updateData);
}

async function getContactDetailsUpdates(key: Buffer): Promise<ContactDetailsUpdate[]> {
    if (process.env['DATABASE_URL']) {
      await ensureNeonSchema();
      const rows = await getNeonSql()`SELECT update_data
        FROM contact_details_updates
        ORDER BY created_at DESC
        LIMIT 1000`;
      return rows.map((row) => decryptContactDetailsUpdate(String(row['update_data']), key));
    }
    return getSqliteDatabase()
      .prepare(
        `SELECT update_data
         FROM contact_details_updates
         ORDER BY created_at DESC
         LIMIT 1000`,
      )
      .all()
      .map((row) => decryptContactDetailsUpdate(String(row['update_data']), key));
}

async function removeContactDetailsUpdate(updateId: string): Promise<boolean> {
    if (process.env['DATABASE_URL']) {
      await ensureNeonSchema();
      const rows = await getNeonSql()`DELETE FROM contact_details_updates
        WHERE id = ${updateId}
        RETURNING id`;
      return rows.length > 0;
    }
    const result = getSqliteDatabase()
      .prepare('DELETE FROM contact_details_updates WHERE id = ?')
      .run(updateId);
    return result.changes > 0;
}

async function getContactDetailsClearSchedule(): Promise<RegistrationClearSchedule | null> {
    if (process.env['DATABASE_URL']) {
      await ensureNeonSchema();
      const rows = await getNeonSql()`SELECT requested_at, scheduled_for
        FROM contact_details_clear_schedule
        WHERE schedule_key = 'all'
        LIMIT 1`;
      const row = rows[0];
      return row
        ? { requestedAt: String(row['requested_at']), scheduledFor: String(row['scheduled_for']) }
        : null;
    }
    const row = getSqliteDatabase()
      .prepare(
        `SELECT requested_at, scheduled_for
         FROM contact_details_clear_schedule
         WHERE schedule_key = ?`,
      )
      .get('all');
    return row
      ? { requestedAt: String(row['requested_at']), scheduledFor: String(row['scheduled_for']) }
      : null;
}

async function scheduleContactDetailsClear(): Promise<RegistrationClearSchedule | null> {
    const requestedAt = new Date();
    const schedule: RegistrationClearSchedule = {
      requestedAt: requestedAt.toISOString(),
      scheduledFor: new Date(requestedAt.getTime() + 10 * 24 * 60 * 60 * 1000).toISOString(),
    };
    if (process.env['DATABASE_URL']) {
      await ensureNeonSchema();
      const rows = await getNeonSql()`INSERT INTO contact_details_clear_schedule
        (schedule_key, requested_at, scheduled_for)
        VALUES ('all', ${schedule.requestedAt}, ${schedule.scheduledFor})
        ON CONFLICT (schedule_key) DO NOTHING
        RETURNING requested_at, scheduled_for`;
      const row = rows[0];
      return row
        ? { requestedAt: String(row['requested_at']), scheduledFor: String(row['scheduled_for']) }
        : null;
    }
    const result = getSqliteDatabase()
      .prepare(
        `INSERT OR IGNORE INTO contact_details_clear_schedule
          (schedule_key, requested_at, scheduled_for)
         VALUES (?, ?, ?)`,
      )
      .run('all', schedule.requestedAt, schedule.scheduledFor);
    return result.changes > 0 ? schedule : null;
}

async function cancelContactDetailsClear(): Promise<boolean> {
    if (process.env['DATABASE_URL']) {
      await ensureNeonSchema();
      const rows = await getNeonSql()`DELETE FROM contact_details_clear_schedule
        WHERE schedule_key = 'all'
        RETURNING schedule_key`;
      return rows.length > 0;
    }
    const result = getSqliteDatabase()
      .prepare('DELETE FROM contact_details_clear_schedule WHERE schedule_key = ?')
      .run('all');
    return result.changes > 0;
}

async function clearContactDetailsIfDue(): Promise<number> {
    const now = new Date().toISOString();
    if (process.env['DATABASE_URL']) {
      await ensureNeonSchema();
      const rows = await getNeonSql()`WITH due_schedule AS MATERIALIZED (
          SELECT schedule_key, requested_at
          FROM contact_details_clear_schedule
          WHERE schedule_key = 'all' AND scheduled_for <= ${now}
          FOR UPDATE
        ),
        deleted AS (
          DELETE FROM contact_details_updates
          USING due_schedule
          WHERE contact_details_updates.created_at <= due_schedule.requested_at
          RETURNING contact_details_updates.id
        ),
        removed_schedule AS (
          DELETE FROM contact_details_clear_schedule
          USING due_schedule
          WHERE contact_details_clear_schedule.schedule_key = due_schedule.schedule_key
          RETURNING contact_details_clear_schedule.schedule_key
        )
        SELECT COUNT(*)::int AS deleted_count FROM deleted`;
      return Number(rows[0]?.['deleted_count'] ?? 0);
    }
    const localDatabase = getSqliteDatabase();
    localDatabase.exec('BEGIN IMMEDIATE');
    try {
      const schedule = localDatabase
        .prepare(
          `SELECT requested_at, scheduled_for
           FROM contact_details_clear_schedule
           WHERE schedule_key = ?`,
        )
        .get('all');
      if (!schedule || String(schedule['scheduled_for']) > now) {
        localDatabase.exec('COMMIT');
        return 0;
      }
      const result = localDatabase
        .prepare('DELETE FROM contact_details_updates WHERE created_at <= ?')
        .run(String(schedule['requested_at']));
      localDatabase
        .prepare('DELETE FROM contact_details_clear_schedule WHERE schedule_key = ?')
        .run('all');
      localDatabase.exec('COMMIT');
      return Number(result.changes);
    } catch (error) {
      localDatabase.exec('ROLLBACK');
      throw error;
    }
}

async function getRegistration(
  registrationId: string,
): Promise<StoredRegistrationRow | undefined> {
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`SELECT registration_data, email_sent
      FROM registrations
      WHERE id = ${registrationId}
      LIMIT 1`;
    const row = rows[0];
    return row
      ? {
          registration_data: row['registration_data'],
          email_sent: row['email_sent'],
        }
      : undefined;
  }

  const row = getSqliteDatabase()
    .prepare(
      `SELECT registration_data, email_sent
       FROM registrations WHERE id = ?`,
    )
    .get(registrationId);
  return row
    ? {
        registration_data: row['registration_data'],
        email_sent: row['email_sent'],
      }
    : undefined;
}

async function removeRegistration(registrationId: string): Promise<boolean> {
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`DELETE FROM registrations
      WHERE id = ${registrationId}
      RETURNING id`;
    return rows.length > 0;
  }

  const result = getSqliteDatabase()
    .prepare('DELETE FROM registrations WHERE id = ?')
    .run(registrationId);
  return result.changes > 0;
}

async function getRegistrationClearSchedule(): Promise<RegistrationClearSchedule | null> {
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`SELECT requested_at, scheduled_for
      FROM registration_clear_schedule
      WHERE schedule_key = 'all'
      LIMIT 1`;
    const row = rows[0];
    return row
      ? {
          requestedAt: String(row['requested_at']),
          scheduledFor: String(row['scheduled_for']),
        }
      : null;
  }

  const row = getSqliteDatabase()
    .prepare(
      `SELECT requested_at, scheduled_for
       FROM registration_clear_schedule
       WHERE schedule_key = ?`,
    )
    .get('all');
  return row
    ? {
        requestedAt: String(row['requested_at']),
        scheduledFor: String(row['scheduled_for']),
      }
    : null;
}

async function scheduleRegistrationClear(): Promise<RegistrationClearSchedule | null> {
  const requestedAt = new Date();
  const schedule: RegistrationClearSchedule = {
    requestedAt: requestedAt.toISOString(),
    scheduledFor: new Date(requestedAt.getTime() + 10 * 24 * 60 * 60 * 1000).toISOString(),
  };

  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`INSERT INTO registration_clear_schedule
      (schedule_key, requested_at, scheduled_for)
      VALUES ('all', ${schedule.requestedAt}, ${schedule.scheduledFor})
      ON CONFLICT (schedule_key) DO NOTHING
      RETURNING requested_at, scheduled_for`;
    const row = rows[0];
    return row
      ? {
          requestedAt: String(row['requested_at']),
          scheduledFor: String(row['scheduled_for']),
        }
      : null;
  }

  const result = getSqliteDatabase()
    .prepare(
      `INSERT OR IGNORE INTO registration_clear_schedule
        (schedule_key, requested_at, scheduled_for)
       VALUES (?, ?, ?)`,
    )
    .run('all', schedule.requestedAt, schedule.scheduledFor);
  return result.changes > 0 ? schedule : null;
}

async function cancelRegistrationClear(): Promise<boolean> {
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`DELETE FROM registration_clear_schedule
      WHERE schedule_key = 'all'
      RETURNING schedule_key`;
    return rows.length > 0;
  }

  const result = getSqliteDatabase()
    .prepare('DELETE FROM registration_clear_schedule WHERE schedule_key = ?')
    .run('all');
  return result.changes > 0;
}

async function clearRegistrationsIfDue(): Promise<number> {
  const now = new Date().toISOString();
  if (process.env['DATABASE_URL']) {
    await ensureNeonSchema();
    const rows = await getNeonSql()`WITH due_schedule AS MATERIALIZED (
        SELECT schedule_key, requested_at
        FROM registration_clear_schedule
        WHERE schedule_key = 'all' AND scheduled_for <= ${now}
        FOR UPDATE
      ),
      deleted AS (
        DELETE FROM registrations
        USING due_schedule
        WHERE registrations.created_at <= due_schedule.requested_at
        RETURNING registrations.id
      ),
      removed_schedule AS (
        DELETE FROM registration_clear_schedule
        USING due_schedule
        WHERE registration_clear_schedule.schedule_key = due_schedule.schedule_key
        RETURNING registration_clear_schedule.schedule_key
      )
      SELECT COUNT(*)::int AS deleted_count FROM deleted`;
    return Number(rows[0]?.['deleted_count'] ?? 0);
  }

  const localDatabase = getSqliteDatabase();
  localDatabase.exec('BEGIN IMMEDIATE');
  try {
    const schedule = localDatabase
      .prepare(
        `SELECT requested_at, scheduled_for
         FROM registration_clear_schedule
         WHERE schedule_key = ?`,
      )
      .get('all');
    if (!schedule || String(schedule['scheduled_for']) > now) {
      localDatabase.exec('COMMIT');
      return 0;
    }

    const result = localDatabase
      .prepare('DELETE FROM registrations WHERE created_at <= ?')
      .run(String(schedule['requested_at']));
    localDatabase
      .prepare('DELETE FROM registration_clear_schedule WHERE schedule_key = ?')
      .run('all');
    localDatabase.exec('COMMIT');
    return Number(result.changes);
  } catch (error) {
    localDatabase.exec('ROLLBACK');
    throw error;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMembershipApplication(
  value: unknown,
): value is NewMembershipApplication {
  const isAge = (age: unknown): age is number | null =>
    age === null ||
    (typeof age === 'number' && Number.isInteger(age) && age >= 0 && age <= 120);
  return (
    isRecord(value) &&
    typeof value['id'] === 'string' &&
    typeof value['createdAt'] === 'string' &&
    (value['membershipNumber'] === undefined ||
      (typeof value['membershipNumber'] === 'string' &&
        /^\d+$/.test(value['membershipNumber']))) &&
    typeof value['email'] === 'string' &&
    (value['membershipType'] === 'individual' || value['membershipType'] === 'family') &&
    (value['paymentStatus'] === 'paid' ||
      value['paymentStatus'] === 'pay-after-submission') &&
    (typeof value['paymentDate'] === 'string' || value['paymentDate'] === null) &&
    typeof value['membershipHolderName'] === 'string' &&
    typeof value['memberAge'] === 'number' &&
    isAge(value['memberAge']) &&
    typeof value['spouseName'] === 'string' &&
    isAge(value['spouseAge']) &&
    Array.isArray(value['children']) &&
    value['children'].length === 4 &&
    value['children'].every(
      (child) =>
        isRecord(child) &&
        typeof child['name'] === 'string' &&
        isAge(child['age']),
    ) &&
    typeof value['otherFamilyMembers'] === 'string' &&
    typeof value['address'] === 'string' &&
    typeof value['postcode'] === 'string' &&
    typeof value['keralaHomeAddress'] === 'string' &&
    typeof value['phone'] === 'string' &&
    typeof value['spousePhone'] === 'string' &&
    typeof value['additionalPhones'] === 'string' &&
    value['consent'] === true
  );
}

function isGame(value: unknown): value is Game {
  return (
    typeof value === 'string' &&
    (registrationGames as readonly string[]).includes(value)
  );
}

function validPersonName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.trim().length <= 120 &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

function normalizePhoneNumber(value: string): string {
  let digits = value.replace(/\D/g, '');
  if (digits.startsWith('0044')) {
    digits = digits.slice(4);
    return `0${digits}`;
  }
  if (digits.startsWith('44')) {
    digits = digits.slice(2);
    return `0${digits}`;
  }
  return digits.startsWith('0') ? digits : `0${digits}`;
}

function getMemberPhoneNumbers(
  membershipNumber: string,
  memberPhone: string | undefined,
  profile?: MembershipRenewal,
): string[] {
  const phones = [
    ...getMembershipPhoneNumbers(
      membershipNumber,
      memberPhone,
      profile?.membershipType === 'family' ? profile.spousePhone : undefined,
    ),
    profile?.phone,
    profile?.mobileNumber,
    ...(profile?.membershipType === 'family' ? [profile.spousePhone] : []),
    ...(profile?.additionalPhones.split(/[;,]/) ?? []),
  ];
  return [
    ...new Set(
      phones
        .filter((phone): phone is string => Boolean(phone?.trim()))
        .map((phone) => phone.trim()),
    ),
  ];
}

function getCategory(age: number): string {
  if (age <= 13) {
    return '8–13';
  }
  if (age <= 17) {
    return '14–17';
  }
  return '18+';
}

function validateRegistration(value: unknown):
  | { valid: true; registration: RegistrationInput }
  | { valid: false; message: string } {
  if (!isRecord(value)) {
    return { valid: false, message: 'Registration details are missing or invalid.' };
  }
  const {
    name,
    membershipNumber,
    age,
    phone,
    email,
    guardian,
    games,
    consent,
    paymentConfirmed,
  } = value;
  const emailValue = email === undefined ? '' : email;
  const guardianValue = guardian === undefined ? '' : guardian;
  if (!validPersonName(name)) {
    return { valid: false, message: 'Enter a valid participant name.' };
  }
  if (
    typeof membershipNumber !== 'string' ||
    membershipNumber.trim().length === 0 ||
    membershipNumber.trim().length > 50 ||
    /[\u0000-\u001f\u007f]/.test(membershipNumber)
  ) {
    return { valid: false, message: 'Enter a valid membership number.' };
  }
  if (typeof age !== 'number' || !Number.isInteger(age) || age < 8 || age > 120) {
    return { valid: false, message: 'Participant age must be between 8 and 120.' };
  }
  if (
    typeof phone !== 'string' ||
    phone.trim().length < 7 ||
    phone.trim().length > 30 ||
    !/^[+()\d.\-\s]+$/.test(phone.trim())
  ) {
    return { valid: false, message: 'Enter a valid contact number.' };
  }
  if (
    typeof emailValue !== 'string' ||
    emailValue.length > 254 ||
    (emailValue.length > 0 && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue))
  ) {
    return { valid: false, message: 'Enter a valid email address.' };
  }
  if (age < 18 && !validPersonName(guardianValue)) {
    return {
      valid: false,
      message: 'A parent or guardian name is required for participants under 18.',
    };
  }
  if (age >= 18 && guardianValue !== '') {
    return { valid: false, message: 'Parent or guardian details are only collected for minors.' };
  }
  const guardianName = typeof guardianValue === 'string' ? guardianValue.trim() : '';
  if (!Array.isArray(games) || games.length === 0 || !games.every(isGame)) {
    return { valid: false, message: 'Select one or more valid games.' };
  }
  const selectedGames = games.filter(isGame);
  if (new Set(selectedGames).size !== selectedGames.length) {
    return { valid: false, message: 'Each game may only be selected once.' };
  }
  if (age < 18 && selectedGames.includes('Cards')) {
    return { valid: false, message: 'Cards is available to participants aged 18 and over.' };
  }
  if (consent !== true) {
    return { valid: false, message: 'Consent is required to submit a registration.' };
  }
  if (paymentConfirmed !== true) {
    return {
      valid: false,
      message: 'Please confirm the £5 registration fee has been paid for this participant.',
    };
  }

  return {
    valid: true,
    registration: {
      name: name.trim(),
      membershipNumber: membershipNumber.trim(),
      age,
      phone: phone.trim(),
      email: emailValue.trim(),
      guardian: age < 18 ? guardianName : '',
      paymentConfirmed,
      games: selectedGames,
    },
  };
}
function validateChristmasRegistration(value: unknown) {
  if (!isRecord(value)) {
    throw new Error('Invalid registration details.');
  }

  const {
    memberId,
    fullName,
    mobileNumber,
    email,
    paidAttendees,
    childrenUnder5,
    paymentReference,
    paymentConfirmed
  } = value;

  const membershipId =
    normalizeChristmasMembershipId(memberId);

  if (
    typeof fullName !== 'string' ||
    !fullName.trim() ||
    fullName.length > 150
  ) {
    throw new Error('Enter a valid full name.');
  }

  if (
    typeof mobileNumber !== 'string' ||
    !/^[+\d\s()-]{7,30}$/.test(mobileNumber.trim()) ||
    mobileNumber.replace(/\D/g, '').length < 7
  ) {
    throw new Error('Enter a valid mobile number.');
  }

  if (
    typeof email !== 'string' ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  ) {
    throw new Error('Enter a valid email address.');
  }

  if (
    typeof paidAttendees !== 'number' ||
    !Number.isSafeInteger(paidAttendees) ||
    paidAttendees < 1 ||
    paidAttendees > 2147483647 / 2000
  ) {
    throw new Error('Enter a valid paid attendee count.');
  }

  if (
    typeof childrenUnder5 !== 'number' ||
    !Number.isSafeInteger(childrenUnder5) ||
    childrenUnder5 < 0 ||
    childrenUnder5 > 2147483647
  ) {
    throw new Error('Enter a valid children count.');
  }

  if (
    typeof paymentReference !== 'string' ||
    !paymentReference.trim() ||
    paymentReference.length > 100
  ) {
    throw new Error('Enter a valid bank transfer reference.');
  }

  if (paymentConfirmed !== true) {
    throw new Error('Please confirm your payment.');
  }

  return {
    membershipId,
    fullName: fullName.trim(),
    mobileNumber: mobileNumber.trim(),
    email: email.trim(),
    paidAttendees,
    childrenUnder5,
    paymentReference: paymentReference.trim(),
    paymentConfirmed: true,
    amountDuePence: paidAttendees * 2000
  };
}

function createEmailTransporter(): Transporter | null {
  const host = process.env['SMTP_HOST'];
  const user = process.env['SMTP_USER'];
  const pass = process.env['SMTP_PASS'];
  const port = Number(process.env['SMTP_PORT'] || 587);
  if (!host || !user || !pass || !Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: process.env['SMTP_SECURE'] === 'true' || port === 465,
    auth: { user, pass },
  });
}

function getEncryptionKey(): Buffer | null {
  const encodedKey = process.env['REGISTRATION_ENCRYPTION_KEY'];
  if (!encodedKey) {
    return null;
  }

  const key = Buffer.from(encodedKey, 'base64');
  return key.length === 32 && key.toString('base64') === encodedKey ? key : null;
}

function getRegistrationConfigurationIssues(): string[] {
  const issues = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'].filter(
    (key) => !process.env[key],
  );
  const port = process.env['SMTP_PORT'];
  if (port && (!Number.isInteger(Number(port)) || Number(port) < 1 || Number(port) > 65535)) {
    issues.push('SMTP_PORT (must be between 1 and 65535)');
  }
  if (!getEncryptionKey()) {
    issues.push('REGISTRATION_ENCRYPTION_KEY (must be 32-byte base64)');
  }
  return issues;
}

function encryptRegistration(registration: Registration, key: Buffer): string {
  return encryptJson(registration, key);
}

function encryptJson(value: unknown, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(value), 'utf8'),
    cipher.final(),
  ]);
  return JSON.stringify({
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  });
}

function decryptJson(encodedData: string, key: Buffer): unknown {
  const envelope: unknown = JSON.parse(encodedData);
  if (
    !isRecord(envelope) ||
    typeof envelope['iv'] !== 'string' ||
    typeof envelope['tag'] !== 'string' ||
    typeof envelope['ciphertext'] !== 'string'
  ) {
    throw new Error('Stored encrypted data is invalid.');
  }

  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(envelope['iv'], 'base64'),
  );
  decipher.setAuthTag(Buffer.from(envelope['tag'], 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(envelope['ciphertext'], 'base64')),
    decipher.final(),
  ]).toString('utf8');
  return JSON.parse(plaintext);
}

function decryptMembershipRenewal(
  encodedData: string,
  key: Buffer,
): MembershipRenewal {
  const value = decryptJson(encodedData, key);
  if (!isMembershipRenewal(value)) {
    throw new Error('Stored membership renewal data is invalid.');
  }
  return value;
}

function decryptMembershipApplication(
  encodedData: string,
  key: Buffer,
): NewMembershipApplication {
  const value = decryptJson(encodedData, key);
  if (!isMembershipApplication(value)) {
    throw new Error('Stored membership application data is invalid.');
  }
  return value;
}

function isMembershipRenewal(value: unknown): value is MembershipRenewal {
  return (
    isRecord(value) &&
    typeof value['id'] === 'string' &&
    typeof value['createdAt'] === 'string' &&
    (value['mobileNumber'] === undefined ||
      typeof value['mobileNumber'] === 'string') &&
    typeof value['email'] === 'string' &&
    (value['membershipType'] === 'individual' ||
      value['membershipType'] === 'family') &&
    typeof value['membershipNumber'] === 'string' &&
    typeof value['membershipHolderName'] === 'string' &&
    typeof value['memberAge'] === 'number' &&
    typeof value['spouseName'] === 'string' &&
    (value['spouseAge'] === null || typeof value['spouseAge'] === 'number') &&
    Array.isArray(value['children']) &&
    value['children'].every(
      (child) =>
        isRecord(child) &&
        typeof child['name'] === 'string' &&
        (child['age'] === null || typeof child['age'] === 'number'),
    ) &&
    typeof value['otherFamilyMembers'] === 'string' &&
    typeof value['address'] === 'string' &&
    typeof value['postcode'] === 'string' &&
    typeof value['phone'] === 'string' &&
    typeof value['spousePhone'] === 'string' &&
    typeof value['additionalPhones'] === 'string' &&
    value['consent'] === true
  );
}

function decryptContactDetailsUpdate(
  encodedData: string,
  key: Buffer,
): ContactDetailsUpdate {
  const value = decryptJson(encodedData, key);
  if (
    !isRecord(value) ||
    typeof value['id'] !== 'string' ||
    typeof value['createdAt'] !== 'string' ||
    typeof value['phone'] !== 'string' ||
    typeof value['membershipNumber'] !== 'string' ||
    typeof value['name'] !== 'string' ||
    typeof value['email'] !== 'string' ||
    typeof value['address'] !== 'string' ||
    (value['keralaHomeAddress'] !== undefined &&
      typeof value['keralaHomeAddress'] !== 'string') ||
    (value['membershipType'] !== undefined &&
      value['membershipType'] !== 'individual' &&
      value['membershipType'] !== 'family') ||
    (value['spouseName'] !== undefined && typeof value['spouseName'] !== 'string') ||
    (value['spouseAge'] !== undefined &&
      value['spouseAge'] !== null &&
      typeof value['spouseAge'] !== 'number') ||
    (value['spousePhone'] !== undefined && typeof value['spousePhone'] !== 'string') ||
    (value['children'] !== undefined &&
      (!Array.isArray(value['children']) ||
        !value['children'].every(
          (child) =>
            isRecord(child) &&
            typeof child['name'] === 'string' &&
            (child['age'] === null || typeof child['age'] === 'number'),
        ))) ||
    value['consent'] !== true
  ) {
    throw new Error('Stored contact details update data is invalid.');
  }
  return {
    id: value['id'],
    createdAt: value['createdAt'],
    phone: value['phone'],
    membershipNumber: value['membershipNumber'],
    membershipType:
      value['membershipType'] === 'family' ? 'family' : 'individual',
    name: value['name'],
    email: value['email'],
    address: value['address'],
    keralaHomeAddress:
      typeof value['keralaHomeAddress'] === 'string'
        ? value['keralaHomeAddress']
        : '',
    spouseName: typeof value['spouseName'] === 'string' ? value['spouseName'] : '',
    spouseAge:
      typeof value['spouseAge'] === 'number' ? value['spouseAge'] : null,
    spousePhone: typeof value['spousePhone'] === 'string' ? value['spousePhone'] : '',
    children: Array.isArray(value['children'])
      ? value['children'].map((child) => ({
          name: String(child['name']),
          age: typeof child['age'] === 'number' ? child['age'] : null,
        }))
      : [],
    consent: true,
  };
}

function decryptRegistration(
  encodedData: string,
  key: Buffer,
  emailSent: boolean,
): Registration {
  const envelope: unknown = JSON.parse(encodedData);
  if (
    !isRecord(envelope) ||
    typeof envelope['iv'] !== 'string' ||
    typeof envelope['tag'] !== 'string' ||
    typeof envelope['ciphertext'] !== 'string'
  ) {
    throw new Error('Stored registration data is invalid.');
  }

  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(envelope['iv'], 'base64'),
  );
  decipher.setAuthTag(Buffer.from(envelope['tag'], 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(envelope['ciphertext'], 'base64')),
    decipher.final(),
  ]).toString('utf8');
  const value: unknown = JSON.parse(plaintext);
  if (
    !isRecord(value) ||
    typeof value['id'] !== 'string' ||
    typeof value['createdAt'] !== 'string' ||
    typeof value['name'] !== 'string' ||
    (value['membershipNumber'] !== undefined &&
      typeof value['membershipNumber'] !== 'string') ||
    typeof value['age'] !== 'number' ||
    typeof value['phone'] !== 'string' ||
    typeof value['email'] !== 'string' ||
    typeof value['guardian'] !== 'string' ||
    (value['paymentConfirmed'] !== undefined &&
      typeof value['paymentConfirmed'] !== 'boolean') ||
    !Array.isArray(value['games'])
  ) {
    throw new Error('Stored registration data is invalid.');
  }
  const games = value['games'].filter(
    (choice): choice is GameChoice =>
      isRecord(choice) &&
      isGame(choice['game']) &&
      typeof choice['category'] === 'string',
  );
  if (games.length !== value['games'].length) {
    throw new Error('Stored registration games are invalid.');
  }

  return {
    id: value['id'],
    createdAt: value['createdAt'],
    name: value['name'],
    membershipNumber:
      typeof value['membershipNumber'] === 'string' ? value['membershipNumber'] : '',
    age: value['age'],
    phone: value['phone'],
    email: value['email'],
    guardian: value['guardian'],
    paymentConfirmed: value['paymentConfirmed'] === true,
    games,
    emailSent,
  };
}

function buildRegistrationEmail(registration: Registration): string {
  const gameList = registration.games
    .map(({ game, category }) => `- ${game}: ${category}`)
    .join('\n');
  return [
    'A new MAS Board Games 2026 registration has been submitted.',
    '',
    `Name: ${registration.name}`,
    `Membership number: ${registration.membershipNumber}`,
    `Age on event day: ${registration.age}`,
    `Contact number: ${registration.phone}`,
    `Email: ${registration.email || 'Not provided'}`,
    `Parent / guardian: ${registration.guardian || 'Not applicable'}`,
    `Registration fee: £5 per participant`,
    `Payment confirmation: ${registration.paymentConfirmed ? 'Participant confirmed bank transfer; verify against bank records' : 'Not confirmed'}`,
    '',
    'Selected games:',
    gameList,
    '',
    `Registration ID: ${registration.id}`,
    `Submitted: ${registration.createdAt}`,
  ].join('\n');
}

function buildParticipantConfirmationEmail(registration: Registration): string {
  return [
    `Hello ${registration.name},`,
    '',
    'Your registration for MAS Board Games 2026 has been received.',
    '',
    'Date: 28 November 2026',
    'Time: 12:00 PM–5:00 PM UK time',
    'Venue: Toynbee School, Bodycoats Road, Chandlers Ford, Eastleigh SO53 2PL',
    '',
    'We look forward to seeing you!',
    'Malayalee Association of Southampton',
  ].join('\n');
}

function signAdminJwt(subject: string, tokenVersion: number): string {
  const secret = getAdminJwtSecret();
  if (!secret) {
    throw new Error('JWT_SECRET must be configured with at least 32 characters.');
  }
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: subject,
      role: 'admin',
      ver: tokenVersion,
      iat: now,
      exp: now + 60 * 60,
    } satisfies JwtClaims),
  ).toString('base64url');
  const unsigned = `${header}.${payload}`;
  const signature = createHmac('sha256', secret).update(unsigned).digest('base64url');
  return `${unsigned}.${signature}`;
}

function verifyAdminJwt(token: string): JwtClaims | null {
  const secret = getAdminJwtSecret();
  const parts = token.split('.');
  if (!secret || parts.length !== 3 || token.length > 4096) {
    return null;
  }
  const [encodedHeader, encodedPayload, signature] = parts;
  const unsigned = `${encodedHeader}.${encodedPayload}`;
  const expectedSignature = createHmac('sha256', secret)
    .update(unsigned)
    .digest();
  let actualSignature: Buffer;
  let header: unknown;
  let claims: unknown;
  try {
    actualSignature = Buffer.from(signature, 'base64url');
    header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (
    actualSignature.length !== expectedSignature.length ||
    !timingSafeEqual(actualSignature, expectedSignature) ||
    !isRecord(header) ||
    header['alg'] !== 'HS256' ||
    header['typ'] !== 'JWT' ||
    !isRecord(claims) ||
    typeof claims['sub'] !== 'string' ||
    claims['role'] !== 'admin' ||
    typeof claims['ver'] !== 'number' ||
    !Number.isInteger(claims['ver']) ||
    typeof claims['iat'] !== 'number' ||
    typeof claims['exp'] !== 'number'
  ) {
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  if (claims['exp'] <= now || claims['iat'] > now + 60) {
    return null;
  }
  return claims as JwtClaims;
}

function hashOpaqueToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

async function hashAdminPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derivedKey = await new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, (error, key) => {
      if (error) {
        reject(error);
      } else {
        resolve(key as Buffer);
      }
    });
  });
  return `scrypt$${salt.toString('hex')}$${derivedKey.toString('hex')}`;
}

async function verifyAdminPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  const [algorithm, saltHex, hashHex] = storedHash.split('$');
  if (
    algorithm !== 'scrypt' ||
    !saltHex ||
    !/^[\da-f]{32}$/i.test(saltHex) ||
    !hashHex ||
    !/^[\da-f]{128}$/i.test(hashHex)
  ) {
    return false;
  }
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await new Promise<Buffer>((resolve, reject) => {
    scrypt(password, Buffer.from(saltHex, 'hex'), expected.length, (error, key) => {
      if (error) {
        reject(error);
      } else {
        resolve(key as Buffer);
      }
    });
  });
  return timingSafeEqual(actual, expected);
}

function adminAuthentication(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  void (async () => {
    if (!getAdminJwtSecret()) {
      res.status(503).json({ message: 'JWT authentication is not configured.' });
      return;
    }
    const authorization = req.get('authorization') || '';
    const token = authorization.startsWith('Bearer ')
      ? authorization.slice(7)
      : '';
    const claims = verifyAdminJwt(token);
    if (!claims) {
      res.status(401).json({ message: 'Sign in to access the admin dashboard.' });
      return;
    }
    if (claims.sub === 'bootstrap-admin') {
      if (!process.env['ADMIN_USERNAME'] || !process.env['ADMIN_PASSWORD']) {
        res.status(401).json({ message: 'Admin account is no longer active.' });
        return;
      }
      next();
      return;
    }
    const account = await getAdminAccountById(claims.sub);
    if (
      !account ||
      account.role !== claims.role ||
      account.status !== 'approved' ||
      account.tokenVersion !== claims.ver
    ) {
      res.status(401).json({ message: 'Admin account is not authorized.' });
      return;
    }
    res.locals['adminAccount'] = account;
    next();
  })().catch(next);
}

function cronAuthentication(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const expectedSecret = process.env['CRON_SECRET'];
  if (!expectedSecret) {
    res.status(503).json({ message: 'Scheduled clear is not configured.' });
    return;
  }

  const authorization = req.get('authorization') || '';
  const providedSecret = authorization.startsWith('Bearer ')
    ? authorization.slice(7)
    : '';
  const providedBuffer = Buffer.from(providedSecret);
  const expectedBuffer = Buffer.from(expectedSecret);
  if (
    providedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(providedBuffer, expectedBuffer)
  ) {
    res.status(401).json({ message: 'Unauthorized.' });
    return;
  }
  next();
}

function readRegistration(
  row: StoredRegistrationRow,
  key: Buffer,
): Registration {
  return decryptRegistration(
    String(row['registration_data']),
    key,
    row['email_sent'] === true || Number(row['email_sent']) === 1,
  );
}

app.post('/api/registrations', async (req, res, next) => {
  const validation = validateRegistration(req.body);
  if (!validation.valid) {
    res.status(400).json({ message: validation.message });
    return;
  }

  try {
    if (!(await isMembershipRenewedCurrent(validation.registration.membershipNumber))) {
      res.status(403).json({
        message: Object.hasOwn(
          membershipDirectory,
          validation.registration.membershipNumber.trim().replace(/^0+(?=\d)/, ''),
        )
          ? 'Your MAS membership must be renewed before registering for board games.'
          : 'Please register your MAS membership before registering for board games.',
      });
      return;
    }
  } catch (error) {
    next(error);
    return;
  }

  const transporter = createEmailTransporter();
  const encryptionKey = getEncryptionKey();
  if (!transporter || !encryptionKey) {
    const configurationIssues = getRegistrationConfigurationIssues();
    res.status(503).json({
      message: `Registration is not open yet. Configure these Vercel environment variables: ${configurationIssues.join(', ') || 'SMTP settings'}.`,
    });
    return;
  }
  if (!hasPersistentStorageConfigured()) {
    res.status(503).json({
      message: 'Registration storage is not configured. Set DATABASE_URL before accepting registrations.',
    });
    return;
  }

  try {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const { registration } = validation;
    const games = registration.games.map((game) => ({
      game,
      category: game === 'Cards' ? '18+' : getCategory(registration.age),
    }));
    const savedRegistration: Registration = {
      ...registration,
      id,
      createdAt,
      games,
      emailSent: false,
    };
    await saveRegistration(savedRegistration, encryptionKey);

    try {
      await transporter.sendMail({
        from: process.env['SMTP_FROM'] || process.env['SMTP_USER'],
        to: 'masouthampton@gmail.com',
        subject: 'New MAS Board Games 2026 registration',
        text: buildRegistrationEmail(savedRegistration),
      });
      await setEmailSent(id);
    } catch (error) {
      console.error(`Email notification failed for registration ${id}.`, error);
      res.status(502).json({
        message:
          'Your registration was saved, but MAS could not be notified by email. Please contact masouthampton@gmail.com and do not submit again.',
        registrationSaved: true,
      });
      return;
    }

    let confirmationEmailSent = false;
    if (registration.email) {
      try {
        await transporter.sendMail({
          from: process.env['SMTP_FROM'] || process.env['SMTP_USER'],
          to: registration.email,
          subject: 'Your MAS Board Games 2026 registration',
          text: buildParticipantConfirmationEmail(savedRegistration),
        });
        confirmationEmailSent = true;
      } catch (error) {
        console.error(`Participant confirmation email failed for registration ${id}.`, error);
      }
    }

    const message =
      registration.email && !confirmationEmailSent
        ? `Thank you, ${registration.name}! Your registration has been saved and MAS notified, but we could not send your confirmation email. Please contact masouthampton@gmail.com if you need the event details.`
        : `Thank you, ${registration.name}! Your registration has been submitted to MAS.${confirmationEmailSent ? ' A confirmation email with the event time and location has been sent.' : ''}`;
    res.status(201).json({ message });
  } catch (error) {
    next(error);
  }
});

app.post('/api/christmas-registration', async (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');

  const encryptionKey = getEncryptionKey();
  const transporter = createEmailTransporter();

  if (!encryptionKey || !hasPersistentStorageConfigured() || !transporter) {
    const configurationIssues = getRegistrationConfigurationIssues();
    if (process.env['VERCEL'] && !process.env['DATABASE_URL']) {
      configurationIssues.push('DATABASE_URL');
    }
    res.status(503).json({
      message: configurationIssues.length
        ? `Registration is currently unavailable. Configure these Vercel environment variables: ${configurationIssues.join(', ')}.`
        : 'Registration is currently unavailable.'
    });
    return;
  }

  let input: ReturnType<typeof validateChristmasRegistration>;

  try {
    input = validateChristmasRegistration(req.body);
  } catch (error) {
    res.status(400).json({
      message: error instanceof Error
        ? error.message
        : 'Invalid registration details.'
    });
    return;
  }

  try {
    const renewed = await isMembershipRenewedCurrent(
      input.membershipId
    );

    if (!renewed) {
      res.status(403).json({
        message: 'A current MAS membership is required.'
      });
      return;
    }

    const registration: ChristmasRegistration = {
      ...input,
      id: randomUUID(),
      eventId: 'MAS-CHRISTMAS-2027',
      createdAt: new Date().toISOString(),
      amountReceivedPence: 0,
      paymentVerified: false,
      verifiedAt: null
    };

    await saveChristmasRegistration(
      registration,
      encryptionKey
    );

    try {
      await transporter.sendMail({
        from: process.env['SMTP_FROM'] || process.env['SMTP_USER'],
        to: 'masouthampton@gmail.com',
        subject: 'New MAS Christmas and New Year 2027 registration',
        text: [
          'A new MAS Christmas and New Year 2027 registration was received.',
          '',
          `Membership ID: ${registration.membershipId}`,
          `Member name: ${registration.fullName}`,
          `Mobile number: ${registration.mobileNumber}`,
          `Email address: ${registration.email}`,
          `Attendees aged 5+: ${registration.paidAttendees}`,
          `Children under 5: ${registration.childrenUnder5}`,
          `Total headcount: ${registration.paidAttendees + registration.childrenUnder5}`,
          `Amount due: £${(registration.amountDuePence / 100).toFixed(2)}`,
          `Payment reference: ${registration.paymentReference}`,
          `Payment confirmed by submitter: ${registration.paymentConfirmed ? 'Yes' : 'No'}`,
          `Registration ID: ${registration.id}`,
          `Submitted at: ${registration.createdAt}`,
        ].join('\n'),
      });
    } catch (error) {
      console.error(
        `Christmas registration email failed for registration ${registration.id}.`,
        error,
      );
      res.status(502).json({
        message:
          'Your registration was saved, but MAS could not be notified by email. Please contact masouthampton@gmail.com and do not submit again.',
        registrationSaved: true,
        registrationId: registration.id,
      });
      return;
    }

    res.status(201).json({
      message: 'Registration received successfully. Your payment is awaiting verification.',
      registrationId: registration.id
    });

  } catch (error) {
    if (error instanceof ChristmasHeadcountLimitError) {
      res.status(409).json({
        message: error.message
      });
      return;
    }

    if (
      isRecord(error) &&
      (error['code'] === '23505' ||
        (error['code'] === 'ERR_SQLITE_ERROR' &&
          error['errcode'] === 2067))
    ) {
      res.status(409).json({
        message: 'A registration already exists for this membership ID.'
      });
      return;
    }

    next(error);
  }
});

app.post('/api/membership-lookup', async (req, res, next) => {
  if (!isRecord(req.body) || typeof req.body['membershipNumber'] !== 'string') {
    res.status(400).json({ message: 'Enter a valid membership number.' });
    return;
  }

  const membershipNumber = req.body['membershipNumber'].trim();
  if (!membershipNumber || membershipNumber.length > 50) {
    res.status(400).json({ message: 'Enter a valid membership number.' });
    return;
  }

  const normalizedMembershipNumber = membershipNumber.replace(/^0+(?=\d)/, '');
  try {
    const renewed = await isMembershipRenewedCurrent(normalizedMembershipNumber);
    res.setHeader('Cache-Control', 'no-store');
    const member = membershipDirectory[normalizedMembershipNumber];
    const encryptionKey = getEncryptionKey();
    const hasStorage = Boolean(encryptionKey && hasPersistentStorageConfigured());
    const profile =
      hasStorage && encryptionKey
        ? await getMembershipDirectoryProfile(encryptionKey, normalizedMembershipNumber)
        : undefined;
    if (!member && !profile) {
      res.status(404).json({
        message: 'No member found for that number.',
        renewed,
      });
      return;
    }

    const [contactUpdates, storedRegistrations] = hasStorage && encryptionKey
      ? await Promise.all([
          getContactDetailsUpdates(encryptionKey),
          getRegistrations(),
        ])
      : [[], []];
    const membershipContactUpdates = contactUpdates.filter(
      (update) =>
        update.membershipNumber.trim().replace(/^0+(?=\d)/, '') ===
        normalizedMembershipNumber,
    );
    const registrations = encryptionKey
      ? storedRegistrations
          .map((row) => readRegistration(row, encryptionKey))
          .filter(
            (registration) =>
              registration.membershipNumber.trim().replace(/^0+(?=\d)/, '') ===
              normalizedMembershipNumber,
          )
      : [];
    const newestText = (
      ...sources: { createdAt: string; value: string | undefined }[]
    ): string =>
      sources
        .filter((source) => source.value?.trim())
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0]
        ?.value?.trim() ?? '';
    const names = getMembershipNames(
      normalizedMembershipNumber,
      profile?.membershipHolderName
        ? [profile.membershipHolderName]
        : member?.names ?? [],
      profile?.membershipType === 'family' ? profile.spouseName : undefined,
      profile?.membershipType === 'family'
        ? profile.children.map((child) => child.name)
        : [],
    );
    res.json({
      names,
      memberName: newestText(
        { createdAt: profile?.createdAt ?? '', value: profile?.membershipHolderName },
        ...membershipContactUpdates.map((update) => ({
          createdAt: update.createdAt,
          value: update.name,
        })),
        ...registrations.map((registration) => ({
          createdAt: registration.createdAt,
          value: registration.name,
        })),
        { createdAt: '', value: member?.names[0] },
      ) || names[0] || '',
      email: newestText(
        { createdAt: profile?.createdAt ?? '', value: profile?.email },
        ...membershipContactUpdates.map((update) => ({
          createdAt: update.createdAt,
          value: update.email,
        })),
        ...registrations.map((registration) => ({
          createdAt: registration.createdAt,
          value: registration.email,
        })),
        { createdAt: '', value: member?.email },
      ),
      renewed,
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/membership-phone-lookup', async (req, res, next) => {
  if (!isRecord(req.body) || typeof req.body['phone'] !== 'string') {
    res.status(400).json({ message: 'Enter a valid mobile number.' });
    return;
  }

  const normalizedPhone = normalizePhoneNumber(req.body['phone']);
  if (normalizedPhone.length < 7 || normalizedPhone.length > 15) {
    res.status(400).json({ message: 'Enter a valid mobile number.' });
    return;
  }

  try {
    const encryptionKey = getEncryptionKey();
    const hasStorage = Boolean(encryptionKey && hasPersistentStorageConfigured());
    const profiles =
      hasStorage && encryptionKey
        ? await getMembershipDirectoryProfiles(encryptionKey)
        : new Map<string, MembershipRenewal>();
    const [contactUpdates, storedRegistrations] = hasStorage && encryptionKey
      ? await Promise.all([
          getContactDetailsUpdates(encryptionKey),
          getRegistrations(),
        ])
      : [[], []];
    const contactUpdatesByMembership = new Map<string, ContactDetailsUpdate[]>();
    for (const update of contactUpdates) {
      const membershipNumber = update.membershipNumber.trim().replace(/^0+(?=\d)/, '');
      const membershipUpdates = contactUpdatesByMembership.get(membershipNumber) ?? [];
      membershipUpdates.push(update);
      contactUpdatesByMembership.set(membershipNumber, membershipUpdates);
    }
    const registrations = encryptionKey
      ? storedRegistrations.map((row) => readRegistration(row, encryptionKey))
      : [];
    const candidateMembershipNumbers = new Set([
      ...Object.keys(membershipDirectory),
      ...profiles.keys(),
      ...Object.keys(membershipFamilyDirectory),
    ]);
    const matches = [...candidateMembershipNumbers]
      .filter((membershipNumber) => {
        const member = membershipDirectory[membershipNumber];
        const profile = profiles.get(membershipNumber);
        return getMemberPhoneNumbers(membershipNumber, member?.phone, profile).some(
          (phone) => normalizePhoneNumber(phone) === normalizedPhone,
        );
      })
      .map((membershipNumber) => {
        const member = membershipDirectory[membershipNumber];
        const profile = profiles.get(membershipNumber);
        const membershipContactUpdates =
          contactUpdatesByMembership.get(membershipNumber) ?? [];
        const membershipType =
          profile?.membershipType ?? getRenewedMembershipType(membershipNumber);
        const familySources = [
          ...(profile ? [{ createdAt: profile.createdAt, value: profile }] : []),
          ...membershipContactUpdates.map((update) => ({
            createdAt: update.createdAt,
            value: update,
          })),
        ].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
        const latestFamilyText = (
          select: (source: MembershipRenewal | ContactDetailsUpdate) => string | undefined,
        ): string =>
          familySources
            .map(({ value }) => select(value)?.trim())
            .find((value): value is string => Boolean(value)) ?? '';
        const latestFamilyAge = (
          select: (source: MembershipRenewal | ContactDetailsUpdate) => number | null,
        ): number | null =>
          familySources
            .map(({ value }) => select(value))
            .find((value): value is number => value !== null) ?? null;
        const latestFamilyChildren = Array.from({ length: 4 }, (_, index) => ({
          name: latestFamilyText((source) => source.children[index]?.name),
          age: latestFamilyAge((source) => source.children[index]?.age ?? null),
        }));
        const names = getMembershipNames(
          membershipNumber,
          member?.names ?? [],
          membershipType === 'family'
            ? latestFamilyText((source) => source.spouseName)
            : undefined,
          membershipType === 'family'
            ? latestFamilyChildren.map((child) => child.name).filter(Boolean)
            : [],
        );
        const newestText = (
          ...sources: { createdAt: string; value: string | undefined }[]
        ): string =>
          sources
            .filter((source) => source.value?.trim())
            .sort((left, right) =>
              right.createdAt.localeCompare(left.createdAt),
            )[0]?.value?.trim() ?? '';
        const latestRegistration = registrations.find(
          (registration) => registration.membershipNumber === membershipNumber,
        );
        const details: MembershipLookupDetails = {
          email: newestText(
            { createdAt: profile?.createdAt ?? '', value: profile?.email },
            ...membershipContactUpdates.map((update) => ({
              createdAt: update.createdAt,
              value: update.email,
            })),
            { createdAt: latestRegistration?.createdAt ?? '', value: latestRegistration?.email },
            { createdAt: '', value: member?.email },
          ),
          address: newestText(
            { createdAt: profile?.createdAt ?? '', value: profile?.address },
            ...membershipContactUpdates.map((update) => ({
              createdAt: update.createdAt,
              value: update.address,
            })),
          ),
          keralaHomeAddress: newestText(
            ...membershipContactUpdates.map((update) => ({
              createdAt: update.createdAt,
              value: update.keralaHomeAddress,
            })),
          ),
          postcode: profile?.postcode?.trim() ?? '',
          membershipHolderName:
            profile?.membershipHolderName ?? member?.names[0] ?? names[0] ?? '',
          memberAge: profile?.memberAge ?? latestRegistration?.age ?? null,
          spouseName:
            latestFamilyText((source) => source.spouseName) ||
            membershipFamilyDirectory[membershipNumber]?.spouseName ||
            '',
          spouseAge: latestFamilyAge((source) => source.spouseAge),
          spousePhone:
            latestFamilyText((source) => source.spousePhone) ||
            membershipFamilyDirectory[membershipNumber]?.spousePhone ||
            '',
          children: latestFamilyChildren,
        };
        return {
          membershipNumber,
          membershipType,
          names,
          ...details,
        };
      });

    res.setHeader('Cache-Control', 'no-store');
    if (matches.length === 0) {
      res.status(404).json({ message: 'No member found for that mobile number.' });
      return;
    }
    res.json({ matches });
  } catch (error) {
    next(error);
  }
});

app.post('/api/contact-details-updates', async (req, res, next) => {
  const value = req.body;
  if (
    !isRecord(value) ||
    typeof value['phone'] !== 'string' ||
    typeof value['membershipNumber'] !== 'string' ||
    (value['membershipType'] !== 'individual' &&
      value['membershipType'] !== 'family') ||
    typeof value['name'] !== 'string' ||
    typeof value['email'] !== 'string' ||
    typeof value['address'] !== 'string' ||
    typeof value['keralaHomeAddress'] !== 'string' ||
    typeof value['spouseName'] !== 'string' ||
    (value['spouseAge'] !== null && typeof value['spouseAge'] !== 'number') ||
    typeof value['spousePhone'] !== 'string' ||
    !Array.isArray(value['children']) ||
    value['children'].length !== 4 ||
    !value['children'].every(
      (child) =>
        isRecord(child) &&
        typeof child['name'] === 'string' &&
        (child['age'] === null || typeof child['age'] === 'number'),
    ) ||
    value['consent'] !== true
  ) {
    res.status(400).json({ message: 'Please complete all required contact-detail fields.' });
    return;
  }

  const phone = value['phone'].trim();
  const membershipNumber = value['membershipNumber'].trim().replace(/^0+(?=\d)/, '');
  const name = value['name'].trim();
  const email = value['email'].trim();
  const address = value['address'].trim();
  const keralaHomeAddress = value['keralaHomeAddress'].trim();
  const normalizedPhone = normalizePhoneNumber(phone);
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const directoryMember = membershipDirectory[membershipNumber];
  const encryptionKey = getEncryptionKey();
  if (!encryptionKey || !hasPersistentStorageConfigured()) {
    res.status(503).json({ message: 'Secure contact-detail storage is not configured.' });
    return;
  }
  try {
    const profile = await getMembershipDirectoryProfile(encryptionKey, membershipNumber);
    const contactUpdates = await getContactDetailsUpdates(encryptionKey);
    const membershipContactUpdates = contactUpdates.filter(
      (update) =>
        update.membershipNumber.trim().replace(/^0+(?=\d)/, '') ===
        membershipNumber,
    );
    const storedText = (
      profileValue: string | undefined,
      selectUpdate: (update: ContactDetailsUpdate) => string | undefined,
    ): string =>
      [
        ...(profile
          ? [{ createdAt: profile.createdAt, value: profileValue }]
          : []),
        ...membershipContactUpdates.map((update) => ({
          createdAt: update.createdAt,
          value: selectUpdate(update),
        })),
      ]
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
        .map(({ value: storedValue }) => storedValue?.trim())
        .find((storedValue): storedValue is string => Boolean(storedValue)) ?? '';
    const storedAge = (
      profileValue: number | null | undefined,
      selectUpdate: (update: ContactDetailsUpdate) => number | null,
    ): number | null =>
      [
        ...(profile
          ? [{ createdAt: profile.createdAt, value: profileValue ?? null }]
          : []),
        ...membershipContactUpdates.map((update) => ({
          createdAt: update.createdAt,
          value: selectUpdate(update),
        })),
      ]
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
        .map(({ value: storedValue }) => storedValue)
        .find((storedValue): storedValue is number => storedValue !== null) ?? null;
    const membershipType =
      profile?.membershipType ?? getRenewedMembershipType(membershipNumber);
    const spouseName =
      value['spouseName'].trim() ||
      storedText(profile?.spouseName, (update) => update.spouseName);
    const spousePhone =
      value['spousePhone'].trim() ||
      storedText(profile?.spousePhone, (update) => update.spousePhone);
    const spouseAge =
      value['spouseAge'] ??
      storedAge(profile?.spouseAge, (update) => update.spouseAge);
    const children = value['children'].map((child, index) => {
      const storedChildName = storedText(
        profile?.children[index]?.name,
        (update) => update.children[index]?.name,
      );
      const storedChildAge = storedAge(
        profile?.children[index]?.age,
        (update) => update.children[index]?.age ?? null,
      );
      return {
        name: child['name'].trim() || storedChildName,
        age: child['age'] ?? storedChildAge,
      };
    });
    const mergedEmail =
      email ||
      storedText(profile?.email, (update) => update.email) ||
      directoryMember?.email ||
      '';
    const mergedAddress =
      address || storedText(profile?.address, (update) => update.address);
    const mergedKeralaHomeAddress =
      keralaHomeAddress ||
      storedText(undefined, (update) => update.keralaHomeAddress);
    const isValidAge = (age: unknown): age is number =>
      typeof age === 'number' && Number.isInteger(age) && age >= 0 && age <= 120;
    const familyDetailsValid =
      spouseName.length <= 120 &&
      (spouseAge === null || isValidAge(spouseAge)) &&
      spousePhone.length <= 30 &&
      (!spousePhone ||
        (normalizePhoneNumber(spousePhone).length >= 7 &&
          normalizePhoneNumber(spousePhone).length <= 15)) &&
      (spouseAge === null || spouseName.length > 0) &&
      (!spousePhone || spouseName.length > 0) &&
      children.every(
        (child) =>
          child.name.length <= 120 &&
          (child.age === null || isValidAge(child.age)) &&
          (child.name.length > 0 || child.age === null),
      ) &&
      (membershipType === 'family' ||
        (!spouseName &&
          spouseAge === null &&
          !spousePhone &&
          children.every((child) => !child.name && child.age === null)));
    const phoneMatchesMembership = getMemberPhoneNumbers(
      membershipNumber,
      directoryMember?.phone,
      profile,
    ).some(
      (directoryPhone) =>
        normalizePhoneNumber(directoryPhone) === normalizedPhone,
    );
    const directoryNames = directoryMember
      ? getMembershipNames(
          membershipNumber,
          directoryMember.names,
          profile?.membershipType === 'family' ? profile.spouseName : undefined,
          profile?.membershipType === 'family'
            ? profile.children.map((child) => child.name)
            : [],
        ).join(', ')
      : '';
    const nameMatchesMembership = Boolean(directoryNames) && name === directoryNames;
    if (
      normalizedPhone.length < 7 ||
      normalizedPhone.length > 15 ||
      !name ||
      name.length > 500 ||
      !nameMatchesMembership ||
      (email && !validEmail) ||
      email.length > 254 ||
      address.length > 500 ||
      !mergedKeralaHomeAddress ||
      mergedKeralaHomeAddress.length > 500 ||
      !phoneMatchesMembership ||
      value['membershipType'] !== membershipType ||
      !familyDetailsValid
    ) {
      res.status(400).json({
        message:
          'The name, phone number, membership number, and membership type must match a member in the directory. Please find your details again.',
      });
      return;
    }

    const update: ContactDetailsUpdate = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      phone,
      membershipNumber,
      membershipType,
      name,
      email: mergedEmail,
      address: mergedAddress,
      keralaHomeAddress: mergedKeralaHomeAddress,
      spouseName,
      spouseAge,
      spousePhone,
      children,
      consent: true,
    };
    await saveContactDetailsUpdate(update, encryptionKey);
    res.status(201).json({
      message: 'Thank you. Your contact details have been submitted.',
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/membership-renewals', async (req, res, next) => {
  const value = req.body;
  if (
    !isRecord(value) ||
    typeof value['mobileNumber'] !== 'string' ||
    typeof value['membershipNumber'] !== 'string' ||
    typeof value['membershipHolderName'] !== 'string' ||
    typeof value['membershipType'] !== 'string' ||
    typeof value['email'] !== 'string' ||
    typeof value['memberAge'] !== 'number' ||
    typeof value['spouseName'] !== 'string' ||
    (value['spouseAge'] !== null && typeof value['spouseAge'] !== 'number') ||
    !Array.isArray(value['children']) ||
    value['children'].length !== 4 ||
    !value['children'].every(
      (child) =>
        isRecord(child) &&
        typeof child['name'] === 'string' &&
        (child['age'] === null || typeof child['age'] === 'number'),
    ) ||
    typeof value['otherFamilyMembers'] !== 'string' ||
    typeof value['address'] !== 'string' ||
    typeof value['postcode'] !== 'string' ||
    typeof value['phone'] !== 'string' ||
    typeof value['spousePhone'] !== 'string' ||
    typeof value['additionalPhones'] !== 'string' ||
    value['consent'] !== true
  ) {
    res.status(400).json({ message: 'Please complete all required renewal fields.' });
    return;
  }

  const membershipNumber = value['membershipNumber'].trim().replace(/^0+(?=\d)/, '');
  const membershipHolderName = value['membershipHolderName'].trim();
  const mobileNumber = value['mobileNumber'].trim();
  const normalizedMobileNumber = normalizePhoneNumber(mobileNumber);
  const email = value['email'].trim();
  const postcode = value['postcode'].trim();
  const phone = value['phone'].trim();
  const isValidAge = (age: unknown): age is number =>
    typeof age === 'number' && Number.isInteger(age) && age >= 0 && age <= 120;
  const directoryMember = membershipDirectory[membershipNumber];
  const holderNameMatches =
    !!directoryMember &&
    getMembershipNames(membershipNumber, directoryMember.names).includes(
      membershipHolderName,
    );
  const mobileMatchesMembership =
    !!directoryMember &&
    getMembershipPhoneNumbers(membershipNumber, directoryMember.phone).some(
      (directoryPhone) =>
        normalizePhoneNumber(directoryPhone) === normalizedMobileNumber,
    );
  if (
    !Object.hasOwn(membershipDirectory, membershipNumber) ||
    !holderNameMatches ||
    normalizedMobileNumber.length < 7 ||
    normalizedMobileNumber.length > 15 ||
    !mobileMatchesMembership
  ) {
    res.status(400).json({
      message:
        'The mobile number, membership number, and membership holder name must match the member directory.',
    });
    return;
  }

  if (
    membershipHolderName.length > 120 ||
    !isValidAge(value['memberAge']) ||
    (value['membershipType'] !== 'individual' &&
      value['membershipType'] !== 'family') ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.length > 254 ||
    (value['spouseAge'] !== null && !isValidAge(value['spouseAge'])) ||
    !value['children'].every(
      (child) =>
        child['name'].trim().length <= 120 &&
        (child['age'] === null || isValidAge(child['age'])),
    ) ||
    value['otherFamilyMembers'].length > 1000 ||
    value['address'].length > 500 ||
    postcode.length < 3 ||
    postcode.length > 12 ||
    phone.length < 7 ||
    phone.length > 30 ||
    value['spousePhone'].length > 30 ||
    value['additionalPhones'].length > 500
  ) {
    res.status(400).json({
      message: 'Please check the membership number and required field formats.',
    });
    return;
  }

  const encryptionKey = getEncryptionKey();
  if (!encryptionKey || !hasPersistentStorageConfigured()) {
    res.status(503).json({ message: 'Secure renewal storage is not configured.' });
    return;
  }

  try {
    const renewal: MembershipRenewal = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      mobileNumber,
      email,
      membershipType: value['membershipType'],
      membershipNumber,
      membershipHolderName,
      memberAge: value['memberAge'],
      spouseName: value['spouseName'].trim(),
      spouseAge: value['spouseAge'],
      children: value['children'].map((child) => ({
        name: child['name'].trim(),
        age: child['age'],
      })),
      otherFamilyMembers: value['otherFamilyMembers'].trim(),
      address: value['address'].trim(),
      postcode,
      phone,
      spousePhone: value['spousePhone'].trim(),
      additionalPhones: value['additionalPhones'].trim(),
      consent: true,
    };
    await saveMembershipRenewal(renewal, encryptionKey);
    await saveMembershipDirectoryProfile(renewal, encryptionKey);
    res.status(201).json({
      message: 'Thank you. Your membership renewal details have been submitted.',
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/membership-applications', async (req, res, next) => {
  const value = req.body;
  const isAge = (age: unknown): age is number | null =>
    age === null ||
    (typeof age === 'number' && Number.isInteger(age) && age >= 0 && age <= 120);
  if (
    !isRecord(value) ||
    typeof value['email'] !== 'string' ||
    (value['membershipType'] !== 'individual' &&
      value['membershipType'] !== 'family') ||
    (value['paymentStatus'] !== 'paid' &&
      value['paymentStatus'] !== 'pay-after-submission') ||
    (typeof value['paymentDate'] !== 'string' && value['paymentDate'] !== null) ||
    typeof value['membershipHolderName'] !== 'string' ||
    typeof value['memberAge'] !== 'number' ||
    !isAge(value['memberAge']) ||
    typeof value['spouseName'] !== 'string' ||
    !isAge(value['spouseAge']) ||
    !Array.isArray(value['children']) ||
    value['children'].length !== 4 ||
    !value['children'].every(
      (child) =>
        isRecord(child) &&
        typeof child['name'] === 'string' &&
        isAge(child['age']),
    ) ||
    typeof value['otherFamilyMembers'] !== 'string' ||
    typeof value['address'] !== 'string' ||
    typeof value['postcode'] !== 'string' ||
    typeof value['keralaHomeAddress'] !== 'string' ||
    typeof value['phone'] !== 'string' ||
    typeof value['spousePhone'] !== 'string' ||
    typeof value['additionalPhones'] !== 'string' ||
    value['consent'] !== true
  ) {
    res.status(400).json({ message: 'Please complete all required membership fields.' });
    return;
  }

  const email = value['email'].trim();
  const membershipHolderName = value['membershipHolderName'].trim();
  const postcode = value['postcode'].trim();
  const phone = value['phone'].trim();
  const paymentDate =
    typeof value['paymentDate'] === 'string' ? value['paymentDate'] : null;
  const validPaymentDate =
    typeof paymentDate === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(paymentDate) &&
    !Number.isNaN(Date.parse(`${paymentDate}T00:00:00Z`)) &&
    new Date(`${paymentDate}T00:00:00Z`).toISOString().slice(0, 10) === paymentDate;
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.length > 254 ||
    !validPersonName(membershipHolderName) ||
    !isAge(value['memberAge']) ||
    (value['spouseAge'] !== null && !isAge(value['spouseAge'])) ||
    !value['children'].every(
      (child) =>
        child['name'].trim().length <= 120 &&
        (child['age'] === null || isAge(child['age'])),
    ) ||
    value['spouseName'].length > 120 ||
    value['otherFamilyMembers'].length > 1000 ||
    value['address'].length > 500 ||
    postcode.length < 3 ||
    postcode.length > 12 ||
    value['keralaHomeAddress'].length > 500 ||
    phone.length < 7 ||
    phone.length > 30 ||
    value['spousePhone'].length > 30 ||
    value['additionalPhones'].length > 500 ||
    (value['paymentStatus'] === 'paid' && !validPaymentDate) ||
    (value['paymentStatus'] === 'pay-after-submission' && paymentDate !== null)
  ) {
    res.status(400).json({
      message: 'Please check the membership application details and payment date.',
    });
    return;
  }

  const encryptionKey = getEncryptionKey();
  if (!encryptionKey || !hasPersistentStorageConfigured()) {
    res.status(503).json({ message: 'Secure membership application storage is not configured.' });
    return;
  }

  try {
    const membershipNumber = await allocateMembershipNumber();
    const application: NewMembershipApplication = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      membershipNumber,
      email,
      membershipType: value['membershipType'],
      paymentStatus: value['paymentStatus'],
      paymentDate: value['paymentStatus'] === 'paid' ? paymentDate : null,
      membershipHolderName,
      memberAge: value['memberAge'],
      spouseName: value['spouseName'].trim(),
      spouseAge: value['spouseAge'],
      children: value['children'].map((child) => ({
        name: child['name'].trim(),
        age: child['age'],
      })),
      otherFamilyMembers: value['otherFamilyMembers'].trim(),
      address: value['address'].trim(),
      postcode,
      keralaHomeAddress: value['keralaHomeAddress'].trim(),
      phone,
      spousePhone: value['spousePhone'].trim(),
      additionalPhones: value['additionalPhones'].trim(),
      consent: true,
    };
    await saveMembershipApplication(application, encryptionKey);
    res.status(201).json({
      message: `Thank you. Your new membership application has been submitted. Your membership number is ${membershipNumber}.`,
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/auth/register', async (req, res, next) => {
  const value = req.body;
  if (
    !isRecord(value) ||
    typeof value['name'] !== 'string' ||
    typeof value['email'] !== 'string' ||
    typeof value['phone'] !== 'string' ||
    typeof value['password'] !== 'string'
  ) {
    res.status(400).json({ message: 'Enter your name, email, phone, and password.' });
    return;
  }
  const name = value['name'].trim();
  const email = value['email'].trim().toLowerCase();
  const phone = value['phone'].trim();
  const password = value['password'];
  if (
    !validPersonName(name) ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.length > 254 ||
    phone.length < 7 ||
    phone.length > 30 ||
    /[\u0000-\u001f\u007f]/.test(phone) ||
    password.length < 12 ||
    password.length > 128
  ) {
    res.status(400).json({
      message: 'Enter valid details and a password between 12 and 128 characters.',
    });
    return;
  }

  const transporter = createEmailTransporter();
  const appUrl = getPublicAppUrl();
  const missingSettings: string[] = [];
  if (!getAdminJwtSecret()) {
    missingSettings.push('JWT_SECRET (at least 32 random bytes)');
  }
  if (!getEncryptionKey()) {
    missingSettings.push('REGISTRATION_ENCRYPTION_KEY (valid 32-byte base64 key)');
  }
  if (!hasPersistentStorageConfigured()) {
    missingSettings.push('DATABASE_URL (required on Vercel)');
  }
  if (!transporter) {
    missingSettings.push('SMTP_HOST, SMTP_USER, and SMTP_PASS');
  }
  if (!appUrl) {
    missingSettings.push('PUBLIC_APP_URL or a valid Vercel deployment URL');
  }
  if (missingSettings.length > 0 || !transporter || !appUrl) {
    res.status(503).json({
      message: `Admin registration is not configured. Missing or invalid: ${missingSettings.join('; ')}.`,
    });
    return;
  }

  try {
    if (await getAdminAccountByEmail(email)) {
      res.status(409).json({
        message: 'An account already exists for that email address.',
      });
      return;
    }

    const approvalToken = randomBytes(32).toString('hex');
    const approvalTokenHash = hashOpaqueToken(approvalToken);
    const account: AdminAccount = {
      id: randomUUID(),
      name,
      email,
      phone,
      role: 'admin',
      status: 'pending',
      passwordHash: await hashAdminPassword(password),
      tokenVersion: 0,
    };
    const approvalExpiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
    await savePendingAdminAccount(account, approvalTokenHash, approvalExpiresAt);

    try {
      const approvalUrl = new URL('/api/admin/auth/approve', appUrl);
      approvalUrl.searchParams.set('token', approvalToken);
      await transporter.sendMail({
        from: process.env['SMTP_FROM'] || process.env['SMTP_USER'],
        to: process.env['ADMIN_APPROVAL_EMAIL'] || 'sobinv1234@gmail.com',
        subject: 'MAS admin account approval requested',
        text: [
          'A new MAS admin account is awaiting approval.',
          '',
          `Name: ${name}`,
          `Email: ${email}`,
          `Phone: ${phone}`,
          '',
          `Approve this account within 72 hours: ${approvalUrl.toString()}`,
          '',
          'If you did not expect this request, ignore this email.',
        ].join('\n'),
      });
    } catch (error) {
      await deleteAdminAccount(account.id);
      console.error('Admin approval notification could not be sent.', error);
      res.status(502).json({
        message: 'Could not send the approval request. Please try again later.',
      });
      return;
    }

    res.status(202).json({
      message: 'Registration received. The administrator must approve your account before you can sign in.',
    });
  } catch (error) {
    if (isRecord(error) && error['code'] === '23505') {
      res.status(409).json({ message: 'An account already exists for that email address.' });
      return;
    }
    if (
      isRecord(error) &&
      error['code'] === 'ERR_SQLITE_ERROR' &&
      error['errcode'] === 2067
    ) {
      res.status(409).json({ message: 'An account already exists for that email address.' });
      return;
    }
    next(error);
  }
});

app.post('/api/admin/auth/login', async (req, res, next) => {
  const value = req.body;
  if (
    !isRecord(value) ||
    typeof value['email'] !== 'string' ||
    typeof value['password'] !== 'string'
  ) {
    res.status(400).json({ message: 'Enter your email and password.' });
    return;
  }
  if (!getAdminJwtSecret()) {
    res.status(503).json({
      message: 'JWT authentication is not configured. Set JWT_SECRET to at least 32 random bytes and redeploy.',
    });
    return;
  }

  const identifier = value['email'].trim();
  try {
    const account = await getAdminAccountByEmail(identifier.toLowerCase());
    if (account) {
      if (account.status !== 'approved') {
        res.status(403).json({ message: 'Your admin account is awaiting approval.' });
        return;
      }
      if (!(await verifyAdminPassword(value['password'], account.passwordHash))) {
        res.status(401).json({ message: 'Email or password is incorrect.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        token: signAdminJwt(account.id, account.tokenVersion),
        expiresIn: 3600,
        user: { name: account.name, email: account.email, role: account.role },
      });
      return;
    }

    const expectedUsername = process.env['ADMIN_USERNAME'] ?? '';
    const expectedPassword = process.env['ADMIN_PASSWORD'] ?? '';
    const suppliedId = Buffer.from(identifier);
    const expectedId = Buffer.from(expectedUsername);
    const suppliedPassword = Buffer.from(value['password']);
    const expectedPass = Buffer.from(expectedPassword);
    const matches =
      expectedUsername.length > 0 &&
      expectedPassword.length > 0 &&
      suppliedId.length === expectedId.length &&
      suppliedPassword.length === expectedPass.length &&
      timingSafeEqual(suppliedId, expectedId) &&
      timingSafeEqual(suppliedPassword, expectedPass);
    if (!matches) {
      res.status(401).json({ message: 'Email or password is incorrect.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      token: signAdminJwt('bootstrap-admin', 0),
      expiresIn: 3600,
      user: { name: expectedUsername, email: '', role: 'admin' },
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/auth/approve', (_req, res) => {
  const token = typeof _req.query['token'] === 'string' ? _req.query['token'] : '';
  if (!/^[\da-f]{64}$/i.test(token)) {
    res.status(400).type('text').send('This approval link is invalid.');
    return;
  }
  res.type('html').send(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Approve MAS admin</title><body style="font-family:Arial,sans-serif;max-width:560px;margin:12vh auto;padding:24px;color:#20332e"><h1>Approve admin account?</h1><p>Confirm to grant this account access to the MAS administration dashboard.</p><form method="post" action="/api/admin/auth/approve"><input type="hidden" name="token" value="${token}"><button style="padding:12px 18px;background:#164538;color:white;border:0;border-radius:6px" type="submit">Approve account</button></form></body></html>`,
  );
});

app.post('/api/admin/auth/approve', async (req, res, next) => {
  const token = isRecord(req.body) && typeof req.body['token'] === 'string'
    ? req.body['token']
    : '';
  if (!/^[\da-f]{64}$/i.test(token)) {
    res.status(400).type('text').send('This approval request is invalid.');
    return;
  }
  try {
    if (!(await approveAdminAccount(hashOpaqueToken(token)))) {
      res.status(410).type('text').send('This approval link has expired or was already used.');
      return;
    }
    res.type('html').send(
      '<!doctype html><html lang="en"><meta charset="utf-8"><title>Account approved</title><body style="font-family:Arial,sans-serif;max-width:560px;margin:12vh auto;padding:24px"><h1>Account approved</h1><p>The new admin can now sign in at the MAS dashboard.</p></body></html>',
    );
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/auth/forgot-password', async (req, res, next) => {
  const value = req.body;
  if (!isRecord(value) || typeof value['email'] !== 'string') {
    res.status(400).json({ message: 'Enter the email address for your admin account.' });
    return;
  }
  const email = value['email'].trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    res.status(400).json({ message: 'Enter a valid email address.' });
    return;
  }
  const transporter = createEmailTransporter();
  const appUrl = getPublicAppUrl();
  const missingSettings: string[] = [];
  if (!getAdminJwtSecret()) {
    missingSettings.push('JWT_SECRET (at least 32 random bytes)');
  }
  if (!transporter) {
    missingSettings.push('SMTP_HOST, SMTP_USER, and SMTP_PASS');
  }
  if (!appUrl) {
    missingSettings.push('PUBLIC_APP_URL or a valid Vercel deployment URL');
  }
  if (missingSettings.length > 0 || !transporter || !appUrl) {
    res.status(503).json({
      message: `Password recovery is not configured. Missing or invalid: ${missingSettings.join('; ')}.`,
    });
    return;
  }
  try {
    const account = await getAdminAccountByEmail(email);
    if (account?.status === 'approved') {
      const token = randomBytes(32).toString('hex');
      const tokenHash = hashOpaqueToken(token);
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      await setAdminResetToken(email, tokenHash, expiresAt);
      try {
        const resetUrl = new URL('/admin/reset-password', appUrl);
        resetUrl.searchParams.set('token', token);
        await transporter.sendMail({
          from: process.env['SMTP_FROM'] || process.env['SMTP_USER'],
          to: account.email,
          subject: 'Reset your MAS admin password',
          text: [
            `Hello ${account.name},`,
            '',
            'A password reset was requested for your MAS admin account.',
            `Reset your password within 30 minutes: ${resetUrl.toString()}`,
            '',
            'If you did not request this, ignore this email.',
          ].join('\n'),
        });
      } catch (error) {
        await clearAdminResetToken(email, tokenHash);
        console.error('Admin password reset email could not be sent.', error);
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      message: 'If an approved admin account uses that email, a password reset link will be sent.',
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/auth/reset-password', async (req, res, next) => {
  const value = req.body;
  if (
    !isRecord(value) ||
    typeof value['token'] !== 'string' ||
    typeof value['password'] !== 'string' ||
    !/^[\da-f]{64}$/i.test(value['token']) ||
    value['password'].length < 12 ||
    value['password'].length > 128
  ) {
    res.status(400).json({
      message: 'Use a valid reset link and a password between 12 and 128 characters.',
    });
    return;
  }
  try {
    const passwordHash = await hashAdminPassword(value['password']);
    const updated = await updateAdminPassword(
      hashOpaqueToken(value['token']),
      passwordHash,
    );
    if (!updated) {
      res.status(410).json({ message: 'This reset link has expired or was already used.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ message: 'Your password has been reset. You may now sign in.' });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/registrations', adminAuthentication, async (_req, res, next) => {
  try {
    const encryptionKey = getEncryptionKey();
    if (!encryptionKey || !hasPersistentStorageConfigured()) {
      res.status(503).json({ message: 'The secure storage service is not configured.' });
      return;
    }
    const rows = await getRegistrations();
    res.setHeader('Cache-Control', 'no-store');
    res.json(rows.map((row) => readRegistration(row, encryptionKey)));
  } catch (error) {
    next(error);
  }
});
app.get('/api/admin/christmas-registration', adminAuthentication,  async (_req, res, next) => {
    try {
      const encryptionKey = getEncryptionKey();

      if (!encryptionKey || !hasPersistentStorageConfigured()) {
        res.status(503).json({
          message: 'Secure storage is not configured.'
        });
        return;
      }
      await ensureChristmasSchema();
      const rows: Record<string, unknown>[] = process.env['DATABASE_URL']
        ? await getNeonSql()`
            SELECT
              id,
              registration_data,
              amount_received_pence,
              payment_verified,
              verified_at
            FROM christmas_registrations
            ORDER BY created_at DESC
          `
        : getSqliteDatabase()
            .prepare(
              `SELECT
                id,
                registration_data,
                amount_received_pence,
                payment_verified,
                verified_at
              FROM christmas_registrations
              ORDER BY created_at DESC`,
            )
            .all();
      const registrations = rows.map((row) => {
        const registration = decryptJson(
          String(row['registration_data']),
          encryptionKey
        ) as ChristmasRegistration;
        return {
          ...registration,
          id: String(row['id']),
          amountReceivedPence:
            Number(row['amount_received_pence']),
          paymentVerified:
            row['payment_verified'] === true ||
            Number(row['payment_verified']) === 1,
          verifiedAt:
            row['verified_at'] ?? null
        };
      });

      res.setHeader('Cache-Control', 'no-store');
      res.json(registrations);
    } catch (error) {
      next(error);
    }
  }
);
app.delete('/api/admin/christmas-registration',
  adminAuthentication,
  async (_req, res, next) => {
    try {
      if (!getEncryptionKey() || !hasPersistentStorageConfigured()) {
        res.status(503).json({
          message: 'Secure storage is not configured.',
        });
        return;
      }

      await ensureChristmasSchema();
      const deletedCount = process.env['DATABASE_URL']
        ? (await getNeonSql()`
            DELETE FROM christmas_registrations
            RETURNING id
          `).length
        : getSqliteDatabase()
            .prepare('DELETE FROM christmas_registrations')
            .run().changes;

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        message: 'Christmas registrations deleted.',
        deletedCount,
      });
    } catch (error) {
      next(error);
    }
  },
);
app.patch('/api/admin/christmas-registration',
  adminAuthentication,
  async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');

      const { id, amountReceivedPence,
        paymentVerified } = req.body ?? {};

      if (
        typeof id !== 'string' ||
        !id.trim() ||
        !Number.isInteger(amountReceivedPence) ||
        amountReceivedPence < 0 ||
        amountReceivedPence > 2147483647 ||
        typeof paymentVerified !== 'boolean' ||
        (paymentVerified && amountReceivedPence === 0)
      ) {
        res.status(400).json({
          message: 'Invalid payment details.'
        });
        return;
      }

      await ensureChristmasSchema();

      const verifiedAt = paymentVerified
        ? new Date().toISOString()
        : null;

      const updated = process.env['DATABASE_URL']
        ? (await getNeonSql()`
            UPDATE christmas_registrations
            SET
              amount_received_pence = ${amountReceivedPence},
              payment_verified = ${paymentVerified},
              verified_at = ${verifiedAt}
            WHERE id = ${id}
            RETURNING id
          `).length > 0
        : getSqliteDatabase()
            .prepare(
              `UPDATE christmas_registrations
               SET
                 amount_received_pence = ?,
                 payment_verified = ?,
                 verified_at = ?
               WHERE id = ?`,
            )
            .run(
              amountReceivedPence,
              paymentVerified ? 1 : 0,
              verifiedAt,
              id,
            ).changes > 0;

      if (!updated) {
        res.status(404).json({
          message: 'Registration not found.'
        });
        return;
      }

      res.json({
        message: 'Payment details updated.',
        amountReceivedPence,
        paymentVerified,
        verifiedAt
      });

    } catch (error) {
      next(error);
    }
  }
);

app.get('/api/admin/members', adminAuthentication, async (_req, res, next) => {
  try {
    const encryptionKey = getEncryptionKey();
    const hasStorage = Boolean(encryptionKey && hasPersistentStorageConfigured());
    const profiles =
      hasStorage && encryptionKey
        ? await getMembershipDirectoryProfiles(encryptionKey)
        : new Map<string, MembershipRenewal>();
    const contactUpdates = hasStorage && encryptionKey
      ? await getContactDetailsUpdates(encryptionKey)
      : [];
    const membershipApplications = hasStorage && encryptionKey
      ? await getMembershipApplications(encryptionKey)
      : [];
    const membershipNumbers = new Set([
      ...Object.keys(membershipDirectory),
      ...Object.keys(membershipFamilyDirectory),
      ...profiles.keys(),
      ...contactUpdates.map((update) =>
        update.membershipNumber.trim().replace(/^0+(?=\d)/, ''),
      ),
    ]);
    const members = [...membershipNumbers]
      .sort((left, right) => Number(left) - Number(right))
      .map((membershipNumber) => {
        const member = membershipDirectory[membershipNumber];
        const profile = profiles.get(membershipNumber);
        const names = getMembershipNames(
          membershipNumber,
          [
            ...(member?.names ?? []),
            ...(profile?.membershipHolderName ? [profile.membershipHolderName] : []),
          ],
          profile?.membershipType === 'family' ? profile.spouseName : undefined,
          profile?.membershipType === 'family'
            ? profile.children.map((child) => child.name)
            : [],
        );

        const directoryPhones = getMembershipPhoneNumbers(
          membershipNumber,
          member?.phone,
        );
        const phones = profile
          ? [
              profile.phone || directoryPhones[0] || '',
              profile.spousePhone || directoryPhones[1] || '',
              profile.additionalPhones,
            ].filter(Boolean)
          : directoryPhones;

        return {
          membershipNumber,
          names,
          phones,
          email: profile?.email || member?.email || '',
          address: [profile?.address, profile?.postcode].filter(Boolean).join(', '),
          addressUpdatedAt: profile?.createdAt ?? '',
          renewalDetails: profile
            ? {
                membershipType: profile.membershipType,
              membershipHolderName: profile.membershipHolderName,
              mobileNumber: profile.mobileNumber ?? '',
              email: profile.email,
              address: profile.address,
              memberAge: profile.memberAge,
                spouseName: profile.spouseName,
                spouseAge: profile.spouseAge,
                children: profile.children,
                otherFamilyMembers: profile.otherFamilyMembers,
                postcode: profile.postcode,
                phone: profile.phone,
                spousePhone: profile.spousePhone,
                additionalPhones: profile.additionalPhones,
                consent: profile.consent,
              }
            : null,
        };
      });

    members.unshift(
      ...membershipApplications.map((application) => ({
        membershipNumber: application.membershipNumber || '',
        applicationId: application.id,
        names: [application.membershipHolderName],
        phones: [
          application.phone,
          application.spousePhone,
          application.additionalPhones,
        ].filter(Boolean),
        email: application.email,
        address: [application.address, application.postcode]
          .filter(Boolean)
          .join(', '),
        addressUpdatedAt: application.createdAt,
        renewalDetails: null,
        newMembershipApplication: application,
      })),
    );

    res.setHeader('Cache-Control', 'no-store');
    res.json(members);
  } catch (error) {
    next(error);
  }
});

app.get(
  '/api/admin/membership-renewals',
  adminAuthentication,
  async (_req, res, next) => {
    try {
      const encryptionKey = getEncryptionKey();
      if (!encryptionKey || !hasPersistentStorageConfigured()) {
        res.status(503).json({ message: 'The secure storage service is not configured.' });
        return;
      }
      const renewals = await getMembershipRenewals(encryptionKey);
      const latestRenewals = new Map<string, MembershipRenewal>();
      for (const renewal of renewals) {
        if (!latestRenewals.has(renewal.membershipNumber)) {
          latestRenewals.set(renewal.membershipNumber, renewal);
        }
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json([...latestRenewals.values()]);
    } catch (error) {
      next(error);
    }
  },
);

app.get(
  '/api/admin/membership-renewals/clear-schedule',
  adminAuthentication,
  async (_req, res, next) => {
    try {
      if (!hasPersistentStorageConfigured()) {
        res.status(503).json({ message: 'The secure storage service is not configured.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ schedule: await getMembershipRenewalClearSchedule() });
    } catch (error) {
      next(error);
    }
  },
);

app.post(
  '/api/admin/membership-renewals/clear-schedule',
  adminAuthentication,
  async (_req, res, next) => {
    try {
      if (!hasPersistentStorageConfigured()) {
        res.status(503).json({ message: 'The secure storage service is not configured.' });
        return;
      }
      if (process.env['VERCEL'] && !process.env['CRON_SECRET']) {
        res.status(503).json({
          message: 'Scheduled clear is not configured. Set CRON_SECRET in Vercel.',
        });
        return;
      }
      const schedule = await scheduleMembershipRenewalClear();
      if (!schedule) {
        res.status(409).json({
          message: 'A renewal clear is already scheduled.',
          schedule: await getMembershipRenewalClearSchedule(),
        });
        return;
      }
      res.status(201).json({
        message: 'All membership renewals present now are scheduled to be cleared in 10 days.',
        schedule,
      });
    } catch (error) {
      next(error);
    }
  },
);

app.delete(
  '/api/admin/membership-renewals/clear-schedule',
  adminAuthentication,
  async (_req, res, next) => {
    try {
      if (!hasPersistentStorageConfigured()) {
        res.status(503).json({ message: 'The secure storage service is not configured.' });
        return;
      }
      if (!(await cancelMembershipRenewalClear())) {
        res.status(404).json({ message: 'There is no renewal clear scheduled to cancel.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ message: 'Scheduled renewal clear cancelled.' });
    } catch (error) {
      next(error);
    }
  },
);

app.delete(
  '/api/admin/membership-renewals/:id',
  adminAuthentication,
  async (req, res, next) => {
    const renewalId = req.params['id'];
    if (
      typeof renewalId !== 'string' ||
      !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(renewalId)
    ) {
      res.status(400).json({ message: 'Membership renewal ID is invalid.' });
      return;
    }

    try {
      if (!(await removeMembershipRenewal(renewalId))) {
        res.status(404).json({ message: 'Membership renewal not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  },
);

app.get(
  '/api/admin/registrations/clear-schedule',
  adminAuthentication,
  async (_req, res, next) => {
    try {
      if (!hasPersistentStorageConfigured()) {
        res.status(503).json({ message: 'The secure storage service is not configured.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ schedule: await getRegistrationClearSchedule() });
    } catch (error) {
      next(error);
    }
  },
);

app.post(
  '/api/admin/registrations/clear-schedule',
  adminAuthentication,
  async (_req, res, next) => {
    try {
      if (!hasPersistentStorageConfigured()) {
        res.status(503).json({ message: 'The secure storage service is not configured.' });
        return;
      }
      if (process.env['VERCEL'] && !process.env['CRON_SECRET']) {
        res.status(503).json({ message: 'Scheduled clear is not configured. Set CRON_SECRET in Vercel.' });
        return;
      }
      const schedule = await scheduleRegistrationClear();
      if (!schedule) {
        res.status(409).json({
          message: 'A clear is already scheduled.',
          schedule: await getRegistrationClearSchedule(),
        });
        return;
      }
      res.status(201).json({
        message: 'All registrations present now are scheduled to be cleared in 10 days.',
        schedule,
      });
    } catch (error) {
      next(error);
    }
  },
);

app.delete(
  '/api/admin/registrations/clear-schedule',
  adminAuthentication,
  async (_req, res, next) => {
    try {
      if (!hasPersistentStorageConfigured()) {
        res.status(503).json({ message: 'The secure storage service is not configured.' });
        return;
      }
      if (!(await cancelRegistrationClear())) {
        res.status(404).json({ message: 'There is no scheduled clear to cancel.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ message: 'Scheduled clear cancelled.' });
    } catch (error) {
      next(error);
    }
  },
);

app.get(
  '/api/cron/clear-registrations',
  cronAuthentication,
  async (_req, res, next) => {
    try {
      if (!hasPersistentStorageConfigured()) {
        res.status(503).json({ message: 'The secure storage service is not configured.' });
        return;
      }
      const deletedCount = await clearRegistrationsIfDue();
      const deletedRenewalCount = await clearMembershipRenewalsIfDue();
      const deletedContactDetailsCount = await clearContactDetailsIfDue();
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        cleared:
          deletedCount > 0 ||
          deletedRenewalCount > 0 ||
          deletedContactDetailsCount > 0,
        deletedCount,
        deletedRenewalCount,
        deletedContactDetailsCount,
      });
    } catch (error) {
      next(error);
    }
  },
);

app.delete(
  '/api/admin/registrations/:id',
  adminAuthentication,
  async (req, res, next) => {
    const registrationId = req.params['id'];
    if (
      typeof registrationId !== 'string' ||
      !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(registrationId)
    ) {
      res.status(400).json({ message: 'Registration ID is invalid.' });
      return;
    }

    try {
      if (!(await removeRegistration(registrationId))) {
        res.status(404).json({ message: 'Registration not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  },
);

app.get(
  '/api/admin/contact-details-updates',
  adminAuthentication,
  async (_req, res, next) => {
    try {
      const encryptionKey = getEncryptionKey();
      if (!encryptionKey || !hasPersistentStorageConfigured()) {
        res.status(503).json({ message: 'The secure storage service is not configured.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(await getContactDetailsUpdates(encryptionKey));
    } catch (error) {
      next(error);
    }
  },
);

app.get(
  '/api/admin/contact-details-updates/clear-schedule',
  adminAuthentication,
  async (_req, res, next) => {
    try {
      if (!hasPersistentStorageConfigured()) {
        res.status(503).json({ message: 'The secure storage service is not configured.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ schedule: await getContactDetailsClearSchedule() });
    } catch (error) {
      next(error);
    }
  },
);

app.post(
  '/api/admin/contact-details-updates/clear-schedule',
  adminAuthentication,
  async (_req, res, next) => {
    try {
      if (!hasPersistentStorageConfigured()) {
        res.status(503).json({ message: 'The secure storage service is not configured.' });
        return;
      }
      if (process.env['VERCEL'] && !process.env['CRON_SECRET']) {
        res.status(503).json({
          message: 'Scheduled clear is not configured. Set CRON_SECRET in Vercel.',
        });
        return;
      }
      const schedule = await scheduleContactDetailsClear();
      if (!schedule) {
        res.status(409).json({
          message: 'A contact-details clear is already scheduled.',
          schedule: await getContactDetailsClearSchedule(),
        });
        return;
      }
      res.status(201).json({
        message: 'Contact-detail submissions present now are scheduled to be cleared in 10 days.',
        schedule,
      });
    } catch (error) {
      next(error);
    }
  },
);

app.delete(
  '/api/admin/contact-details-updates/clear-schedule',
  adminAuthentication,
  async (_req, res, next) => {
    try {
      if (!hasPersistentStorageConfigured()) {
        res.status(503).json({ message: 'The secure storage service is not configured.' });
        return;
      }
      if (!(await cancelContactDetailsClear())) {
        res.status(404).json({ message: 'There is no contact-details clear scheduled to cancel.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ message: 'Scheduled contact-details clear cancelled.' });
    } catch (error) {
      next(error);
    }
  },
);

app.delete(
  '/api/admin/contact-details-updates/:id',
  adminAuthentication,
  async (req, res, next) => {
    const updateId = req.params['id'];
    if (
      typeof updateId !== 'string' ||
      !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(updateId)
    ) {
      res.status(400).json({ message: 'Contact-details update ID is invalid.' });
      return;
    }
    try {
      if (!(await removeContactDetailsUpdate(updateId))) {
        res.status(404).json({ message: 'Contact-details update not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  },
);

app.post(
  '/api/admin/registrations/:id/email',
  adminAuthentication,
  async (req, res, next) => {
    try {
      const transporter = createEmailTransporter();
      const encryptionKey = getEncryptionKey();
      if (!transporter || !encryptionKey) {
        res.status(503).json({
          message: 'The committee email or secure storage service is not configured.',
        });
        return;
      }
      const registrationId = req.params['id'];
      if (typeof registrationId !== 'string') {
        res.status(404).json({ message: 'Registration not found.' });
        return;
      }
      if (!hasPersistentStorageConfigured()) {
        res.status(503).json({ message: 'The secure storage service is not configured.' });
        return;
      }
      const row = await getRegistration(registrationId);
      if (!row) {
        res.status(404).json({ message: 'Registration not found.' });
        return;
      }
      const registration = readRegistration(row, encryptionKey);
      await transporter.sendMail({
        from: process.env['SMTP_FROM'] || process.env['SMTP_USER'],
        to: 'masouthampton@gmail.com',
        subject: 'New MAS Board Games 2026 registration',
        text: buildRegistrationEmail(registration),
      });
      await setEmailSent(registration.id);
      res.json({ message: 'Email notification sent.' });
    } catch (error) {
      console.error(`Email retry failed for registration ${req.params['id']}.`, error);
      res.status(502).json({ message: 'The email notification could not be sent.' });
    }
  },
);

/**
 * Serve static files from /browser
 */
app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

/**
 * Handle all other requests by rendering the Angular application.
 */
app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) =>
      response ? writeResponseToNodeResponse(response, res) : next(),
    )
    .catch(next);
});

app.use(
  (
    error: unknown,
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    if (req.path.startsWith('/api/')) {
      console.error('Unhandled API request error.', error);
      const responseStatus =
        isRecord(error) &&
        typeof error['status'] === 'number' &&
        error['status'] >= 400 &&
        error['status'] < 500
          ? error['status']
          : 500;
      res.status(responseStatus).json({
        message:
          responseStatus < 500
            ? 'The API request is invalid.'
            : 'The API could not complete this request.',
      });
      return;
    }
    next(error);
  },
);

/**
 * Start the server if this module is the main entry point.
 * The server listens on the port defined by the `PORT` environment variable, or defaults to 4000.
 */
if (isMainModule(import.meta.url)) {
  const port = process.env['PORT'] || 4000;
  app.listen(port, (error) => {
    if (error) {
      throw error;
    }

    console.log(`Node Express server listening on http://localhost:${port}`);
  });
}

/**
 * Request handler used by the Angular CLI (for dev-server and during build) or Firebase Cloud Functions.
 */
export const reqHandler = createNodeRequestHandler(app);
