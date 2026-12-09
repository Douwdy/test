import { cpSync, chmodSync } from 'node:fs';
cpSync('src/db/migrations', 'dist/db/migrations', { recursive: true });
cpSync('src/admin/public', 'dist/admin/public', { recursive: true });
chmodSync('dist/index.js', 0o755);
