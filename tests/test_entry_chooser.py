"""
Verification tests for the unified Add Expense entry button and two-option chooser
(AI Entry vs Manual Entry) across all authenticated interfaces.
"""

import os
import tempfile
import unittest

from app import create_app
from utils.auth_helpers import create_user
from utils.db import init_db


class UnifiedEntryChooserTestCase(unittest.TestCase):
    def setUp(self):
        self.db_fd, self.db_path = tempfile.mkstemp()
        self.app = create_app()
        self.app.config['DATABASE'] = self.db_path
        self.app.config['TESTING'] = True
        self.client = self.app.test_client()

        with self.app.app_context():
            init_db()
            create_user('Tester', 'entry@example.com', 'Password123', is_verified=True)

        self.client.post('/auth/login', data={
            'email': 'entry@example.com',
            'password': 'Password123',
        })

    def tearDown(self):
        os.close(self.db_fd)
        try:
            os.unlink(self.db_path)
        except OSError:
            pass

    def test_single_entry_button_and_chooser_on_every_interface(self):
        """Every authenticated view uses unified chooser triggers and includes AI + Manual options."""
        for route in ('/dashboard', '/expenses/', '/budgets/'):
            res = self.client.get(route)
            self.assertEqual(res.status_code, 200, f"Failed loading {route}")
            html = res.data.decode('utf-8')

            # Unified trigger and chooser modal present
            self.assertIn('js-open-entry-chooser', html, f"Missing unified trigger on {route}")
            self.assertIn('id="topbar-add-expense-btn"', html, f"Missing topbar single button on {route}")
            self.assertIn('id="entry-chooser-backdrop"', html, f"Missing chooser modal on {route}")
            self.assertIn('id="choose-ai-entry-btn"', html, f"Missing AI Entry choice on {route}")
            self.assertIn('id="choose-manual-entry-btn"', html, f"Missing Manual Entry choice on {route}")
            self.assertIn('AI Entry', html)
            self.assertIn('Manual Entry', html)

            # Old split topbar buttons removed
            self.assertNotIn('+ Quick Log', html, f"Old + Quick Log still present on {route}")
            self.assertNotIn('+ New Record', html, f"Old + New Record still present on {route}")


if __name__ == '__main__':
    unittest.main()
