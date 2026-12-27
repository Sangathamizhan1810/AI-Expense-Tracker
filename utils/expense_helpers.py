"""
Expense helpers module: database operations, filtering, and validation
strictly isolated by user_id (supporting both Supabase and SQLite fallback).
"""

from datetime import datetime, date

from utils import supabase_client as sb
from utils.db import get_db, invalidate_db_cache


def _flatten_expense_category(row):
    """Normalize PostgREST nested `categories(name)` into `category_name`."""
    if not row:
        return row
    cat_obj = row.pop('categories', None)
    if isinstance(cat_obj, dict):
        row['category_name'] = cat_obj.get('name', '')
    elif 'category_name' not in row:
        row['category_name'] = ''
    return row


def get_categories():
    """Fetch all expense categories sorted alphabetically."""
    if sb.is_supabase_enabled():
        return sb.select('categories', columns='id,name', order='name.asc')

    db = get_db()
    cursor = db.execute("SELECT id, name FROM categories ORDER BY name ASC")
    return cursor.fetchall()


def get_category_by_id(category_id):
    """Fetch a category by ID."""
    if sb.is_supabase_enabled():
        try:
            cid = int(category_id)
        except (TypeError, ValueError):
            return None
        return sb.select('categories', columns='id,name', filters=[('id', f'eq.{cid}')], single=True)

    db = get_db()
    cursor = db.execute("SELECT id, name FROM categories WHERE id = ?", (category_id,))
    return cursor.fetchone()


def validate_expense_data(amount, category_id, expense_date, note=None):
    """
    Validate expense input parameters.
    Returns cleaned tuple: (float_amount, int_category_id, str_date, str_note).
    Raises ValueError with descriptive message if validation fails.
    """
    # 1. Amount validation
    try:
        float_amount = round(float(amount), 2)
        if float_amount <= 0:
            raise ValueError("Amount must be greater than 0.")
    except (ValueError, TypeError):
        raise ValueError("Please enter a valid numeric amount greater than 0.")

    # 2. Category validation
    try:
        int_category_id = int(category_id)
    except (ValueError, TypeError):
        raise ValueError("Please select a valid expense category.")

    cat = get_category_by_id(int_category_id)
    if cat is None:
        raise ValueError("Selected category does not exist.")

    # 3. Date validation
    if not expense_date:
        str_date = date.today().isoformat()
    else:
        try:
            parsed_date = datetime.strptime(str(expense_date).strip(), "%Y-%m-%d")
            str_date = parsed_date.strftime("%Y-%m-%d")
        except ValueError:
            raise ValueError("Date must be in YYYY-MM-DD format.")

    # 4. Note validation (optional, max 255 chars)
    str_note = (note or "").strip()
    if len(str_note) > 255:
        str_note = str_note[:255]

    return float_amount, int_category_id, str_date, str_note


def create_expense(user_id, category_id, amount, expense_date, note=None):
    """
    Validate and insert a new expense record for the given user.
    Returns the newly created expense ID.
    """
    float_amount, int_category_id, str_date, str_note = validate_expense_data(
        amount, category_id, expense_date, note
    )

    if sb.is_supabase_enabled():
        created = sb.insert(
            'expenses',
            {
                'user_id': int(user_id),
                'category_id': int_category_id,
                'amount': float_amount,
                'expense_date': str_date,
                'note': str_note,
            },
        )
        invalidate_db_cache()
        return created['id']

    db = get_db()
    cursor = db.execute(
        """
        INSERT INTO expenses (user_id, category_id, amount, expense_date, note)
        VALUES (?, ?, ?, ?, ?)
        """,
        (user_id, int_category_id, float_amount, str_date, str_note)
    )
    db.commit()
    return cursor.lastrowid


def get_expense_by_id(expense_id, user_id):
    """
    Fetch a single expense by ID, strictly enforcing user_id ownership.
    Returns dict / sqlite3.Row or None if not found or unauthorized.
    """
    if sb.is_supabase_enabled():
        try:
            eid = int(expense_id)
            uid = int(user_id)
        except (TypeError, ValueError):
            return None
        row = sb.select(
            'expenses',
            columns='id,user_id,category_id,amount,expense_date,note,created_at,categories(name)',
            filters=[('id', f'eq.{eid}'), ('user_id', f'eq.{uid}')],
            single=True,
        )
        return _flatten_expense_category(row)

    db = get_db()
    cursor = db.execute(
        """
        SELECT e.id, e.user_id, e.category_id, e.amount, e.expense_date, e.note, e.created_at,
               c.name AS category_name
        FROM expenses e
        JOIN categories c ON e.category_id = c.id
        WHERE e.id = ? AND e.user_id = ?
        """,
        (expense_id, user_id)
    )
    return cursor.fetchone()


def update_expense(expense_id, user_id, category_id, amount, expense_date, note=None):
    """
    Validate inputs and update an existing expense record for the user.
    Returns True if successfully updated, False if expense not found or unauthorized.
    """
    existing = get_expense_by_id(expense_id, user_id)
    if existing is None:
        return False

    float_amount, int_category_id, str_date, str_note = validate_expense_data(
        amount, category_id, expense_date, note
    )

    if sb.is_supabase_enabled():
        rows = sb.update(
            'expenses',
            {
                'category_id': int_category_id,
                'amount': float_amount,
                'expense_date': str_date,
                'note': str_note,
            },
            filters=[('id', f'eq.{int(expense_id)}'), ('user_id', f'eq.{int(user_id)}')],
        )
        invalidate_db_cache()
        return len(rows) > 0

    db = get_db()
    cursor = db.execute(
        """
        UPDATE expenses
        SET category_id = ?, amount = ?, expense_date = ?, note = ?
        WHERE id = ? AND user_id = ?
        """,
        (int_category_id, float_amount, str_date, str_note, expense_id, user_id)
    )
    db.commit()
    return cursor.rowcount > 0


def delete_expense(expense_id, user_id):
    """
    Delete an expense record strictly matching both id and user_id.
    Returns True if deleted, False if not found or unauthorized.
    """
    if sb.is_supabase_enabled():
        rows = sb.delete(
            'expenses',
            filters=[('id', f'eq.{int(expense_id)}'), ('user_id', f'eq.{int(user_id)}')],
        )
        invalidate_db_cache()
        return len(rows) > 0

    db = get_db()
    cursor = db.execute(
        "DELETE FROM expenses WHERE id = ? AND user_id = ?",
        (expense_id, user_id)
    )
    db.commit()
    return cursor.rowcount > 0


def _build_supabase_expense_filters(user_id, category_id=None, start_date=None, end_date=None):
    filters = [('user_id', f'eq.{int(user_id)}')]
    if category_id:
        try:
            filters.append(('category_id', f'eq.{int(category_id)}'))
        except (ValueError, TypeError):
            pass
    if start_date:
        filters.append(('expense_date', f'gte.{str(start_date).strip()}'))
    if end_date:
        filters.append(('expense_date', f'lte.{str(end_date).strip()}'))
    return filters


def get_expenses(user_id, category_id=None, start_date=None, end_date=None,
                 sort_by='date', sort_order='desc', limit=None, offset=None):
    """
    Query expenses for a user with dynamic filtering, sorting whitelist, and pagination.
    """
    if sb.is_supabase_enabled():
        filters = _build_supabase_expense_filters(user_id, category_id, start_date, end_date)
        sort_column_map = {
            'date': 'expense_date',
            'amount': 'amount',
            'created_at': 'created_at',
        }
        col = sort_column_map.get(sort_by, 'expense_date')
        direction = 'asc' if str(sort_order).lower() == 'asc' else 'desc'
        order = f"{col}.{direction},id.desc"
        cols = 'id,user_id,category_id,amount,expense_date,note,created_at,categories(name)'

        if limit is not None:
            rows = sb.select(
                'expenses',
                columns=cols,
                filters=filters,
                order=order,
                limit=int(limit),
                offset=int(offset) if offset is not None else None,
            )
        else:
            rows = sb.select_all('expenses', columns=cols, filters=filters, order=order)
        return [_flatten_expense_category(r) for r in rows]

    db = get_db()
    params = [user_id]
    query = [
        """
        SELECT e.id, e.user_id, e.category_id, e.amount, e.expense_date, e.note, e.created_at,
               c.name AS category_name
        FROM expenses e
        JOIN categories c ON e.category_id = c.id
        WHERE e.user_id = ?
        """
    ]

    if category_id:
        try:
            cid = int(category_id)
            query.append("AND e.category_id = ?")
            params.append(cid)
        except (ValueError, TypeError):
            pass

    if start_date:
        query.append("AND e.expense_date >= ?")
        params.append(str(start_date).strip())

    if end_date:
        query.append("AND e.expense_date <= ?")
        params.append(str(end_date).strip())

    sort_column_map = {
        'date': 'e.expense_date',
        'amount': 'e.amount',
        'created_at': 'e.created_at'
    }
    col = sort_column_map.get(sort_by, 'e.expense_date')
    order = 'ASC' if str(sort_order).lower() == 'asc' else 'DESC'

    query.append(f"ORDER BY {col} {order}, e.id DESC")

    if limit is not None:
        query.append("LIMIT ?")
        params.append(int(limit))
        if offset is not None:
            query.append("OFFSET ?")
            params.append(int(offset))

    sql = " ".join(query)
    cursor = db.execute(sql, params)
    return cursor.fetchall()


def get_expenses_summary(user_id, category_id=None, start_date=None, end_date=None):
    """
    Calculate summary aggregate metrics (count and total sum in INR)
    for filtered expenses of a user.
    """
    if sb.is_supabase_enabled():
        filters = _build_supabase_expense_filters(user_id, category_id, start_date, end_date)
        rows = sb.select_all('expenses', columns='amount', filters=filters)
        total_amount = sum(float(r['amount']) for r in rows)
        return {
            'total_count': len(rows),
            'total_amount': round(total_amount, 2),
        }

    db = get_db()
    params = [user_id]
    query = [
        """
        SELECT COUNT(*) AS total_count, COALESCE(SUM(amount), 0.0) AS total_amount
        FROM expenses
        WHERE user_id = ?
        """
    ]

    if category_id:
        try:
            cid = int(category_id)
            query.append("AND category_id = ?")
            params.append(cid)
        except (ValueError, TypeError):
            pass

    if start_date:
        query.append("AND expense_date >= ?")
        params.append(str(start_date).strip())

    if end_date:
        query.append("AND expense_date <= ?")
        params.append(str(end_date).strip())

    sql = " ".join(query)
    cursor = db.execute(sql, params)
    row = cursor.fetchone()
    return {
        'total_count': row['total_count'] if row else 0,
        'total_amount': round(row['total_amount'], 2) if row else 0.0
    }
