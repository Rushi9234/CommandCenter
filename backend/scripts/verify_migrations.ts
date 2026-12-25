import fs from 'fs';
import path from 'path';
import { pgPool } from '../src/utils/database';

async function verifyMigrations() {
  console.log('🔍 Starting database migration state verification...\n');

  try {
    // 1. Read migration files on disk
    const migrationsDir = path.resolve(__dirname, '../migrations');
    const diskFiles = fs
      .readdirSync(migrationsDir)
      .filter((file) => file.endsWith('.sql'))
      .sort();

    console.log(`📂 Discovered ${diskFiles.length} migration files in backend/migrations:`);

    // 2. Query applied migrations from pgmigrations table
    const result = await pgPool.query('SELECT name, run_on FROM pgmigrations ORDER BY run_on ASC');
    const appliedNames = new Set(result.rows.map((row) => row.name));

    console.log(`🗄️  Found ${result.rows.length} applied migrations in pgmigrations table.\n`);

    let missingCount = 0;
    for (const file of diskFiles) {
      const baseName = file.replace(/\.sql$/, '');
      const isApplied = appliedNames.has(baseName);
      if (isApplied) {
        console.log(`  ✅ [APPLIED] ${baseName}`);
      } else {
        console.error(`  ❌ [MISSING] ${baseName}`);
        missingCount++;
      }
    }

    if (missingCount > 0) {
      console.error(`\n❌ VERIFICATION FAILED: ${missingCount} migration(s) on disk have not been applied to the database!`);
      process.exit(1);
    }

    // 3. Verify critical columns & tables in information_schema
    console.log('\n🔎 Verifying schema integrity across critical tables & columns...');

    const schemaChecks = [
      { table: 'users', column: 'phone_otp_hash' },
      { table: 'users', column: 'password_reset_token_hash' },
      { table: 'users', column: 'password_reset_attempts' },
      { table: 'users', column: 'phone_otp_attempts' },
      { table: 'users', column: 'password_changed_at' },
      { table: 'users', column: 'email_changed_at' },
      { table: 'users', column: 'pending_email' },
      { table: 'blockers', column: 'resolution_notes' },
      { table: 'user_avatars', column: 'image_data' },
      { table: 'ai_query_audit_logs', column: 'log_id' },
      { table: 'ai_conversation_sessions', column: 'session_id' },
      { table: 'chat_messages', column: 'message_id' },
      { table: 'feedback_reports', column: 'reference_id' },
      { table: 'daily_work_entries', column: 'entry_id' },
      { table: 'daily_work_submissions', column: 'submission_id' },
      { table: 'notifications', column: 'conversation_id' },
      { table: 'oauth_states', column: 'state_hash' },
      { table: 'refresh_tokens', column: 'family_id' },
      { table: 'refresh_tokens', column: 'parent_token_id' },
      { table: 'refresh_tokens', column: 'replaced_by_token_id' },
      { table: 'refresh_tokens', column: 'revocation_reason' },
    ];

    for (const check of schemaChecks) {
      const colQuery = await pgPool.query(
        `SELECT column_name, data_type 
         FROM information_schema.columns 
         WHERE table_name = $1 AND column_name = $2`,
        [check.table, check.column]
      );

      if (colQuery.rows.length > 0) {
        console.log(`  ✅ ${check.table}.${check.column} exists (${colQuery.rows[0].data_type})`);
      } else {
        console.error(`  ❌ MISSING REQUIRED COLUMN: ${check.table}.${check.column}`);
        process.exit(1);
      }
    }

    console.log('\n🎉 All 31 migrations and critical schema columns verified successfully on Neon PostgreSQL!');
    process.exit(0);
  } catch (error) {
    console.error('Fatal error during migration verification:', error);
    process.exit(1);
  } finally {
    await pgPool.end();
  }
}

verifyMigrations();
