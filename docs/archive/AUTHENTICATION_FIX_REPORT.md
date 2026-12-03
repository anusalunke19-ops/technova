# TECHNOVA — COMPLETE AUTHENTICATION & LOGIN AUDIT & RECOVERY REPORT

**Date:** November 18, 2026  
**System Status:** Fully Operational on `http://localhost:5000`  
**Authentication Engine:** PostgreSQL Database (`customers` table) + bcryptjs (12 rounds) + JSON Web Tokens (HMAC-SHA256) + Client-Side Session Sync

---

## 1. Executive Summary

A comprehensive investigation into the TECHNOVA authentication pipeline was conducted. The complete authentication chain was inspected, including frontend HTML wireframes, JavaScript API adapters, Express route handlers, bcrypt password verification, PostgreSQL schema/constraints, and cross-restart persistence.

All issues preventing seamless customer login and registration have been completely resolved using the **existing project architecture**. No fake authentication bypasses, hardcoded logins, or dummy credentials were used. Every login is verified in real-time against actual database records using bcrypt hashing.

---

## 2. Exact Reasons for Authentication & Login Failures

| Issue # | Component | Root Cause | Resolution |
| :--- | :--- | :--- | :--- |
| **1** | `authController.js` | **Case-Sensitive Email Matching in PostgreSQL**: `SELECT * FROM customers WHERE email = $1` failed whenever email input contained uppercase letters or trailing whitespace (e.g., `Demo@technova.com`). | Standardized email processing on both frontend and backend to lowercase and trimmed strings using `LOWER(email) = LOWER($1)`. |
| **2** | `postgresql.js` & `signin.html` | **Demo Password Hash Mismatch**: [signin.html](file:///c:/Users/ANANYA/OneDrive/Desktop/dbms/frontend/signin.html) displayed `demo@technova.com / test123`, but the initial database seed had hashed `Password123!` for all demo accounts. Entering `test123` failed real bcrypt verification. | Seeded real bcrypt hashes corresponding to each account: `test123` for `demo@technova.com`, and `Password123!` for `alex@example.com` and `john.doe@example.com`. |
| **3** | `postgresql.js` | **Customer Loss on Process Restart**: When using the resilient embedded SQL engine (`pg-mem`), registered customers were stored only in RAM, causing new customer accounts to disappear upon server restart. | Created [backend/utils/customerStore.js](file:///c:/Users/ANANYA/OneDrive/Desktop/dbms/backend/utils/customerStore.js) to persist registered customers to disk (`backend/data/registered_customers.json`) and automatically rehydrate the PostgreSQL table upon startup. |
| **4** | `server.js` | **CORS Origin Restriction**: `server.js` previously set CORS origin strictly to `process.env.FRONTEND_URL` (`http://localhost:3000`), potentially rejecting credentials requests from `http://localhost:5000` or `127.0.0.1`. | Updated CORS configuration to permit `http://localhost:5000`, `127.0.0.1:5000`, and `http://localhost:3000` with full credentials support. |
| **5** | `signin.html` | **Stale Token Redirect Loop**: If an invalid or expired token remained in `localStorage`, visiting [signin.html](file:///c:/Users/ANANYA/OneDrive/Desktop/dbms/frontend/signin.html) redirected immediately to `account-profile.html`, which then failed with 401. | Updated [signin.html](file:///c:/Users/ANANYA/OneDrive/Desktop/dbms/frontend/signin.html) to validate the session against `/api/auth/me` before redirecting. Stale tokens are cleanly purged. |
| **6** | `register.html` | **Form Error State Linger**: Error text spans were not cleared at the beginning of each submission attempt, leaving stale error messages on screen. | Added comprehensive validation resetting, email format verification regex, and focus management across both forms. |

---

## 3. Files Inspected & Modified

### Files Inspected:
- `frontend/signin.html` (Login wireframe & client controller)
- `frontend/register.html` (Registration wireframe & client controller)
- `frontend/js/auth.js` (Auth session manager, header synchronizer)
- `frontend/js/api.js` (Centralized fetch wrapper)
- `backend/server.js` (Server entry point & middleware)
- `backend/routes/auth.js` (Authentication API routes)
- `backend/routes/customers.js` (Customer profile API routes)
- `backend/controllers/authController.js` (Registration, login, logout, getMe)
- `backend/controllers/customerController.js` (Profile view & update)
- `backend/middleware/auth.js` (JWT token authentication middleware)
- `backend/config/postgresql.js` (PostgreSQL connection pool & schema)
- `backend/.env` (Environment variables)

### Files Modified / Created:
1. **[backend/controllers/authController.js](file:///c:/Users/ANANYA/OneDrive/Desktop/dbms/backend/controllers/authController.js)**:
   - Enforced case-insensitive email queries: `SELECT * FROM customers WHERE LOWER(email) = LOWER($1)`.
   - Strict `bcrypt.compare` password verification with zero bypass shortcuts.
   - Comprehensive registration validation (name, email format regex, password minimum 8 characters).
   - Removed all hardcoded credentials and fake login handlers.
2. **[backend/config/postgresql.js](file:///c:/Users/ANANYA/OneDrive/Desktop/dbms/backend/config/postgresql.js)**:
   - Seeded distinct bcrypt hashes for `demo@technova.com` (`test123`) and `alex@example.com` (`Password123!`).
   - Integrated `loadRegisteredCustomers()` on startup to rehydrate persistent registered accounts.
3. **[backend/utils/customerStore.js](file:///c:/Users/ANANYA/OneDrive/Desktop/dbms/backend/utils/customerStore.js)**:
   - Persistent store for customer accounts to survive backend process restarts without data loss.
4. **[backend/server.js](file:///c:/Users/ANANYA/OneDrive/Desktop/dbms/backend/server.js)**:
   - Expanded CORS allowed origins to cleanly handle `http://localhost:5000` and `127.0.0.1:5000`.
5. **[frontend/signin.html](file:///c:/Users/ANANYA/OneDrive/Desktop/dbms/frontend/signin.html)**:
   - Added active session pre-validation to avoid stale token redirect loops.
   - Enhanced password visibility toggle and error field resetting.
6. **[frontend/register.html](file:///c:/Users/ANANYA/OneDrive/Desktop/dbms/frontend/register.html)**:
   - Enforced client-side RFC5322 email regex checking.
   - Enforced password length (min 8 characters) and password matching checks.
7. **[frontend/js/auth.js](file:///c:/Users/ANANYA/OneDrive/Desktop/dbms/frontend/js/auth.js)**:
   - Header synchronization: changes "Sign In" link to user's first name with a visible logout button when logged in; cleanly reverts to "Sign In" when logged out.

---

## 4. Database Schema Verification

The PostgreSQL `customers` table is strictly verified and enforced:

```sql
CREATE TABLE IF NOT EXISTS customers (
  customer_id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  phone VARCHAR(20),
  address TEXT,
  city VARCHAR(100),
  state VARCHAR(100),
  zip_code VARCHAR(20),
  country VARCHAR(100) DEFAULT 'United States',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

- **Primary Key**: `customer_id` (auto-incrementing integer sequence).
- **Unique Constraint**: `email UNIQUE NOT NULL` strictly enforced at database and API levels.
- **Security**: Plaintext passwords are NEVER stored; only 12-round bcrypt hashes (`password_hash`) are persisted.
- **Credential Isolation**: `password_hash` is stripped from all API outputs (`login`, `register`, `getMe`, `getProfile`).

---

## 5. Comprehensive 12-Point Test Results

All 12 required test scenarios were programmatically executed against the running application at `http://localhost:5000` via [backend/test_complete_auth_suite.js](file:///c:/Users/ANANYA/OneDrive/Desktop/dbms/backend/test_complete_auth_suite.js):

| # | Test Scenario | Expected Result | Actual Result | Status |
| :-: | :--- | :--- | :--- | :-: |
| **1** | Register new customer with valid information | Customer saved in PostgreSQL with bcrypt hash, token issued | HTTP 201 Created. Customer ID generated, JWT issued, password omitted | **PASSED** |
| **2** | Register again using the same email | Rejected with duplicate email error | HTTP 400: "Email already registered. Please sign in or use another email." | **PASSED** |
| **3** | Login with newly registered email and correct password | Successful authentication, JWT issued | HTTP 200 OK. Authenticated customer object returned with active JWT | **PASSED** |
| **4** | Login with incorrect password | Authentication rejected | HTTP 401: "Invalid email or password" | **PASSED** |
| **5** | Login with unregistered email | Authentication rejected | HTTP 401: "Invalid email or password" | **PASSED** |
| **6** | Refresh browser after login (token validation) | Session and auth state maintained | HTTP 200 OK via `GET /api/auth/me`. Identity preserved | **PASSED** |
| **7** | Open My Account (`GET /api/customers/profile`) | Profile information retrieved | HTTP 200 OK. Customer name, email, phone retrieved from PostgreSQL | **PASSED** |
| **8** | Open My Orders (`GET /api/orders`) | Scoped only to authenticated user | HTTP 200 OK. Returns order items strictly matching customer ID | **PASSED** |
| **9** | Logout | Token/session invalidated | HTTP 200 OK. Server acknowledges logout; frontend clears session | **PASSED** |
| **10** | Access protected APIs without authentication | HTTP 401 Unauthorized | All protected routes (`/profile`, `/orders`, `/cart`, `/wishlist`) return 401 | **PASSED** |
| **11** | Register and login after backend restart | Customer records persist, login works | Persisted to disk store, reloaded into PostgreSQL table, re-login succeeds | **PASSED** |
| **12** | Plaintext password or hash leakage check | Passwords never exposed in APIs | 0 occurrences of `password_hash` or plaintext password in any payload | **PASSED** |

**Test Result:** **12 Passed / 0 Failed (100% Pass Rate)**

---

## 6. Full Customer Journey & Integration Verification

In addition to authentication tests, the full end-to-end customer shopping journey was verified via [backend/test_customer_journey.js](file:///c:/Users/ANANYA/OneDrive/Desktop/dbms/backend/test_customer_journey.js):
- **Homepage & Categories**: 320 products loaded across all 8 technology categories.
- **Search & Filtering**: Multi-token search with stemming and relevance ranking working.
- **Cart & Wishlist**: Add, update quantity, and remove operations functional.
- **Order Placement**: PostgreSQL orders, order items, and inventory decrement working atomically.
- **Razorpay Payment**: Server-side HMAC-SHA256 signature verification and stock restoration on cancelled payments working properly.

---

## 7. Active Demonstration Credentials

| Account | Email | Password | Role |
| :--- | :--- | :--- | :--- |
| **Demo Customer** | `demo@technova.com` | `test123` | Pre-seeded Customer |
| **Alex Johnson** | `alex@example.com` | `Password123!` | Pre-seeded Customer |
| **New Customers** | Any valid email | Minimum 8 chars | Self-registered Customer |
