# DaddyMonarch Employees Portal

Cloudflare Worker + D1. Passwords are stored only as salted PBKDF2-SHA256 hashes (100,000 iterations). First visit to /admin/setup creates the admin account, then that page closes. Admin adds employees by email + temporary password at /admin. Employees sign in at /login.
