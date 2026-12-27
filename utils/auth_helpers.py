"""
Auth helpers: user queries, creation, OTP verification, lockout protection,
and session/login_required helpers (supporting both Supabase and SQLite fallback).
"""

from datetime import datetime, timedelta, timezone
import functools
import re
import secrets

from flask import current_app, flash, g, redirect, request, session, url_for
from werkzeug.security import check_password_hash, generate_password_hash

from utils import supabase_client as sb
from utils.db import get_db, invalidate_db_cache
from utils.mail_helpers import send_otp_email

EMAIL_REGEX = re.compile(r'^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$')
OTP_REGEX = re.compile(r'^\d{6}$')


class OtpCooldownError(ValueError):
    """Raised when an OTP resend is requested before cooldown expires."""

    def __init__(self, remaining_seconds):
        self.remaining_seconds = int(remaining_seconds)
        super().__init__(
            f"Please wait {self.remaining_seconds} seconds before requesting another code."
        )


def _utc_now():
    return datetime.now(timezone.utc)


def _parse_utc(ts_value):
    if not ts_value:
        return None
    if isinstance(ts_value, datetime):
        return ts_value if ts_value.tzinfo else ts_value.replace(tzinfo=timezone.utc)
    normalized = str(ts_value).strip().replace('Z', '+00:00')
    dt = datetime.fromisoformat(normalized)
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def get_user_by_id(user_id):
    """Fetch a user row by ID."""
    if sb.is_supabase_enabled():
        try:
            uid = int(user_id)
        except (TypeError, ValueError):
            return None
        return sb.select('users', filters=[('id', f'eq.{uid}')], single=True)

    db = get_db()
    return db.execute('SELECT * FROM users WHERE id = ?', (user_id,)).fetchone()


def get_user_by_email(email):
    """Fetch a user row by email address."""
    normalized = (email or '').strip().lower()
    if not normalized:
        return None
    if sb.is_supabase_enabled():
        return sb.select('users', filters=[('email', f'eq.{normalized}')], single=True)

    db = get_db()
    return db.execute('SELECT * FROM users WHERE email = ?', (normalized,)).fetchone()


def _derive_name_from_email(email):
    """Derive a clean display name from an email address when no name is supplied."""
    local_part = (email or '').split('@', 1)[0]
    cleaned = re.sub(r'[._+-]+', ' ', local_part).strip()
    derived = cleaned.title() if cleaned else 'ExpenseAI User'
    if len(derived) < 2:
        derived = f"{derived} User".strip()
    return derived[:50]


def validate_registration_inputs(name, email, password):
    """Validate email, optional name (derived from email if omitted), and password."""
    email = (email or '').strip().lower()
    if not email or not EMAIL_REGEX.match(email):
        raise ValueError("Please provide a valid email address.")

    raw_name = (name or '').strip()
    if not raw_name:
        name = _derive_name_from_email(email)
    else:
        if len(raw_name) < 2 or len(raw_name) > 50:
            raise ValueError("Name must be between 2 and 50 characters.")
        name = raw_name

    validate_password_strength(password)
    return name, email


def validate_password_strength(password):
    """Validate password length constraints."""
    if not password or len(password) < 6:
        raise ValueError("Password must be at least 6 characters long.")
    if len(password) > 128:
        raise ValueError("Password must be 128 characters or fewer.")


def create_user(name, email, password, is_verified=True):
    """
    Validate inputs and create a new user in the database.

    If `is_verified=False` and an unverified account already exists for the same
    email, updates its name/password so the user can complete email verification.
    """
    name, email = validate_registration_inputs(name, email, password)
    password_hash = generate_password_hash(password, method='pbkdf2:sha256:100000')
    verified_int = 1 if is_verified else 0
    verified_at = _utc_now().isoformat() if is_verified else None

    if sb.is_supabase_enabled():
        existing_user = get_user_by_email(email)
        if existing_user is not None:
            if existing_user['is_verified'] or is_verified:
                raise ValueError(f"An account with email {email} already exists.")
            sb.update(
                'users',
                {
                    'name': name,
                    'password_hash': password_hash,
                    'failed_login_attempts': 0,
                    'locked_until': None,
                },
                filters=[('id', f"eq.{existing_user['id']}")],
            )
            invalidate_db_cache()
            return get_user_by_id(existing_user['id'])

        created = sb.insert(
            'users',
            {
                'name': name,
                'email': email,
                'password_hash': password_hash,
                'is_verified': verified_int,
                'verified_at': verified_at,
            },
        )
        invalidate_db_cache()
        return created

    db = get_db()
    existing_user = db.execute('SELECT * FROM users WHERE email = ?', (email,)).fetchone()

    if existing_user is not None:
        if existing_user['is_verified'] or is_verified:
            raise ValueError(f"An account with email {email} already exists.")
        db.execute(
            '''
            UPDATE users
            SET name = ?, password_hash = ?, failed_login_attempts = 0, locked_until = NULL
            WHERE id = ?
            ''',
            (name, password_hash, existing_user['id'])
        )
        db.commit()
        return get_user_by_id(existing_user['id'])

    cursor = db.execute(
        '''
        INSERT INTO users (name, email, password_hash, is_verified, verified_at)
        VALUES (?, ?, ?, ?, ?)
        ''',
        (name, email, password_hash, verified_int, verified_at)
    )
    db.commit()
    return get_user_by_id(cursor.lastrowid)


def ensure_demo_user(name, email, password):
    """Fetch or create the pre-launch inspection demo user."""
    normalized = (email or '').strip().lower()
    demo_user = get_user_by_email(normalized)
    if demo_user is not None:
        return demo_user

    password_hash = generate_password_hash(password, method='pbkdf2:sha256:100000')
    now_iso = _utc_now().isoformat()

    if sb.is_supabase_enabled():
        created = sb.insert(
            'users',
            {
                'name': name,
                'email': normalized,
                'password_hash': password_hash,
                'is_verified': 1,
                'verified_at': now_iso,
            },
        )
        invalidate_db_cache()
        return created

    db = get_db()
    cursor = db.execute(
        '''
        INSERT INTO users (name, email, password_hash, is_verified, verified_at)
        VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP)
        ''',
        (name, normalized, password_hash),
    )
    db.commit()
    return get_user_by_id(cursor.lastrowid)


def delete_unverified_user(user_id):
    """Delete an unverified user (used for rollback if signup OTP mail fails)."""
    if sb.is_supabase_enabled():
        sb.delete(
            'users',
            filters=[('id', f'eq.{int(user_id)}'), ('is_verified', 'eq.0')],
            returning=False,
        )
        invalidate_db_cache()
        return

    db = get_db()
    db.execute('DELETE FROM users WHERE id = ? AND is_verified = 0', (user_id,))
    db.commit()


def mark_user_verified(user_id):
    """Mark a user's email address as verified."""
    if sb.is_supabase_enabled():
        existing = get_user_by_id(user_id)
        verified_at = (existing or {}).get('verified_at') or _utc_now().isoformat()
        sb.update(
            'users',
            {'is_verified': 1, 'verified_at': verified_at},
            filters=[('id', f'eq.{int(user_id)}')],
            returning=False,
        )
        invalidate_db_cache()
        return

    db = get_db()
    db.execute(
        '''
        UPDATE users
        SET is_verified = 1,
            verified_at = COALESCE(verified_at, ?)
        WHERE id = ?
        ''',
        (_utc_now().isoformat(), user_id)
    )
    db.commit()


def is_account_locked(user):
    """Return (is_locked: bool, remaining_minutes: int)."""
    locked_until = _parse_utc(user['locked_until']) if user else None
    if not locked_until:
        return False, 0
    now = _utc_now()
    if locked_until > now:
        remaining_secs = int((locked_until - now).total_seconds())
        remaining_mins = max(1, (remaining_secs + 59) // 60)
        return True, remaining_mins
    return False, 0


def record_failed_login(user_id):
    """Increment failed login attempts and apply temporary lockout after threshold."""
    max_attempts = int(current_app.config.get('LOGIN_MAX_ATTEMPTS', 5))
    lockout_minutes = int(current_app.config.get('LOGIN_LOCKOUT_MINUTES', 15))

    if sb.is_supabase_enabled():
        row = sb.select(
            'users',
            columns='failed_login_attempts',
            filters=[('id', f'eq.{int(user_id)}')],
            single=True,
        )
        if not row:
            return
        attempts = int(row.get('failed_login_attempts') or 0) + 1
        locked_until = None
        if attempts >= max_attempts:
            locked_until = (_utc_now() + timedelta(minutes=lockout_minutes)).isoformat()
        sb.update(
            'users',
            {'failed_login_attempts': attempts, 'locked_until': locked_until},
            filters=[('id', f'eq.{int(user_id)}')],
            returning=False,
        )
        invalidate_db_cache()
        return

    db = get_db()
    row = db.execute('SELECT failed_login_attempts FROM users WHERE id = ?', (user_id,)).fetchone()
    if not row:
        return
    attempts = int(row['failed_login_attempts'] or 0) + 1
    locked_until = None
    if attempts >= max_attempts:
        locked_until = (_utc_now() + timedelta(minutes=lockout_minutes)).isoformat()
    db.execute(
        'UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?',
        (attempts, locked_until, user_id)
    )
    db.commit()


def record_successful_login(user_id):
    """Reset failed login counter and update last_login_at timestamp."""
    now_iso = _utc_now().isoformat()
    if sb.is_supabase_enabled():
        sb.update(
            'users',
            {
                'failed_login_attempts': 0,
                'locked_until': None,
                'last_login_at': now_iso,
            },
            filters=[('id', f'eq.{int(user_id)}')],
            returning=False,
        )
        invalidate_db_cache()
        return

    db = get_db()
    db.execute(
        '''
        UPDATE users
        SET failed_login_attempts = 0,
            locked_until = NULL,
            last_login_at = ?
        WHERE id = ?
        ''',
        (now_iso, user_id)
    )
    db.commit()


def update_user_password(user_id, new_password):
    """Validate and update a user's password hash, clearing any active lockout."""
    validate_password_strength(new_password)
    password_hash = generate_password_hash(new_password, method='pbkdf2:sha256:100000')
    now_iso = _utc_now().isoformat()

    if sb.is_supabase_enabled():
        existing = get_user_by_id(user_id)
        verified_at = (existing or {}).get('verified_at') or now_iso
        sb.update(
            'users',
            {
                'password_hash': password_hash,
                'failed_login_attempts': 0,
                'locked_until': None,
                'is_verified': 1,
                'verified_at': verified_at,
            },
            filters=[('id', f'eq.{int(user_id)}')],
            returning=False,
        )
        invalidate_db_cache()
        return

    db = get_db()
    db.execute(
        '''
        UPDATE users
        SET password_hash = ?,
            failed_login_attempts = 0,
            locked_until = NULL,
            is_verified = 1,
            verified_at = COALESCE(verified_at, ?)
        WHERE id = ?
        ''',
        (password_hash, now_iso, user_id)
    )
    db.commit()


def _fetch_latest_unconsumed_otp(email, purpose, columns='*'):
    normalized = (email or '').strip().lower()
    if sb.is_supabase_enabled():
        return sb.select(
            'otp_tokens',
            columns=columns,
            filters=[
                ('email', f'eq.{normalized}'),
                ('purpose', f'eq.{purpose}'),
                ('consumed_at', 'is.null'),
            ],
            order='id.desc',
            limit=1,
            single=True,
        )

    db = get_db()
    return db.execute(
        f'''
        SELECT {columns} FROM otp_tokens
        WHERE email = ? AND purpose = ? AND consumed_at IS NULL
        ORDER BY id DESC LIMIT 1
        ''',
        (normalized, purpose)
    ).fetchone()


def has_active_otp(email, purpose):
    """Return True if an unexpired, unconsumed OTP currently exists for (email, purpose)."""
    row = _fetch_latest_unconsumed_otp(email, purpose, columns='expires_at,attempts,max_attempts')
    if not row:
        return False
    expires_at = _parse_utc(row['expires_at'])
    if expires_at and expires_at <= _utc_now():
        return False
    return int(row['attempts'] or 0) < int(row['max_attempts'] or 5)


def get_resend_cooldown_remaining(email, purpose):
    """Return remaining cooldown seconds before a new OTP may be sent for (email, purpose)."""
    cooldown = int(current_app.config.get('OTP_RESEND_COOLDOWN_SECONDS', 60))
    if cooldown <= 0:
        return 0
    row = _fetch_latest_unconsumed_otp(email, purpose, columns='created_at')
    if not row:
        return 0
    created_at = _parse_utc(row['created_at'])
    if not created_at:
        return 0
    elapsed = (_utc_now() - created_at).total_seconds()
    remaining = int(cooldown - elapsed)
    return max(0, remaining)


def issue_otp(user, purpose, respect_cooldown=True):
    """
    Generate a cryptographically secure 6-digit OTP, store its hash in otp_tokens,
    and deliver it via SMTP email.

    Rolls back the stored OTP row if mail delivery fails.
    """
    email = user['email'].strip().lower()
    if respect_cooldown:
        remaining = get_resend_cooldown_remaining(email, purpose)
        if remaining > 0:
            raise OtpCooldownError(remaining)

    expiry_minutes = int(current_app.config.get('OTP_EXPIRY_MINUTES', 10))
    max_attempts = int(current_app.config.get('OTP_MAX_ATTEMPTS', 5))
    otp_code = f"{secrets.randbelow(1000000):06d}"
    otp_hash = generate_password_hash(otp_code, method='pbkdf2:sha256:100000')
    now = _utc_now()
    expires_at = (now + timedelta(minutes=expiry_minutes)).isoformat()

    if sb.is_supabase_enabled():
        sb.update(
            'otp_tokens',
            {'consumed_at': now.isoformat()},
            filters=[
                ('email', f'eq.{email}'),
                ('purpose', f'eq.{purpose}'),
                ('consumed_at', 'is.null'),
            ],
            returning=False,
        )
        inserted = sb.insert(
            'otp_tokens',
            {
                'user_id': user['id'],
                'email': email,
                'purpose': purpose,
                'otp_hash': otp_hash,
                'attempts': 0,
                'max_attempts': max_attempts,
                'expires_at': expires_at,
                'created_at': now.isoformat(),
            },
        )
        token_id = inserted['id']
        try:
            send_otp_email(
                to_email=email,
                recipient_name=user['name'],
                otp_code=otp_code,
                purpose=purpose,
                expiry_minutes=expiry_minutes,
            )
        except Exception:
            sb.delete('otp_tokens', filters=[('id', f'eq.{token_id}')], returning=False)
            raise
        return token_id

    db = get_db()
    db.execute(
        '''
        UPDATE otp_tokens
        SET consumed_at = ?
        WHERE email = ? AND purpose = ? AND consumed_at IS NULL
        ''',
        (now.isoformat(), email, purpose)
    )
    cursor = db.execute(
        '''
        INSERT INTO otp_tokens (user_id, email, purpose, otp_hash, attempts, max_attempts, expires_at, created_at)
        VALUES (?, ?, ?, ?, 0, ?, ?, ?)
        ''',
        (user['id'], email, purpose, otp_hash, max_attempts, expires_at, now.isoformat())
    )
    token_id = cursor.lastrowid
    db.commit()

    try:
        send_otp_email(
            to_email=email,
            recipient_name=user['name'],
            otp_code=otp_code,
            purpose=purpose,
            expiry_minutes=expiry_minutes,
        )
    except Exception:
        db.execute('DELETE FROM otp_tokens WHERE id = ?', (token_id,))
        db.commit()
        raise

    return token_id


def _update_otp_token(token_id, fields):
    if sb.is_supabase_enabled():
        sb.update('otp_tokens', fields, filters=[('id', f'eq.{int(token_id)}')], returning=False)
        return

    db = get_db()
    assignments = ', '.join(f"{col} = ?" for col in fields)
    values = list(fields.values()) + [token_id]
    db.execute(f"UPDATE otp_tokens SET {assignments} WHERE id = ?", values)
    db.commit()


def verify_otp(email, purpose, otp_code):
    """
    Verify a 6-digit OTP for (email, purpose).

    Marks the token consumed on success, or increments failure count and raises ValueError.
    """
    normalized = (email or '').strip().lower()
    code = re.sub(r'\s+', '', otp_code or '')

    if not EMAIL_REGEX.match(normalized):
        raise ValueError("Please enter a valid email address.")

    if not OTP_REGEX.match(code):
        raise ValueError("Please enter the 6-digit numeric OTP code.")

    token = _fetch_latest_unconsumed_otp(normalized, purpose)

    if token is None:
        raise ValueError("No active OTP found. Please request a new verification code.")

    now = _utc_now()
    expires_at = _parse_utc(token['expires_at'])
    if expires_at and expires_at <= now:
        _update_otp_token(token['id'], {'consumed_at': now.isoformat()})
        raise ValueError("This OTP has expired. Please request a new code.")

    attempts = int(token['attempts'] or 0)
    max_attempts = int(token['max_attempts'] or 5)
    if attempts >= max_attempts:
        _update_otp_token(token['id'], {'consumed_at': now.isoformat()})
        raise ValueError("Too many incorrect attempts. Please request a new OTP code.")

    if not check_password_hash(token['otp_hash'], code):
        new_attempts = attempts + 1
        fields = {'attempts': new_attempts}
        if new_attempts >= max_attempts:
            fields['consumed_at'] = now.isoformat()
        _update_otp_token(token['id'], fields)
        remaining = max(0, max_attempts - new_attempts)
        if remaining == 0:
            raise ValueError("Incorrect OTP. Maximum attempts reached; please request a new code.")
        raise ValueError(f"Invalid OTP code. {remaining} attempt(s) remaining.")

    _update_otp_token(token['id'], {'consumed_at': now.isoformat()})
    return token


def login_required(view):
    """Decorator: redirect to login if user is not authenticated or not verified."""
    @functools.wraps(view)
    def wrapped_view(**kwargs):
        if g.user is None:
            flash('Please log in to access this page.', 'error')
            return redirect(url_for('auth.login', next=request.path if 'request' in globals() else None))
        if not g.user['is_verified']:
            session['pending_verify_email'] = g.user['email']
            session.pop('user_id', None)
            flash('Please verify your email address to continue.', 'warning')
            return redirect(url_for('auth.verify_email'))
        return view(**kwargs)
    return wrapped_view


def load_logged_in_user():
    """Load current verified user into g.user based on session['user_id']."""
    user_id = session.get('user_id')
    if user_id is None:
        g.user = None
    else:
        user = get_user_by_id(user_id)
        if user is None or not user['is_verified']:
            session.pop('user_id', None)
            g.user = None
        else:
            g.user = user
