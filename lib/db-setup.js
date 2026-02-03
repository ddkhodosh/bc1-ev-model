// Run with: node lib/db-setup.js
// Requires POSTGRES_URL environment variable (from Vercel Postgres)

const { sql } = require('@vercel/postgres');

async function setup() {
  console.log('Setting up BC1 database...');

  // Projects table - each project is a full EV charging model
  await sql`
    CREATE TABLE IF NOT EXISTS projects (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255) NOT NULL DEFAULT 'New Project',
      description TEXT DEFAULT '',
      inputs JSONB NOT NULL DEFAULT '{}',
      notes JSONB DEFAULT '{}',
      share_periods JSONB DEFAULT '[]',
      bull_overrides JSONB DEFAULT '{}',
      bear_overrides JSONB DEFAULT '{}',
      status VARCHAR(50) DEFAULT 'active',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `;
  console.log('✓ projects table');

  // Funds table - a fund groups multiple projects
  await sql`
    CREATE TABLE IF NOT EXISTS funds (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255) NOT NULL DEFAULT 'New Fund',
      thesis TEXT DEFAULT '',
      target_raise NUMERIC DEFAULT 10000000,
      mgmt_fee NUMERIC DEFAULT 0.02,
      carry NUMERIC DEFAULT 0.20,
      hurdle NUMERIC DEFAULT 0.08,
      gp_commit NUMERIC DEFAULT 0.02,
      fund_expenses NUMERIC DEFAULT 100000,
      concentration_max NUMERIC DEFAULT 0.35,
      deployment_months INTEGER DEFAULT 18,
      target_irr NUMERIC DEFAULT 0.12,
      status VARCHAR(50) DEFAULT 'active',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `;
  console.log('✓ funds table');

  // Join table - which projects belong to which funds
  await sql`
    CREATE TABLE IF NOT EXISTS fund_projects (
      id SERIAL PRIMARY KEY,
      fund_id INTEGER REFERENCES funds(id) ON DELETE CASCADE,
      project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      added_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      UNIQUE(fund_id, project_id)
    );
  `;
  console.log('✓ fund_projects table');

  // Auto-update updated_at trigger
  await sql`
    CREATE OR REPLACE FUNCTION update_updated_at()
    RETURNS TRIGGER AS $$
    BEGIN
      NEW.updated_at = NOW();
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
  `;

  // Apply trigger to projects
  await sql`
    DROP TRIGGER IF EXISTS projects_updated_at ON projects;
    CREATE TRIGGER projects_updated_at
      BEFORE UPDATE ON projects
      FOR EACH ROW EXECUTE FUNCTION update_updated_at();
  `;

  // Apply trigger to funds
  await sql`
    DROP TRIGGER IF EXISTS funds_updated_at ON funds;
    CREATE TRIGGER funds_updated_at
      BEFORE UPDATE ON funds
      FOR EACH ROW EXECUTE FUNCTION update_updated_at();
  `;
  console.log('✓ triggers');

  console.log('\nDatabase setup complete!');
  process.exit(0);
}

setup().catch(err => {
  console.error('Setup failed:', err);
  process.exit(1);
});
