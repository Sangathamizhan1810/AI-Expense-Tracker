"""
Supabase PostgREST & RPC Client
===============================
Lightweight HTTPS client for Supabase Postgres REST (/rest/v1) and RPC
(/rest/v1/rpc) endpoints using the configured project URL and anon/publishable key.
Automatically preserves SQLite fallback when Supabase is unconfigured or when
running isolated unit tests (TESTING=True or temporary DATABASE path).
"""

from datetime import datetime, timezone
import os
import tempfile
from urllib.parse import urlparse

from flask import current_app
import requests

DEFAULT_DB_QUOTA_BYTES = 524288000      # 500 MB free-tier database quota
DEFAULT_FILE_QUOTA_BYTES = 1073741824   # 1 GB free-tier file storage quota

_HTTP_SESSION = requests.Session()


class SupabaseError(RuntimeError):
    """Raised when a Supabase PostgREST or RPC call fails."""

    def __init__(self, message, status_code=None):
        self.status_code = status_code
        super().__init__(message)


def _get_config(app=None):
    return (app or current_app).config


def is_temp_database_path(db_path):
    """Return True if DATABASE points to an in-memory or temporary test file."""
    if not db_path:
        return False
    db_str = str(db_path).strip()
    if db_str == ':memory:':
        return True
    temp_root = os.path.abspath(tempfile.gettempdir()).lower()
    abs_db = os.path.abspath(db_str).lower()
    return abs_db.startswith(temp_root)


def is_supabase_configured(app=None):
    """Return True when both SUPABASE_URL and SUPABASE_KEY are configured."""
    cfg = _get_config(app)
    url = (cfg.get('SUPABASE_URL') or '').strip()
    key = (cfg.get('SUPABASE_KEY') or '').strip()
    return bool(url and key)


def is_supabase_enabled(app=None):
    """
    Return True when the app should route persistence to Supabase Postgres.
    Returns False when TESTING=True or DATABASE is a temporary/in-memory test file,
    preserving isolated SQLite execution in unit tests.
    """
    cfg = _get_config(app)
    if cfg.get('TESTING') and not cfg.get('FORCE_SUPABASE_IN_TESTS', False):
        return False
    if is_temp_database_path(cfg.get('DATABASE')) and not cfg.get('FORCE_SUPABASE_IN_TESTS', False):
        return False
    return is_supabase_configured(app)


def _get_credentials(app=None):
    cfg = _get_config(app)
    url = (cfg.get('SUPABASE_URL') or '').strip().rstrip('/')
    key = (cfg.get('SUPABASE_KEY') or '').strip()
    if not url or not key:
        raise SupabaseError("Supabase URL or API key is not configured.")
    return url, key


def _build_headers(api_key, prefer=None):
    headers = {
        'apikey': api_key,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
    }
    # Legacy anon/service keys are 3-part JWTs; publishable keys (sb_publishable_...)
    # authenticate via `apikey` without a Bearer JWT header.
    if api_key.count('.') == 2:
        headers['Authorization'] = f'Bearer {api_key}'
    if prefer:
        headers['Prefer'] = prefer
    return headers


def _request(method, path, params=None, json_body=None, prefer=None, timeout=10, app=None):
    base_url, api_key = _get_credentials(app)
    endpoint = f"{base_url}/rest/v1/{path.lstrip('/')}"
    headers = _build_headers(api_key, prefer=prefer)

    try:
        resp = _HTTP_SESSION.request(
            method=method,
            url=endpoint,
            headers=headers,
            params=params,
            json=json_body,
            timeout=timeout,
        )
    except requests.RequestException as exc:
        raise SupabaseError(f"Supabase connection failed: {exc}") from exc

    if resp.status_code >= 400:
        detail = resp.text.strip()
        try:
            err_json = resp.json()
            detail = err_json.get('message') or err_json.get('error') or detail
        except ValueError:
            pass
        raise SupabaseError(
            f"Supabase API error ({resp.status_code}): {detail}",
            status_code=resp.status_code,
        )

    if not resp.text or not resp.text.strip():
        return None
    try:
        return resp.json()
    except ValueError:
        return resp.text


def select(table, columns='*', filters=None, order=None, limit=None, offset=None, single=False, app=None):
    """Query rows from a Supabase table via PostgREST."""
    params = [('select', columns)]
    if filters:
        params.extend(filters)
    if order:
        params.append(('order', order))
    if limit is not None:
        params.append(('limit', str(int(limit))))
    if offset is not None:
        params.append(('offset', str(int(offset))))

    rows = _request('GET', table, params=params, app=app) or []
    if single:
        return rows[0] if rows else None
    return rows


def select_all(table, columns='*', filters=None, order=None, page_size=1000, app=None):
    """Paginate through all matching rows in a Supabase table."""
    all_rows = []
    offset = 0
    while True:
        batch = select(
            table=table,
            columns=columns,
            filters=filters,
            order=order,
            limit=page_size,
            offset=offset,
            app=app,
        )
        all_rows.extend(batch)
        if len(batch) < page_size:
            break
        offset += page_size
    return all_rows


def insert(table, payload, returning=True, app=None):
    """Insert one row (dict) or multiple rows (list of dicts) into a Supabase table."""
    prefer = 'return=representation' if returning else 'return=minimal'
    result = _request('POST', table, json_body=payload, prefer=prefer, app=app)
    if isinstance(payload, dict) and isinstance(result, list):
        return result[0] if result else None
    return result


def upsert(table, payload, on_conflict, returning=True, app=None):
    """Upsert row(s) into a Supabase table using PostgREST merge-duplicates."""
    prefer = 'resolution=merge-duplicates,return=representation' if returning else 'resolution=merge-duplicates,return=minimal'
    params = [('on_conflict', on_conflict)]
    result = _request('POST', table, params=params, json_body=payload, prefer=prefer, app=app)
    if isinstance(payload, dict) and isinstance(result, list):
        return result[0] if result else None
    return result


def update(table, values, filters, returning=True, app=None):
    """Update rows matching PostgREST filters."""
    prefer = 'return=representation' if returning else 'return=minimal'
    return _request('PATCH', table, params=list(filters), json_body=values, prefer=prefer, app=app) or []


def delete(table, filters, returning=True, app=None):
    """Delete rows matching PostgREST filters."""
    prefer = 'return=representation' if returning else 'return=minimal'
    return _request('DELETE', table, params=list(filters), prefer=prefer, app=app) or []


def call_rpc(fn_name, params=None, timeout=10, app=None):
    """Invoke a Postgres RPC function via PostgREST /rest/v1/rpc/<fn_name>."""
    return _request('POST', f"rpc/{fn_name}", json_body=params or {}, timeout=timeout, app=app)


def _derive_project_ref(cfg):
    ref = (cfg.get('SUPABASE_PROJECT_REF') or '').strip()
    if ref:
        return ref
    url = (cfg.get('SUPABASE_URL') or '').strip()
    if url:
        host = urlparse(url).hostname or ''
        if host.endswith('.supabase.co'):
            return host.split('.', 1)[0]
    return None


def _empty_storage_payload(cfg, status, configured, source='fallback', error=None):
    db_quota = int(cfg.get('SUPABASE_DB_QUOTA_BYTES', DEFAULT_DB_QUOTA_BYTES))
    file_quota = int(cfg.get('SUPABASE_FILE_QUOTA_BYTES', DEFAULT_FILE_QUOTA_BYTES))
    db_quota_mb = round(db_quota / 1048576.0, 2)
    file_quota_mb = round(file_quota / 1048576.0, 2)
    total_quota = db_quota + file_quota
    total_quota_mb = round(total_quota / 1048576.0, 2)
    return {
        'success': error is None,
        'configured': configured,
        'source': source,
        'status': status,
        'project_ref': _derive_project_ref(cfg),
        'db_used_bytes': 0,
        'db_quota_bytes': db_quota,
        'db_available_bytes': db_quota,
        'db_used_mb': 0.0,
        'db_quota_mb': db_quota_mb,
        'db_available_mb': db_quota_mb,
        'db_used_pct': 0.0,
        'file_used_bytes': 0,
        'file_quota_bytes': file_quota,
        'file_available_bytes': file_quota,
        'file_used_mb': 0.0,
        'file_quota_mb': file_quota_mb,
        'file_available_mb': file_quota_mb,
        'total_used_bytes': 0,
        'total_quota_bytes': total_quota,
        'total_available_bytes': total_quota,
        'total_used_mb': 0.0,
        'total_quota_mb': total_quota_mb,
        'total_available_mb': total_quota_mb,
        'tables': {
            'users': 0,
            'categories': 0,
            'expenses': 0,
            'budgets': 0,
            'otp_tokens': 0,
        },
        'total_rows': 0,
        'fetched_at': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
        'error': error,
    }


def fetch_supabase_storage_stats(app=None):
    """
    Fetch live Supabase database and storage usage via `get_supabase_storage_stats` RPC.
    Returns a normalized dict suitable for `/api/supabase-storage` and `index.html`.
    """
    cfg = _get_config(app)
    configured = is_supabase_configured(app)

    if not configured:
        return _empty_storage_payload(cfg, status='unconfigured', configured=False)

    if cfg.get('TESTING') and not cfg.get('SUPABASE_ALLOW_LIVE_STORAGE_IN_TESTS', False):
        return _empty_storage_payload(cfg, status='unconfigured', configured=configured)

    try:
        rpc_data = call_rpc('get_supabase_storage_stats', timeout=6, app=app) or {}
    except Exception as exc:
        return _empty_storage_payload(
            cfg,
            status='error',
            configured=True,
            source='supabase',
            error=str(exc),
        )

    db_quota = int(rpc_data.get('db_quota_bytes', cfg.get('SUPABASE_DB_QUOTA_BYTES', DEFAULT_DB_QUOTA_BYTES)))
    db_used = int(rpc_data.get('db_used_bytes', 0))
    db_available = int(rpc_data.get('db_available_bytes', max(db_quota - db_used, 0)))

    file_quota = int(rpc_data.get('file_quota_bytes', cfg.get('SUPABASE_FILE_QUOTA_BYTES', DEFAULT_FILE_QUOTA_BYTES)))
    file_used = int(rpc_data.get('file_used_bytes', 0))
    file_available = int(rpc_data.get('file_available_bytes', max(file_quota - file_used, 0)))

    total_used = int(rpc_data.get('total_used_bytes', db_used + file_used))
    total_quota = int(rpc_data.get('total_quota_bytes', db_quota + file_quota))
    total_available = int(rpc_data.get('total_available_bytes', max(total_quota - total_used, 0)))

    tables = rpc_data.get('tables') or {}
    normalized_tables = {
        'users': int(tables.get('users', 0)),
        'categories': int(tables.get('categories', 0)),
        'expenses': int(tables.get('expenses', 0)),
        'budgets': int(tables.get('budgets', 0)),
        'otp_tokens': int(tables.get('otp_tokens', 0)),
    }
    total_rows = int(rpc_data.get('total_rows', sum(normalized_tables.values())))

    return {
        'success': True,
        'configured': True,
        'source': 'supabase',
        'status': 'live',
        'project_ref': _derive_project_ref(cfg),
        'db_used_bytes': db_used,
        'db_quota_bytes': db_quota,
        'db_available_bytes': db_available,
        'db_used_mb': float(rpc_data.get('db_used_mb', round(db_used / 1048576.0, 2))),
        'db_quota_mb': float(rpc_data.get('db_quota_mb', round(db_quota / 1048576.0, 2))),
        'db_available_mb': float(rpc_data.get('db_available_mb', round(db_available / 1048576.0, 2))),
        'db_used_pct': float(
            rpc_data.get('db_used_pct', round((db_used / db_quota) * 100.0, 2) if db_quota > 0 else 0.0)
        ),
        'file_used_bytes': file_used,
        'file_quota_bytes': file_quota,
        'file_available_bytes': file_available,
        'file_used_mb': float(rpc_data.get('file_used_mb', round(file_used / 1048576.0, 2))),
        'file_quota_mb': float(rpc_data.get('file_quota_mb', round(file_quota / 1048576.0, 2))),
        'file_available_mb': float(rpc_data.get('file_available_mb', round(file_available / 1048576.0, 2))),
        'total_used_bytes': total_used,
        'total_quota_bytes': total_quota,
        'total_available_bytes': total_available,
        'total_used_mb': float(rpc_data.get('total_used_mb', round(total_used / 1048576.0, 2))),
        'total_quota_mb': float(rpc_data.get('total_quota_mb', round(total_quota / 1048576.0, 2))),
        'total_available_mb': float(rpc_data.get('total_available_mb', round(total_available / 1048576.0, 2))),
        'tables': normalized_tables,
        'total_rows': total_rows,
        'fetched_at': rpc_data.get('fetched_at') or datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
        'error': None,
    }
