/**
 * Gives the admin role to an existing customer account.
 * Register the account on the website first, then run:
 *
 *   npm run admin:grant -- someone@example.com
 *
 * There is no built-in admin password. The script only changes the role.
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const { pool, closePostgres } = require('../config/postgresql');

(async () => {
  const email = (process.argv[2] || '').trim().toLowerCase();
  const revoke = process.argv.includes('--revoke');
  if (!email) {
    console.error('Usage: npm run admin:grant -- <email> [--revoke]');
    process.exitCode = 1;
    return closePostgres();
  }
  try {
    const { rows } = await pool.query(
      `UPDATE customers SET role = $2 WHERE LOWER(email) = $1 RETURNING customer_id, name, email, role`,
      [email, revoke ? 'customer' : 'admin']
    );
    if (rows.length === 0) {
      console.error(`No customer with email ${email}. Register on the website first.`);
      process.exitCode = 1;
    } else {
      console.log(`Customer ${rows[0].customer_id} (${rows[0].email}) now has role "${rows[0].role}".`);
      console.log('Sign out and sign in again to get a token with the new role.');
    }
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    await closePostgres();
  }
})();
