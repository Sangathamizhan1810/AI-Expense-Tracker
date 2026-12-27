"""
Database utility module.
Provides connection management, initialization, and teardown for SQLite,
and bridges read-only analytics SQLite queries to Supabase Postgres when configured.
"""

import os
import sqlite3

import click
from flask import current_app, g

from utils import supabase_client as sb


def _populate_supabase_mirror(conn):
    """
    Populate an in-memory SQLite mirror from Supabase for read-only
    analytics/insights SQLite queries when Supabase is active.
    """
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    schema_path = os.path.join(base_dir, 'database', 'schema.sql')
    with open(schema_path, 'r', encoding='utf-8') as f:
        conn.executescript(f.read())

    # Disable FK checks during mirror hydration in case only active user rows are loaded
    conn.execute("PRAGMA foreign_keys = OFF")

    categories = sb.select_all('categories', columns='id,name', order='id.asc')
    if categories:
        conn.executemany(
            "INSERT OR IGNORE INTO categories (id, name) VALUES (?, ?)",
            [(c['id'], c['name']) for c in categories],
        )

    active_user = g.get('user')
    if active_user:
        conn.execute(
            """
            INSERT OR IGNORE INTO users
                (id, name, email, password_hash, is_verified, verified_at, last_login_at,
                 failed_login_attempts, locked_until, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                active_user['id'],
                active_user['name'],
                active_user['email'],
                active_user['password_hash'],
                active_user['is_verified'],
                active_user.get('verified_at'),
                active_user.get('last_login_at'),
                active_user.get('failed_login_attempts', 0),
                active_user.get('locked_until'),
                active_user.get('created_at'),
            ),
        )
        user_filter = [('user_id', f"eq.{int(active_user['id'])}")]
        expenses = sb.select_all(
            'expenses',
            columns='id,user_id,category_id,amount,expense_date,note,created_at',
            filters=user_filter,
        )
        budgets = sb.select_all(
            'budgets',
            columns='id,user_id,category_id,month,limit_amount',
            filters=user_filter,
        )
    else:
        users = sb.select_all(
            'users',
            columns='id,name,email,password_hash,is_verified,verified_at,last_login_at,failed_login_attempts,locked_until,created_at',
        )
        if users:
            conn.executemany(
                """
                INSERT OR IGNORE INTO users
                    (id, name, email, password_hash, is_verified, verified_at, last_login_at,
                     failed_login_attempts, locked_until, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        u['id'], u['name'], u['email'], u['password_hash'], u['is_verified'],
                        u.get('verified_at'), u.get('last_login_at'),
                        u.get('failed_login_attempts', 0), u.get('locked_until'), u.get('created_at'),
                    )
                    for u in users
                ],
            )
        expenses = sb.select_all(
            'expenses',
            columns='id,user_id,category_id,amount,expense_date,note,created_at',
        )
        budgets = sb.select_all(
            'budgets',
            columns='id,user_id,category_id,month,limit_amount',
        )

    if expenses:
        conn.executemany(
            """
            INSERT OR IGNORE INTO expenses (id, user_id, category_id, amount, expense_date, note, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    e['id'], e['user_id'], e['category_id'], e['amount'],
                    e['expense_date'], e.get('note'), e.get('created_at'),
                )
                for e in expenses
            ],
        )

    if budgets:
        conn.executemany(
            """
            INSERT OR IGNORE INTO budgets (id, user_id, category_id, month, limit_amount)
            VALUES (?, ?, ?, ?, ?)
            """,
            [
                (b['id'], b['user_id'], b['category_id'], b['month'], b['limit_amount'])
                for b in budgets
            ],
        )

    conn.commit()


def invalidate_db_cache():
    """Discard any cached request-scoped DB mirror after Supabase mutations."""
    db = g.pop('db', None)
    if db is not None:
        db.close()


def get_db():
    """Get a database connection for the current request.

    Returns a sqlite3.Connection with Row factory enabled,
    stored on Flask's `g` object for request-scoped reuse.
    When Supabase is active, returns a per-request in-memory SQLite mirror
    hydrated from Supabase so existing analytics/insights SQL queries work seamlessly.
    """
    if 'db' not in g:
        if sb.is_supabase_enabled():
            conn = sqlite3.connect(':memory:')
            conn.row_factory = sqlite3.Row
            _populate_supabase_mirror(conn)
            g.db = conn
        else:
            g.db = sqlite3.connect(
                current_app.config['DATABASE']
            )
            g.db.row_factory = sqlite3.Row
            g.db.execute("PRAGMA foreign_keys = ON")
    return g.db


def close_db(e=None):
    """Close the database connection at end of request."""
    db = g.pop('db', None)
    if db is not None:
        db.close()


def ensure_schema_migrations():
    """Ensure newer auth/OTP columns and tables exist on existing SQLite databases."""
    if sb.is_supabase_enabled():
        return

    db = get_db()

    user_cols = {
        row['name']
        for row in db.execute("PRAGMA table_info(users)").fetchall()
    }
    if user_cols:
        alter_statements = [
            ('is_verified', "ALTER TABLE users ADD COLUMN is_verified INTEGER NOT NULL DEFAULT 0"),
            ('verified_at', "ALTER TABLE users ADD COLUMN verified_at TIMESTAMP"),
            ('last_login_at', "ALTER TABLE users ADD COLUMN last_login_at TIMESTAMP"),
            ('failed_login_attempts', "ALTER TABLE users ADD COLUMN failed_login_attempts INTEGER NOT NULL DEFAULT 0"),
            ('locked_until', "ALTER TABLE users ADD COLUMN locked_until TIMESTAMP"),
        ]
        for col_name, sql in alter_statements:
            if col_name not in user_cols:
                db.execute(sql)

    db.execute("""
        CREATE TABLE IF NOT EXISTS otp_tokens (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            email TEXT NOT NULL,
            purpose TEXT NOT NULL CHECK(purpose IN ('signup_verify', 'password_reset')),
            otp_hash TEXT NOT NULL,
            attempts INTEGER NOT NULL DEFAULT 0,
            max_attempts INTEGER NOT NULL DEFAULT 5,
            expires_at TIMESTAMP NOT NULL,
            consumed_at TIMESTAMP,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
    """)
    db.execute("CREATE INDEX IF NOT EXISTS idx_otp_email_purpose ON otp_tokens(email, purpose, consumed_at)")
    db.commit()


def init_db():
    """Initialize the database by running schema.sql and seed.sql (SQLite) or checking Supabase."""
    if sb.is_supabase_enabled():
        sb.select('categories', columns='id,name', limit=1)
        return

    db = get_db()

    # Get the path to the database directory
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    schema_path = os.path.join(base_dir, 'database', 'schema.sql')
    seed_path = os.path.join(base_dir, 'database', 'seed.sql')

    # Execute schema
    with open(schema_path, 'r', encoding='utf-8') as f:
        db.executescript(f.read())

    # Execute seed data
    with open(seed_path, 'r', encoding='utf-8') as f:
        db.executescript(f.read())

    ensure_schema_migrations()
    db.commit()


def reset_db_records():
    """Delete all users and user-generated records while preserving default categories."""
    if sb.is_supabase_enabled():
        sb.delete('otp_tokens', filters=[('id', 'gt.0')], returning=False)
        sb.delete('expenses', filters=[('id', 'gt.0')], returning=False)
        sb.delete('budgets', filters=[('id', 'gt.0')], returning=False)
        sb.delete('users', filters=[('id', 'gt.0')], returning=False)
        invalidate_db_cache()
        return

    db = get_db()
    ensure_schema_migrations()
    db.execute("DELETE FROM otp_tokens")
    db.execute("DELETE FROM expenses")
    db.execute("DELETE FROM budgets")
    db.execute("DELETE FROM users")
    db.execute("DELETE FROM sqlite_sequence WHERE name IN ('users', 'expenses', 'budgets', 'otp_tokens')")
    db.commit()


@click.command('init-db')
def init_db_command():
    """CLI command: Create fresh tables and seed default categories."""
    init_db()
    click.echo('✓ Database initialized successfully.')


@click.command('clear-db')
def clear_db_command():
    """CLI command: Clear all users and user records from the database."""
    reset_db_records()
    click.echo('✓ All users and records cleared from database.')


def init_app(app):
    """Register database functions with the Flask app."""
    app.teardown_appcontext(close_db)
    app.cli.add_command(init_db_command)
    app.cli.add_command(clear_db_command)
