"""
AI-Based Expense Tracker — Flask Application
=============================================
A personal expense tracking information system with AI-powered
natural language categorization, budget alerts, and spending insights.
"""

import os

from flask import Flask, render_template, g, jsonify

from config import Config
from utils.db import init_app as init_db_app, init_db, get_db, ensure_schema_migrations
from utils.supabase_client import is_supabase_enabled, fetch_supabase_storage_stats


def create_app():
    """Application factory: creates and configures the Flask app."""
    app = Flask(__name__)
    app.config.from_object(Config)

    # Ensure the instance folder exists (for SQLite DB file)
    instance_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'instance')
    os.makedirs(instance_path, exist_ok=True)

    # Initialize database module
    init_db_app(app)

    # Auto-initialize database on first run and apply schema migrations
    with app.app_context():
        if is_supabase_enabled():
            try:
                init_db()
            except Exception as exc:
                app.logger.warning(f"Supabase startup check skipped: {exc}")
        elif not os.path.exists(app.config['DATABASE']):
            init_db()
        else:
            # Ensure tables exist even if DB file is present
            db = get_db()
            cursor = db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='users'")
            if cursor.fetchone() is None:
                init_db()
            else:
                ensure_schema_migrations()

    # Register blueprints
    from auth import auth_bp
    app.register_blueprint(auth_bp)

    from expenses import expenses_bp
    app.register_blueprint(expenses_bp)

    from budgets import budgets_bp
    app.register_blueprint(budgets_bp)

    from dashboard import dashboard_bp
    app.register_blueprint(dashboard_bp)

    # ── Routes ──────────────────────────────────────────────
    from flask import redirect, url_for, send_from_directory, make_response

    @app.route('/')
    def index():
        """Landing page / home."""
        if g.get('user'):
            return redirect(url_for('dashboard.index'))
        supabase_storage = fetch_supabase_storage_stats()
        return render_template('index.html', supabase_storage=supabase_storage)

    @app.route('/api/supabase-storage')
    def api_supabase_storage():
        """Return live Supabase database and storage usage statistics as JSON."""
        return jsonify(fetch_supabase_storage_stats())

    @app.route('/sw.js')
    def service_worker():
        """Serve the PWA service worker at root scope."""
        response = make_response(
            send_from_directory(
                os.path.join(app.static_folder, 'js'),
                'sw.js',
                mimetype='application/javascript',
            )
        )
        response.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate'
        response.headers['Service-Worker-Allowed'] = '/'
        return response

    @app.route('/offline')
    def offline():
        """Offline fallback view cached by the service worker."""
        return render_template('offline.html')

    # ── Context Processor ───────────────────────────────────

    @app.context_processor
    def inject_user():
        """Make current user and alert state available in all templates."""
        user = g.get('user', None)
        alert_count = 0
        if user:
            from utils.budget_helpers import get_active_alerts
            try:
                alert_count = len(get_active_alerts(user['id']))
            except Exception:
                alert_count = 0
        return dict(current_user=user, active_alert_count=alert_count)

    return app


# Run the app directly with `python app.py`
if __name__ == '__main__':
    app = create_app()
    app.run(debug=True, port=5000)
