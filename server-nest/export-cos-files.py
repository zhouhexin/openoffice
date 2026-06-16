"""
Step 1 of migration: Export cos_files from SQLite to JSON
Run: python3 export-cos-files.py
"""
import sqlite3
import json
import os

db_path = os.path.join(os.path.dirname(__file__), '..', 'storage', 'openoffice.db')
db_path = os.path.normpath(db_path)

if not os.path.exists(db_path):
    print(f'❌ SQLite not found: {db_path}')
    exit(1)

conn = sqlite3.connect(db_path)
conn.row_factory = sqlite3.Row
cursor = conn.cursor()

# Users
cursor.execute('SELECT id, username FROM users')
users = {str(row['id']): row['username'] for row in cursor.fetchall()}
print(f'📋 SQLite users: {json.dumps(users, ensure_ascii=False)}')

# cos_files
cursor.execute('SELECT * FROM cos_files ORDER BY created_at DESC')
cos_files = []
for row in cursor.fetchall():
    cos_files.append({
        'id': row['id'],
        'user_id': str(row['user_id']),
        'username': users.get(str(row['user_id'])),
        'file_name': row['file_name'],
        'file_size': row['file_size'] or 0,
        'file_type': row['file_type'] or 'files',
        'cos_key': row['cos_key'],
        'cos_url': row['cos_url'],
        'space': row['space'] or 'personal',
        'mime_type': row['mime_type'] or 'application/octet-stream',
        'created_at': row['created_at'],
    })

conn.close()

out = os.path.join(os.path.dirname(__file__), 'cos_files_export.json')
with open(out, 'w', encoding='utf-8') as f:
    json.dump({'users': users, 'cos_files': cos_files}, f, ensure_ascii=False, indent=2)

print(f'✅ Exported {len(cos_files)} cos_files → cos_files_export.json')
for f in cos_files:
    print(f"  - {f['username']} / {f['file_name']} ({f['space']})")
