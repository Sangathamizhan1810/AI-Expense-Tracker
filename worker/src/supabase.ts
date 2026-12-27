import type {
  BudgetItem,
  BudgetRecord,
  BudgetSummary,
  CategoryRecord,
  ExpenseRecord,
  OtpTokenRecord,
  SupabaseStorageStats,
  UserRecord,
  WorkerEnv,
} from './types';

const DB_QUOTA_BYTES = 524_288_000; // 500 MB
const FILE_QUOTA_BYTES = 1_073_741_824; // 1 GB

function getSupabaseCreds(env: WorkerEnv): { url: string; key: string; projectRef: string | null } {
  const url = (env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (env.SUPABASE_KEY || env.SUPABASE_PUBLISHABLE_KEY || '').trim();
  let projectRef: string | null = null;
  if (url) {
    try {
      const host = new URL(url).hostname;
      if (host.endsWith('.supabase.co')) {
        projectRef = host.split('.')[0] || null;
      }
    } catch {
      projectRef = null;
    }
  }
  return { url, key, projectRef };
}

export function isSupabaseConfigured(env: WorkerEnv): boolean {
  const { url, key } = getSupabaseCreds(env);
  return Boolean(url && key);
}

async function sbFetch<T>(
  env: WorkerEnv,
  path: string,
  init: RequestInit & { prefer?: string } = {},
): Promise<T> {
  const { url, key } = getSupabaseCreds(env);
  if (!url || !key) {
    throw new Error('Supabase URL or API key is not configured.');
  }

  const headers = new Headers(init.headers);
  headers.set('apikey', key);
  headers.set('Authorization', `Bearer ${key}`);
  headers.set('Content-Type', 'application/json');
  if (init.prefer) {
    headers.set('Prefer', init.prefer);
  }

  const resp = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers,
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Supabase REST error ${resp.status} on ${path}: ${errText.slice(0, 300)}`);
  }

  const text = await resp.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export function defaultStorageStats(
  status: 'unconfigured' | 'error',
  configured: boolean,
  projectRef: string | null,
  error: string | null,
): SupabaseStorageStats {
  const dbQuotaMb = Math.round((DB_QUOTA_BYTES / (1024 * 1024)) * 100) / 100;
  const fileQuotaMb = Math.round((FILE_QUOTA_BYTES / (1024 * 1024)) * 100) / 100;
  const totalQuotaBytes = DB_QUOTA_BYTES + FILE_QUOTA_BYTES;
  const totalQuotaMb = Math.round((totalQuotaBytes / (1024 * 1024)) * 100) / 100;

  return {
    success: false,
    configured,
    source: 'supabase',
    status,
    project_ref: projectRef,
    db_used_bytes: 0,
    db_quota_bytes: DB_QUOTA_BYTES,
    db_available_bytes: DB_QUOTA_BYTES,
    db_used_mb: 0,
    db_quota_mb: dbQuotaMb,
    db_available_mb: dbQuotaMb,
    db_used_pct: 0,
    file_used_bytes: 0,
    file_quota_bytes: FILE_QUOTA_BYTES,
    file_available_bytes: FILE_QUOTA_BYTES,
    file_used_mb: 0,
    file_quota_mb: fileQuotaMb,
    file_available_mb: fileQuotaMb,
    total_used_bytes: 0,
    total_quota_bytes: totalQuotaBytes,
    total_available_bytes: totalQuotaBytes,
    total_used_mb: 0,
    total_quota_mb: totalQuotaMb,
    total_available_mb: totalQuotaMb,
    tables: { users: 0, categories: 0, expenses: 0, budgets: 0, otp_tokens: 0 },
    total_rows: 0,
    fetched_at: new Date().toISOString(),
    error,
  };
}

export async function getSupabaseStorageStats(env: WorkerEnv): Promise<SupabaseStorageStats> {
  const { url, key, projectRef } = getSupabaseCreds(env);
  if (!url || !key) {
    return defaultStorageStats(
      'unconfigured',
      false,
      projectRef,
      'Supabase credentials are not configured.',
    );
  }

  try {
    const raw = await sbFetch<Record<string, unknown>>(env, 'rpc/get_supabase_storage_stats', {
      method: 'POST',
      body: '{}',
    });

    const dbUsed = Number(raw.db_used_bytes ?? 0);
    const dbQuota = Number(raw.db_quota_bytes ?? DB_QUOTA_BYTES);
    const dbAvail = Number(raw.db_available_bytes ?? Math.max(0, dbQuota - dbUsed));
    const fileUsed = Number(raw.file_used_bytes ?? 0);
    const fileQuota = Number(raw.file_quota_bytes ?? FILE_QUOTA_BYTES);
    const fileAvail = Number(raw.file_available_bytes ?? Math.max(0, fileQuota - fileUsed));
    const totalUsed = Number(raw.total_used_bytes ?? dbUsed + fileUsed);
    const totalQuota = Number(raw.total_quota_bytes ?? dbQuota + fileQuota);
    const totalAvail = Number(raw.total_available_bytes ?? Math.max(0, totalQuota - totalUsed));
    const tables = (raw.tables as Record<string, number> | undefined) ?? {
      users: 0,
      categories: 0,
      expenses: 0,
      budgets: 0,
      otp_tokens: 0,
    };
    const totalRows = Number(
      raw.total_rows ?? Object.values(tables).reduce((sum, n) => sum + Number(n || 0), 0),
    );

    const toMb = (b: number) => Math.round((b / (1024 * 1024)) * 100) / 100;

    return {
      success: true,
      configured: true,
      source: 'supabase',
      status: 'live',
      project_ref: projectRef,
      db_used_bytes: dbUsed,
      db_quota_bytes: dbQuota,
      db_available_bytes: dbAvail,
      db_used_mb: Number(raw.db_used_mb ?? toMb(dbUsed)),
      db_quota_mb: Number(raw.db_quota_mb ?? toMb(dbQuota)),
      db_available_mb: Number(raw.db_available_mb ?? toMb(dbAvail)),
      db_used_pct: Number(
        raw.db_used_pct ?? (dbQuota > 0 ? Math.round((dbUsed / dbQuota) * 10000) / 100 : 0),
      ),
      file_used_bytes: fileUsed,
      file_quota_bytes: fileQuota,
      file_available_bytes: fileAvail,
      file_used_mb: Number(raw.file_used_mb ?? toMb(fileUsed)),
      file_quota_mb: Number(raw.file_quota_mb ?? toMb(fileQuota)),
      file_available_mb: Number(raw.file_available_mb ?? toMb(fileAvail)),
      total_used_bytes: totalUsed,
      total_quota_bytes: totalQuota,
      total_available_bytes: totalAvail,
      total_used_mb: Number(raw.total_used_mb ?? toMb(totalUsed)),
      total_quota_mb: Number(raw.total_quota_mb ?? toMb(totalQuota)),
      total_available_mb: Number(raw.total_available_mb ?? toMb(totalAvail)),
      tables,
      total_rows: totalRows,
      fetched_at: String(raw.fetched_at ?? new Date().toISOString()),
      error: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return defaultStorageStats('error', true, projectRef, message);
  }
}

// ── Users ───────────────────────────────────────────────────

export async function getUserById(env: WorkerEnv, userId: number): Promise<UserRecord | null> {
  const rows = await sbFetch<UserRecord[]>(
    env,
    `users?id=eq.${encodeURIComponent(String(userId))}&limit=1`,
  );
  return rows[0] ?? null;
}

export async function getUserByEmail(env: WorkerEnv, email: string): Promise<UserRecord | null> {
  const normalized = (email || '').trim().toLowerCase();
  if (!normalized) return null;
  const rows = await sbFetch<UserRecord[]>(
    env,
    `users?email=eq.${encodeURIComponent(normalized)}&limit=1`,
  );
  return rows[0] ?? null;
}

export async function insertUser(
  env: WorkerEnv,
  data: {
    name: string;
    email: string;
    password_hash: string;
    is_verified: number;
    verified_at: string | null;
  },
): Promise<UserRecord> {
  const rows = await sbFetch<UserRecord[]>(env, 'users', {
    method: 'POST',
    prefer: 'return=representation',
    body: JSON.stringify(data),
  });
  return rows[0];
}

export async function updateUserFields(
  env: WorkerEnv,
  userId: number,
  fields: Partial<UserRecord>,
): Promise<UserRecord | null> {
  const rows = await sbFetch<UserRecord[]>(
    env,
    `users?id=eq.${encodeURIComponent(String(userId))}`,
    {
      method: 'PATCH',
      prefer: 'return=representation',
      body: JSON.stringify(fields),
    },
  );
  return rows[0] ?? null;
}

export async function deleteUnverifiedUser(env: WorkerEnv, userId: number): Promise<void> {
  await sbFetch<unknown>(
    env,
    `users?id=eq.${encodeURIComponent(String(userId))}&is_verified=eq.0`,
    { method: 'DELETE' },
  );
}

// ── OTP Tokens ──────────────────────────────────────────────

export async function getLatestUnconsumedOtp(
  env: WorkerEnv,
  email: string,
  purpose: 'signup_verify' | 'password_reset',
): Promise<OtpTokenRecord | null> {
  const normalized = email.trim().toLowerCase();
  const rows = await sbFetch<OtpTokenRecord[]>(
    env,
    `otp_tokens?email=eq.${encodeURIComponent(normalized)}&purpose=eq.${encodeURIComponent(purpose)}&consumed_at=is.null&order=id.desc&limit=1`,
  );
  return rows[0] ?? null;
}

export async function invalidateActiveOtps(
  env: WorkerEnv,
  email: string,
  purpose: 'signup_verify' | 'password_reset',
  consumedAt: string,
): Promise<void> {
  const normalized = email.trim().toLowerCase();
  await sbFetch<unknown>(
    env,
    `otp_tokens?email=eq.${encodeURIComponent(normalized)}&purpose=eq.${encodeURIComponent(purpose)}&consumed_at=is.null`,
    {
      method: 'PATCH',
      body: JSON.stringify({ consumed_at: consumedAt }),
    },
  );
}

export async function insertOtpToken(
  env: WorkerEnv,
  data: {
    user_id: number;
    email: string;
    purpose: 'signup_verify' | 'password_reset';
    otp_hash: string;
    attempts: number;
    max_attempts: number;
    expires_at: string;
    created_at: string;
  },
): Promise<OtpTokenRecord> {
  const rows = await sbFetch<OtpTokenRecord[]>(env, 'otp_tokens', {
    method: 'POST',
    prefer: 'return=representation',
    body: JSON.stringify(data),
  });
  return rows[0];
}

export async function updateOtpToken(
  env: WorkerEnv,
  tokenId: number,
  fields: Partial<OtpTokenRecord>,
): Promise<void> {
  await sbFetch<unknown>(env, `otp_tokens?id=eq.${encodeURIComponent(String(tokenId))}`, {
    method: 'PATCH',
    body: JSON.stringify(fields),
  });
}

export async function deleteOtpToken(env: WorkerEnv, tokenId: number): Promise<void> {
  await sbFetch<unknown>(env, `otp_tokens?id=eq.${encodeURIComponent(String(tokenId))}`, {
    method: 'DELETE',
  });
}

// ── Categories ──────────────────────────────────────────────

export async function getCategories(env: WorkerEnv): Promise<CategoryRecord[]> {
  return sbFetch<CategoryRecord[]>(env, 'categories?select=id,name&order=name.asc');
}

export async function getCategoryById(
  env: WorkerEnv,
  categoryId: number,
): Promise<CategoryRecord | null> {
  const rows = await sbFetch<CategoryRecord[]>(
    env,
    `categories?id=eq.${encodeURIComponent(String(categoryId))}&limit=1`,
  );
  return rows[0] ?? null;
}

// ── Expenses ────────────────────────────────────────────────

export function monthDateBounds(month: string): { startDate: string; endDate: string } {
  const [yStr, mStr] = month.split('-');
  const year = Number.parseInt(yStr, 10);
  const mon = Number.parseInt(mStr, 10);
  const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  return {
    startDate: `${yStr}-${mStr}-01`,
    endDate: `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`,
  };
}

interface RawExpenseWithCategory extends ExpenseRecord {
  categories?: { name?: string } | null;
}

function normalizeExpense(row: RawExpenseWithCategory): ExpenseRecord {
  const categoryName = row.categories?.name || row.category_name || 'Other';
  return {
    id: Number(row.id),
    user_id: Number(row.user_id),
    category_id: Number(row.category_id),
    amount: Number(row.amount),
    expense_date: String(row.expense_date).slice(0, 10),
    note: row.note ?? null,
    created_at: String(row.created_at ?? ''),
    category_name: categoryName,
  };
}

export async function getExpenses(
  env: WorkerEnv,
  userId: number,
  opts: {
    categoryId?: string | number | null;
    startDate?: string | null;
    endDate?: string | null;
    sortBy?: string;
    sortOrder?: string;
    limit?: number;
    offset?: number;
  } = {},
): Promise<ExpenseRecord[]> {
  const params = new URLSearchParams();
  params.set('select', 'id,user_id,category_id,amount,expense_date,note,created_at,categories(name)');
  params.set('user_id', `eq.${userId}`);

  if (opts.categoryId !== undefined && opts.categoryId !== null && String(opts.categoryId).trim() !== '') {
    const cid = Number.parseInt(String(opts.categoryId), 10);
    if (Number.isFinite(cid)) {
      params.append('category_id', `eq.${cid}`);
    }
  }
  if (opts.startDate?.trim()) {
    params.append('expense_date', `gte.${opts.startDate.trim()}`);
  }
  if (opts.endDate?.trim()) {
    params.append('expense_date', `lte.${opts.endDate.trim()}`);
  }

  const sortColMap: Record<string, string> = {
    date: 'expense_date',
    amount: 'amount',
    created_at: 'created_at',
  };
  const col = sortColMap[opts.sortBy || 'date'] || 'expense_date';
  const dir = (opts.sortOrder || 'desc').toLowerCase() === 'asc' ? 'asc' : 'desc';
  params.set('order', `${col}.${dir},id.desc`);

  if (opts.limit !== undefined) {
    params.set('limit', String(opts.limit));
    if (opts.offset !== undefined) {
      params.set('offset', String(opts.offset));
    }
  }

  const rows = await sbFetch<RawExpenseWithCategory[]>(env, `expenses?${params.toString()}`);
  return rows.map(normalizeExpense);
}

export async function getExpenseById(
  env: WorkerEnv,
  expenseId: number,
  userId: number,
): Promise<ExpenseRecord | null> {
  const rows = await sbFetch<RawExpenseWithCategory[]>(
    env,
    `expenses?select=id,user_id,category_id,amount,expense_date,note,created_at,categories(name)&id=eq.${expenseId}&user_id=eq.${userId}&limit=1`,
  );
  return rows[0] ? normalizeExpense(rows[0]) : null;
}

export async function createExpense(
  env: WorkerEnv,
  data: {
    user_id: number;
    category_id: number;
    amount: number;
    expense_date: string;
    note: string;
  },
): Promise<ExpenseRecord> {
  const rows = await sbFetch<ExpenseRecord[]>(env, 'expenses', {
    method: 'POST',
    prefer: 'return=representation',
    body: JSON.stringify(data),
  });
  return rows[0];
}

export async function updateExpense(
  env: WorkerEnv,
  expenseId: number,
  userId: number,
  data: {
    category_id: number;
    amount: number;
    expense_date: string;
    note: string;
  },
): Promise<boolean> {
  const rows = await sbFetch<ExpenseRecord[]>(
    env,
    `expenses?id=eq.${expenseId}&user_id=eq.${userId}`,
    {
      method: 'PATCH',
      prefer: 'return=representation',
      body: JSON.stringify(data),
    },
  );
  return rows.length > 0;
}

export async function deleteExpense(
  env: WorkerEnv,
  expenseId: number,
  userId: number,
): Promise<boolean> {
  const rows = await sbFetch<ExpenseRecord[]>(
    env,
    `expenses?id=eq.${expenseId}&user_id=eq.${userId}`,
    {
      method: 'DELETE',
      prefer: 'return=representation',
    },
  );
  return rows.length > 0;
}

// ── Budgets ─────────────────────────────────────────────────

export function normalizeMonth(monthStr?: string | null): string {
  const now = new Date();
  const fallback = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  if (!monthStr) return fallback;
  const trimmed = monthStr.trim();
  if (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

export async function getBudgetsInMonths(
  env: WorkerEnv,
  userId: number,
  months: string[],
): Promise<BudgetRecord[]> {
  if (months.length === 0) return [];
  const inList = months.map((m) => encodeURIComponent(m)).join(',');
  return sbFetch<BudgetRecord[]>(
    env,
    `budgets?select=id,user_id,category_id,month,limit_amount&user_id=eq.${userId}&month=in.(${inList})`,
  );
}

export async function getBudgetsForMonth(
  env: WorkerEnv,
  userId: number,
  month?: string | null,
): Promise<{ month: string; items: BudgetItem[]; summary: BudgetSummary }> {
  const targetMonth = normalizeMonth(month);
  const { startDate, endDate } = monthDateBounds(targetMonth);

  const [cats, budgetRows, expenseRows] = await Promise.all([
    getCategories(env),
    getBudgetsInMonths(env, userId, [targetMonth]),
    getExpenses(env, userId, { startDate, endDate }),
  ]);

  const budgetsByCat = new Map<number, BudgetRecord>();
  for (const b of budgetRows) {
    budgetsByCat.set(Number(b.category_id), b);
  }

  const spentByCat = new Map<number, number>();
  for (const e of expenseRows) {
    spentByCat.set(e.category_id, (spentByCat.get(e.category_id) ?? 0) + Number(e.amount));
  }

  const items: BudgetItem[] = [];
  let totalBudget = 0;
  let totalSpent = 0;
  let warningCount = 0;
  let exceededCount = 0;

  for (const cat of cats) {
    const bEntry = budgetsByCat.get(cat.id);
    const spent = Math.round((spentByCat.get(cat.id) ?? 0) * 100) / 100;
    totalSpent += spent;

    if (bEntry) {
      const limitAmount = Math.round(Number(bEntry.limit_amount) * 100) / 100;
      totalBudget += limitAmount;
      const remaining = Math.round((limitAmount - spent) * 100) / 100;
      const overage = Math.round(Math.max(0, spent - limitAmount) * 100) / 100;
      const pct = limitAmount > 0 ? Math.round((spent / limitAmount) * 1000) / 10 : 0;

      let status: BudgetItem['status'] = 'normal';
      if (pct >= 100) {
        status = 'exceeded';
        exceededCount += 1;
      } else if (pct >= 80) {
        status = 'warning';
        warningCount += 1;
      }

      items.push({
        category_id: cat.id,
        category_name: cat.name,
        budget_id: bEntry.id,
        limit_amount: limitAmount,
        spent_amount: spent,
        remaining_amount: remaining,
        overage_amount: overage,
        percentage: pct,
        status,
      });
    } else {
      items.push({
        category_id: cat.id,
        category_name: cat.name,
        budget_id: null,
        limit_amount: null,
        spent_amount: spent,
        remaining_amount: null,
        overage_amount: 0,
        percentage: 0,
        status: 'unset',
      });
    }
  }

  const roundedBudget = Math.round(totalBudget * 100) / 100;
  const roundedSpent = Math.round(totalSpent * 100) / 100;
  const totalRemaining = roundedBudget > 0 ? Math.round((roundedBudget - roundedSpent) * 100) / 100 : 0;
  const overallPct = roundedBudget > 0 ? Math.round((roundedSpent / roundedBudget) * 1000) / 10 : 0;

  return {
    month: targetMonth,
    items,
    summary: {
      total_budget: roundedBudget,
      total_spent: roundedSpent,
      total_remaining: totalRemaining,
      overall_percentage: overallPct,
      configured_count: budgetRows.length,
      warning_count: warningCount,
      exceeded_count: exceededCount,
    },
  };
}

export async function setOrUpdateBudget(
  env: WorkerEnv,
  userId: number,
  categoryId: number,
  month: string,
  limitAmount: number,
): Promise<void> {
  const targetMonth = normalizeMonth(month);
  const floatLimit = Math.round(limitAmount * 100) / 100;
  if (!Number.isFinite(floatLimit) || floatLimit <= 0) {
    throw new Error('Budget limit must be greater than 0.');
  }

  const cat = await getCategoryById(env, categoryId);
  if (!cat) {
    throw new Error('Selected category does not exist.');
  }

  await sbFetch<unknown>(env, 'budgets?on_conflict=user_id,category_id,month', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=representation',
    body: JSON.stringify({
      user_id: userId,
      category_id: categoryId,
      month: targetMonth,
      limit_amount: floatLimit,
    }),
  });
}

export async function deleteBudget(
  env: WorkerEnv,
  budgetId: number,
  userId: number,
): Promise<boolean> {
  const rows = await sbFetch<BudgetRecord[]>(
    env,
    `budgets?id=eq.${budgetId}&user_id=eq.${userId}`,
    {
      method: 'DELETE',
      prefer: 'return=representation',
    },
  );
  return rows.length > 0;
}

export async function getActiveAlerts(
  env: WorkerEnv,
  userId: number,
  month?: string | null,
): Promise<BudgetItem[]> {
  const data = await getBudgetsForMonth(env, userId, month);
  return data.items.filter((i) => i.status === 'warning' || i.status === 'exceeded');
}
