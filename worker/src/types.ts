export interface SecretVars {
  SUPABASE_KEY?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SECRET_KEY?: string;
  GEMINI_API_KEY?: string;
  RESEND_API_KEY?: string;
  BREVO_API_KEY?: string;
  MAIL_USERNAME?: string;
  MAIL_PASSWORD?: string;
  MAIL_DEFAULT_SENDER?: string;
  DEMO_LOGIN_PASSWORD?: string;
  EMAIL?: SendEmail;
}

export type WorkerEnv = Cloudflare.Env & SecretVars;

export interface UserRecord {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  is_verified: number;
  verified_at: string | null;
  last_login_at: string | null;
  failed_login_attempts: number;
  locked_until: string | null;
  created_at: string;
}

export interface OtpTokenRecord {
  id: number;
  user_id: number;
  email: string;
  purpose: 'signup_verify' | 'password_reset';
  otp_hash: string;
  attempts: number;
  max_attempts: number;
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
}

export interface CategoryRecord {
  id: number;
  name: string;
}

export interface ExpenseRecord {
  id: number;
  user_id: number;
  category_id: number;
  amount: number;
  expense_date: string;
  note: string | null;
  created_at: string;
  category_name?: string;
}

export interface BudgetRecord {
  id: number;
  user_id: number;
  category_id: number;
  month: string;
  limit_amount: number;
}

export interface BudgetItem {
  category_id: number;
  category_name: string;
  budget_id: number | null;
  limit_amount: number | null;
  spent_amount: number;
  remaining_amount: number | null;
  overage_amount: number;
  percentage: number;
  status: 'unset' | 'normal' | 'warning' | 'exceeded';
}

export interface BudgetSummary {
  total_budget: number;
  total_spent: number;
  total_remaining: number;
  overall_percentage: number;
  configured_count: number;
  warning_count: number;
  exceeded_count: number;
}

export interface SupabaseStorageStats {
  success: boolean;
  configured: boolean;
  source: string;
  status: 'live' | 'unconfigured' | 'error';
  project_ref: string | null;
  db_used_bytes: number;
  db_quota_bytes: number;
  db_available_bytes: number;
  db_used_mb: number;
  db_quota_mb: number;
  db_available_mb: number;
  db_used_pct: number;
  file_used_bytes: number;
  file_quota_bytes: number;
  file_available_bytes: number;
  file_used_mb: number;
  file_quota_mb: number;
  file_available_mb: number;
  total_used_bytes: number;
  total_quota_bytes: number;
  total_available_bytes: number;
  total_used_mb: number;
  total_quota_mb: number;
  total_available_mb: number;
  tables: Record<string, number>;
  total_rows: number;
  fetched_at: string;
  error: string | null;
}

export interface FlashMessage {
  category: 'success' | 'error' | 'warning' | 'info';
  message: string;
}

export interface SessionData {
  user_id?: number;
  user_name?: string;
  pending_verify_email?: string;
  reset_email?: string;
  reset_verified_email?: string;
  reset_verified_at?: string;
  remember?: boolean;
  exp?: number;
}

export interface AppVariables {
  user: UserRecord | null;
  session: SessionData;
  sessionDirty: boolean;
  flashesToRead: FlashMessage[];
  flashesToWrite: FlashMessage[];
  activeAlertCount: number;
}
