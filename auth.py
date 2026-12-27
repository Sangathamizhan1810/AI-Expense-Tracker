"""
AI-Based Expense Tracker — Authentication Blueprint
===================================================
Handles real user registration with email OTP verification, hardened login
with lockout protection and Remember Me, forgot-password OTP delivery,
password reset, and logout.
"""

from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

from flask import (
    Blueprint,
    current_app,
    flash,
    g,
    redirect,
    render_template,
    request,
    session,
    url_for,
)
from werkzeug.security import check_password_hash

from utils.auth_helpers import (
    EMAIL_REGEX,
    OtpCooldownError,
    create_user,
    delete_unverified_user,
    ensure_demo_user,
    get_resend_cooldown_remaining,
    get_user_by_email,
    has_active_otp,
    is_account_locked,
    issue_otp,
    load_logged_in_user,
    mark_user_verified,
    record_failed_login,
    record_successful_login,
    update_user_password,
    verify_otp,
)
from utils.mail_helpers import MailDeliveryError, MailNotConfiguredError

auth_bp = Blueprint('auth', __name__, url_prefix='/auth')


@auth_bp.before_app_request
def before_request():
    """Load logged-in user into g.user before every request."""
    load_logged_in_user()


def _is_safe_url(target):
    """Check if redirect target is a safe local URL."""
    if not target:
        return False
    ref_url = urlparse(request.host_url)
    test_url = urlparse(target)
    return (
        test_url.scheme in ('', 'http', 'https')
        and (not test_url.netloc or test_url.netloc == ref_url.netloc)
        and target.startswith('/')
        and not target.startswith('//')
    )


@auth_bp.route('/register', methods=['GET', 'POST'])
def register():
    """Handle user registration and send 6-digit email verification OTP."""
    if g.user:
        return redirect(url_for('index'))

    if request.method == 'POST':
        name = request.form.get('name', '').strip()
        email = request.form.get('email', '').strip().lower()
        password = request.form.get('password', '')
        confirm_password = request.form.get('confirm_password', '')

        if password != confirm_password:
            flash('Passwords do not match.', 'error')
            return render_template('auth/register.html', name=name, email=email)

        existed_before = get_user_by_email(email) is not None

        try:
            user = create_user(name, email, password, is_verified=False)
        except ValueError as e:
            flash(str(e), 'error')
            return render_template('auth/register.html', name=name, email=email)
        except Exception:
            flash('An unexpected error occurred during registration. Please try again.', 'error')
            return render_template('auth/register.html', name=name, email=email)

        try:
            issue_otp(user, 'signup_verify', respect_cooldown=existed_before)
            session['pending_verify_email'] = user['email']
            flash(
                f"We sent a 6-digit verification code to {user['email']}. Enter it below to activate your account.",
                'success',
            )
            return redirect(url_for('auth.verify_email'))
        except OtpCooldownError as e:
            session['pending_verify_email'] = user['email']
            flash(str(e), 'warning')
            return redirect(url_for('auth.verify_email'))
        except (MailNotConfiguredError, MailDeliveryError) as e:
            if not existed_before:
                delete_unverified_user(user['id'])
            flash(str(e), 'error')
            return render_template('auth/register.html', name=name, email=email)
        except Exception:
            if not existed_before:
                delete_unverified_user(user['id'])
            flash('Failed to send verification email. Please try again.', 'error')
            return render_template('auth/register.html', name=name, email=email)

    return render_template('auth/register.html')


@auth_bp.route('/verify-email', methods=['GET', 'POST'])
def verify_email():
    """Verify newly registered user's email address with a 6-digit OTP."""
    if g.user:
        return redirect(url_for('index'))

    email = (
        request.form.get('email')
        or request.args.get('email')
        or session.get('pending_verify_email')
        or ''
    ).strip().lower()

    if request.method == 'POST':
        otp_code = request.form.get('otp', '').strip()
        user = get_user_by_email(email)

        if user is None:
            flash('No pending account found for that email address. Please sign up first.', 'error')
            return redirect(url_for('auth.register'))

        if user['is_verified']:
            session.pop('pending_verify_email', None)
            flash('Your email is already verified. Please sign in.', 'info')
            return redirect(url_for('auth.login'))

        try:
            verify_otp(email, 'signup_verify', otp_code)
            mark_user_verified(user['id'])
            record_successful_login(user['id'])

            session.clear()
            session['user_id'] = user['id']
            session['user_name'] = user['name']
            session.permanent = False

            flash(f"Email verified! Welcome to ExpenseAI, {user['name']}.", 'success')
            return redirect(url_for('dashboard.index'))
        except ValueError as e:
            flash(str(e), 'error')

    cooldown_remaining = get_resend_cooldown_remaining(email, 'signup_verify') if email else 0
    return render_template(
        'auth/verify_otp.html',
        mode='signup_verify',
        email=email,
        cooldown_remaining=cooldown_remaining,
        expiry_minutes=current_app.config.get('OTP_EXPIRY_MINUTES', 10),
    )


@auth_bp.route('/login', methods=['GET', 'POST'])
def login():
    """Handle user login with lockout protection, verification check, and Remember Me."""
    if g.user:
        return redirect(url_for('index'))

    next_url = request.args.get('next')

    if request.method == 'POST':
        email = request.form.get('email', '').strip().lower()
        password = request.form.get('password', '')
        remember = request.form.get('remember') == 'on'
        submitted_next = request.form.get('next')

        if not email or not password:
            flash('Please enter both your email address and password.', 'error')
            return render_template('auth/login.html', email=email, next=submitted_next or next_url)

        # Pre-launch inspection login (admin / admin123) when enabled
        demo_enabled = current_app.config.get('DEMO_LOGIN_ENABLED', False)
        demo_user_key = (current_app.config.get('DEMO_LOGIN_USERNAME') or 'admin').strip().lower()
        demo_pass = current_app.config.get('DEMO_LOGIN_PASSWORD') or 'admin123'
        demo_email = (current_app.config.get('DEMO_LOGIN_EMAIL') or 'admin@expenseai.local').strip().lower()

        if demo_enabled and email in (demo_user_key, demo_email) and password == demo_pass:
            demo_user = ensure_demo_user(
                current_app.config.get('DEMO_LOGIN_USERNAME', 'admin'),
                demo_email,
                demo_pass,
            )

            record_successful_login(demo_user['id'])
            session.clear()
            session['user_id'] = demo_user['id']
            session['user_name'] = demo_user['name']
            session.permanent = remember
            flash(f"Signed in with pre-launch inspection account ({demo_user['name']}).", 'success')

            redirect_target = submitted_next or next_url
            if redirect_target and _is_safe_url(redirect_target):
                return redirect(redirect_target)
            return redirect(url_for('index'))

        user = get_user_by_email(email)

        if user is not None:
            locked, remaining_mins = is_account_locked(user)
            if locked:
                flash(
                    f"Too many failed login attempts. Try again in {remaining_mins} minute(s) "
                    f"or use Forgot Password to reset access.",
                    'error',
                )
                return render_template('auth/login.html', email=email, next=submitted_next or next_url)

        if user is None or not check_password_hash(user['password_hash'], password):
            if user is not None:
                record_failed_login(user['id'])
            flash('Invalid email or password.', 'error')
            return render_template('auth/login.html', email=email, next=submitted_next or next_url)

        if not user['is_verified']:
            session['pending_verify_email'] = user['email']
            if has_active_otp(user['email'], 'signup_verify'):
                flash('Please verify your email with the 6-digit code sent to your inbox.', 'warning')
            else:
                try:
                    issue_otp(user, 'signup_verify', respect_cooldown=True)
                    flash(
                        'Your email is not verified yet. We sent a new 6-digit verification code to your inbox.',
                        'warning',
                    )
                except OtpCooldownError:
                    flash('Please verify your email with the 6-digit code sent to your inbox.', 'warning')
                except (MailNotConfiguredError, MailDeliveryError) as e:
                    flash(f"Your account is unverified, and we could not send an email: {e}", 'error')
            return redirect(url_for('auth.verify_email'))

        # Login successful — reset lockout counters and initialize session
        record_successful_login(user['id'])
        session.clear()
        session['user_id'] = user['id']
        session['user_name'] = user['name']
        session.permanent = remember

        flash(f"Welcome back, {user['name']}!", 'success')

        redirect_target = submitted_next or next_url
        if redirect_target and _is_safe_url(redirect_target):
            return redirect(redirect_target)
        return redirect(url_for('index'))

    return render_template('auth/login.html', next=next_url)


@auth_bp.route('/forgot-password', methods=['GET', 'POST'])
def forgot_password():
    """Accept user email and send a 6-digit OTP to reset their password."""
    if g.user:
        return redirect(url_for('index'))

    if request.method == 'POST':
        email = request.form.get('email', '').strip().lower()

        if not email or not EMAIL_REGEX.match(email):
            flash('Please enter a valid email address.', 'error')
            return render_template('auth/forgot_password.html', email=email)

        user = get_user_by_email(email)
        if user is None:
            flash('No account found with that email address.', 'error')
            return render_template('auth/forgot_password.html', email=email)

        try:
            issue_otp(user, 'password_reset', respect_cooldown=True)
            session['reset_email'] = user['email']
            session.pop('reset_verified_email', None)
            session.pop('reset_verified_at', None)
            expiry = current_app.config.get('OTP_EXPIRY_MINUTES', 10)
            flash(
                f"We sent a 6-digit password reset OTP to {user['email']}. It expires in {expiry} minutes.",
                'success',
            )
            return redirect(url_for('auth.verify_reset_otp'))
        except OtpCooldownError as e:
            session['reset_email'] = user['email']
            flash(str(e), 'warning')
            return redirect(url_for('auth.verify_reset_otp'))
        except (MailNotConfiguredError, MailDeliveryError) as e:
            flash(str(e), 'error')
            return render_template('auth/forgot_password.html', email=email)
        except Exception:
            flash('Could not process password reset right now. Please try again.', 'error')
            return render_template('auth/forgot_password.html', email=email)

    return render_template('auth/forgot_password.html', email=session.get('reset_email', ''))


@auth_bp.route('/verify-reset-otp', methods=['GET', 'POST'])
def verify_reset_otp():
    """Verify the 6-digit password reset OTP sent to the user's email."""
    if g.user:
        return redirect(url_for('index'))

    email = (
        request.form.get('email')
        or request.args.get('email')
        or session.get('reset_email')
        or ''
    ).strip().lower()

    if not email:
        flash('Enter your email address to receive a password reset OTP.', 'info')
        return redirect(url_for('auth.forgot_password'))

    if request.method == 'POST':
        otp_code = request.form.get('otp', '').strip()
        user = get_user_by_email(email)

        if user is None:
            flash('No account found for that email address.', 'error')
            return redirect(url_for('auth.forgot_password'))

        try:
            verify_otp(email, 'password_reset', otp_code)
            session['reset_email'] = email
            session['reset_verified_email'] = email
            session['reset_verified_at'] = datetime.now(timezone.utc).isoformat()
            flash('OTP verified! Please set your new password.', 'success')
            return redirect(url_for('auth.reset_password'))
        except ValueError as e:
            flash(str(e), 'error')

    cooldown_remaining = get_resend_cooldown_remaining(email, 'password_reset')
    return render_template(
        'auth/verify_otp.html',
        mode='password_reset',
        email=email,
        cooldown_remaining=cooldown_remaining,
        expiry_minutes=current_app.config.get('OTP_EXPIRY_MINUTES', 10),
    )


@auth_bp.route('/reset-password', methods=['GET', 'POST'])
def reset_password():
    """Allow setting a new password after OTP verification."""
    if g.user:
        return redirect(url_for('index'))

    verified_email = session.get('reset_verified_email')
    verified_at_raw = session.get('reset_verified_at')

    if not verified_email or not verified_at_raw:
        flash('Please verify your email OTP before resetting your password.', 'warning')
        return redirect(url_for('auth.forgot_password'))

    try:
        verified_at = datetime.fromisoformat(verified_at_raw)
        if verified_at.tzinfo is None:
            verified_at = verified_at.replace(tzinfo=timezone.utc)
        if datetime.now(timezone.utc) - verified_at > timedelta(minutes=15):
            session.pop('reset_verified_email', None)
            session.pop('reset_verified_at', None)
            flash('Your password reset session expired. Please request a new OTP.', 'warning')
            return redirect(url_for('auth.forgot_password'))
    except ValueError:
        return redirect(url_for('auth.forgot_password'))

    user = get_user_by_email(verified_email)
    if user is None:
        session.pop('reset_verified_email', None)
        session.pop('reset_verified_at', None)
        flash('Account not found.', 'error')
        return redirect(url_for('auth.forgot_password'))

    if request.method == 'POST':
        new_password = request.form.get('password', '')
        confirm_password = request.form.get('confirm_password', '')

        if new_password != confirm_password:
            flash('Passwords do not match.', 'error')
            return render_template('auth/reset_password.html', email=verified_email)

        try:
            update_user_password(user['id'], new_password)
            session.pop('reset_email', None)
            session.pop('reset_verified_email', None)
            session.pop('reset_verified_at', None)
            flash('Password reset successful! You can now sign in with your new password.', 'success')
            return redirect(url_for('auth.login'))
        except ValueError as e:
            flash(str(e), 'error')
            return render_template('auth/reset_password.html', email=verified_email)

    return render_template('auth/reset_password.html', email=verified_email)


@auth_bp.route('/resend-otp', methods=['POST'])
def resend_otp():
    """Resend a fresh 6-digit OTP for signup verification or password reset."""
    if g.user:
        return redirect(url_for('index'))

    purpose = request.form.get('purpose', '').strip()
    if purpose not in ('signup_verify', 'password_reset'):
        flash('Invalid OTP request.', 'error')
        return redirect(url_for('auth.login'))

    session_key = 'pending_verify_email' if purpose == 'signup_verify' else 'reset_email'
    fallback_endpoint = 'auth.verify_email' if purpose == 'signup_verify' else 'auth.verify_reset_otp'
    email = (request.form.get('email') or session.get(session_key) or '').strip().lower()

    user = get_user_by_email(email)
    if user is None:
        flash('Account not found for that email address.', 'error')
        return redirect(url_for('auth.register' if purpose == 'signup_verify' else 'auth.forgot_password'))

    if purpose == 'signup_verify' and user['is_verified']:
        session.pop('pending_verify_email', None)
        flash('This email is already verified. Please sign in.', 'info')
        return redirect(url_for('auth.login'))

    try:
        issue_otp(user, purpose, respect_cooldown=True)
        session[session_key] = user['email']
        flash(f"A new 6-digit code has been sent to {user['email']}.", 'success')
    except OtpCooldownError as e:
        flash(str(e), 'warning')
    except (MailNotConfiguredError, MailDeliveryError) as e:
        flash(str(e), 'error')

    return redirect(url_for(fallback_endpoint))


@auth_bp.route('/logout', methods=['GET', 'POST'])
def logout():
    """Log out current user and clear session."""
    session.clear()
    flash('You have been logged out successfully.', 'info')
    return redirect(url_for('index'))
