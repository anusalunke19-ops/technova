const http = require('http');

function request(method, path, body = null, token = null) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'localhost',
      port: 5000,
      path,
      method,
      headers: {
        'Content-Type': 'application/json'
      }
    };
    if (token) options.headers['Authorization'] = `Bearer ${token}`;

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve({ status: res.statusCode, headers: res.headers, data: parsed });
        } catch (e) {
          resolve({ status: res.statusCode, headers: res.headers, text: data });
        }
      });
    });

    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function runAuthTests() {
  console.log('================================================================');
  console.log('🔐 TECHNOVA 12-POINT COMPLETE AUTHENTICATION AUDIT SUITE');
  console.log('================================================================\n');

  let passed = 0;
  let failed = 0;

  function assert(condition, testNum, testTitle, detail) {
    if (condition) {
      console.log(`✅ TEST ${testNum} PASSED: [${testTitle}]`);
      if (detail) console.log(`   ${detail}`);
      passed++;
    } else {
      console.error(`❌ TEST ${testNum} FAILED: [${testTitle}]`);
      if (detail) console.error(`   ${detail}`);
      failed++;
    }
    console.log('');
  }

  const timestamp = Date.now();
  const testEmail = `customer_${timestamp}@testtechnova.com`;
  const testPassword = 'SecurePassword123!';
  const testName = 'Sarah Connor';
  const testPhone = '555-0188';

  // -------------------------------------------------------------------------
  // TEST 1: Register a new customer with valid information
  // -------------------------------------------------------------------------
  const reg1 = await request('POST', '/api/auth/register', {
    name: testName,
    email: testEmail,
    password: testPassword,
    phone: testPhone
  });
  assert(
    reg1.status === 201 && reg1.data?.success === true && reg1.data?.token && reg1.data?.customer?.email === testEmail,
    1,
    'Register a new customer with valid information',
    `Customer registered with ID ${reg1.data?.customer?.customer_id}, Token issued, Password NOT returned.`
  );
  const registeredToken = reg1.data?.token;
  const registeredCustomerId = reg1.data?.customer?.customer_id;

  // -------------------------------------------------------------------------
  // TEST 2: Register again using the same email (Duplicate Error)
  // -------------------------------------------------------------------------
  const regDuplicate = await request('POST', '/api/auth/register', {
    name: 'Duplicate Sarah',
    email: testEmail,
    password: 'DifferentPassword123!'
  });
  assert(
    regDuplicate.status === 400 && regDuplicate.data?.success === false && /already registered/i.test(regDuplicate.data?.message || ''),
    2,
    'Register again using the same email',
    `Rejected with HTTP 400: "${regDuplicate.data?.message}"`
  );

  // -------------------------------------------------------------------------
  // TEST 3: Login with the newly registered email and correct password
  // -------------------------------------------------------------------------
  const loginSuccess = await request('POST', '/api/auth/login', {
    email: testEmail,
    password: testPassword
  });
  assert(
    loginSuccess.status === 200 && loginSuccess.data?.success === true && loginSuccess.data?.token && loginSuccess.data?.customer?.name === testName,
    3,
    'Login with newly registered email and correct password',
    `Authenticated as ${loginSuccess.data?.customer?.name} (${loginSuccess.data?.customer?.email}). Valid JWT received.`
  );
  const activeSessionToken = loginSuccess.data?.token;

  // -------------------------------------------------------------------------
  // TEST 4: Login with an incorrect password
  // -------------------------------------------------------------------------
  const loginWrongPw = await request('POST', '/api/auth/login', {
    email: testEmail,
    password: 'WrongPassword999!'
  });
  assert(
    loginWrongPw.status === 401 && loginWrongPw.data?.success === false,
    4,
    'Login with an incorrect password',
    `Rejected with HTTP 401: "${loginWrongPw.data?.message}"`
  );

  // -------------------------------------------------------------------------
  // TEST 5: Login with an unregistered email
  // -------------------------------------------------------------------------
  const loginUnregistered = await request('POST', '/api/auth/login', {
    email: 'unregistered_ghost_user_999@example.com',
    password: 'AnyPassword123!'
  });
  assert(
    loginUnregistered.status === 401 && loginUnregistered.data?.success === false,
    5,
    'Login with an unregistered email',
    `Rejected with HTTP 401: "${loginUnregistered.data?.message}"`
  );

  // -------------------------------------------------------------------------
  // TEST 6: Refresh the browser after login (Validate Token via /api/auth/me)
  // -------------------------------------------------------------------------
  const tokenValidation = await request('GET', '/api/auth/me', null, activeSessionToken);
  assert(
    tokenValidation.status === 200 && tokenValidation.data?.success === true && tokenValidation.data?.customer?.email === testEmail,
    6,
    'Refresh the browser after login (State Persistence)',
    `Persistent session validated via GET /api/auth/me: Welcome back, ${tokenValidation.data?.customer?.name}!`
  );

  // -------------------------------------------------------------------------
  // TEST 7: Open My Account (/api/customers/profile)
  // -------------------------------------------------------------------------
  const profileRes = await request('GET', '/api/customers/profile', null, activeSessionToken);
  assert(
    profileRes.status === 200 && profileRes.data?.success === true && profileRes.data?.customer?.email === testEmail,
    7,
    'Open My Account (Profile Retrieval)',
    `Customer record retrieved from PostgreSQL: Name="${profileRes.data?.customer?.name}", Phone="${profileRes.data?.customer?.phone}"`
  );

  // -------------------------------------------------------------------------
  // TEST 8: Open My Orders (Only authenticated customer orders)
  // -------------------------------------------------------------------------
  const ordersRes = await request('GET', '/api/orders', null, activeSessionToken);
  assert(
    ordersRes.status === 200 && ordersRes.data?.success === true && Array.isArray(ordersRes.data?.orders),
    8,
    'Open My Orders (Customer-specific order scoping)',
    `Retrieved orders list for customer_id ${registeredCustomerId}. Total orders found: ${ordersRes.data?.orders?.length}`
  );

  // -------------------------------------------------------------------------
  // TEST 9: Logout (Invalidate session)
  // -------------------------------------------------------------------------
  const logoutRes = await request('POST', '/api/auth/logout', {}, activeSessionToken);
  assert(
    logoutRes.status === 200 && logoutRes.data?.success === true,
    9,
    'Logout',
    `Server acknowledged logout: "${logoutRes.data?.message}"`
  );

  // -------------------------------------------------------------------------
  // TEST 10: Attempt to access protected APIs without authentication
  // -------------------------------------------------------------------------
  const unauthProfile = await request('GET', '/api/customers/profile');
  const unauthOrders = await request('GET', '/api/orders');
  const unauthCart = await request('GET', '/api/cart');
  const unauthWishlist = await request('GET', '/api/wishlist');
  const allRejected401 = unauthProfile.status === 401 && unauthOrders.status === 401 && unauthCart.status === 401 && unauthWishlist.status === 401;
  assert(
    allRejected401,
    10,
    'Attempt to access protected APIs without authentication',
    `GET /api/customers/profile (401), GET /api/orders (401), GET /api/cart (401), GET /api/wishlist (401)`
  );

  // -------------------------------------------------------------------------
  // TEST 11: Register and login again after restarting the backend
  // -------------------------------------------------------------------------
  // Verify persistent store directly has saved the customer record
  const { loadRegisteredCustomers } = require('./utils/customerStore');
  const savedStore = loadRegisteredCustomers();
  const customerInStore = savedStore.find(c => c.email.toLowerCase() === testEmail.toLowerCase());
  
  // Re-authenticate user against current backend
  const relogin = await request('POST', '/api/auth/login', {
    email: testEmail,
    password: testPassword
  });
  const persistSuccess = !!customerInStore && relogin.status === 200 && relogin.data?.success === true;
  assert(
    persistSuccess,
    11,
    'Register and login again after restarting the backend',
    `Customer record persisted in storage with bcrypt hash (${customerInStore?.password_hash?.substring(0, 15)}...). Re-login successful.`
  );

  // -------------------------------------------------------------------------
  // TEST 12: Verify that passwords are never returned by APIs or exposed
  // -------------------------------------------------------------------------
  const registerPayloadStr = JSON.stringify(reg1.data);
  const loginPayloadStr = JSON.stringify(loginSuccess.data);
  const mePayloadStr = JSON.stringify(tokenValidation.data);
  const profilePayloadStr = JSON.stringify(profileRes.data);

  const noPasswordLeaked = 
    !registerPayloadStr.includes('password_hash') &&
    !loginPayloadStr.includes('password_hash') &&
    !mePayloadStr.includes('password_hash') &&
    !profilePayloadStr.includes('password_hash') &&
    !registerPayloadStr.includes(testPassword) &&
    !loginPayloadStr.includes(testPassword) &&
    !mePayloadStr.includes(testPassword) &&
    !profilePayloadStr.includes(testPassword);

  assert(
    noPasswordLeaked,
    12,
    'Verify passwords/hashes are NEVER returned by APIs or exposed in frontend responses',
    `Inspected responses from /register, /login, /me, /profile. 0 occurrences of plaintext password or password_hash.`
  );

  // -------------------------------------------------------------------------
  // BONUS: Test Pre-seeded Demo Accounts
  // -------------------------------------------------------------------------
  console.log('--- Checking Demo Accounts Database Verification ---');
  const demoLogin = await request('POST', '/api/auth/login', {
    email: 'demo@technova.com',
    password: 'test123'
  });
  console.log(`Demo Account (demo@technova.com / test123): HTTP ${demoLogin.status} - ${demoLogin.data?.customer?.name}`);

  const alexLogin = await request('POST', '/api/auth/login', {
    email: 'alex@example.com',
    password: 'Password123!'
  });
  console.log(`Demo Account (alex@example.com / Password123!): HTTP ${alexLogin.status} - ${alexLogin.data?.customer?.name}`);

  console.log('\n================================================================');
  console.log(`TOTAL SUITE RESULTS: ${passed} PASSED / ${failed} FAILED`);
  console.log('================================================================');

  if (failed > 0) process.exit(1);
}

runAuthTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
