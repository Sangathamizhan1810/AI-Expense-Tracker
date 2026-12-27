"""
Verification tests for Sanga Expense's UI branding, cleaned landing page,
and Live Supabase Storage status panel.
"""

import json
import os
import tempfile
import unittest

from flask import render_template

from app import create_app
from utils.db import init_db
from utils.mail_helpers import send_otp_email


class UiBrandingTestCase(unittest.TestCase):
    def setUp(self):
        self.db_fd, self.db_path = tempfile.mkstemp()
        self.app = create_app()
        self.app.config['DATABASE'] = self.db_path
        self.app.config['TESTING'] = True
        self.app.config['MAIL_SUPPRESS_SEND'] = True
        self.client = self.app.test_client()

        with self.app.app_context():
            init_db()

    def tearDown(self):
        os.close(self.db_fd)
        try:
            os.unlink(self.db_path)
        except OSError:
            pass

    def test_landing_page_cleaned_and_branded(self):
        """Landing page shows Sanga Expense's, 3 primary actions, and Live Supabase Storage without marketing fluff."""
        res = self.client.get('/')
        self.assertEqual(res.status_code, 200)
        html = res.data.decode('utf-8')

        self.assertIn("Sanga Expense's", html)
        self.assertIn('Get Started', html)
        self.assertIn('Sign In', html)
        self.assertIn('Download', html)
        self.assertIn('js-pwa-install', html)
        self.assertIn('cta-download-app', html)
        self.assertIn('Live Supabase Storage', html)
        self.assertIn('/api/supabase-storage', html)
        self.assertIn('supabase-storage-panel', html)

        # Unwanted marketing content removed
        self.assertNotIn('AI-Powered Finance Tracking', html)
        self.assertNotIn('Track Every Rupee', html)
        self.assertNotIn('Why ExpenseAI', html)
        self.assertNotIn('ExpenseAI', html)

    def test_index_renders_server_supabase_storage_context(self):
        """index.html renders initial supabase_storage context when provided."""
        sample_storage = {
            'success': True,
            'configured': True,
            'source': 'supabase',
            'status': 'live',
            'project_ref': 'vbqukvtjijuecqjtrota',
            'db_used_mb': 12.5,
            'db_quota_mb': 500.0,
            'db_available_mb': 487.5,
            'db_used_pct': 2.5,
            'file_used_mb': 0.0,
            'file_quota_mb': 1024.0,
            'file_available_mb': 1024.0,
            'total_used_mb': 12.5,
            'total_quota_mb': 1524.0,
            'total_available_mb': 1511.5,
            'tables': {'users': 2, 'categories': 8, 'expenses': 5},
            'total_rows': 15,
            'fetched_at': '2026-12-27T20:40:00Z',
            'error': None,
        }
        with self.app.test_request_context('/'):
            html = render_template('index.html', supabase_storage=sample_storage)

        self.assertIn('12.50 MB', html)
        self.assertIn('1511.50 MB', html)
        self.assertIn('487.50 MB free', html)
        self.assertIn('2.50%', html)
        self.assertIn('vbqukvtjijuecqjtrota', html)
        self.assertIn('15 rows', html)

    def test_auth_and_offline_templates_branded(self):
        """Auth pages, offline page, manifest, pwa.js, and OTP emails use Sanga Expense's branding."""
        for route in ('/auth/login', '/auth/register', '/auth/forgot-password', '/offline'):
            res = self.client.get(route)
            self.assertEqual(res.status_code, 200, f"Route failed: {route}")
            html = res.data.decode('utf-8')
            self.assertIn("Sanga Expense's", html, f"Missing brand on {route}")
            self.assertNotIn('ExpenseAI', html, f"Stale ExpenseAI on {route}")

        manifest_res = self.client.get('/static/manifest.webmanifest')
        manifest = json.loads(manifest_res.data.decode('utf-8'))
        manifest_res.close()
        self.assertIn("Sanga Expense's", manifest['name'])
        self.assertEqual(manifest['short_name'], "Sanga Expense's")

        pwa_js_res = self.client.get('/static/js/pwa.js')
        pwa_js = pwa_js_res.data.decode('utf-8')
        pwa_js_res.close()
        self.assertIn("Sanga Expense's", pwa_js)
        self.assertNotIn('ExpenseAI', pwa_js)

        with self.app.app_context():
            send_otp_email('user@example.com', 'Sanga', '123456', 'signup_verify')
            outbox = self.app.extensions.get('mail_outbox', [])
            self.assertTrue(len(outbox) > 0)
            msg = outbox[-1]
            self.assertIn("Sanga Expense's", msg['subject'])
            self.assertIn("Sanga Expense's", msg['text'])
            self.assertIn("Sanga Expense's", msg['html'])
            self.assertNotIn('ExpenseAI', msg['subject'])
            self.assertNotIn('ExpenseAI', msg['text'])
            self.assertNotIn('ExpenseAI', msg['html'])


if __name__ == '__main__':
    unittest.main()
