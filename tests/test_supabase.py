"""
Tests for Supabase integration, SQLite fallback in isolated unit tests,
and the `/api/supabase-storage` + landing page storage context.
"""

import os
import tempfile
import unittest
from unittest.mock import patch

from app import create_app
from utils import supabase_client as sb
from utils.auth_helpers import (
    create_user,
    get_user_by_email,
    issue_otp,
    verify_otp,
    update_user_password,
)
from utils.budget_helpers import delete_budget, get_budgets_for_month, set_or_update_budget
from utils.db import get_db, init_db, reset_db_records
from utils.expense_helpers import (
    create_expense,
    delete_expense,
    get_categories,
    get_expenses,
    get_expenses_summary,
    update_expense,
)


class SupabaseIntegrationTestCase(unittest.TestCase):
    def setUp(self):
        self.db_fd, self.db_path = tempfile.mkstemp()
        self.app = create_app()
        self.app.config['DATABASE'] = self.db_path
        self.app.config['TESTING'] = True
        self.app.config['SUPABASE_URL'] = ''
        self.app.config['SUPABASE_KEY'] = ''
        self.client = self.app.test_client()

        with self.app.app_context():
            init_db()

    def tearDown(self):
        os.close(self.db_fd)
        try:
            os.unlink(self.db_path)
        except OSError:
            pass

    def test_sqlite_fallback_when_testing_or_temp_db(self):
        """Even when SUPABASE_URL/KEY are set, TESTING=True or temp DATABASE uses SQLite."""
        self.app.config['SUPABASE_URL'] = 'https://example.supabase.co'
        self.app.config['SUPABASE_KEY'] = 'eyJ.fake.key'

        with self.app.app_context():
            self.assertTrue(sb.is_supabase_configured())
            self.assertFalse(sb.is_supabase_enabled())

            # Temp DB path also disables Supabase even if TESTING=False
            self.app.config['TESTING'] = False
            self.assertFalse(sb.is_supabase_enabled())

    def test_supabase_storage_endpoint_unconfigured(self):
        """GET /api/supabase-storage returns safe unconfigured payload when keys missing."""
        res = self.client.get('/api/supabase-storage')
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertTrue(data['success'])
        self.assertFalse(data['configured'])
        self.assertEqual(data['status'], 'unconfigured')
        self.assertEqual(data['db_quota_bytes'], 524288000)
        self.assertEqual(data['file_quota_bytes'], 1073741824)
        self.assertIn('tables', data)
        self.assertIn('db_available_mb', data)

    def test_supabase_storage_endpoint_live_rpc(self):
        """GET /api/supabase-storage normalizes live RPC response when enabled."""
        self.app.config['SUPABASE_URL'] = 'https://vbqukvtjijuecqjtrota.supabase.co'
        self.app.config['SUPABASE_KEY'] = 'eyJ.test.key'
        self.app.config['SUPABASE_ALLOW_LIVE_STORAGE_IN_TESTS'] = True

        mock_rpc = {
            'db_used_bytes': 11513856,
            'db_quota_bytes': 524288000,
            'db_available_bytes': 512774144,
            'db_used_mb': 10.98,
            'db_quota_mb': 500.0,
            'db_available_mb': 489.02,
            'db_used_pct': 2.2,
            'file_used_bytes': 0,
            'file_quota_bytes': 1073741824,
            'file_available_bytes': 1073741824,
            'file_used_mb': 0.0,
            'file_quota_mb': 1024.0,
            'file_available_mb': 1024.0,
            'total_used_bytes': 11513856,
            'total_quota_bytes': 1598029824,
            'total_available_bytes': 1586515968,
            'total_used_mb': 10.98,
            'total_quota_mb': 1524.0,
            'total_available_mb': 1513.02,
            'tables': {
                'users': 2,
                'categories': 8,
                'expenses': 5,
                'budgets': 1,
                'otp_tokens': 0,
            },
            'total_rows': 16,
            'fetched_at': '2026-12-27T20:40:00Z',
        }

        with patch('utils.supabase_client.call_rpc', return_value=mock_rpc) as patched_rpc:
            res = self.client.get('/api/supabase-storage')
            patched_rpc.assert_called_once_with('get_supabase_storage_stats', timeout=6, app=None)
            self.assertEqual(res.status_code, 200)
            data = res.get_json()
            self.assertTrue(data['success'])
            self.assertTrue(data['configured'])
            self.assertEqual(data['status'], 'live')
            self.assertEqual(data['source'], 'supabase')
            self.assertEqual(data['project_ref'], 'vbqukvtjijuecqjtrota')
            self.assertEqual(data['db_used_mb'], 10.98)
            self.assertEqual(data['db_available_mb'], 489.02)
            self.assertEqual(data['total_available_mb'], 1513.02)
            self.assertEqual(data['tables']['categories'], 8)
            self.assertEqual(data['total_rows'], 16)

    def test_supabase_crud_and_mirror_flow(self):
        """Verify Supabase REST adapters for auth, expenses, budgets, and DB mirror."""
        self.app.config['SUPABASE_URL'] = 'https://vbqukvtjijuecqjtrota.supabase.co'
        self.app.config['SUPABASE_KEY'] = 'eyJ.test.key'
        self.app.config['FORCE_SUPABASE_IN_TESTS'] = True

        store = {
            'users': [],
            'categories': [{'id': 1, 'name': 'Food'}, {'id': 2, 'name': 'Travel'}],
            'expenses': [],
            'budgets': [],
            'otp_tokens': [],
        }

        def fake_request(method, path, params=None, json_body=None, prefer=None, timeout=10, app=None):
            table = path.split('?', 1)[0]
            params = params or []
            if method == 'GET':
                rows = list(store[table])
                for k, v in params:
                    if k in ('select', 'order', 'limit', 'offset'):
                        continue
                    if v.startswith('eq.'):
                        val = v[3:]
                        rows = [r for r in rows if str(r.get(k)) == val]
                    elif v.startswith('gte.'):
                        val = v[4:]
                        rows = [r for r in rows if str(r.get(k)) >= val]
                    elif v.startswith('lt.'):
                        val = v[3:]
                        rows = [r for r in rows if str(r.get(k)) < val]
                    elif v.startswith('lte.'):
                        val = v[4:]
                        rows = [r for r in rows if str(r.get(k)) <= val]
                    elif v == 'is.null':
                        rows = [r for r in rows if r.get(k) is None]
                if any(k == 'select' and 'categories(name)' in v for k, v in params):
                    cat_map = {c['id']: c['name'] for c in store['categories']}
                    rows = [{**r, 'categories': {'name': cat_map.get(r['category_id'], '')}} for r in rows]
                return rows
            if method == 'POST':
                if prefer and 'merge-duplicates' in prefer and table == 'budgets':
                    for existing in store['budgets']:
                        if (
                            existing['user_id'] == json_body['user_id']
                            and existing['category_id'] == json_body['category_id']
                            and existing['month'] == json_body['month']
                        ):
                            existing['limit_amount'] = json_body['limit_amount']
                            return [existing]
                row = dict(json_body)
                row['id'] = len(store[table]) + 1
                store[table].append(row)
                return [row]
            if method == 'PATCH':
                updated = []
                for r in store[table]:
                    if all(str(r.get(k)) == v[3:] for k, v in params if v.startswith('eq.')):
                        r.update(json_body)
                        updated.append(r)
                return updated
            if method == 'DELETE':
                kept = []
                deleted = []
                for r in store[table]:
                    match = True
                    for k, v in params:
                        if v.startswith('eq.') and str(r.get(k)) != v[3:]:
                            match = False
                        elif v.startswith('gt.') and not (int(r.get(k, 0)) > int(v[3:])):
                            match = False
                    if match:
                        deleted.append(r)
                    else:
                        kept.append(r)
                store[table] = kept
                return deleted
            return None

        with self.app.app_context(), patch('utils.supabase_client._request', side_effect=fake_request):
            self.assertTrue(sb.is_supabase_enabled())
            user = create_user('Sanga', 'sanga@example.com', 'Password123', is_verified=True)
            self.assertTrue(user['password_hash'].startswith('pbkdf2:sha256:100000$'))
            fetched = get_user_by_email('sanga@example.com')
            self.assertEqual(fetched['id'], user['id'])

            cats = get_categories()
            self.assertEqual(len(cats), 2)

            exp_id = create_expense(user['id'], 1, 250.0, '2026-12-27', 'Lunch')
            exps = get_expenses(user['id'])
            self.assertEqual(len(exps), 1)
            self.assertEqual(exps[0]['category_name'], 'Food')

            set_or_update_budget(user['id'], 1, '2026-12', 1000.0)
            budget_data = get_budgets_for_month(user['id'], '2026-12')
            self.assertEqual(budget_data['summary']['total_budget'], 1000.0)
            self.assertEqual(budget_data['summary']['total_spent'], 250.0)

            # In-memory SQLite mirror used by analytics_helpers works seamlessly
            mirror_db = get_db()
            mirror_sum = mirror_db.execute(
                "SELECT SUM(amount) AS s FROM expenses WHERE user_id = ?",
                (user['id'],),
            ).fetchone()['s']
            self.assertEqual(mirror_sum, 250.0)

            # Update expense & check summary
            self.assertTrue(update_expense(exp_id, user['id'], 2, 400.0, '2026-12-27', 'Cab'))
            summary = get_expenses_summary(user['id'])
            self.assertEqual(summary['total_count'], 1)
            self.assertEqual(summary['total_amount'], 400.0)

            # Delete budget
            b_id = budget_data['items'][0]['budget_id']
            self.assertTrue(delete_budget(b_id, user['id']))

            # OTP issue + verify + password reset in Supabase mode
            self.app.config['MAIL_SUPPRESS_SEND'] = True
            issue_otp(user, 'password_reset', respect_cooldown=False)
            outbox = self.app.extensions['mail_outbox']
            import re
            code = re.search(r'OTP Code:\s*(\d{6})', outbox[-1]['text']).group(1)
            verify_otp('sanga@example.com', 'password_reset', code)
            update_user_password(user['id'], 'NewPass456')

            self.assertTrue(delete_expense(exp_id, user['id']))
            self.assertEqual(len(get_expenses(user['id'])), 0)

            # Reset preserves categories
            reset_db_records()
            self.assertEqual(len(store['users']), 0)
            self.assertEqual(len(store['categories']), 2)


if __name__ == '__main__':
    unittest.main()
