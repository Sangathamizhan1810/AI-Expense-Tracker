import os

# Automatically load .env file if present
_env_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.env')
if os.path.exists(_env_path):
    with open(_env_path, 'r', encoding='utf-8') as _f:
        for _line in _f:
            _line = _line.strip()
            if _line and not _line.startswith('#') and '=' in _line:
                _k, _v = _line.split('=', 1)
                os.environ.setdefault(_k.strip(), _v.strip())

class Config:
    """Application configuration."""
    SECRET_KEY = os.environ.get('SECRET_KEY', 'dev-secret-key-change-in-production')
    GEMINI_API_KEY = os.environ.get('GEMINI_API_KEY', '')
    DATABASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'instance', 'expense_tracker.db')
    DEBUG = os.environ.get('FLASK_DEBUG', 'True').lower() in ('true', '1', 'yes')
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = 'Lax'
    PERMANENT_SESSION_LIFETIME = 60 * 60 * 24 * 7  # 7 days in seconds

    # SMTP Email Configuration (for Signup Verification & Forgot Password OTP)
    MAIL_SERVER = os.environ.get('MAIL_SERVER', 'smtp.gmail.com')
    MAIL_PORT = int(os.environ.get('MAIL_PORT', '587'))
    MAIL_USE_TLS = os.environ.get('MAIL_USE_TLS', 'True').lower() in ('true', '1', 'yes')
    MAIL_USE_SSL = os.environ.get('MAIL_USE_SSL', 'False').lower() in ('true', '1', 'yes')
    MAIL_USERNAME = os.environ.get('MAIL_USERNAME', '')
    MAIL_PASSWORD = os.environ.get('MAIL_PASSWORD', '')
    MAIL_SENDER_NAME = os.environ.get('MAIL_SENDER_NAME', 'ExpenseAI')
    MAIL_DEFAULT_SENDER = os.environ.get('MAIL_DEFAULT_SENDER', '') or MAIL_USERNAME
    MAIL_TIMEOUT_SECONDS = int(os.environ.get('MAIL_TIMEOUT_SECONDS', '15'))

    # Auth & OTP Policy
    OTP_EXPIRY_MINUTES = int(os.environ.get('OTP_EXPIRY_MINUTES', '10'))
    OTP_RESEND_COOLDOWN_SECONDS = int(os.environ.get('OTP_RESEND_COOLDOWN_SECONDS', '60'))
    OTP_MAX_ATTEMPTS = int(os.environ.get('OTP_MAX_ATTEMPTS', '5'))
    LOGIN_MAX_ATTEMPTS = int(os.environ.get('LOGIN_MAX_ATTEMPTS', '5'))
    LOGIN_LOCKOUT_MINUTES = int(os.environ.get('LOGIN_LOCKOUT_MINUTES', '15'))

    # Pre-launch inspection login (set DEMO_LOGIN_ENABLED=False before live launch)
    DEMO_LOGIN_ENABLED = os.environ.get('DEMO_LOGIN_ENABLED', 'True').lower() in ('true', '1', 'yes')
    DEMO_LOGIN_USERNAME = os.environ.get('DEMO_LOGIN_USERNAME', 'admin')
    DEMO_LOGIN_PASSWORD = os.environ.get('DEMO_LOGIN_PASSWORD', 'admin123')
    DEMO_LOGIN_EMAIL = os.environ.get('DEMO_LOGIN_EMAIL', 'admin@expenseai.local')

    # Supabase Postgres Configuration (falls back to SQLite when unset or TESTING=True)
    SUPABASE_URL = os.environ.get('SUPABASE_URL', '').strip().rstrip('/')
    SUPABASE_KEY = (
        os.environ.get('SUPABASE_KEY', '').strip()
        or os.environ.get('SUPABASE_PUBLISHABLE_KEY', '').strip()
        or os.environ.get('SUPABASE_ANON_KEY', '').strip()
    )
    SUPABASE_PROJECT_REF = os.environ.get('SUPABASE_PROJECT_REF', '').strip()
    SUPABASE_DB_QUOTA_BYTES = int(os.environ.get('SUPABASE_DB_QUOTA_BYTES', str(500 * 1024 * 1024)))
    SUPABASE_FILE_QUOTA_BYTES = int(os.environ.get('SUPABASE_FILE_QUOTA_BYTES', str(1024 * 1024 * 1024)))
