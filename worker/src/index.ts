import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { getFullDashboardPayload } from './analytics';
import {
  generateOtp6,
  hashPassword,
  signPayload,
  verifyPassword,
  verifyPayload,
} from './crypto';
import { MailDeliveryError, MailNotConfiguredError, sendOtpEmail } from './mail';
import { parseExpenseSentence } from './nlp';
import {
  createExpense,
  deleteBudget,
  deleteExpense,
  deleteOtpToken,
  deleteUnverifiedUser,
  getActiveAlerts,
  getBudgetsForMonth,
  getCategories,
  getCategoryById,
  getExpenseById,
  getExpenses,
  getLatestUnconsumedOtp,
  getSupabaseStorageStats,
  getUserByEmail,
  getUserById,
  insertOtpToken,
  insertUser,
  invalidateActiveOtps,
  normalizeMonth,
  setOrUpdateBudget,
  updateExpense,
  updateOtpToken,
  updateUserFields,
} from './supabase';
import type {
  AppVariables,
  FlashMessage,
  SessionData,
  UserRecord,
  WorkerEnv,
} from './types';
import {
  renderBudgetsPage,
  renderDashboardPage,
  renderExpenseFormPage,
  renderExpensesPage,
  renderForgotPasswordPage,
  renderLandingPage,
  renderLayout,
  renderLoginPage,
  renderOfflinePage,
  renderRegisterPage,
  renderResetPasswordPage,
  renderVerifyOtpPage,
} from './views';

const SESSION_COOKIE = 'sanga_session';
const FLASH_COOKIE = 'sanga_flash';
const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const OTP_REGEX = /^\d{6}$/;

const SERVICE_WORKER_JS = `/* Sanga Expense's Service Worker — PWA shell & safe static asset caching */
const CACHE_NAME = 'sanga-expenses-static-v1';
const OFFLINE_URL = '/offline';

const PRECACHE_ASSETS = [
  OFFLINE_URL,
  '/static/css/style.css',
  '/static/js/main.js',
  '/static/js/auth.js',
  '/static/js/pwa.js',
  '/static/manifest.webmanifest',
  '/static/icons/icon-192.png',
  '/static/icons/icon-512.png',
  '/static/icons/icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/static/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const fetchPromise = fetch(req)
          .then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
            }
            return res;
          })
          .catch(() => cached);
        return cached || fetchPromise;
      })
    );
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match(OFFLINE_URL)));
  }
});
`;

class OtpCooldownError extends Error {
  constructor(remainingSeconds: number) {
    super(`Please wait ${remainingSeconds} seconds before requesting another code.`);
  }
}

function getSigningSecret(env: WorkerEnv): string {
  return (env.SECRET_KEY || env.SUPABASE_KEY || 'dev-secret-key-change-in-production').trim();
}

function parseBoolEnv(val: string | undefined, fallback = false): boolean {
  if (!val) return fallback;
  return ['true', '1', 'yes'].includes(val.trim().toLowerCase());
}

function parseIntEnv(val: string | undefined, fallback: number): number {
  if (!val) return fallback;
  const parsed = Number.parseInt(val, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function deriveNameFromEmail(email: string): string {
  const local = (email || '').split('@', 1)[0] || '';
  const cleaned = local
    .replace(/[._+-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
  const derived = cleaned || "Sanga Expense's User";
  return (derived.length < 2 ? `${derived} User` : derived).slice(0, 50);
}

function isSafeLocalUrl(target: string | null | undefined, requestUrl: string): boolean {
  if (!target) return false;
  try {
    const reqOrigin = new URL(requestUrl);
    const parsed = new URL(target, reqOrigin.origin);
    return (
      ['http:', 'https:'].includes(parsed.protocol) &&
      parsed.host === reqOrigin.host &&
      target.startsWith('/') &&
      !target.startsWith('//')
    );
  } catch {
    return false;
  }
}

function isAccountLocked(user: UserRecord): { locked: boolean; remainingMins: number } {
  if (!user.locked_until) return { locked: false, remainingMins: 0 };
  const lockedMs = Date.parse(user.locked_until);
  if (!Number.isFinite(lockedMs)) return { locked: false, remainingMins: 0 };
  const diffSecs = Math.floor((lockedMs - Date.now()) / 1000);
  if (diffSecs > 0) {
    return { locked: true, remainingMins: Math.max(1, Math.ceil(diffSecs / 60)) };
  }
  return { locked: false, remainingMins: 0 };
}

async function getResendCooldownRemaining(
  env: WorkerEnv,
  email: string,
  purpose: 'signup_verify' | 'password_reset',
): Promise<number> {
  const cooldown = parseIntEnv(env.OTP_RESEND_COOLDOWN_SECONDS, 60);
  if (cooldown <= 0) return 0;
  const row = await getLatestUnconsumedOtp(env, email, purpose);
  if (!row?.created_at) return 0;
  const createdMs = Date.parse(row.created_at);
  if (!Number.isFinite(createdMs)) return 0;
  const elapsed = (Date.now() - createdMs) / 1000;
  return Math.max(0, Math.floor(cooldown - elapsed));
}

async function hasActiveOtp(
  env: WorkerEnv,
  email: string,
  purpose: 'signup_verify' | 'password_reset',
): Promise<boolean> {
  const row = await getLatestUnconsumedOtp(env, email, purpose);
  if (!row) return false;
  const expMs = Date.parse(row.expires_at);
  if (Number.isFinite(expMs) && expMs <= Date.now()) return false;
  return Number(row.attempts || 0) < Number(row.max_attempts || 5);
}

async function issueOtp(
  env: WorkerEnv,
  user: UserRecord,
  purpose: 'signup_verify' | 'password_reset',
  respectCooldown = true,
): Promise<number> {
  const email = user.email.trim().toLowerCase();
  if (respectCooldown) {
    const remaining = await getResendCooldownRemaining(env, email, purpose);
    if (remaining > 0) throw new OtpCooldownError(remaining);
  }

  const expiryMinutes = parseIntEnv(env.OTP_EXPIRY_MINUTES, 10);
  const maxAttempts = parseIntEnv(env.OTP_MAX_ATTEMPTS, 5);
  const otpCode = generateOtp6();
  const otpHash = await hashPassword(otpCode, 100000);
  const nowIso = new Date().toISOString();
  const expiresAtIso = new Date(Date.now() + expiryMinutes * 60_000).toISOString();

  await invalidateActiveOtps(env, email, purpose, nowIso);
  const inserted = await insertOtpToken(env, {
    user_id: user.id,
    email,
    purpose,
    otp_hash: otpHash,
    attempts: 0,
    max_attempts: maxAttempts,
    expires_at: expiresAtIso,
    created_at: nowIso,
  });

  try {
    await sendOtpEmail(env, email, user.name, otpCode, purpose, expiryMinutes);
  } catch (err) {
    await deleteOtpToken(env, inserted.id);
    throw err;
  }

  return inserted.id;
}

async function verifyOtp(
  env: WorkerEnv,
  email: string,
  purpose: 'signup_verify' | 'password_reset',
  otpCode: string,
): Promise<void> {
  const normalized = (email || '').trim().toLowerCase();
  const code = (otpCode || '').replace(/\s+/g, '');

  if (!EMAIL_REGEX.test(normalized)) {
    throw new Error('Please enter a valid email address.');
  }
  if (!OTP_REGEX.test(code)) {
    throw new Error('Please enter the 6-digit numeric OTP code.');
  }

  const token = await getLatestUnconsumedOtp(env, normalized, purpose);
  if (!token) {
    throw new Error('No active OTP found. Please request a new verification code.');
  }

  const nowIso = new Date().toISOString();
  const expMs = Date.parse(token.expires_at);
  if (Number.isFinite(expMs) && expMs <= Date.now()) {
    await updateOtpToken(env, token.id, { consumed_at: nowIso });
    throw new Error('This OTP has expired. Please request a new code.');
  }

  const attempts = Number(token.attempts || 0);
  const maxAttempts = Number(token.max_attempts || 5);
  if (attempts >= maxAttempts) {
    await updateOtpToken(env, token.id, { consumed_at: nowIso });
    throw new Error('Too many incorrect attempts. Please request a new OTP code.');
  }

  const matched = await verifyPassword(code, token.otp_hash);
  if (!matched) {
    const newAttempts = attempts + 1;
    await updateOtpToken(env, token.id, {
      attempts: newAttempts,
      consumed_at: newAttempts >= maxAttempts ? nowIso : undefined,
    });
    const remaining = Math.max(0, maxAttempts - newAttempts);
    if (remaining === 0) {
      throw new Error('Incorrect OTP. Maximum attempts reached; please request a new code.');
    }
    throw new Error(`Invalid OTP code. ${remaining} attempt(s) remaining.`);
  }

  await updateOtpToken(env, token.id, { consumed_at: nowIso });
}

function validateExpenseInputs(
  amountRaw: unknown,
  categoryIdRaw: unknown,
  expenseDateRaw: unknown,
  noteRaw: unknown,
  validCategoryIds: Set<number>,
): { amount: number; categoryId: number; expenseDate: string; note: string } {
  const numAmt = Number(amountRaw);
  const amount = Math.round(numAmt * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Please enter a valid numeric amount greater than 0.');
  }

  const categoryId = Number.parseInt(String(categoryIdRaw ?? ''), 10);
  if (!Number.isFinite(categoryId)) {
    throw new Error('Please select a valid expense category.');
  }
  if (!validCategoryIds.has(categoryId)) {
    throw new Error('Selected category does not exist.');
  }

  const today = new Date().toISOString().slice(0, 10);
  let expenseDate = today;
  if (expenseDateRaw && String(expenseDateRaw).trim()) {
    const s = String(expenseDateRaw).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) {
      throw new Error('Date must be in YYYY-MM-DD format.');
    }
    expenseDate = s;
  }

  const note = String(noteRaw ?? '').trim().slice(0, 255);
  return { amount, categoryId, expenseDate, note };
}

function csvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

const app = new Hono<{ Bindings: WorkerEnv; Variables: AppVariables }>();

// ── Session, Flash & Auth Context Middleware ─────────────────
app.use('*', async (c, next) => {
  const path = new URL(c.req.url).pathname;
  // Skip session/DB work on static assets or service worker
  if (path.startsWith('/static/') || path === '/sw.js' || path === '/offline') {
    c.set('user', null);
    c.set('session', {});
    c.set('sessionDirty', false);
    c.set('flashesToRead', []);
    c.set('flashesToWrite', []);
    c.set('activeAlertCount', 0);
    await next();
    return;
  }

  const secret = getSigningSecret(c.env);
  const rawSession = getCookie(c, SESSION_COOKIE);
  let session: SessionData = {};
  if (rawSession) {
    const verified = await verifyPayload<SessionData>(rawSession, secret);
    if (verified && (!verified.exp || verified.exp > Date.now())) {
      session = verified;
    }
  }

  const rawFlash = getCookie(c, FLASH_COOKIE);
  let flashesToRead: FlashMessage[] = [];
  if (rawFlash) {
    const verifiedFlash = await verifyPayload<FlashMessage[]>(rawFlash, secret);
    if (Array.isArray(verifiedFlash)) {
      flashesToRead = verifiedFlash;
    }
  }

  let user: UserRecord | null = null;
  let sessionDirty = false;
  let activeAlertCount = 0;

  if (session.user_id) {
    try {
      const found = await getUserById(c.env, session.user_id);
      if (found && Number(found.is_verified) === 1) {
        user = found;
        try {
          const alerts = await getActiveAlerts(c.env, found.id);
          activeAlertCount = alerts.length;
        } catch {
          activeAlertCount = 0;
        }
      } else {
        delete session.user_id;
        delete session.user_name;
        sessionDirty = true;
      }
    } catch (err) {
      console.error(JSON.stringify({ message: 'Failed loading session user', error: String(err) }));
    }
  }

  c.set('user', user);
  c.set('session', session);
  c.set('sessionDirty', sessionDirty);
  c.set('flashesToRead', flashesToRead);
  c.set('flashesToWrite', []);
  c.set('activeAlertCount', activeAlertCount);

  await next();

  const isHttps = new URL(c.req.url).protocol === 'https:';
  if (c.get('sessionDirty')) {
    const updatedSession = c.get('session');
    if (Object.keys(updatedSession).length === 0) {
      deleteCookie(c, SESSION_COOKIE, { path: '/' });
    } else {
      const maxAge = updatedSession.remember ? 60 * 60 * 24 * 7 : undefined;
      const payloadToSign: SessionData = {
        ...updatedSession,
        exp: Date.now() + (updatedSession.remember ? 7 * 24 * 3600_000 : 24 * 3600_000),
      };
      const signed = await signPayload(payloadToSign, secret);
      setCookie(c, SESSION_COOKIE, signed, {
        path: '/',
        httpOnly: true,
        sameSite: 'Lax',
        secure: isHttps,
        ...(maxAge ? { maxAge } : {}),
      });
    }
  }

  const flashesToWrite = c.get('flashesToWrite');
  if (flashesToWrite.length > 0) {
    const signedFlash = await signPayload(flashesToWrite, secret);
    setCookie(c, FLASH_COOKIE, signedFlash, {
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttps,
      maxAge: 120,
    });
  } else if (rawFlash) {
    deleteCookie(c, FLASH_COOKIE, { path: '/' });
  }
});

function pushFlash(
  c: { get: (k: 'flashesToWrite') => FlashMessage[] },
  message: string,
  category: FlashMessage['category'] = 'info',
) {
  c.get('flashesToWrite').push({ message, category });
}

// ── Public, PWA, and Storage API Routes ──────────────────────

app.get('/sw.js', (c) => {
  return c.body(SERVICE_WORKER_JS, 200, {
    'Content-Type': 'application/javascript; charset=utf-8',
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'Service-Worker-Allowed': '/',
  });
});

app.get('/offline', (c) => {
  return c.html(
    renderLayout({
      title: 'Offline',
      activeEndpoint: 'offline',
      currentUser: null,
      content: renderOfflinePage(),
    }),
  );
});

app.get('/api/supabase-storage', async (c) => {
  const stats = await getSupabaseStorageStats(c.env);
  return c.json(stats);
});

app.get('/api/health', async (c) => {
  const stats = await getSupabaseStorageStats(c.env);
  return c.json({
    ok: true,
    runtime: 'cloudflare-workers',
    supabase_status: stats.status,
    project_ref: stats.project_ref,
  });
});

app.get('/', async (c) => {
  const user = c.get('user');
  if (user) {
    return c.redirect('/dashboard');
  }
  const storage = await getSupabaseStorageStats(c.env);
  return c.html(
    renderLayout({
      title: "Sanga Expense's",
      activeEndpoint: 'index',
      currentUser: null,
      flashes: c.get('flashesToRead'),
      content: renderLandingPage(storage),
    }),
  );
});

// ── Auth Routes ──────────────────────────────────────────────

app.get('/auth/register', (c) => {
  if (c.get('user')) return c.redirect('/');
  return c.html(
    renderLayout({
      title: 'Create Account',
      activeEndpoint: 'auth.register',
      currentUser: null,
      flashes: c.get('flashesToRead'),
      extraJs: '<script src="/static/js/auth.js"></script>',
      content: renderRegisterPage({}),
    }),
  );
});

app.post('/auth/register', async (c) => {
  if (c.get('user')) return c.redirect('/');
  const form = await c.req.parseBody();
  const rawName = String(form.name ?? '').trim();
  const email = String(form.email ?? '').trim().toLowerCase();
  const password = String(form.password ?? '');
  const confirmPassword = String(form.confirm_password ?? '');

  const renderErr = (msg: string) =>
    c.html(
      renderLayout({
        title: 'Create Account',
        activeEndpoint: 'auth.register',
        currentUser: null,
        flashes: [...c.get('flashesToRead'), { category: 'error', message: msg }],
        extraJs: '<script src="/static/js/auth.js"></script>',
        content: renderRegisterPage({ email }),
      }),
    );

  if (password !== confirmPassword) return renderErr('Passwords do not match.');
  if (!email || !EMAIL_REGEX.test(email)) return renderErr('Please provide a valid email address.');
  if (password.length < 6 || password.length > 128) {
    return renderErr('Password must be between 6 and 128 characters.');
  }

  let derivedName = rawName;
  if (!derivedName) {
    derivedName = deriveNameFromEmail(email);
  } else if (derivedName.length < 2 || derivedName.length > 50) {
    return renderErr('Name must be between 2 and 50 characters.');
  }

  const existing = await getUserByEmail(c.env, email);
  const existedBefore = existing !== null;
  let user: UserRecord;

  try {
    const pwHash = await hashPassword(password, 100000);
    if (existing) {
      if (Number(existing.is_verified) === 1) {
        return renderErr(`An account with email ${email} already exists.`);
      }
      const updated = await updateUserFields(c.env, existing.id, {
        name: derivedName,
        password_hash: pwHash,
        failed_login_attempts: 0,
        locked_until: null,
      });
      user = updated || existing;
    } else {
      user = await insertUser(c.env, {
        name: derivedName,
        email,
        password_hash: pwHash,
        is_verified: 0,
        verified_at: null,
      });
    }
  } catch (err) {
    console.error(JSON.stringify({ message: 'Register DB error', error: String(err) }));
    return renderErr('An unexpected error occurred during registration. Please try again.');
  }

  try {
    await issueOtp(c.env, user, 'signup_verify', existedBefore);
    c.get('session').pending_verify_email = user.email;
    c.set('sessionDirty', true);
    pushFlash(
      c,
      `We sent a 6-digit verification code to ${user.email}. Enter it below to activate your account.`,
      'success',
    );
    return c.redirect('/auth/verify-email');
  } catch (err) {
    if (err instanceof OtpCooldownError) {
      c.get('session').pending_verify_email = user.email;
      c.set('sessionDirty', true);
      pushFlash(c, err.message, 'warning');
      return c.redirect('/auth/verify-email');
    }
    if (!existedBefore) {
      await deleteUnverifiedUser(c.env, user.id).catch(() => {});
    }
    if (err instanceof MailNotConfiguredError || err instanceof MailDeliveryError) {
      return renderErr(err.message);
    }
    return renderErr('Failed to send verification email. Please try again.');
  }
});

app.get('/auth/verify-email', async (c) => {
  if (c.get('user')) return c.redirect('/');
  const email = (
    c.req.query('email') ||
    c.get('session').pending_verify_email ||
    ''
  )
    .trim()
    .toLowerCase();
  const cooldownRemaining = email
    ? await getResendCooldownRemaining(c.env, email, 'signup_verify')
    : 0;
  return c.html(
    renderLayout({
      title: 'Verify Email',
      activeEndpoint: 'auth.verify_email',
      currentUser: null,
      flashes: c.get('flashesToRead'),
      extraJs: '<script src="/static/js/auth.js"></script>',
      content: renderVerifyOtpPage({
        mode: 'signup_verify',
        email,
        cooldownRemaining,
        expiryMinutes: parseIntEnv(c.env.OTP_EXPIRY_MINUTES, 10),
      }),
    }),
  );
});

app.post('/auth/verify-email', async (c) => {
  if (c.get('user')) return c.redirect('/');
  const form = await c.req.parseBody();
  const email = String(
    form.email ?? c.req.query('email') ?? c.get('session').pending_verify_email ?? '',
  )
    .trim()
    .toLowerCase();
  const otpCode = String(form.otp ?? '').trim();

  const user = await getUserByEmail(c.env, email);
  if (!user) {
    pushFlash(c, 'No pending account found for that email address. Please sign up first.', 'error');
    return c.redirect('/auth/register');
  }
  if (Number(user.is_verified) === 1) {
    delete c.get('session').pending_verify_email;
    c.set('sessionDirty', true);
    pushFlash(c, 'Your email is already verified. Please sign in.', 'info');
    return c.redirect('/auth/login');
  }

  try {
    await verifyOtp(c.env, email, 'signup_verify', otpCode);
    const nowIso = new Date().toISOString();
    await updateUserFields(c.env, user.id, {
      is_verified: 1,
      verified_at: user.verified_at || nowIso,
      failed_login_attempts: 0,
      locked_until: null,
      last_login_at: nowIso,
    });
    c.set('session', { user_id: user.id, user_name: user.name, remember: false });
    c.set('sessionDirty', true);
    pushFlash(c, `Email verified! Welcome to Sanga Expense's, ${user.name}.`, 'success');
    return c.redirect('/dashboard');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid OTP code.';
    const cooldownRemaining = email
      ? await getResendCooldownRemaining(c.env, email, 'signup_verify')
      : 0;
    return c.html(
      renderLayout({
        title: 'Verify Email',
        activeEndpoint: 'auth.verify_email',
        currentUser: null,
        flashes: [...c.get('flashesToRead'), { category: 'error', message: msg }],
        extraJs: '<script src="/static/js/auth.js"></script>',
        content: renderVerifyOtpPage({
          mode: 'signup_verify',
          email,
          cooldownRemaining,
          expiryMinutes: parseIntEnv(c.env.OTP_EXPIRY_MINUTES, 10),
        }),
      }),
    );
  }
});

app.get('/auth/login', (c) => {
  if (c.get('user')) return c.redirect('/');
  const demoEnabled = parseBoolEnv(c.env.DEMO_LOGIN_ENABLED, false);
  return c.html(
    renderLayout({
      title: 'Sign In',
      activeEndpoint: 'auth.login',
      currentUser: null,
      flashes: c.get('flashesToRead'),
      extraJs: '<script src="/static/js/auth.js"></script>',
      content: renderLoginPage({
        next: c.req.query('next') || '',
        demoEnabled,
        demoUsername: c.env.DEMO_LOGIN_USERNAME || 'admin',
        demoPassword: c.env.DEMO_LOGIN_PASSWORD || 'admin123',
      }),
    }),
  );
});

app.post('/auth/login', async (c) => {
  if (c.get('user')) return c.redirect('/');
  const form = await c.req.parseBody();
  const email = String(form.email ?? '').trim().toLowerCase();
  const password = String(form.password ?? '');
  const remember = form.remember === 'on';
  const nextUrl = String(form.next ?? c.req.query('next') ?? '').trim();

  const demoEnabled = parseBoolEnv(c.env.DEMO_LOGIN_ENABLED, false);
  const demoUserKey = (c.env.DEMO_LOGIN_USERNAME || 'admin').trim().toLowerCase();
  const demoPass = c.env.DEMO_LOGIN_PASSWORD || 'admin123';
  const demoEmail = (c.env.DEMO_LOGIN_EMAIL || 'admin@expenseai.local').trim().toLowerCase();

  const renderLoginErr = (msg: string) =>
    c.html(
      renderLayout({
        title: 'Sign In',
        activeEndpoint: 'auth.login',
        currentUser: null,
        flashes: [...c.get('flashesToRead'), { category: 'error', message: msg }],
        extraJs: '<script src="/static/js/auth.js"></script>',
        content: renderLoginPage({
          email,
          next: nextUrl,
          demoEnabled,
          demoUsername: c.env.DEMO_LOGIN_USERNAME || 'admin',
          demoPassword: demoPass,
        }),
      }),
    );

  if (!email || !password) {
    return renderLoginErr('Please enter both your email address and password.');
  }

  if (demoEnabled && (email === demoUserKey || email === demoEmail) && password === demoPass) {
    let demoUser = await getUserByEmail(c.env, demoEmail);
    const nowIso = new Date().toISOString();
    if (!demoUser) {
      const pwHash = await hashPassword(demoPass, 100000);
      demoUser = await insertUser(c.env, {
        name: c.env.DEMO_LOGIN_USERNAME || 'admin',
        email: demoEmail,
        password_hash: pwHash,
        is_verified: 1,
        verified_at: nowIso,
      });
    }
    await updateUserFields(c.env, demoUser.id, {
      failed_login_attempts: 0,
      locked_until: null,
      last_login_at: nowIso,
    });
    c.set('session', { user_id: demoUser.id, user_name: demoUser.name, remember });
    c.set('sessionDirty', true);
    pushFlash(c, `Signed in with pre-launch inspection account (${demoUser.name}).`, 'success');
    if (isSafeLocalUrl(nextUrl, c.req.url)) return c.redirect(nextUrl);
    return c.redirect('/dashboard');
  }

  const user = await getUserByEmail(c.env, email);
  if (user) {
    const { locked, remainingMins } = isAccountLocked(user);
    if (locked) {
      return renderLoginErr(
        `Too many failed login attempts. Try again in ${remainingMins} minute(s) or use Forgot Password to reset access.`,
      );
    }
  }

  const passwordValid = user ? await verifyPassword(password, user.password_hash) : false;
  if (!user || !passwordValid) {
    if (user) {
      const maxAttempts = parseIntEnv(c.env.LOGIN_MAX_ATTEMPTS, 5);
      const lockoutMins = parseIntEnv(c.env.LOGIN_LOCKOUT_MINUTES, 15);
      const attempts = Number(user.failed_login_attempts || 0) + 1;
      const lockedUntil =
        attempts >= maxAttempts ? new Date(Date.now() + lockoutMins * 60_000).toISOString() : null;
      await updateUserFields(c.env, user.id, {
        failed_login_attempts: attempts,
        locked_until: lockedUntil,
      });
    }
    return renderLoginErr('Invalid email or password.');
  }

  if (Number(user.is_verified) !== 1) {
    c.get('session').pending_verify_email = user.email;
    c.set('sessionDirty', true);
    if (await hasActiveOtp(c.env, user.email, 'signup_verify')) {
      pushFlash(c, 'Please verify your email with the 6-digit code sent to your inbox.', 'warning');
    } else {
      try {
        await issueOtp(c.env, user, 'signup_verify', true);
        pushFlash(
          c,
          'Your email is not verified yet. We sent a new 6-digit verification code to your inbox.',
          'warning',
        );
      } catch (err) {
        if (err instanceof OtpCooldownError) {
          pushFlash(c, 'Please verify your email with the 6-digit code sent to your inbox.', 'warning');
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          pushFlash(c, `Your account is unverified, and we could not send an email: ${msg}`, 'error');
        }
      }
    }
    return c.redirect('/auth/verify-email');
  }

  await updateUserFields(c.env, user.id, {
    failed_login_attempts: 0,
    locked_until: null,
    last_login_at: new Date().toISOString(),
  });
  c.set('session', { user_id: user.id, user_name: user.name, remember });
  c.set('sessionDirty', true);
  pushFlash(c, `Welcome back, ${user.name}!`, 'success');
  if (isSafeLocalUrl(nextUrl, c.req.url)) return c.redirect(nextUrl);
  return c.redirect('/dashboard');
});

app.get('/auth/forgot-password', (c) => {
  if (c.get('user')) return c.redirect('/');
  return c.html(
    renderLayout({
      title: 'Forgot Password',
      activeEndpoint: 'auth.forgot_password',
      currentUser: null,
      flashes: c.get('flashesToRead'),
      extraJs: '<script src="/static/js/auth.js"></script>',
      content: renderForgotPasswordPage({ email: c.get('session').reset_email || '' }),
    }),
  );
});

app.post('/auth/forgot-password', async (c) => {
  if (c.get('user')) return c.redirect('/');
  const form = await c.req.parseBody();
  const email = String(form.email ?? '').trim().toLowerCase();

  const renderFpErr = (msg: string) =>
    c.html(
      renderLayout({
        title: 'Forgot Password',
        activeEndpoint: 'auth.forgot_password',
        currentUser: null,
        flashes: [...c.get('flashesToRead'), { category: 'error', message: msg }],
        extraJs: '<script src="/static/js/auth.js"></script>',
        content: renderForgotPasswordPage({ email }),
      }),
    );

  if (!email || !EMAIL_REGEX.test(email)) return renderFpErr('Please enter a valid email address.');
  const user = await getUserByEmail(c.env, email);
  if (!user) return renderFpErr('No account found with that email address.');

  try {
    await issueOtp(c.env, user, 'password_reset', true);
    const session = c.get('session');
    session.reset_email = user.email;
    delete session.reset_verified_email;
    delete session.reset_verified_at;
    c.set('sessionDirty', true);
    const expiry = parseIntEnv(c.env.OTP_EXPIRY_MINUTES, 10);
    pushFlash(
      c,
      `We sent a 6-digit password reset OTP to ${user.email}. It expires in ${expiry} minutes.`,
      'success',
    );
    return c.redirect('/auth/verify-reset-otp');
  } catch (err) {
    if (err instanceof OtpCooldownError) {
      c.get('session').reset_email = user.email;
      c.set('sessionDirty', true);
      pushFlash(c, err.message, 'warning');
      return c.redirect('/auth/verify-reset-otp');
    }
    if (err instanceof MailNotConfiguredError || err instanceof MailDeliveryError) {
      return renderFpErr(err.message);
    }
    return renderFpErr('Could not process password reset right now. Please try again.');
  }
});

app.get('/auth/verify-reset-otp', async (c) => {
  if (c.get('user')) return c.redirect('/');
  const email = (c.req.query('email') || c.get('session').reset_email || '').trim().toLowerCase();
  if (!email) {
    pushFlash(c, 'Enter your email address to receive a password reset OTP.', 'info');
    return c.redirect('/auth/forgot-password');
  }
  const cooldownRemaining = await getResendCooldownRemaining(c.env, email, 'password_reset');
  return c.html(
    renderLayout({
      title: 'Verify Reset OTP',
      activeEndpoint: 'auth.verify_reset_otp',
      currentUser: null,
      flashes: c.get('flashesToRead'),
      extraJs: '<script src="/static/js/auth.js"></script>',
      content: renderVerifyOtpPage({
        mode: 'password_reset',
        email,
        cooldownRemaining,
        expiryMinutes: parseIntEnv(c.env.OTP_EXPIRY_MINUTES, 10),
      }),
    }),
  );
});

app.post('/auth/verify-reset-otp', async (c) => {
  if (c.get('user')) return c.redirect('/');
  const form = await c.req.parseBody();
  const email = String(form.email ?? c.req.query('email') ?? c.get('session').reset_email ?? '')
    .trim()
    .toLowerCase();
  const otpCode = String(form.otp ?? '').trim();

  if (!email) return c.redirect('/auth/forgot-password');
  const user = await getUserByEmail(c.env, email);
  if (!user) {
    pushFlash(c, 'No account found for that email address.', 'error');
    return c.redirect('/auth/forgot-password');
  }

  try {
    await verifyOtp(c.env, email, 'password_reset', otpCode);
    const session = c.get('session');
    session.reset_email = email;
    session.reset_verified_email = email;
    session.reset_verified_at = new Date().toISOString();
    c.set('sessionDirty', true);
    pushFlash(c, 'OTP verified! Please set your new password.', 'success');
    return c.redirect('/auth/reset-password');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid OTP code.';
    const cooldownRemaining = await getResendCooldownRemaining(c.env, email, 'password_reset');
    return c.html(
      renderLayout({
        title: 'Verify Reset OTP',
        activeEndpoint: 'auth.verify_reset_otp',
        currentUser: null,
        flashes: [...c.get('flashesToRead'), { category: 'error', message: msg }],
        extraJs: '<script src="/static/js/auth.js"></script>',
        content: renderVerifyOtpPage({
          mode: 'password_reset',
          email,
          cooldownRemaining,
          expiryMinutes: parseIntEnv(c.env.OTP_EXPIRY_MINUTES, 10),
        }),
      }),
    );
  }
});

app.get('/auth/reset-password', (c) => {
  if (c.get('user')) return c.redirect('/');
  const session = c.get('session');
  if (!session.reset_verified_email || !session.reset_verified_at) {
    pushFlash(c, 'Please verify your email OTP before resetting your password.', 'warning');
    return c.redirect('/auth/forgot-password');
  }
  const verifiedMs = Date.parse(session.reset_verified_at);
  if (!Number.isFinite(verifiedMs) || Date.now() - verifiedMs > 15 * 60_000) {
    delete session.reset_verified_email;
    delete session.reset_verified_at;
    c.set('sessionDirty', true);
    pushFlash(c, 'Your password reset session expired. Please request a new OTP.', 'warning');
    return c.redirect('/auth/forgot-password');
  }

  return c.html(
    renderLayout({
      title: 'Reset Password',
      activeEndpoint: 'auth.reset_password',
      currentUser: null,
      flashes: c.get('flashesToRead'),
      extraJs: '<script src="/static/js/auth.js"></script>',
      content: renderResetPasswordPage(session.reset_verified_email),
    }),
  );
});

app.post('/auth/reset-password', async (c) => {
  if (c.get('user')) return c.redirect('/');
  const session = c.get('session');
  const verifiedEmail = session.reset_verified_email;
  const verifiedAtRaw = session.reset_verified_at;
  if (!verifiedEmail || !verifiedAtRaw) {
    pushFlash(c, 'Please verify your email OTP before resetting your password.', 'warning');
    return c.redirect('/auth/forgot-password');
  }
  const verifiedMs = Date.parse(verifiedAtRaw);
  if (!Number.isFinite(verifiedMs) || Date.now() - verifiedMs > 15 * 60_000) {
    delete session.reset_verified_email;
    delete session.reset_verified_at;
    c.set('sessionDirty', true);
    pushFlash(c, 'Your password reset session expired. Please request a new OTP.', 'warning');
    return c.redirect('/auth/forgot-password');
  }

  const user = await getUserByEmail(c.env, verifiedEmail);
  if (!user) {
    delete session.reset_verified_email;
    delete session.reset_verified_at;
    c.set('sessionDirty', true);
    pushFlash(c, 'Account not found.', 'error');
    return c.redirect('/auth/forgot-password');
  }

  const form = await c.req.parseBody();
  const newPassword = String(form.password ?? '');
  const confirmPassword = String(form.confirm_password ?? '');

  const renderResetErr = (msg: string) =>
    c.html(
      renderLayout({
        title: 'Reset Password',
        activeEndpoint: 'auth.reset_password',
        currentUser: null,
        flashes: [...c.get('flashesToRead'), { category: 'error', message: msg }],
        extraJs: '<script src="/static/js/auth.js"></script>',
        content: renderResetPasswordPage(verifiedEmail),
      }),
    );

  if (newPassword !== confirmPassword) return renderResetErr('Passwords do not match.');
  if (newPassword.length < 6 || newPassword.length > 128) {
    return renderResetErr('Password must be between 6 and 128 characters.');
  }

  const pwHash = await hashPassword(newPassword, 100000);
  await updateUserFields(c.env, user.id, {
    password_hash: pwHash,
    failed_login_attempts: 0,
    locked_until: null,
    is_verified: 1,
    verified_at: user.verified_at || new Date().toISOString(),
  });
  delete session.reset_email;
  delete session.reset_verified_email;
  delete session.reset_verified_at;
  c.set('sessionDirty', true);
  pushFlash(c, 'Password reset successful! You can now sign in with your new password.', 'success');
  return c.redirect('/auth/login');
});

app.post('/auth/resend-otp', async (c) => {
  if (c.get('user')) return c.redirect('/');
  const form = await c.req.parseBody();
  const purpose = String(form.purpose ?? '').trim();
  if (purpose !== 'signup_verify' && purpose !== 'password_reset') {
    pushFlash(c, 'Invalid OTP request.', 'error');
    return c.redirect('/auth/login');
  }

  const session = c.get('session');
  const email = String(
    form.email ?? (purpose === 'signup_verify' ? session.pending_verify_email : session.reset_email) ?? '',
  )
    .trim()
    .toLowerCase();
  const fallback = purpose === 'signup_verify' ? '/auth/verify-email' : '/auth/verify-reset-otp';

  const user = await getUserByEmail(c.env, email);
  if (!user) {
    pushFlash(c, 'Account not found for that email address.', 'error');
    return c.redirect(purpose === 'signup_verify' ? '/auth/register' : '/auth/forgot-password');
  }

  if (purpose === 'signup_verify' && Number(user.is_verified) === 1) {
    delete session.pending_verify_email;
    c.set('sessionDirty', true);
    pushFlash(c, 'This email is already verified. Please sign in.', 'info');
    return c.redirect('/auth/login');
  }

  try {
    await issueOtp(c.env, user, purpose, true);
    if (purpose === 'signup_verify') session.pending_verify_email = user.email;
    else session.reset_email = user.email;
    c.set('sessionDirty', true);
    pushFlash(c, `A new 6-digit code has been sent to ${user.email}.`, 'success');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to send OTP.';
    pushFlash(c, msg, err instanceof OtpCooldownError ? 'warning' : 'error');
  }

  return c.redirect(fallback);
});

app.all('/auth/logout', (c) => {
  c.set('session', {});
  c.set('sessionDirty', true);
  pushFlash(c, 'You have been logged out successfully.', 'info');
  return c.redirect('/');
});

// ── Dashboard Routes ─────────────────────────────────────────

app.get('/dashboard', async (c) => {
  const user = c.get('user');
  if (!user) {
    pushFlash(c, 'Please log in to access this page.', 'error');
    return c.redirect('/auth/login?next=/dashboard');
  }
  const month = normalizeMonth(c.req.query('month'));
  const payload = await getFullDashboardPayload(c.env, user.id, month);
  return c.html(
    renderLayout({
      title: `Dashboard — Last 3 Months Audit (${payload.audit_window.label})`,
      activeEndpoint: 'dashboard.index',
      currentUser: user,
      activeAlertCount: c.get('activeAlertCount'),
      flashes: c.get('flashesToRead'),
      extraJs:
        '<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js"></script><script src="/static/js/dashboard.js"></script>',
      content: renderDashboardPage(month, payload),
    }),
  );
});

app.get('/dashboard/', (c) => c.redirect('/dashboard'));

app.get('/dashboard/api/analytics', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ success: false, error: 'Authentication required' }, 401);
  const month = normalizeMonth(c.req.query('month'));
  const payload = await getFullDashboardPayload(c.env, user.id, month);
  return c.json({ success: true, data: payload });
});

// ── Expenses Routes ──────────────────────────────────────────

app.use('/expenses/*', async (c, next) => {
  const user = c.get('user');
  if (!user) {
    if (c.req.path === '/expenses/ai-parse') {
      return c.json({ success: false, error: 'Authentication required' }, 401);
    }
    pushFlash(c, 'Please log in to access your expenses.', 'error');
    return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`);
  }
  await next();
});

app.get('/expenses', (c) => c.redirect('/expenses/'));

app.get('/expenses/', async (c) => {
  const user = c.get('user')!;
  const selectedCategory = c.req.query('category') || '';
  const startDate = c.req.query('start_date') || '';
  const endDate = c.req.query('end_date') || '';
  const sortBy = c.req.query('sort') || 'date';
  const sortOrder = c.req.query('order') || 'desc';

  const [categories, expenses] = await Promise.all([
    getCategories(c.env),
    getExpenses(c.env, user.id, {
      categoryId: selectedCategory,
      startDate,
      endDate,
      sortBy,
      sortOrder,
    }),
  ]);

  const totalAmount =
    Math.round(expenses.reduce((sum, e) => sum + Number(e.amount), 0) * 100) / 100;

  return c.html(
    renderLayout({
      title: 'Expenses Management',
      activeEndpoint: 'expenses.index',
      currentUser: user,
      activeAlertCount: c.get('activeAlertCount'),
      flashes: c.get('flashesToRead'),
      content: renderExpensesPage({
        expenses,
        categories,
        summary: { total_count: expenses.length, total_amount: totalAmount },
        selectedCategory,
        startDate,
        endDate,
        sortBy,
        sortOrder,
      }),
    }),
  );
});

app.get('/expenses/add', async (c) => {
  const user = c.get('user')!;
  const categories = await getCategories(c.env);
  const today = new Date().toISOString().slice(0, 10);

  return c.html(
    renderLayout({
      title: 'Add New Expense',
      activeEndpoint: 'expenses.add',
      currentUser: user,
      activeAlertCount: c.get('activeAlertCount'),
      flashes: c.get('flashesToRead'),
      content: renderExpenseFormPage({
        actionTitle: 'Add New Expense',
        buttonText: 'Save Expense',
        categories,
        expense: {
          amount: c.req.query('amount') || '',
          category_id: c.req.query('category_id') || '',
          expense_date: today,
          note: c.req.query('note') || '',
        },
        isEdit: false,
      }),
    }),
  );
});

app.post('/expenses/add', async (c) => {
  const user = c.get('user')!;
  const categories = await getCategories(c.env);
  const validIds = new Set(categories.map((cat) => cat.id));
  const form = await c.req.parseBody();
  const amountRaw = String(form.amount ?? '');
  const categoryIdRaw = String(form.category_id ?? '');
  const expenseDateRaw = String(form.expense_date ?? '') || new Date().toISOString().slice(0, 10);
  const noteRaw = String(form.note ?? '');

  try {
    const clean = validateExpenseInputs(amountRaw, categoryIdRaw, expenseDateRaw, noteRaw, validIds);
    await createExpense(c.env, {
      user_id: user.id,
      category_id: clean.categoryId,
      amount: clean.amount,
      expense_date: clean.expenseDate,
      note: clean.note,
    });
    pushFlash(c, `Expense of ₹${clean.amount.toFixed(2)} added successfully!`, 'success');
    return c.redirect('/expenses/');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid expense data.';
    return c.html(
      renderLayout({
        title: 'Add New Expense',
        activeEndpoint: 'expenses.add',
        currentUser: user,
        activeAlertCount: c.get('activeAlertCount'),
        flashes: [...c.get('flashesToRead'), { category: 'error', message: msg }],
        content: renderExpenseFormPage({
          actionTitle: 'Add New Expense',
          buttonText: 'Save Expense',
          categories,
          expense: {
            amount: amountRaw,
            category_id: categoryIdRaw,
            expense_date: expenseDateRaw,
            note: noteRaw,
          },
          isEdit: false,
        }),
      }),
    );
  }
});

app.get('/expenses/:id/edit', async (c) => {
  const user = c.get('user')!;
  const id = Number.parseInt(c.req.param('id'), 10);
  const expense = Number.isFinite(id) ? await getExpenseById(c.env, id, user.id) : null;
  if (!expense) {
    pushFlash(c, 'Expense not found or unauthorized access.', 'error');
    return c.redirect('/expenses/');
  }
  const categories = await getCategories(c.env);
  return c.html(
    renderLayout({
      title: 'Edit Expense',
      activeEndpoint: 'expenses.edit',
      currentUser: user,
      activeAlertCount: c.get('activeAlertCount'),
      flashes: c.get('flashesToRead'),
      content: renderExpenseFormPage({
        actionTitle: 'Edit Expense',
        buttonText: 'Update Expense',
        categories,
        expense: {
          id: expense.id,
          amount: expense.amount,
          category_id: expense.category_id,
          expense_date: expense.expense_date,
          note: expense.note || '',
        },
        isEdit: true,
      }),
    }),
  );
});

app.post('/expenses/:id/edit', async (c) => {
  const user = c.get('user')!;
  const id = Number.parseInt(c.req.param('id'), 10);
  const existing = Number.isFinite(id) ? await getExpenseById(c.env, id, user.id) : null;
  if (!existing) {
    pushFlash(c, 'Expense not found or unauthorized access.', 'error');
    return c.redirect('/expenses/');
  }

  const categories = await getCategories(c.env);
  const validIds = new Set(categories.map((cat) => cat.id));
  const form = await c.req.parseBody();
  const amountRaw = String(form.amount ?? '');
  const categoryIdRaw = String(form.category_id ?? '');
  const expenseDateRaw = String(form.expense_date ?? '') || existing.expense_date;
  const noteRaw = String(form.note ?? '');

  try {
    const clean = validateExpenseInputs(amountRaw, categoryIdRaw, expenseDateRaw, noteRaw, validIds);
    const ok = await updateExpense(c.env, id, user.id, {
      category_id: clean.categoryId,
      amount: clean.amount,
      expense_date: clean.expenseDate,
      note: clean.note,
    });
    pushFlash(
      c,
      ok ? 'Expense updated successfully!' : 'Could not update expense. Record may have been removed.',
      ok ? 'success' : 'error',
    );
    return c.redirect('/expenses/');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid expense data.';
    return c.html(
      renderLayout({
        title: 'Edit Expense',
        activeEndpoint: 'expenses.edit',
        currentUser: user,
        activeAlertCount: c.get('activeAlertCount'),
        flashes: [...c.get('flashesToRead'), { category: 'error', message: msg }],
        content: renderExpenseFormPage({
          actionTitle: 'Edit Expense',
          buttonText: 'Update Expense',
          categories,
          expense: {
            id,
            amount: amountRaw,
            category_id: categoryIdRaw,
            expense_date: expenseDateRaw,
            note: noteRaw,
          },
          isEdit: true,
        }),
      }),
    );
  }
});

app.post('/expenses/:id/delete', async (c) => {
  const user = c.get('user')!;
  const id = Number.parseInt(c.req.param('id'), 10);
  const deleted = Number.isFinite(id) ? await deleteExpense(c.env, id, user.id) : false;
  pushFlash(
    c,
    deleted
      ? 'Expense deleted successfully.'
      : 'Expense could not be found or you do not have permission to delete it.',
    deleted ? 'success' : 'error',
  );
  return c.redirect('/expenses/');
});

app.get('/expenses/export', async (c) => {
  const user = c.get('user')!;
  const expenses = await getExpenses(c.env, user.id, {
    categoryId: c.req.query('category') || '',
    startDate: c.req.query('start_date') || '',
    endDate: c.req.query('end_date') || '',
    sortBy: c.req.query('sort') || 'date',
    sortOrder: c.req.query('order') || 'desc',
  });

  const rows = [
    ['Expense ID', 'Date', 'Category', 'Amount (INR)', 'Note', 'Logged At'].map(csvCell).join(','),
    ...expenses.map((exp) =>
      [
        exp.id,
        exp.expense_date,
        exp.category_name || 'Other',
        Number(exp.amount).toFixed(2),
        exp.note || '',
        exp.created_at,
      ]
        .map(csvCell)
        .join(','),
    ),
  ];

  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15);
  return c.body(rows.join('\r\n'), 200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="expenses_${stamp}.csv"`,
    'Cache-Control': 'no-cache',
  });
});

app.post('/expenses/ai-parse', async (c) => {
  let sentence = '';
  let preferGemini = true;
  const contentType = c.req.header('content-type') || '';
  if (contentType.includes('application/json')) {
    const body = (await c.req.json().catch(() => ({}))) as {
      sentence?: string;
      prefer_gemini?: boolean;
    };
    sentence = String(body.sentence ?? '').trim();
    if (typeof body.prefer_gemini === 'boolean') preferGemini = body.prefer_gemini;
  } else {
    const form = await c.req.parseBody();
    sentence = String(form.sentence ?? '').trim();
  }

  if (!sentence) {
    return c.json({ success: false, error: 'Please provide an expense description.' }, 400);
  }

  const cats = await getCategories(c.env);
  const catMap = new Map(cats.map((cat) => [cat.name.toLowerCase(), cat.id]));
  const parsed = await parseExpenseSentence(sentence, c.env.GEMINI_API_KEY, preferGemini, catMap);

  return c.json({ success: true, parsed });
});

app.post('/expenses/ai-quick-add', async (c) => {
  const user = c.get('user')!;
  const form = await c.req.parseBody();
  const sentence = String(form.sentence ?? '').trim();
  const overrideCatId = String(form.category_id ?? '').trim();
  const formAmount = String(form.amount ?? '').trim();
  const formNote = String(form.note ?? '').trim();
  const formDate = String(form.expense_date ?? '').trim();

  if (!sentence) {
    pushFlash(c, 'Please enter a sentence to record an expense.', 'error');
    return c.redirect('/expenses/');
  }

  const cats = await getCategories(c.env);
  const catMap = new Map(cats.map((cat) => [cat.name.toLowerCase(), cat.id]));
  const validIds = new Set(cats.map((cat) => cat.id));
  const parsed = await parseExpenseSentence(sentence, c.env.GEMINI_API_KEY, true, catMap);

  let amount = parsed.amount;
  if (formAmount) {
    const num = Number(formAmount);
    if (Number.isFinite(num)) amount = num;
  }

  const categoryId = /^\d+$/.test(overrideCatId)
    ? Number.parseInt(overrideCatId, 10)
    : parsed.category_id;
  const matchedCat = await getCategoryById(c.env, categoryId);
  const categoryName = matchedCat?.name || parsed.category_name;
  const note = formNote || parsed.description;
  const expenseDate = formDate || parsed.expense_date;

  if (amount === null || amount <= 0) {
    pushFlash(
      c,
      `Could not automatically detect an amount in '${sentence}'. Please fill in the amount.`,
      'warning',
    );
    return c.redirect(
      `/expenses/add?note=${encodeURIComponent(note)}&category_id=${encodeURIComponent(String(categoryId))}`,
    );
  }

  try {
    const clean = validateExpenseInputs(amount, categoryId, expenseDate, note, validIds);
    await createExpense(c.env, {
      user_id: user.id,
      category_id: clean.categoryId,
      amount: clean.amount,
      expense_date: clean.expenseDate,
      note: clean.note,
    });
    const confPct = Math.round(parsed.confidence * 100);
    const sourceLabel = parsed.model_source === 'gemini_ai' ? 'Gemini AI' : 'Offline NLP';
    pushFlash(
      c,
      `✨ AI Quick-Add: Recorded ₹${clean.amount.toFixed(2)} for ${categoryName} (${confPct}% confidence via ${sourceLabel})!`,
      'success',
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to save expense.';
    pushFlash(c, msg, 'error');
  }

  return c.redirect('/expenses/');
});

// ── Budgets Routes ───────────────────────────────────────────

app.use('/budgets/*', async (c, next) => {
  const user = c.get('user');
  if (!user) {
    if (c.req.path === '/budgets/api/alerts') {
      return c.json({ success: false, error: 'Authentication required' }, 401);
    }
    pushFlash(c, 'Please log in to manage your budgets.', 'error');
    return c.redirect(`/auth/login?next=${encodeURIComponent(c.req.path)}`);
  }
  await next();
});

app.get('/budgets', (c) => c.redirect('/budgets/'));

app.get('/budgets/', async (c) => {
  const user = c.get('user')!;
  const month = c.req.query('month') || '';
  const [budgetData, categories] = await Promise.all([
    getBudgetsForMonth(c.env, user.id, month),
    getCategories(c.env),
  ]);
  const alerts = budgetData.items.filter((i) => i.status === 'warning' || i.status === 'exceeded');

  return c.html(
    renderLayout({
      title: 'Budget Management & Alerts',
      activeEndpoint: 'budgets.index',
      currentUser: user,
      activeAlertCount: c.get('activeAlertCount'),
      flashes: c.get('flashesToRead'),
      content: renderBudgetsPage({
        month: budgetData.month,
        items: budgetData.items,
        summary: budgetData.summary,
        categories,
        alerts,
      }),
    }),
  );
});

app.post('/budgets/set', async (c) => {
  const user = c.get('user')!;
  const form = await c.req.parseBody();
  const categoryId = Number.parseInt(String(form.category_id ?? ''), 10);
  const targetMonth = normalizeMonth(String(form.month ?? ''));
  const limitAmount = Number(form.limit_amount ?? '');

  try {
    await setOrUpdateBudget(c.env, user.id, categoryId, targetMonth, limitAmount);
    pushFlash(c, `Budget limit of ₹${limitAmount.toFixed(2)} updated successfully!`, 'success');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to update budget limit.';
    pushFlash(c, msg, 'error');
  }

  return c.redirect(`/budgets/?month=${encodeURIComponent(targetMonth)}`);
});

app.post('/budgets/:id/delete', async (c) => {
  const user = c.get('user')!;
  const id = Number.parseInt(c.req.param('id'), 10);
  const form = await c.req.parseBody();
  const targetMonth = normalizeMonth(String(form.month ?? c.req.query('month') ?? ''));

  const deleted = Number.isFinite(id) ? await deleteBudget(c.env, id, user.id) : false;
  pushFlash(
    c,
    deleted ? 'Budget limit removed successfully.' : 'Budget not found or unauthorized access.',
    deleted ? 'success' : 'error',
  );

  return c.redirect(`/budgets/?month=${encodeURIComponent(targetMonth)}`);
});

app.get('/budgets/api/alerts', async (c) => {
  const user = c.get('user')!;
  const alerts = await getActiveAlerts(c.env, user.id, c.req.query('month'));
  return c.json({ success: true, count: alerts.length, alerts });
});

// ── Static Assets Fallback ───────────────────────────────────

app.all('*', async (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.notFound();
});

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<WorkerEnv>;
