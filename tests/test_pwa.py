"""
Verification tests for ExpenseAI Progressive Web App (PWA) support.
Covers web manifest, PNG/SVG icons, root-scoped service worker, offline page,
and UI Download/Install buttons across public and authenticated layouts.
"""

import json
import os
import tempfile
import unittest

from app import create_app
from utils.auth_helpers import create_user
from utils.db import init_db


class PwaTestCase(unittest.TestCase):
    def setUp(self):
        self.db_fd, self.db_path = tempfile.mkstemp()
        self.app = create_app()
        self.app.config['DATABASE'] = self.db_path
        self.app.config['TESTING'] = True
        self.client = self.app.test_client()

        with self.app.app_context():
            init_db()

    def tearDown(self):
        os.close(self.db_fd)
        try:
            os.unlink(self.db_path)
        except OSError:
            pass

    def test_manifest_and_icons_served(self):
        """Verify manifest.webmanifest is valid JSON and every icon resolves with 200."""
        res = self.client.get('/static/manifest.webmanifest')
        self.assertEqual(res.status_code, 200)
        manifest = json.loads(res.data.decode('utf-8'))

        self.assertEqual(manifest['short_name'], "Sanga Expense's")
        self.assertEqual(manifest['display'], 'standalone')
        self.assertEqual(manifest['start_url'], '/')

        sizes = {icon['sizes'] for icon in manifest['icons']}
        self.assertIn('192x192', sizes)
        self.assertIn('512x512', sizes)

        for icon in manifest['icons']:
            icon_res = self.client.get(icon['src'])
            self.assertEqual(icon_res.status_code, 200, f"Missing icon: {icon['src']}")
            icon_res.close()

    def test_service_worker_at_root_scope(self):
        """Verify /sw.js is served with root Service-Worker-Allowed header."""
        res = self.client.get('/sw.js')
        self.assertEqual(res.status_code, 200)
        self.assertIn('javascript', res.content_type)
        self.assertEqual(res.headers.get('Service-Worker-Allowed'), '/')
        self.assertIn(b'expenseai-static-v1', res.data)
        res.close()

    def test_offline_route_renders(self):
        """Verify /offline renders branded offline page."""
        res = self.client.get('/offline')
        self.assertEqual(res.status_code, 200)
        self.assertIn(b"You're Offline", res.data)
        self.assertIn(b'Retry Connection', res.data)

    def test_public_and_authenticated_install_buttons_present(self):
        """Verify Download/Install App UI and pwa.js are rendered on public and logged-in views."""
        pub_res = self.client.get('/')
        self.assertEqual(pub_res.status_code, 200)
        self.assertIn(b'manifest.webmanifest', pub_res.data)
        self.assertIn(b'js/pwa.js', pub_res.data)
        self.assertIn(b'cta-download-app', pub_res.data)
        self.assertIn(b'public-install-btn', pub_res.data)
        self.assertIn(b'pwa-install-modal', pub_res.data)

        with self.app.app_context():
            create_user('PWA User', 'pwa@example.com', 'Password123', is_verified=True)

        self.client.post('/auth/login', data={
            'email': 'pwa@example.com',
            'password': 'Password123',
        })
        dash_res = self.client.get('/dashboard')
        self.assertEqual(dash_res.status_code, 200)
        self.assertIn(b'topbar-install-btn', dash_res.data)
        self.assertIn(b'pwa-install-modal', dash_res.data)


if __name__ == '__main__':
    unittest.main()
