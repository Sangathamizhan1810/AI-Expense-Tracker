"""
Tests for real authentication, signup email OTP verification, login hardening,
and forgot-password email OTP reset flow.
"""

from datetime import datetime, timedelta, timezone
import os
import re
import tempfile
import unittest

from app import create_app
from utils.auth_helpers import create_user, get_user_by_email
from utils.db import get_db, init_db, reset_db_records


class AuthOtpTestCase(unittest.TestCase):
    def setUp(self):
        self.db_fd, self.db_path = tempfile.mkstemp()
        self.app = create_app()
        self.app.config['DATABASE'] = self.db_path
        self.app.config['TESTING'] = True
        self.app.config['SECRET_KEY'] = 'test-secret-key'
        self.app.config['MAIL_SUPPRESS_SEND'] = True
        self.app.config['OTP_RESEND_COOLDOWN_SECONDS'] = 0
        self.client = self.app.test_client()

        with self.app.app_context():
            init_db()

    def tearDown(self):
        os.close(self.db_fd)
        try:
            os.unlink(self.db_path)
        except OSError:
            pass

    def _last_otp(self):
        outbox = self.app.extensions.get('mail_outbox', [])
        self.assertTrue(len(outbox) > 0, "Expected an email in mail_outbox")
        match = re.search(r'OTP Code:\s*(\d{6})', outbox[-1]['text'])
        self.assertIsNotNone(match)
        return match.group(1), outbox[-1]

    def test_signup_requires_otp_before_login(self):
        """Unverified user cannot log in until OTP sent to email is verified."""
        res = self.client.post('/auth/register', data={
            'name': 'Maya Lin',
            'email': 'maya@example.com',
            'password': 'Password123',
            'confirm_password': 'Password123',
        }, follow_redirects=False)
        self.assertEqual(res.status_code, 302)
        self.assertIn('/verify-email', res.headers['Location'])

        otp, msg = self._last_otp()
        self.assertEqual(msg['to'], 'maya@example.com')
        self.assertIn('verification code', msg['subject'])

        # Attempting login before verification redirects to verify-email
        login_res = self.client.post('/auth/login', data={
            'email': 'maya@example.com',
            'password': 'Password123',
        }, follow_redirects=False)
        self.assertEqual(login_res.status_code, 302)
        self.assertIn('/verify-email', login_res.headers['Location'])

        # Wrong OTP fails and decrements attempts
        bad_otp = '000000' if otp != '000000' else '111111'
        bad_res = self.client.post('/auth/verify-email', data={
            'email': 'maya@example.com',
            'otp': bad_otp,
        }, follow_redirects=True)
        self.assertIn(b'Invalid OTP code', bad_res.data)

        # Valid OTP activates account and signs user in
        ok_res = self.client.post('/auth/verify-email', data={
            'email': 'maya@example.com',
            'otp': otp,
        }, follow_redirects=True)
        self.assertEqual(ok_res.status_code, 200)
        self.assertIn(b'Email verified!', ok_res.data)

        with self.app.app_context():
            user = get_user_by_email('maya@example.com')
            self.assertEqual(user['is_verified'], 1)

    def test_email_only_signup_without_name_and_forgot_password(self):
        """Signup works with only email + password, requires OTP, and supports forgot-password OTP."""
        res = self.client.post('/auth/register', data={
            'email': 'sanga.dev@example.com',
            'password': 'Password123',
            'confirm_password': 'Password123',
        }, follow_redirects=False)
        self.assertEqual(res.status_code, 302)
        self.assertIn('/verify-email', res.headers['Location'])

        otp, _ = self._last_otp()
        verify_res = self.client.post('/auth/verify-email', data={
            'email': 'sanga.dev@example.com',
            'otp': otp,
        }, follow_redirects=True)
        self.assertEqual(verify_res.status_code, 200)
        self.assertIn(b'Email verified!', verify_res.data)

        with self.app.app_context():
            user = get_user_by_email('sanga.dev@example.com')
            self.assertIsNotNone(user)
            self.assertEqual(user['name'], 'Sanga Dev')
            self.assertEqual(user['is_verified'], 1)

        # Logout and verify forgot password sends OTP to that registered email
        self.client.get('/auth/logout')
        fp_res = self.client.post('/auth/forgot-password', data={
            'email': 'sanga.dev@example.com',
        }, follow_redirects=False)
        self.assertEqual(fp_res.status_code, 302)
        self.assertIn('/verify-reset-otp', fp_res.headers['Location'])

        reset_otp, reset_msg = self._last_otp()
        self.assertEqual(reset_msg['to'], 'sanga.dev@example.com')
        self.client.post('/auth/verify-reset-otp', data={
            'email': 'sanga.dev@example.com',
            'otp': reset_otp,
        })
        reset_res = self.client.post('/auth/reset-password', data={
            'password': 'UpdatedPass456',
            'confirm_password': 'UpdatedPass456',
        }, follow_redirects=True)
        self.assertIn(b'Password reset successful', reset_res.data)

    def test_signup_rolls_back_when_mail_not_configured(self):
        """If SMTP is unconfigured during signup, error is surfaced and user is not stranded."""
        self.app.config['MAIL_SUPPRESS_SEND'] = False
        self.app.config['MAIL_USERNAME'] = ''
        self.app.config['MAIL_PASSWORD'] = ''

        res = self.client.post('/auth/register', data={
            'name': 'No Mail',
            'email': 'nomail@example.com',
            'password': 'Password123',
            'confirm_password': 'Password123',
        }, follow_redirects=True)
        self.assertEqual(res.status_code, 200)
        self.assertIn(b'Email service is not configured', res.data)

        with self.app.app_context():
            self.assertIsNone(get_user_by_email('nomail@example.com'))

    def test_forgot_password_otp_and_reset_flow(self):
        """Forgot password sends OTP to email, verifies it, and resets password."""
        with self.app.app_context():
            create_user('Arun Kumar', 'arun@example.com', 'OldPass123', is_verified=True)

        # Request reset OTP
        req_res = self.client.post('/auth/forgot-password', data={
            'email': 'arun@example.com',
        }, follow_redirects=False)
        self.assertEqual(req_res.status_code, 302)
        self.assertIn('/verify-reset-otp', req_res.headers['Location'])

        otp, msg = self._last_otp()
        self.assertEqual(msg['to'], 'arun@example.com')
        self.assertIn('password reset', msg['subject'])

        # Verify OTP
        verify_res = self.client.post('/auth/verify-reset-otp', data={
            'email': 'arun@example.com',
            'otp': otp,
        }, follow_redirects=False)
        self.assertEqual(verify_res.status_code, 302)
        self.assertIn('/reset-password', verify_res.headers['Location'])

        # Set new password
        reset_res = self.client.post('/auth/reset-password', data={
            'password': 'NewStrongPass99',
            'confirm_password': 'NewStrongPass99',
        }, follow_redirects=True)
        self.assertEqual(reset_res.status_code, 200)
        self.assertIn(b'Password reset successful', reset_res.data)

        # Old password fails, new password succeeds
        fail_login = self.client.post('/auth/login', data={
            'email': 'arun@example.com',
            'password': 'OldPass123',
        }, follow_redirects=True)
        self.assertIn(b'Invalid email or password', fail_login.data)

        ok_login = self.client.post('/auth/login', data={
            'email': 'arun@example.com',
            'password': 'NewStrongPass99',
        }, follow_redirects=True)
        self.assertIn(b'Welcome back, Arun Kumar!', ok_login.data)

        # Reusing the consumed OTP is rejected
        self.client.get('/auth/logout')
        reuse_res = self.client.post('/auth/verify-reset-otp', data={
            'email': 'arun@example.com',
            'otp': otp,
        }, follow_redirects=True)
        self.assertIn(b'No active OTP found', reuse_res.data)

    def test_expired_otp_is_rejected(self):
        """Expired OTP cannot be verified."""
        with self.app.app_context():
            create_user('Expired User', 'expired@example.com', 'Password123', is_verified=True)

        self.client.post('/auth/forgot-password', data={'email': 'expired@example.com'})
        otp, _ = self._last_otp()

        with self.app.app_context():
            db = get_db()
            past = (datetime.now(timezone.utc) - timedelta(minutes=20)).isoformat()
            db.execute("UPDATE otp_tokens SET expires_at = ?", (past,))
            db.commit()

        res = self.client.post('/auth/verify-reset-otp', data={
            'email': 'expired@example.com',
            'otp': otp,
        }, follow_redirects=True)
        self.assertIn(b'OTP has expired', res.data)

    def test_login_lockout_and_remember_me(self):
        """Account temporarily locks after repeated failed attempts; remember controls permanence."""
        self.app.config['LOGIN_MAX_ATTEMPTS'] = 3
        with self.app.app_context():
            create_user('Lock Tester', 'lock@example.com', 'Secret123', is_verified=True)

        for _ in range(3):
            self.client.post('/auth/login', data={
                'email': 'lock@example.com',
                'password': 'WrongPassword',
            })

        locked_res = self.client.post('/auth/login', data={
            'email': 'lock@example.com',
            'password': 'Secret123',
        }, follow_redirects=True)
        self.assertIn(b'Too many failed login attempts', locked_res.data)

        # Verify remember=False vs remember=True on unlocked user
        with self.app.app_context():
            create_user('Session Tester', 'sess@example.com', 'Secret123', is_verified=True)

        self.client.post('/auth/login', data={
            'email': 'sess@example.com',
            'password': 'Secret123',
        })
        with self.client.session_transaction() as sess:
            self.assertFalse(sess.permanent)

        self.client.get('/auth/logout')
        self.client.post('/auth/login', data={
            'email': 'sess@example.com',
            'password': 'Secret123',
            'remember': 'on',
        })
        with self.client.session_transaction() as sess:
            self.assertTrue(sess.permanent)

    def test_resend_cooldown_enforced(self):
        """Resending OTP within cooldown period returns a wait warning."""
        self.app.config['OTP_RESEND_COOLDOWN_SECONDS'] = 60
        with self.app.app_context():
            create_user('Cool Tester', 'cool@example.com', 'Secret123', is_verified=True)

        self.client.post('/auth/forgot-password', data={'email': 'cool@example.com'})
        resend_res = self.client.post('/auth/resend-otp', data={
            'purpose': 'password_reset',
            'email': 'cool@example.com',
        }, follow_redirects=True)
        self.assertIn(b'Please wait', resend_res.data)

    def test_reset_db_records_clears_users_and_keeps_categories(self):
        """reset_db_records deletes all users and records while keeping 8 categories."""
        with self.app.app_context():
            user = create_user('To Clear', 'clear@example.com', 'Secret123', is_verified=True)
            db = get_db()
            db.execute(
                "INSERT INTO expenses (user_id, category_id, amount, expense_date, note) VALUES (?, 1, 99.0, '2026-12-27', 'Tea')",
                (user['id'],)
            )
            db.commit()

            reset_db_records()
            self.assertEqual(db.execute("SELECT count(*) FROM users").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT count(*) FROM expenses").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT count(*) FROM budgets").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT count(*) FROM otp_tokens").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT count(*) FROM categories").fetchone()[0], 8)

    def test_prelaunch_admin_demo_login(self):
        """Sample admin/admin123 inspection login works when enabled and fails when disabled."""
        res = self.client.post('/auth/login', data={
            'email': 'admin',
            'password': 'admin123',
        }, follow_redirects=True)
        self.assertEqual(res.status_code, 200)
        self.assertIn(b'pre-launch inspection account', res.data)

        # Logout and verify wrong password is rejected
        self.client.get('/auth/logout')
        bad_res = self.client.post('/auth/login', data={
            'email': 'admin',
            'password': 'wrongpassword',
        }, follow_redirects=True)
        self.assertIn(b'Invalid email or password', bad_res.data)

        # Disable demo login for production launch
        self.app.config['DEMO_LOGIN_ENABLED'] = False
        off_res = self.client.post('/auth/login', data={
            'email': 'admin',
            'password': 'admin123',
        }, follow_redirects=True)
        self.assertIn(b'Invalid email or password', off_res.data)


if __name__ == '__main__':
    unittest.main()
