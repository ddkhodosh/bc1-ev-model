import { sql } from '@vercel/postgres';

// ═══ PROJECTS ═══

export async function getProjects() {
  const { rows } = await sql`
    SELECT id, name, description, status, 
           inputs->>'siteName' as site_name,
           inputs->>'currency' as currency,
           (inputs->>'numDedicated')::int + COALESCE((inputs->>'numCommunity')::int, 0) + COALESCE((inputs->>'numPublic')::int, 0) + COALESCE((inputs->>'numDCFC')::int, 0) as total_chargers,
           created_at, updated_at
    FROM projects 
    WHERE status = 'active'
    ORDER BY updated_at DESC
  `;
  return rows;
}

export async function getProject(id) {
  const { rows } = await sql`
    SELECT * FROM projects WHERE id = ${id}
  `;
  return rows[0] || null;
}

export async function createProject(name = 'New Project', description = '', inputs = {}) {
  const { rows } = await sql`
    INSERT INTO projects (name, description, inputs)
    VALUES (${name}, ${description}, ${JSON.stringify(inputs)})
    RETURNING id, name, description, created_at
  `;
  return rows[0];
}

export async function updateProject(id, { name, description, inputs, notes, share_periods, bull_overrides, bear_overrides }) {
  const sets = [];
  const vals = [id];
  let idx = 2;

  if (name !== undefined) { sets.push(`name = $${idx}`); vals.push(name); idx++; }
  if (description !== undefined) { sets.push(`description = $${idx}`); vals.push(description); idx++; }
  if (inputs !== undefined) { sets.push(`inputs = $${idx}::jsonb`); vals.push(JSON.stringify(inputs)); idx++; }
  if (notes !== undefined) { sets.push(`notes = $${idx}::jsonb`); vals.push(JSON.stringify(notes)); idx++; }
  if (share_periods !== undefined) { sets.push(`share_periods = $${idx}::jsonb`); vals.push(JSON.stringify(share_periods)); idx++; }
  if (bull_overrides !== undefined) { sets.push(`bull_overrides = $${idx}::jsonb`); vals.push(JSON.stringify(bull_overrides)); idx++; }
  if (bear_overrides !== undefined) { sets.push(`bear_overrides = $${idx}::jsonb`); vals.push(JSON.stringify(bear_overrides)); idx++; }

  if (sets.length === 0) return null;

  // Use raw query for dynamic SET clause
  const query = `UPDATE projects SET ${sets.join(', ')} WHERE id = $1 RETURNING id, updated_at`;
  const { rows } = await sql.query(query, vals);
  return rows[0];
}

export async function duplicateProject(id) {
  const original = await getProject(id);
  if (!original) return null;
  
  const { rows } = await sql`
    INSERT INTO projects (name, description, inputs, notes, share_periods, bull_overrides, bear_overrides)
    VALUES (
      ${original.name + ' (Copy)'},
      ${original.description},
      ${JSON.stringify(original.inputs)},
      ${JSON.stringify(original.notes)},
      ${JSON.stringify(original.share_periods)},
      ${JSON.stringify(original.bull_overrides)},
      ${JSON.stringify(original.bear_overrides)}
    )
    RETURNING id, name
  `;
  return rows[0];
}

export async function archiveProject(id) {
  await sql`UPDATE projects SET status = 'archived' WHERE id = ${id}`;
}

export async function deleteProject(id) {
  await sql`DELETE FROM projects WHERE id = ${id}`;
}

// ═══ FUNDS ═══

export async function getFunds() {
  const { rows } = await sql`
    SELECT f.*, 
           COUNT(fp.project_id) as deal_count,
           COALESCE(SUM(
             (p.inputs->>'numDedicated')::int + 
             COALESCE((p.inputs->>'numCommunity')::int, 0) + 
             COALESCE((p.inputs->>'numPublic')::int, 0) + 
             COALESCE((p.inputs->>'numDCFC')::int, 0)
           ), 0) as total_chargers
    FROM funds f
    LEFT JOIN fund_projects fp ON f.id = fp.fund_id
    LEFT JOIN projects p ON fp.project_id = p.id
    WHERE f.status = 'active'
    GROUP BY f.id
    ORDER BY f.updated_at DESC
  `;
  return rows;
}

export async function getFund(id) {
  const { rows: fundRows } = await sql`
    SELECT * FROM funds WHERE id = ${id}
  `;
  const fund = fundRows[0];
  if (!fund) return null;

  // Get associated projects
  const { rows: projects } = await sql`
    SELECT p.* FROM projects p
    JOIN fund_projects fp ON p.id = fp.project_id
    WHERE fp.fund_id = ${id}
    ORDER BY p.name
  `;

  return { ...fund, projects };
}

export async function createFund(name = 'New Fund', thesis = '') {
  const { rows } = await sql`
    INSERT INTO funds (name, thesis)
    VALUES (${name}, ${thesis})
    RETURNING id, name, created_at
  `;
  return rows[0];
}

export async function updateFund(id, updates) {
  const sets = [];
  const vals = [id];
  let idx = 2;

  const fields = ['name', 'thesis', 'target_raise', 'mgmt_fee', 'carry', 'hurdle', 
                   'gp_commit', 'fund_expenses', 'concentration_max', 'deployment_months', 'target_irr'];
  
  for (const field of fields) {
    if (updates[field] !== undefined) {
      sets.push(`${field} = $${idx}`);
      vals.push(updates[field]);
      idx++;
    }
  }

  if (sets.length === 0) return null;
  const query = `UPDATE funds SET ${sets.join(', ')} WHERE id = $1 RETURNING id, updated_at`;
  const { rows } = await sql.query(query, vals);
  return rows[0];
}

export async function addProjectToFund(fundId, projectId) {
  try {
    await sql`
      INSERT INTO fund_projects (fund_id, project_id)
      VALUES (${fundId}, ${projectId})
      ON CONFLICT (fund_id, project_id) DO NOTHING
    `;
    return true;
  } catch (e) {
    return false;
  }
}

export async function removeProjectFromFund(fundId, projectId) {
  await sql`DELETE FROM fund_projects WHERE fund_id = ${fundId} AND project_id = ${projectId}`;
}

export async function deleteFund(id) {
  await sql`DELETE FROM funds WHERE id = ${id}`;
}
