# BC1 — BetterCity EV Charging Financial Model

Production-ready Next.js application for EV charging infrastructure financial modeling.

## Architecture

```
/                    → Projects dashboard (create, view, duplicate, archive)
/project/[id]        → Full model editor (Inputs, Capital, Analysis, Deal Structure)
/funds               → Funds dashboard (create funds, group projects)
/fund/[id]           → Fund view (portfolio rollup, deal table, LP economics)
```

**Database:** Vercel Postgres (3 tables: projects, funds, fund_projects)
**Engine:** Pure JS financial calculations (IRR, NPV, DSCR, LCOC, Monte Carlo)
**Auto-save:** 2-second debounced save on every input change

## Quick Deploy to Vercel

### 1. Create Vercel Project

```bash
# Clone or copy this directory into a new repo
git init && git add . && git commit -m "initial"

# Push to GitHub
gh repo create bc1-app --public --push
```

### 2. Connect on Vercel

- Go to vercel.com → Import → select your repo
- Vercel auto-detects Next.js

### 3. Add Vercel Postgres

- In your Vercel project dashboard → Storage → Create Database → Postgres
- This auto-adds the `POSTGRES_URL` env variable

### 4. Run Database Setup

```bash
# Locally (with .env.local containing POSTGRES_URL from Vercel):
npm install
node lib/db-setup.js

# Or via Vercel CLI:
vercel env pull .env.local
node lib/db-setup.js
```

### 5. Deploy

```bash
vercel --prod
```

## Local Development

```bash
# Install dependencies
npm install

# Copy your Vercel Postgres URL to .env.local
echo "POSTGRES_URL=your_connection_string_here" > .env.local

# Setup database tables
node lib/db-setup.js

# Run dev server
npm run dev
```

Open http://localhost:3000

## Project Structure

```
bc1-app/
├── app/
│   ├── page.js                    # Projects dashboard
│   ├── layout.js                  # Root layout
│   ├── globals.css                # Tailwind + global styles
│   ├── project/[id]/page.js       # Project model editor
│   ├── fund/[id]/page.js          # Fund detail + rollup
│   ├── funds/page.js              # Funds dashboard
│   └── api/
│       ├── projects/
│       │   ├── route.js           # GET (list) / POST (create)
│       │   └── [id]/route.js      # GET / PATCH / POST (dup/archive) / DELETE
│       └── funds/
│           ├── route.js           # GET / POST
│           └── [id]/route.js      # GET / PATCH (+ add/remove deals) / DELETE
├── components/
│   ├── Nav.js                     # Top navigation
│   └── ModelEditor.js             # Full financial model UI
├── lib/
│   ├── engine.js                  # Financial calculations (IRR, NPV, runMini)
│   ├── defaults.js                # Default project inputs
│   ├── db.js                      # Database queries
│   └── db-setup.js                # Schema migration script
├── package.json
├── next.config.js
├── tailwind.config.js
└── postcss.config.js
```

## Key Features

### Project Level
- Full EV charging financial model (L2 + DCFC)
- Revenue: charging, plug-in fees, subscriptions, grid services
- Electricity: flat rate or TOU + demand charges
- CapEx: itemized hardware + soft costs
- Debt sizing: DSCR-constrained, amortization, DSRF
- Tax: ITC §30C, MACRS/bonus depreciation, NOL carryforward
- Returns: IRR, NPV, LCOC, break-even, payback
- Deal structure: sponsor equity split, preferred return, waterfall
- Monte Carlo simulation, sensitivity analysis, scenarios

### Fund Level
- Add/remove projects from funds
- Live portfolio rollup (weighted IRR, total equity, chargers)
- Fund economics (carry, hurdle, mgmt fee, GP commit)
- LP MOIC calculation
- Concentration limit warnings
- Click through to edit any deal

## Expanding the Model Editor

The `components/ModelEditor.js` contains a working scaffold of the model UI.
To port the full UI from the artifact version (`bc1-ev-model-v10.jsx`):

1. Copy the complete `useMemo` computation block (lines 507-1008)
2. Copy all page components (SummaryPage, ProjectPage, CapitalPage, ReturnsPage, SponsorPage)
3. Replace `useState` for inputs → use the prop-driven `set()` callback
4. Copy helper components (Chrt, Ring, TornadoBar) into ModelEditor.js

The financial engine (`lib/engine.js`) is already extracted and shared between
the model editor and the fund rollup calculations.

## Database Schema

### projects
| Column | Type | Description |
|--------|------|-------------|
| id | SERIAL PK | Auto-increment |
| name | VARCHAR(255) | Project name |
| description | TEXT | Site description |
| inputs | JSONB | All model inputs (~60 fields) |
| notes | JSONB | Assumption audit trail |
| share_periods | JSONB | Stepped revenue share config |
| bull_overrides | JSONB | Bull scenario overrides |
| bear_overrides | JSONB | Bear scenario overrides |
| status | VARCHAR(50) | 'active' or 'archived' |
| created_at | TIMESTAMPTZ | Auto |
| updated_at | TIMESTAMPTZ | Auto-updated on save |

### funds
| Column | Type | Description |
|--------|------|-------------|
| id | SERIAL PK | Auto-increment |
| name | VARCHAR(255) | Fund name |
| thesis | TEXT | Investment thesis |
| target_raise | NUMERIC | Target fund size |
| mgmt_fee | NUMERIC | Annual management fee % |
| carry | NUMERIC | Carried interest % |
| hurdle | NUMERIC | Hurdle rate % |
| gp_commit | NUMERIC | GP commitment % |
| fund_expenses | NUMERIC | Annual fund expenses $ |
| concentration_max | NUMERIC | Max single deal % |
| deployment_months | INTEGER | Capital deployment period |
| target_irr | NUMERIC | Target fund IRR |

### fund_projects
| Column | Type | Description |
|--------|------|-------------|
| fund_id | FK → funds | |
| project_id | FK → projects | |
| UNIQUE | (fund_id, project_id) | No duplicates |
