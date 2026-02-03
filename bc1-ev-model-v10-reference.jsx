import { useState, useMemo, useCallback, useEffect } from "react";

function calcIRR(cf, guess = 0.1) {
  let r = guess;
  for (let i = 0; i < 200; i++) {
    let npv = 0, dn = 0;
    for (let t = 0; t < cf.length; t++) { const d = Math.pow(1 + r, t); npv += cf[t] / d; dn -= t * cf[t] / Math.pow(1 + r, t + 1); }
    if (Math.abs(dn) < 1e-12) break;
    const nr = r - npv / dn;
    if (Math.abs(nr - r) < 1e-7) return nr;
    r = nr;
  }
  return r;
}

function calcNPV(cf, rate) {
  let npv = 0;
  for (let t = 0; t < cf.length; t++) npv += cf[t] / Math.pow(1 + rate, t);
  return npv;
}

// Electricity cost calculator — supports flat $/MWh or TOU + Demand
function calcPowerCost(i, monthlyKWh, yr) {
  const pe = Math.pow(1 + i.powerCostEsc, yr);
  if (i.rateStructure === "flat") {
    return monthlyKWh * (i.basePowerCost / 1000) * 12 * pe;
  }
  // TOU + Demand structure
  const annKWh = monthlyKWh * 12;
  const offPct = i.offPeakPct;
  const superPeakPct = 0.05 * (1 - offPct); // ~5% of non-offpeak hours are super peak (summer 2-6pm M-F, Jun-Sep)
  const peakPct = 1 - offPct - superPeakPct;
  // Energy charges
  const energyCost = annKWh * (offPct * i.offPeakRate + peakPct * i.peakRate + superPeakPct * i.superPeakRate) * pe;
  // Peak demand kW — if user set to 0, auto-estimate from connected load × coincidence factor
  const tc = i.numDedicated + i.numCommunity + i.numPublic;
  const connectedKW = tc * i.capacityKW;
  const peakKW = i.peakDemandKW > 0 ? i.peakDemandKW : connectedKW * 0.4; // 40% coincidence default
  // Demand charges — summer (4 months) + winter (8 months)
  const phaseInMult = { none: 1.0, tier1: 0.25, tier2: 0.50, tier3: 0.75, tier4: 0.90 }[i.evPhaseIn] || 1.0;
  const demandCost = peakKW * (i.demandChargeSummer * 4 + i.demandChargeWinter * 8) * phaseInMult * pe;
  // Customer charge
  const custCost = i.customerCharge * 12 * pe;
  return energyCost + demandCost + custCost;
}

// Compact model runner for sensitivity & scenarios — returns key metrics from raw inputs
function runMini(i) {
  const tc = i.numDedicated + i.numCommunity + i.numPublic;
  const yrs = i.operationalLife;
  const meD = i.numDedicated * i.capacityKW * i.sessionsPerMonth * i.hoursPerSession;
  const meC = i.numCommunity * i.capacityKW * i.sessionsPerMonth * i.hoursPerSession;
  const meP = i.numPublic * i.capacityKW * i.sessionsPerMonth * i.hoursPerSession;
  const meT = meD + meC + meP; const capKW = tc * i.capacityKW;
  const devEx = i.projectMgmt + i.permitting + i.sitePlanning + i.designEng;
  const hard = i.conductors + i.primaryWiring + i.panels + i.meterPan + i.switchGear + i.extraMaterials + i.firestop + i.extraHours;
  const dcfcCx = (i.numDCFC || 0) * (i.dcfcCostPerUnit || 85000);
  const cost = devEx + hard + hard * i.contingencyPct + dcfcCx + (i.interconnectionCost || 0);
  const conMo = i.constructionMonths || 0;
  const cRate = i.useConstFin ? (i.constFinRate || i.interestRate) : i.interestRate;
  const idc = conMo > 0 ? cost * (cRate / 12) * (conMo / 2) : 0;
  const totalProjectCost = cost + idc;
  const wcr = i.workingCapitalReserve || 0;
  const rebate = i.numDedicated * i.directRebatePerCharger;
  const dcfcAnnKWh = (i.numDCFC || 0) * (i.dcfcSessionsPerDay || 0) * (i.dcfcKWhPerSession || 0) * 365;
  const cfs = [-totalProjectCost]; const revs = [0]; const ebitdas = [0]; const opexs = [0];
  let totalKWh = 0, cum = -totalProjectCost;
  for (let yr = 1; yr <= yrs; yr++) {
    const deg = Math.pow(1 - (i.degradationRate || 0), yr);
    const e = Math.pow(1 + i.utilizationGrowthRate, yr) * deg, pe = Math.pow(1 + i.powerCostEsc, yr);
    const re = Math.pow(1 + (i.revenueEsc || 0), yr);
    const seasonF = i.seasonality ? (1 - (i.winterUtilDrop || 0) * (4 / 12)) : 1;
    const rampMo = i.rampMonths || 0;
    let rampF = 1;
    if (rampMo > 0 && yr === 1) {
      const rY = rampMo / 12;
      rampF = rY >= 1 ? ((i.rampStartPct || 0.3) + 1) / 2 : rY * (((i.rampStartPct || 0.3) + 1) / 2) + (1 - rY);
    }
    const cR = meT * (i.chargingPrice / 1000) * 12 * e * rampF * re * seasonF;
    const pR = (i.numDedicated * i.sessionsPerMonth * 12 * i.plugInFeeDedicated + i.numCommunity * i.sessionsPerMonth * 12 * i.plugInFeeCommunity + i.numPublic * i.sessionsPerMonth * 12 * i.plugInFeePublic) * e * rampF * seasonF;
    const mR = i.numDedicated * (i.monthlyChargeDedicated || 0) * 12 * e * rampF;
    const dcfcR = dcfcAnnKWh * (i.dcfcPrice || 0) * e * rampF * re * seasonF;
    const ge = Math.pow(1 + (i.gridServiceEsc || 0), yr);
    const pk = capKW * (i.peakAvoidSummer * 4 / 12 + i.peakAvoidWinter * 8 / 12) * i.peakAvoidWeight * 12 * ge;
    const op = meT * (i.offPeakIncentive / 1000) * i.offPeakWeight * 12 * ge;
    const gR = pk + op + capKW * i.csrpRate * i.csrpWeight * 12 * ge + capKW * i.dlrpRate * i.dlrpWeight * 12 * ge;
    const tR = cR + pR + mR + gR + dcfcR + (yr === 1 ? rebate : 0);
    const pw = calcPowerCost(i, meT * e * seasonF, yr);
    const dcfcPw = dcfcAnnKWh * e * (i.basePowerCost / 1000) * pe;
    const sa = i.salaryMonthly * 12 * pe; const sw = (cR + dcfcR) * i.surgeSoftwarePct;
    const sf = (i.numDedicated * i.surgePerDedicated + i.numCommunity * i.surgePerCommunity + i.numPublic * i.surgePerPublic) * 12 * pe;
    const ins = (i.insuranceAnnual || 0) * pe; const ga = (i.gaAnnual || 0) * pe;
    const tO = pw + dcfcPw + sa + sw + sf + (tc + (i.numDCFC || 0)) * i.maintenancePerCharger * pe + (cR + dcfcR) * i.paymentProcessingPct + i.monitoringAnnual * pe + (cR + dcfcR) * i.salesTaxRate + meT * i.leasePerKWh * 12 * pe + ins + ga;
    const mlCx = (yr === (i.midLifeYear || 7) && (i.midLifeCapExPct || 0) > 0) ? hard * i.midLifeCapExPct : 0;
    const eb = tR - tO - mlCx;
    cfs.push(eb); revs.push(tR); ebitdas.push(eb); opexs.push(tO);
    totalKWh += meT * 12 * e * seasonF + dcfcAnnKWh * e;
    cum += eb;
  }
  // Debt sizing (mirror main model)
  const opE = ebitdas.slice(1, i.debtTerm + 1);
  const minE = opE.length ? Math.min(...opE) : 0;
  const mr = i.interestRate / 12, tm = i.debtTerm * 12;
  const pvf = mr > 0 ? (1 - Math.pow(1 + mr, -tm)) / mr : tm;
  const debt = Math.max(0, ((minE / i.targetDSCR) / 12) * pvf);
  const aDP = debt > 0 ? (debt * mr * Math.pow(1 + mr, tm)) / (Math.pow(1 + mr, tm) - 1) * 12 : 0;
  // DSRF
  const dsrf = (i.dsrfMonths || 0) > 0 ? (aDP / 12) * i.dsrfMonths : 0;
  const eq = totalProjectCost - debt + i.transactionCosts + dsrf + wcr;
  // Terminal value
  const finalEB = ebitdas[yrs] || 0;
  const terminalValue = (i.exitMultiple || 0) > 0 ? finalEB * i.exitMultiple : 0;
  // DSCR
  const dscrs = ebitdas.slice(1, i.debtTerm + 1).map(e => aDP > 0 ? e / aDP : 0);
  const avgDSCR = dscrs.length ? dscrs.reduce((a, b) => a + b, 0) / dscrs.length : 0;
  const minDSCR = dscrs.length ? Math.min(...dscrs) : 0;
  // Payback
  let pb = yrs; cum = -totalProjectCost;
  for (let yr = 1; yr <= yrs; yr++) { cum += ebitdas[yr]; if (cum >= 0) { pb = yr; break; } }
  // IRR/NPV include DSRF, terminal value, working capital
  const irrCFs = cfs.map((cf, idx) => {
    if (idx === 0) return cf - dsrf - wcr;
    let v = cf;
    if (idx === yrs) v += terminalValue + wcr;
    if (idx === i.debtTerm) v += dsrf;
    return v;
  });
  const irr = calcIRR(irrCFs, 0.06);
  const npv = calcNPV(irrCFs, i.discountRate || 0.08);
  const totalRev = revs.reduce((a, b) => a + b, 0);
  const totalEB = ebitdas.reduce((a, b) => a + b, 0);
  const totalOpEx = opexs.reduce((a, b) => a + b, 0);
  const lcoc = totalKWh > 0 ? (cost + totalOpEx) / totalKWh : 0;
  const yr1Rev = revs[1] || 0; const yr1EB = ebitdas[1] || 0; const yr1Op = opexs[1] || 0;
  const ebMargin = yr1Rev > 0 ? yr1EB / yr1Rev : 0;
  const roi = cost > 0 ? (totalEB - cost) / cost : 0;
  return { irr, npv, cost, debt, eq, aDP, avgDSCR, minDSCR, pb, totalRev, totalEB, totalOpEx, totalKWh, lcoc, yr1Rev, yr1EB, yr1Op, ebMargin, roi, cfs, ebitdas, tc };
}

const fmt = (v) => v?.toLocaleString("en-US", { maximumFractionDigits: 0 }) ?? "—";
const fmtM = (v) => `$${(v / 1e6).toFixed(2)}M`;
const fmtPct = (v) => `${(v * 100).toFixed(2)}%`;
const fmtD = (v) => `$${fmt(Math.round(v))}`;
const currSymbols = { USD: "$", EUR: "€", GBP: "£", CAD: "C$", AUD: "A$", JPY: "¥", CHF: "CHF ", INR: "₹", MXN: "MX$", BRL: "R$" };

const P = {
  bg: "#f5f5f7", white: "#ffffff", border: "#d2d2d7", borderLight: "#e8e8ed",
  text: "#1d1d1f", t2: "#6e6e73", t3: "#86868b", t4: "#aeaeb2",
  blue: "#0071e3", blueSoft: "#e3f0ff",
  pos: "#248a3d", posSoft: "#e8f8ed",
  neg: "#d70015", negSoft: "#ffe5e3",
  warn: "#bf5a00", warnSoft: "#fff3e0",
  neutral: "#f0f0f2",
};
const font = "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', 'Helvetica Neue', sans-serif";

function Health({ value, good, ok }) {
  const color = value >= good ? P.pos : value >= ok ? P.warn : P.neg;
  return <div style={{ width: 7, height: 7, borderRadius: 4, background: color, flexShrink: 0 }} />;
}

function Field({ label, value, onChange, prefix, suffix, step = 1, width = 96, hint, disabled, min, max, warn }) {
  const numVal = parseFloat(value) || 0;
  const outOfBounds = (min !== undefined && numVal < min) || (max !== undefined && numVal > max);
  const showWarn = warn ? warn(numVal) : null;
  const borderColor = outOfBounds ? P.neg : showWarn ? P.warn : P.borderLight;
  return (
    <div style={{ padding: "6px 0" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <label style={{ fontSize: 13, color: disabled ? P.t4 : P.t2 }}>{label}</label>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          {prefix && <span style={{ fontSize: 12, color: P.t3, fontWeight: 500 }}>{prefix}</span>}
          <input type="number" value={value} onChange={(e) => {
            let v = parseFloat(e.target.value) || 0;
            if (min !== undefined && v < min) v = min;
            if (max !== undefined && v > max) v = max;
            onChange(v);
          }} step={step} disabled={disabled}
            style={{ width, padding: "5px 10px", background: disabled ? P.neutral : outOfBounds ? P.negSoft : P.bg, border: `1px solid ${borderColor}`, borderRadius: 8, color: disabled ? P.t3 : P.text, fontSize: 13, fontFamily: font, textAlign: "right", outline: "none", fontWeight: 500, opacity: disabled ? 0.7 : 1 }}
            onFocus={(e) => { if (!disabled) { e.target.style.borderColor = P.blue; e.target.style.boxShadow = `0 0 0 3px ${P.blue}20`; } }}
            onBlur={(e) => { e.target.style.borderColor = borderColor; e.target.style.boxShadow = "none"; }} />
          {suffix && <span style={{ fontSize: 12, color: P.t3, fontWeight: 500, minWidth: 20 }}>{suffix}</span>}
        </div>
      </div>
      {showWarn && <div style={{ fontSize: 10, color: P.warn, marginTop: 1, paddingLeft: 1 }}>⚠ {showWarn}</div>}
      {outOfBounds && <div style={{ fontSize: 10, color: P.neg, marginTop: 1, paddingLeft: 1 }}>Range: {min !== undefined ? min : "—"} – {max !== undefined ? max : "—"}</div>}
      {hint && !showWarn && !outOfBounds && <div style={{ fontSize: 11, color: P.t4, marginTop: 1, paddingLeft: 1 }}>{hint}</div>}
    </div>
  );
}

function Collapsible({ title, children, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div style={{ borderTop: `1px solid ${P.borderLight}`, marginTop: 8 }}>
      <button onClick={() => setOpen(!open)} style={{
        display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%",
        padding: "10px 0", background: "none", border: "none", cursor: "pointer", fontFamily: font,
      }}>
        <span style={{ fontSize: 11, fontWeight: 600, color: P.t3, letterSpacing: "0.02em" }}>{title}</span>
        <span style={{ fontSize: 10, color: P.t4, transition: "transform 0.2s", transform: open ? "rotate(90deg)" : "rotate(0deg)" }}>▶</span>
      </button>
      {open && <div style={{ paddingBottom: 4 }}>{children}</div>}
    </div>
  );
}

function Card({ title, children, span = 1 }) {
  return (
    <div style={{ background: P.white, borderRadius: 14, padding: "18px 22px", gridColumn: `span ${span}`, boxShadow: "0 1px 2px rgba(0,0,0,0.04)", border: `1px solid ${P.borderLight}` }}>
      {title && <div style={{ fontSize: 13, fontWeight: 600, color: P.text, marginBottom: 14, letterSpacing: "-0.01em" }}>{title}</div>}
      {children}
    </div>
  );
}

function Metric({ label, value, sub, positive, negative, health }) {
  const color = positive ? P.pos : negative ? P.neg : P.text;
  return (
    <div style={{ background: P.white, borderRadius: 14, padding: "14px 18px", boxShadow: "0 1px 2px rgba(0,0,0,0.04)", border: `1px solid ${P.borderLight}` }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 5 }}>
        {health && health}
        <span style={{ fontSize: 11, fontWeight: 500, color: P.t3 }}>{label}</span>
      </div>
      <div style={{ fontSize: 24, fontWeight: 700, color, letterSpacing: "-0.02em", lineHeight: 1.1 }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: P.t4, marginTop: 4 }}>{sub}</div>}
    </div>
  );
}

function Chrt({ data, labelKey, bars, height = 190 }) {
  const maxVal = Math.max(...data.flatMap((d) => bars.map((b) => Math.abs(d[b.key] || 0))), 1);
  const cols = [P.blue, P.t4, `${P.blue}50`];
  return (
    <div>
      <div style={{ display: "flex", gap: 16, marginBottom: 12 }}>
        {bars.map((b, bi) => (
          <div key={b.key} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: P.t2 }}>
            <div style={{ width: 8, height: 8, borderRadius: 4, background: b.color || cols[bi] }} />{b.label}
          </div>
        ))}
      </div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 3, height }}>
        {data.map((d, di) => (
          <div key={di} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
            <div style={{ display: "flex", gap: 2, alignItems: "flex-end", height: height - 22 }}>
              {bars.map((b, bi) => {
                const val = d[b.key] || 0;
                const h = Math.max((Math.abs(val) / maxVal) * (height - 36), 2);
                return <div key={b.key} style={{ width: Math.max(7, Math.floor(52 / bars.length)), height: h, background: val < 0 ? P.neg : (b.color || cols[bi]), borderRadius: 3, opacity: 0.85 }} title={`${b.label}: ${fmtD(val)}`} />;
              })}
            </div>
            <span style={{ fontSize: 9, color: P.t4, fontWeight: 500 }}>{d[labelKey]}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function TR({ cells, header, highlight }) {
  return (
    <tr style={{ background: highlight ? `${P.blue}06` : "transparent" }}>
      {cells.map((c, idx) => {
        const Tag = header ? "th" : "td";
        return <Tag key={idx} style={{ padding: "7px 10px", textAlign: idx === 0 ? "left" : "right", borderBottom: `1px solid ${P.borderLight}`, fontSize: header ? 11 : 13, fontWeight: header ? 600 : (idx === 0 ? 500 : 400), color: header ? P.t3 : (idx === 0 ? P.t2 : P.text), whiteSpace: "nowrap" }}>{c}</Tag>;
      })}
    </tr>
  );
}

const Div = () => <div style={{ height: 1, background: P.borderLight, margin: "10px 0" }} />;
const Sub = ({ children }) => <div style={{ fontSize: 11, fontWeight: 600, color: P.t3, margin: "8px 0 4px", letterSpacing: "0.02em" }}>{children}</div>;
const Row = ({ label, value, color, bold }) => (
  <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
    <span style={{ fontSize: 13, color: P.t2, fontWeight: bold ? 600 : 400 }}>{label}</span>
    <span style={{ fontSize: bold ? 15 : 13, fontWeight: bold ? 700 : 600, color: color || P.text }}>{value}</span>
  </div>
);

function Ring({ leftPct, leftLabel, rightLabel, size = 110 }) {
  const r = size / 2 - 8, circ = 2 * Math.PI * r;
  const left = Math.max(0, Math.min(100, leftPct));
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={P.neutral} strokeWidth={10} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={P.blue} strokeWidth={10}
          strokeDasharray={`${circ * left / 100} ${circ}`} strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: "stroke-dasharray 0.4s ease" }} />
        <text x={size / 2} y={size / 2 - 6} textAnchor="middle" fill={P.text} fontSize={18} fontWeight={700} fontFamily={font}>{left.toFixed(0)}%</text>
        <text x={size / 2} y={size / 2 + 10} textAnchor="middle" fill={P.t3} fontSize={9} fontWeight={500} fontFamily={font}>/ {(100 - left).toFixed(0)}%</text>
      </svg>
      <div style={{ display: "flex", gap: 12, marginTop: 6, fontSize: 10, color: P.t3 }}>
        <span><span style={{ display: "inline-block", width: 6, height: 6, borderRadius: 3, background: P.blue, marginRight: 4 }} />{leftLabel}</span>
        <span><span style={{ display: "inline-block", width: 6, height: 6, borderRadius: 3, background: P.neutral, marginRight: 4 }} />{rightLabel}</span>
      </div>
    </div>
  );
}

function SummaryTable({ headers, summaryRows, allRows, expandLabel = "Show all years" }) {
  const [expanded, setExpanded] = useState(false);
  const rows = expanded ? allRows : summaryRows;
  return (
    <div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><TR header cells={headers} /></thead>
          <tbody>{rows.map((r, ii) => <TR key={ii} cells={r.cells} highlight={r.highlight} />)}</tbody>
        </table>
      </div>
      {allRows.length > summaryRows.length && (
        <button onClick={() => setExpanded(!expanded)} style={{
          display: "block", margin: "10px auto 0", padding: "6px 16px", borderRadius: 8,
          border: `1px solid ${P.borderLight}`, background: P.white, cursor: "pointer",
          fontFamily: font, fontSize: 12, color: P.blue, fontWeight: 500,
        }}>{expanded ? "Show summary" : expandLabel}</button>
      )}
    </div>
  );
}

// ═══════════════════════════════════════
export default function App() {
  const [page, setPage] = useState("summary");
  const [presentMode, setPresentMode] = useState(false);
  const [i, setI] = useState({
    numDedicated: 108, numCommunity: 0, numPublic: 0,
    capacityKW: 2.4, sessionsPerMonth: 10, hoursPerSession: 16,
    chargingPrice: 550, plugInFeeDedicated: 1, plugInFeeCommunity: 1.5, plugInFeePublic: 1.5,
    monthlyChargeDedicated: 20, dedicatedFeeType: "one-time", directRebatePerCharger: 3000,
    utilizationGrowthRate: 0.02,
    peakAvoidSummer: 10, peakAvoidWinter: 2, peakAvoidWeight: 0.3,
    offPeakIncentive: 30, offPeakWeight: 0.5,
    csrpRate: 18, csrpWeight: 0.2, dlrpRate: 25, dlrpWeight: 0.2,
    gridServiceEsc: 0.01, // annual escalation for grid services revenue
    projectMgmt: 93000, permitting: 8400, sitePlanning: 8400, designEng: 28920,
    conductors: 775800, primaryWiring: 513940, panels: 64884, meterPan: 37010,
    switchGear: 6880, extraMaterials: 5604, firestop: 3370, extraHours: 81328, contingencyPct: 0.10,
    basePowerCost: 184.67, powerCostEsc: 0.02, salaryMonthly: 2000,
    rateStructure: "flat", // "flat" or "tou"
    offPeakRate: 0.12, peakRate: 0.28, superPeakRate: 0.75,
    demandChargeSummer: 27.50, demandChargeWinter: 21.00,
    customerCharge: 71, offPeakPct: 0.60, peakDemandKW: 0,
    evPhaseIn: "none", // "none", "tier1", "tier2", "tier3", "tier4"
    surgeSoftwarePct: 0.05, surgePerDedicated: 10, surgePerCommunity: 13, surgePerPublic: 15,
    maintenancePerCharger: 40, paymentProcessingPct: 0.025, monitoringAnnual: 500,
    salesTaxRate: 0.0854, leasePerKWh: 0.008,
    insuranceAnnual: 5000, gaAnnual: 3000, // insurance + G&A
    interestRate: 0.06, debtTerm: 7, targetDSCR: 1.3, transactionCosts: 70000,
    fedTaxRate: 0.21, stateTaxRate: 0.065, operationalLife: 10, discountRate: 0.08,
    nolCarryforward: true, dsrfInUnlevered: false,
    itcRate: 0.30, itcBasis: 1.0, // ITC: 30% credit on 100% of eligible basis (Section 30C)
    bonusDepreciation: false, // 100% Year 1 depreciation instead of 5-year MACRS
    degradationRate: 0.005, // 0.5% annual capacity degradation
    constructionMonths: 0, // 0 = instant, >0 = construction period with IDC
    workingCapitalReserve: 0, // funded at close, released at project end
    exitMultiple: 0, // terminal value: 0 = disabled, typical 6-10x final year EBITDA
    midLifeYear: 7, midLifeCapExPct: 0, // mid-life replacement: % of original hardware cost, 0 = disabled
    dsrfMonths: 0, // debt service reserve fund: months of annual debt service, 0 = disabled
    sponsorEquity: 500000, sponsorRevSharePct: 0.30, sponsorOpExSharePct: 0,
    sponsorShareType: "revenue", sponsorMgmtFee: 0,
    sponsorPrefReturn: 0, // preferred return % (0 = disabled)
    useSteppedShare: false,
    useWaterfall: false, // true = PE waterfall (return capital → pref → catch-up → residual)
    gpCatchUpPct: 0.50, // GP catch-up split (% to GP/BC until they reach pref equivalent)
    lockupDSCR: 0, // min DSCR before sponsor distributions begin, 0 = disabled
    refiYear: 0, refiRate: 0.045, refiTerm: 7, // refinancing: 0 = disabled
    taxEquityFlip: false, taxEquityPct: 0.99, flipYear: 6, postFlipPct: 0.05, // tax equity partnership flip
    drawPctSigning: 0.15, drawPctDesign: 0.15, drawPctConstruction: 0.40, drawPctSubstantial: 0.20, drawPctFinal: 0.10,
    rampMonths: 0, rampStartPct: 0.30, // revenue ramp: 0 = instant, >0 = linear ramp from startPct to 100%
    revenueEsc: 0.025, // annual charging rate escalation (2.5%/yr)
    seasonality: false, winterUtilDrop: 0.25, // seasonal: winter utilization drops by this %
    // DCFC
    numDCFC: 0, dcfcCapacityKW: 150, dcfcCostPerUnit: 85000, dcfcPrice: 0.45, // $/kWh
    dcfcSessionsPerDay: 8, dcfcKWhPerSession: 30, dcfcDemandChargeKW: 0,
    // Interconnection
    interconnectionCost: 0, // utility service upgrade / transformer cost
    // Construction-to-perm financing
    constFinRate: 0.07, constFinIO: true, // construction loan: rate, interest-only
    useConstFin: false, // false = single tranche, true = const→perm conversion
    siteName: "Flushing, NY", siteDesc: "108-unit multifamily garage", // site metadata
    dscrCovenant: 0, // DSCR covenant level, 0 = disabled
    currency: "USD", inflationRate: 0, // multi-currency: nominal by default
  });
  const set = useCallback((k, v) => setI((p) => ({ ...p, [k]: v })), []);
  // Presentation mode toggle: Cmd/Ctrl + Shift + P
  useEffect(() => {
    const handler = (e) => { if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === "P") { e.preventDefault(); setPresentMode(p => !p); } };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  const [notes, setNotes] = useState({});
  const setNote = useCallback((key, text) => setNotes(p => ({ ...p, [key]: text })), []);
  const [showReal, setShowReal] = useState(false); // true = inflation-adjusted (real) display
  // LP reporting — actual vs projected
  const [actuals, setActuals] = useState({});
  const setActual = useCallback((yr, key, val) => setActuals(p => ({ ...p, [yr]: { ...(p[yr] || {}), [key]: val } })), []);
  const [reportQuarter, setReportQuarter] = useState("Q4");
  const [reportYear, setReportYear] = useState(2026);
  // Currency-aware formatters
  const cs = currSymbols[i.currency] || "$";
  const cFmtD = useCallback((v) => `${cs}${fmt(Math.round(v))}`, [cs]);
  const cFmtM = useCallback((v) => `${cs}${(v / 1e6).toFixed(2)}M`, [cs]);
  // Shadow module-level formatters with currency-aware versions — wires ALL displays at once
  const fmtD = cFmtD;
  const fmtM = cFmtM;
  // Inflation deflator: if showReal && inflationRate > 0, deflate to Year 0 dollars
  const deflate = useCallback((v, yr) => {
    if (!showReal || !i.inflationRate || i.inflationRate === 0) return v;
    return v / Math.pow(1 + i.inflationRate, yr);
  }, [showReal, i.inflationRate]);

  // Stepped revenue share periods
  const [sharePeriods, setSharePeriods] = useState([
    { fromYr: 1, toYr: 3, pct: 0.40 },
    { fromYr: 4, toYr: 7, pct: 0.25 },
    { fromYr: 8, toYr: 10, pct: 0.15 },
  ]);
  const updatePeriod = useCallback((idx, field, val) => {
    setSharePeriods(p => p.map((pr, j) => j === idx ? { ...pr, [field]: val } : pr));
  }, []);
  const addPeriod = useCallback(() => {
    setSharePeriods(p => {
      const last = p[p.length - 1];
      const from = last ? last.toYr + 1 : 1;
      return [...p, { fromYr: from, toYr: Math.min(from + 2, i.operationalLife), pct: 0.20 }];
    });
  }, [i.operationalLife]);
  const removePeriod = useCallback((idx) => {
    setSharePeriods(p => p.filter((_, j) => j !== idx));
  }, []);
  // Helper: get sponsor share % for a given year
  const getShareForYear = useCallback((yr) => {
    if (!i.useSteppedShare) return i.sponsorRevSharePct;
    const period = sharePeriods.find(p => yr >= p.fromYr && yr <= p.toYr);
    return period ? period.pct : 0;
  }, [i.useSteppedShare, i.sponsorRevSharePct, sharePeriods]);

  // Scenario override states — editable per-scenario
  const [bullOverrides, setBullO] = useState({
    utilizationGrowthRate: 0.05, chargingPrice: 633, sessionsPerMonth: 13,
    basePowerCost: 166, contingencyPct: 0.05, interestRate: 0.051,
  });
  const [bearOverrides, setBearO] = useState({
    utilizationGrowthRate: 0.005, chargingPrice: 468, sessionsPerMonth: 8,
    basePowerCost: 212, contingencyPct: 0.20, interestRate: 0.072,
  });
  const setSc = useCallback((scenario, k, v) => {
    if (scenario === "bull") setBullO(p => ({ ...p, [k]: v }));
    else if (scenario === "bear") setBearO(p => ({ ...p, [k]: v }));
  }, []);

  // Named scenarios — save/load complete input snapshots
  const [savedScenarios, setSavedScenarios] = useState([]);
  const [scNameInput, setScNameInput] = useState("");
  const saveScenario = useCallback(() => {
    const name = scNameInput.trim() || `Scenario ${savedScenarios.length + 1}`;
    setSavedScenarios(p => [...p, { id: Date.now(), name, inputs: { ...i } }]);
    setScNameInput("");
  }, [i, scNameInput, savedScenarios.length]);
  const loadScenario = useCallback((sc) => { setI(prev => ({ ...prev, ...sc.inputs })); }, []);
  const deleteScenario = useCallback((id) => { setSavedScenarios(p => p.filter(s => s.id !== id)); }, []);
  const renameScenario = useCallback((id, name) => { setSavedScenarios(p => p.map(s => s.id === id ? { ...s, name } : s)); }, []);

  // Site comparison — save complete site configs for cross-project comparison
  const [savedSites, setSavedSites] = useState([]);
  const saveSite = useCallback(() => {
    setSavedSites(p => [...p, { id: Date.now(), name: i.siteName, inputs: { ...i }, notes: { ...notes } }]);
  }, [i, notes]);
  const deleteSite = useCallback((id) => { setSavedSites(p => p.filter(s => s.id !== id)); }, []);
  const loadSite = useCallback((site) => { setI(prev => ({ ...prev, ...site.inputs })); if (site.notes) setNotes(site.notes); }, []);
  const updateSiteInputs = useCallback((id, key, val) => {
    setSavedSites(p => p.map(s => s.id === id ? { ...s, inputs: { ...s.inputs, [key]: val } } : s));
  }, []);

  // ═══ FUND STATE ═══
  const [funds, setFunds] = useState([]);
  const [activeFundId, setActiveFundId] = useState(null);
  const [fundEditDealId, setFundEditDealId] = useState(null);
  const createFund = useCallback((name) => {
    const id = Date.now();
    setFunds(p => [...p, {
      id, name: name || `Fund ${p.length + 1}`,
      targetIRR: 0.10, targetRaise: 5000000, thesis: "",
      mgmtFee: 0.02, carry: 0.20, hurdle: 0.08, gpCommit: 0.02, fundExpenses: 50000,
      dealIds: [], // IDs of savedSites included in fund
      deploymentMonths: 18, // capital deployment period
      concentrationMax: 0.30, // max single deal % of fund
      pipeline: [], // { id, name, stage: "pipeline"|"underwriting"|"committed", inputs }
    }]);
    setActiveFundId(id);
  }, []);
  const updateFund = useCallback((key, val) => {
    setFunds(p => p.map(f => f.id === activeFundId ? { ...f, [key]: val } : f));
  }, [activeFundId]);
  const toggleDealInFund = useCallback((dealId) => {
    setFunds(p => p.map(f => {
      if (f.id !== activeFundId) return f;
      const has = f.dealIds.includes(dealId);
      return { ...f, dealIds: has ? f.dealIds.filter(d => d !== dealId) : [...f.dealIds, dealId] };
    }));
  }, [activeFundId]);
  const activeFund = funds.find(f => f.id === activeFundId) || null;

  const m = useMemo(() => {
    const tc = i.numDedicated + i.numCommunity + i.numPublic;
    const yrs = i.operationalLife;
    const meD = i.numDedicated * i.capacityKW * i.sessionsPerMonth * i.hoursPerSession;
    const meC = i.numCommunity * i.capacityKW * i.sessionsPerMonth * i.hoursPerSession;
    const meP = i.numPublic * i.capacityKW * i.sessionsPerMonth * i.hoursPerSession;
    const meT = meD + meC + meP;
    const capKW = tc * i.capacityKW;
    const devEx = i.projectMgmt + i.permitting + i.sitePlanning + i.designEng;
    const hard = i.conductors + i.primaryWiring + i.panels + i.meterPan + i.switchGear + i.extraMaterials + i.firestop + i.extraHours;
    const cont = hard * i.contingencyPct;
    const dcfcCapEx = (i.numDCFC || 0) * (i.dcfcCostPerUnit || 85000);
    const interconCost = i.interconnectionCost || 0;
    const capEx = hard + cont + dcfcCapEx + interconCost;
    const cost = devEx + capEx;
    const conMo = i.constructionMonths || 0;
    const constRate = i.useConstFin ? (i.constFinRate || i.interestRate) : i.interestRate;
    const idc = conMo > 0 ? cost * (constRate / 12) * (conMo / 2) : 0;
    const totalProjectCost = cost + idc;
    const wcr = i.workingCapitalReserve || 0;
    const rebate = i.numDedicated * i.directRebatePerCharger;
    const dcfcAnnKWh = (i.numDCFC || 0) * (i.dcfcSessionsPerDay || 0) * (i.dcfcKWhPerSession || 0) * 365;
    const ann = [];
    for (let yr = 0; yr <= yrs; yr++) {
      const deg = Math.pow(1 - i.degradationRate, yr);
      const e = Math.pow(1 + i.utilizationGrowthRate, yr) * deg, pe = Math.pow(1 + i.powerCostEsc, yr);
      const re = Math.pow(1 + (i.revenueEsc || 0), yr); // revenue price escalation
      const seasonF = i.seasonality ? (1 - (i.winterUtilDrop || 0) * (4 / 12)) : 1;
      const rampMo = i.rampMonths || 0;
      let rampFactor = 1;
      if (rampMo > 0 && yr === 1) {
        const rampYrs = rampMo / 12;
        rampFactor = rampYrs >= 1 ? (i.rampStartPct + 1) / 2 : rampYrs * ((i.rampStartPct + 1) / 2) + (1 - rampYrs);
      }
      if (yr === 0) { ann.push({ year: 2025, yr: 0, tRev: 0, cRev: 0, pRev: 0, mRev: 0, gRev: 0, rbRev: 0, dcfcRev: 0, tOp: 0, pwC: 0, sal: 0, sSW: 0, sFee: 0, mnt: 0, pPrc: 0, mon: 0, sTx: 0, lse: 0, ins: 0, ga: 0, ebitda: 0, ptCF: -totalProjectCost, cum: -totalProjectCost, rampFactor: 0 }); continue; }
      const cR = meT * (i.chargingPrice / 1000) * 12 * e * rampFactor * re * seasonF;
      const pR = (i.numDedicated * i.sessionsPerMonth * 12 * i.plugInFeeDedicated + i.numCommunity * i.sessionsPerMonth * 12 * i.plugInFeeCommunity + i.numPublic * i.sessionsPerMonth * 12 * i.plugInFeePublic) * e * rampFactor * seasonF;
      const mR = i.numDedicated * i.monthlyChargeDedicated * 12 * e * rampFactor;
      const dcfcR = dcfcAnnKWh * (i.dcfcPrice || 0) * e * rampFactor * re * seasonF;
      const ge = Math.pow(1 + i.gridServiceEsc, yr); // grid services escalation
      const pk = capKW * (i.peakAvoidSummer * 4 / 12 + i.peakAvoidWinter * 8 / 12) * i.peakAvoidWeight * 12 * ge;
      const op = meT * (i.offPeakIncentive / 1000) * i.offPeakWeight * 12 * ge;
      const cs = capKW * i.csrpRate * i.csrpWeight * 12 * ge;
      const dl = capKW * i.dlrpRate * i.dlrpWeight * 12 * ge;
      const gR = pk + op + cs + dl;
      const rb = yr === 1 ? rebate : 0;
      const tR = cR + pR + mR + gR + rb + dcfcR;
      const pw = calcPowerCost(i, meT * e * seasonF, yr);
      const dcfcPw = dcfcAnnKWh * e * (i.basePowerCost / 1000) * pe; // DCFC power cost
      const dcfcDemand = (i.numDCFC || 0) * (i.dcfcCapacityKW || 0) * (i.dcfcDemandChargeKW || 0) * 12; // demand charges
      const sa = i.salaryMonthly * 12 * pe;
      const sw = (cR + dcfcR) * i.surgeSoftwarePct;
      const sf = (i.numDedicated * i.surgePerDedicated + i.numCommunity * i.surgePerCommunity + i.numPublic * i.surgePerPublic) * 12 * pe;
      const mn = (tc + (i.numDCFC || 0)) * i.maintenancePerCharger * pe;
      const pp = (cR + dcfcR) * i.paymentProcessingPct;
      const mo = i.monitoringAnnual * pe;
      const st = (cR + dcfcR) * i.salesTaxRate;
      const ls = meT * i.leasePerKWh * 12 * pe;
      const ins = i.insuranceAnnual * pe;
      const ga = i.gaAnnual * pe;
      const tO = pw + dcfcPw + dcfcDemand + sa + sw + sf + mn + pp + mo + st + ls + ins + ga;
      const mlCx = (yr === i.midLifeYear && i.midLifeCapExPct > 0) ? hard * i.midLifeCapExPct : 0;
      const eb = tR - tO - mlCx;
      const prev = ann[ann.length - 1]?.cum || 0;
      ann.push({ year: 2025 + yr, yr, tRev: tR, cRev: cR, pRev: pR, mRev: mR, gRev: gR, rbRev: rb, dcfcRev: dcfcR, tOp: tO, pwC: pw + dcfcPw + dcfcDemand, sal: sa, sSW: sw, sFee: sf, mnt: mn, pPrc: pp, mon: mo, sTx: st, lse: ls, ins, ga, ebitda: eb, ptCF: eb, cum: prev + eb, mlCx, rampFactor });
    }
    const opE = ann.filter(d => d.yr > 0).slice(0, i.debtTerm).map(d => d.ebitda);
    const minE = opE.length ? Math.min(...opE) : 0;
    const mr = i.interestRate / 12, tm = i.debtTerm * 12;
    const pvf = mr > 0 ? (1 - Math.pow(1 + mr, -tm)) / mr : tm;
    const debt = Math.max(0, ((minE / i.targetDSCR) / 12) * pvf);
    const aDP = debt > 0 ? (debt * mr * Math.pow(1 + mr, tm)) / (Math.pow(1 + mr, tm) - 1) * 12 : 0;
    // DSRF: reserve fund sized as X months of annual debt service, funded at close, released after debt term
    const dsrf = i.dsrfMonths > 0 ? (aDP / 12) * i.dsrfMonths : 0;
    const eq = totalProjectCost - debt + i.transactionCosts + dsrf + wcr;
    // Terminal value: exit multiple × final year EBITDA, added to final year cash flow
    const finalEB = ann[ann.length - 1]?.ebitda || 0;
    const terminalValue = i.exitMultiple > 0 ? finalEB * i.exitMultiple : 0;
    let rd = debt;
    let curRate = i.interestRate, curMonthlyPmt = aDP / 12;
    let refiDebt = 0; // track refi for reporting
    const lev = ann.map((d, idx) => {
      if (idx === 0) return { ...d, int: 0, prin: 0, ds: 0, lcf: -eq, rd: debt, dscr: 0, dsrfRel: 0, refi: false };
      // Refinancing: at refiYear, replace remaining balance with new terms
      let refi = false;
      if (i.refiYear > 0 && idx === i.refiYear && rd > 0) {
        refi = true;
        refiDebt = rd;
        curRate = i.refiRate;
        const rMr = curRate / 12, rTm = i.refiTerm * 12;
        curMonthlyPmt = rMr > 0 ? (rd * rMr * Math.pow(1 + rMr, rTm)) / (Math.pow(1 + rMr, rTm) - 1) : rd / rTm;
      }
      // Compute 12 monthly periods for this year
      let yrInt = 0, yrPrin = 0;
      for (let mo = 0; mo < 12; mo++) {
        if (rd <= 0) break;
        const moInt = rd * (curRate / 12);
        const moPay = Math.min(curMonthlyPmt, rd + moInt);
        const moPrin = moPay - moInt;
        yrInt += moInt; yrPrin += moPrin;
        rd = Math.max(0, rd - moPrin);
      }
      const ds = yrInt + yrPrin;
      const dsrfRelease = (idx === i.debtTerm && dsrf > 0) ? dsrf : 0;
      const lcf = d.ebitda - ds + dsrfRelease + (d.yr === yrs ? terminalValue + wcr : 0);
      return { ...d, int: yrInt, prin: yrPrin, ds, lcf, rd, dscr: ds > 0 ? d.ebitda / ds : 0, dsrfRel: dsrfRelease, refi };
    });
    const mac = [0.2, 0.32, 0.192, 0.115, 0.115, 0.058], txR = i.fedTaxRate + i.stateTaxRate;
    // ITC: reduces tax basis by half the credit amount; credit applied in Year 1
    const itcCredit = i.itcRate > 0 ? totalProjectCost * i.itcBasis * i.itcRate : 0;
    const depBasis = totalProjectCost - itcCredit * 0.5; // ITC reduces depreciable basis by 50% of credit
    let nol = 0;
    const tax = lev.map((d, idx) => {
      if (idx === 0) return { ...d, dep: 0, tx: 0, itc: 0, atcf: d.lcf, nol: 0 };
      let dp;
      if (i.bonusDepreciation) {
        dp = idx === 1 ? depBasis : 0; // 100% Year 1
      } else {
        dp = idx <= mac.length ? depBasis * mac[idx - 1] : 0; // 5-year MACRS
      }
      let ti = d.ebitda - dp - d.int;
      if (i.nolCarryforward) {
        if (ti < 0) { nol += Math.abs(ti); ti = 0; }
        else if (nol > 0) { const used = Math.min(nol, ti); ti -= used; nol -= used; }
      }
      const txAmt = ti * txR;
      const itcYr = idx === 1 ? itcCredit : 0; // ITC applied as direct credit in Year 1
      return { ...d, dep: dp, tx: txAmt - itcYr, itc: itcYr, atcf: d.lcf - txAmt + itcYr, nol };
    });
    const dsrfU = i.dsrfInUnlevered ? dsrf : 0; // optionally include DSRF in unlevered view
    const ulpt = ann.map(d => d.yr === 0 ? -totalProjectCost - dsrfU - wcr : d.ebitda + (d.yr === yrs ? terminalValue + wcr : 0) + (d.yr === i.debtTerm ? dsrfU : 0));
    const ulat = ann.map((d, idx) => {
      if (idx === 0) return -totalProjectCost - dsrfU - wcr;
      let dp;
      if (i.bonusDepreciation) { dp = idx === 1 ? depBasis : 0; }
      else { dp = idx <= mac.length ? depBasis * mac[idx - 1] : 0; }
      const tv = d.yr === yrs ? terminalValue + wcr : 0;
      const dsrfR = d.yr === i.debtTerm ? dsrfU : 0;
      const itcYr = idx === 1 ? itcCredit : 0;
      return d.ebitda - (d.ebitda - dp) * txR + itcYr + tv + dsrfR;
    });
    const dv = lev.filter(d => d.yr > 0 && d.ds > 0).map(d => d.dscr);
    // DSCR covenant testing
    const covLevel = i.dscrCovenant || 0;
    const covBreaches = covLevel > 0 ? lev.filter(d => d.yr > 0 && d.ds > 0 && d.dscr < covLevel && d.dscr > 0).map(d => ({
      year: d.year, yr: d.yr, dscr: d.dscr, shortfall: d.ebitda - (d.ds * covLevel), // negative = breach amount
      sweepNeeded: (d.ds * covLevel) - d.ebitda, // cash needed to cure
    })) : [];
    let pb = yrs; for (const d of ann) { if (d.cum >= 0) { pb = d.yr; break; } }
    const tRev = ann.reduce((s, d) => s + d.tRev, 0), tOp = ann.reduce((s, d) => s + d.tOp, 0);
    const tEB = ann.reduce((s, d) => s + (d.yr > 0 ? d.ebitda : 0), 0);

    const spEq = Math.min(i.sponsorEquity, eq);
    const bcEq = eq - spEq;
    const eqPct = eq > 0 ? spEq / eq : 0;
    const mgmt = i.sponsorMgmtFee;
    const costPerCharger = tc > 0 ? cost / tc : 0;
    const eqPerCharger = tc > 0 ? eq / tc : 0;
    const spEqPerCharger = tc > 0 ? spEq / tc : 0;

    const draws = [
      { milestone: "Signing / LOI", pct: i.drawPctSigning, timing: "Month 0" },
      { milestone: "Design Complete", pct: i.drawPctDesign, timing: "Month 2" },
      { milestone: "Construction Start", pct: i.drawPctConstruction, timing: "Month 3" },
      { milestone: "Substantial Completion", pct: i.drawPctSubstantial, timing: "Month 6" },
      { milestone: "Final / COD", pct: i.drawPctFinal, timing: "Month 8" },
    ];
    const drawTotal = draws.reduce((s, d) => s + d.pct, 0);
    let spCumD = 0, bcCumD = 0;
    const drawSchedule = draws.map(d => {
      const spAmt = spEq * d.pct, bcAmt = bcEq * d.pct;
      spCumD += spAmt; bcCumD += bcAmt;
      return { ...d, spAmt, bcAmt, spCum: spCumD, bcCum: bcCumD };
    });

    // Preferred return: annual coupon on sponsor equity, paid before profit split
    const prefReturnAnn = spEq * i.sponsorPrefReturn;

    let prefAccrued = 0;
    let wfSpCapReturned = 0, wfBcCapReturned = 0; // waterfall: cumulative capital returned
    let wfSpPrefPaid = 0, wfBcPrefPaid = 0; // waterfall: cumulative pref paid
    const spAnn = ann.map((d, idx) => {
      if (idx === 0) return { year: d.year, yr: 0, spCF: -spEq, bcCF: -bcEq, tRev: 0, ebitda: 0, ds: 0, lcf: 0, sharePct: 0, prefRet: 0, prefAccrued: 0, locked: false, wfStage: "" };
      const ld = lev[idx]; const ds = ld.ds; const lcf = ld.lcf;
      const yrPct = getShareForYear(d.yr);
      const locked = i.lockupDSCR > 0 && ld.dscr > 0 && ld.dscr < i.lockupDSCR;
      let spS, bcS, prefPaid = 0, wfStage = "";

      if (locked) {
        prefAccrued += prefReturnAnn;
        spS = 0; bcS = lcf;
      } else if (i.useWaterfall && lcf > 0) {
        // PE Waterfall: Return of Capital → Preferred Return → GP Catch-Up → Residual
        let remaining = lcf;
        spS = 0; bcS = 0;
        // Stage 1: Return of Capital (pro rata)
        const spCapNeeded = Math.max(0, spEq - wfSpCapReturned);
        const bcCapNeeded = Math.max(0, bcEq - wfBcCapReturned);
        const capNeeded = spCapNeeded + bcCapNeeded;
        if (capNeeded > 0 && remaining > 0) {
          const capPaid = Math.min(remaining, capNeeded);
          const spCap = capNeeded > 0 ? capPaid * (spCapNeeded / capNeeded) : 0;
          const bcCap = capPaid - spCap;
          spS += spCap; bcS += bcCap;
          wfSpCapReturned += spCap; wfBcCapReturned += bcCap;
          remaining -= capPaid;
          wfStage = "Return of Capital";
        }
        // Stage 2: Preferred Return (to sponsor)
        if (remaining > 0) {
          const prefOwed = prefReturnAnn + prefAccrued;
          const prefPay = Math.min(remaining, prefOwed);
          spS += prefPay; prefPaid = prefPay;
          wfSpPrefPaid += prefPay;
          prefAccrued = prefOwed - prefPay;
          remaining -= prefPay;
          if (prefPay > 0) wfStage = "Preferred Return";
        }
        // Stage 3: GP Catch-Up (BC gets gpCatchUpPct until they've received equiv of pref)
        if (remaining > 0 && i.gpCatchUpPct > 0) {
          const bcPrefTarget = wfSpPrefPaid * (bcEq / (spEq || 1)); // BC's equiv pref
          const bcCatchNeeded = Math.max(0, bcPrefTarget - wfBcPrefPaid);
          if (bcCatchNeeded > 0) {
            const catchPay = Math.min(remaining, bcCatchNeeded / i.gpCatchUpPct);
            const bcCatch = catchPay * i.gpCatchUpPct;
            const spCatch = catchPay - bcCatch;
            bcS += bcCatch; spS += spCatch;
            wfBcPrefPaid += bcCatch;
            remaining -= catchPay;
            wfStage = "GP Catch-Up";
          }
        }
        // Stage 4: Residual Split (by share %)
        if (remaining > 0) {
          spS += remaining * yrPct;
          bcS += remaining * (1 - yrPct);
          wfStage = "Residual";
        }
        // Deduct mgmt fee
        spS -= mgmt; bcS += mgmt;
      } else if (!locked) {
        const prefOwed = prefReturnAnn + prefAccrued;
        let rawSp, rawBc;
        if (i.sponsorShareType === "revenue") {
          const spR = d.tRev * yrPct, spO = d.tOp * i.sponsorOpExSharePct;
          rawSp = spR - spO - mgmt;
          rawBc = d.tRev - spR - (d.tOp - spO) - ds + mgmt;
        } else if (i.sponsorShareType === "ebitda") {
          rawSp = d.ebitda * yrPct - mgmt;
          rawBc = d.ebitda * (1 - yrPct) - ds + mgmt;
        } else {
          rawSp = lcf * yrPct - mgmt;
          rawBc = lcf * (1 - yrPct) + mgmt;
        }
        const maxSponsor = Math.max(0, lcf);
        prefPaid = Math.min(prefOwed, Math.max(0, maxSponsor - rawSp));
        spS = rawSp + prefPaid;
        bcS = lcf - spS;
        prefAccrued = prefOwed - prefPaid;
      } else { spS = 0; bcS = lcf; }
      return { year: d.year, yr: d.yr, tRev: d.tRev, ebitda: d.ebitda, ds, lcf, spCF: spS, bcCF: bcS, sharePct: yrPct, prefRet: prefPaid, prefAccrued, locked, wfStage };
    });
    const spCFs = spAnn.map(d => d.yr === 0 ? -spEq : d.spCF);
    const bcCFs = spAnn.map(d => d.yr === 0 ? -bcEq : d.bcCF);
    const spIRR = spEq > 0 ? calcIRR(spCFs, 0.08) : 0;
    const bcIRR = bcEq > 0 ? calcIRR(bcCFs, 0.08) : 0;
    const spTot = spAnn.reduce((s, d) => s + (d.yr > 0 ? d.spCF : 0), 0);
    const bcTot = spAnn.reduce((s, d) => s + (d.yr > 0 ? d.bcCF : 0), 0);
    const spMOIC = spEq > 0 ? spTot / spEq : 0;
    const bcMOIC = bcEq > 0 ? bcTot / bcEq : 0;
    let spPB = yrs, bcPB = yrs, spCumCF = -spEq, bcCumCF = -bcEq;
    for (const d of spAnn) {
      if (d.yr > 0) { spCumCF += d.spCF; bcCumCF += d.bcCF; }
      if (spCumCF >= 0 && spPB === yrs) spPB = d.yr;
      if (bcCumCF >= 0 && bcPB === yrs) bcPB = d.yr;
    }
    // IRR sensitivity: use Year 1 share % for the 1% test
    const yr1Pct = getShareForYear(1);
    const testPct = Math.min(yr1Pct + 0.01, 1);
    const testSpCFs = ann.map((d, idx) => {
      if (idx === 0) return -spEq;
      const ld = lev[idx];
      if (i.sponsorShareType === "revenue") return d.tRev * testPct - d.tOp * i.sponsorOpExSharePct + prefReturnAnn - mgmt;
      if (i.sponsorShareType === "ebitda") return d.ebitda * testPct + prefReturnAnn - mgmt;
      return ld.lcf * testPct + prefReturnAnn - mgmt;
    });
    const testIRR = spEq > 0 ? calcIRR(testSpCFs, 0.08) : 0;
    const irrPer1Pct = testIRR - spIRR;

    // ═══ NPV ═══
    const ulptCFs = ann.map(d => d.yr === 0 ? -totalProjectCost - dsrfU - wcr : d.ebitda + (d.yr === yrs ? terminalValue + wcr : 0) + (d.yr === i.debtTerm ? dsrfU : 0));
    const npvUnlev = calcNPV(ulptCFs, i.discountRate);
    const npvLev = calcNPV(tax.map(d => d.atcf), i.discountRate);

    // ═══ LCOC ═══
    let totalKWh = 0;
    for (let yr = 1; yr <= yrs; yr++) totalKWh += meT * 12 * Math.pow(1 + i.utilizationGrowthRate, yr);
    const totalOpEx = ann.reduce((s, d) => s + d.tOp, 0);
    const lcoc = totalKWh > 0 ? (cost + totalOpEx) / totalKWh : 0;

    // ═══ SENSITIVITY TORNADO ═══
    const sensVars = [
      { key: "chargingPrice", label: "Charging Rate", fmt: "$/MWh" },
      { key: "utilizationGrowthRate", label: "Utilization Growth", fmt: "%" },
      { key: "basePowerCost", label: "Power Cost", fmt: "$/MWh" },
      { key: "conductors", label: "CapEx (Conductors)", fmt: "$" },
      { key: "interestRate", label: "Interest Rate", fmt: "%" },
      { key: "contingencyPct", label: "Contingency %", fmt: "%" },
      { key: "sessionsPerMonth", label: "Sessions/Port/Mo", fmt: "#" },
      { key: "numDedicated", label: "Dedicated Chargers", fmt: "#" },
    ];
    const baseIRR = calcIRR(ulptCFs, 0.06);
    const baseNPV = npvUnlev;
    const tornado = sensVars.map(sv => {
      const lo = runMini({ ...i, [sv.key]: i[sv.key] * 0.8 });
      const hi = runMini({ ...i, [sv.key]: i[sv.key] * 1.2 });
      return { ...sv, loIRR: lo.irr, hiIRR: hi.irr, loNPV: lo.npv, hiNPV: hi.npv, deltaIRR: Math.abs(hi.irr - lo.irr), deltaNPV: Math.abs(hi.npv - lo.npv) };
    }).sort((a, b) => b.deltaIRR - a.deltaIRR);

    // ═══ BREAK-EVEN ANALYSIS ═══
    const findBreakEven = (key, loVal, hiVal) => {
      // Determine direction: is NPV higher at loVal or hiVal?
      const loNPV = runMini({ ...i, [key]: loVal }).npv;
      const hiNPV = runMini({ ...i, [key]: hiVal }).npv;
      if ((loNPV > 0 && hiNPV > 0) || (loNPV < 0 && hiNPV < 0)) return null; // no crossing
      let lo = loVal, hi = hiVal;
      for (let iter = 0; iter < 50; iter++) {
        const mid = (lo + hi) / 2;
        const midNPV = runMini({ ...i, [key]: mid }).npv;
        if (Math.abs(midNPV) < 50) return mid;
        // If loNPV was negative, positive midNPV means break-even is between lo and mid
        if ((loNPV < 0 && midNPV > 0) || (loNPV > 0 && midNPV < 0)) hi = mid;
        else lo = mid;
      }
      return (lo + hi) / 2;
    };
    // Break-even charging rate (minimum price for NPV=0)
    const bePrice = findBreakEven("chargingPrice", 50, i.chargingPrice * 3);
    // Break-even power cost (maximum power cost before NPV goes negative)
    const bePower = findBreakEven("basePowerCost", i.basePowerCost * 0.5, i.basePowerCost * 5);
    // Break-even CapEx (max conductors cost before NPV negative)
    const beCapEx = findBreakEven("conductors", i.conductors * 0.5, i.conductors * 3);

    const breakEven = { bePrice, bePower, beCapEx };

    // ═══ TWO-WAY SENSITIVITY TABLE ═══
    const twoWayRows = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0].map(v => v / 100); // utilization growth
    const twoWayCols = [400, 450, 500, 550, 600, 650, 700]; // charging rate $/MWh
    const twoWay = twoWayRows.map(ug => ({
      rowVal: ug,
      cells: twoWayCols.map(cr => {
        const r = runMini({ ...i, utilizationGrowthRate: ug, chargingPrice: cr });
        return { irr: r.irr, npv: r.npv };
      }),
    }));

    // ═══ SCENARIO COMPARISON ═══
    const scenarios = {
      base: { label: "Base Case", color: P.blue, desc: "Current assumptions", overrides: {} },
      bull: { label: "Bull Case", color: P.pos, desc: "Higher util, lower costs, favorable rates", overrides: bullOverrides },
      bear: { label: "Bear Case", color: P.neg, desc: "Lower util, cost overruns, rate pressure", overrides: bearOverrides },
    };
    const scenarioResults = {};
    for (const [key, sc] of Object.entries(scenarios)) {
      scenarioResults[key] = { ...sc, metrics: runMini({ ...i, ...sc.overrides }) };
    }

    // ═══ NAMED SCENARIO COMPARISON ═══
    const namedScResults = savedScenarios.map(sc => ({
      ...sc,
      metrics: runMini(sc.inputs),
    }));

    // ═══ CASH-ON-CASH YIELD ═══
    const cocYield = spAnn.filter(d => d.yr > 0).map(d => ({ year: d.year, yr: d.yr, yield: spEq > 0 ? d.spCF / spEq : 0, cf: d.spCF }));
    const avgCoC = cocYield.length ? cocYield.reduce((s, d) => s + d.yield, 0) / cocYield.length : 0;

    // ═══ SPONSOR IRR SENSITIVITY ═══
    const spSensVars = [
      { key: "sponsorRevSharePct", label: "Revenue Share %", fmt: "%" },
      { key: "sponsorEquity", label: "Sponsor Equity", fmt: "$" },
      { key: "sponsorPrefReturn", label: "Pref Return %", fmt: "%" },
      { key: "chargingPrice", label: "Charging Rate", fmt: "$/MWh" },
      { key: "utilizationGrowthRate", label: "Util Growth", fmt: "%" },
    ];
    const spSens = spSensVars.map(sv => {
      const loI = { ...i, [sv.key]: i[sv.key] * 0.8 };
      const hiI = { ...i, [sv.key]: i[sv.key] * 1.2 };
      // Quick sponsor IRR calc via runMini-like approach
      const calcSpIRR = (inp) => {
        const r = runMini(inp);
        const se = Math.min(inp.sponsorEquity, r.eq);
        const pct = inp.useSteppedShare ? getShareForYear(1) : inp.sponsorRevSharePct;
        const cfs2 = [-se];
        for (let yr = 1; yr <= inp.operationalLife; yr++) {
          cfs2.push((r.ebitdas?.[yr] || r.yr1EB || 0) * pct);
        }
        return calcIRR(cfs2, 0.08);
      };
      return { ...sv, loIRR: calcSpIRR(loI), hiIRR: calcSpIRR(hiI), delta: 0 };
    }).map(s => ({ ...s, delta: Math.abs(s.hiIRR - s.loIRR) })).sort((a, b) => b.delta - a.delta);

    // ═══ TAX EQUITY FLIP ═══
    let teResults = null;
    if (i.taxEquityFlip) {
      const tePct = i.taxEquityPct; // tax equity gets 99% pre-flip
      const postPct = i.postFlipPct; // 5% post-flip
      const flipYr = i.flipYear;
      const teEq = eq * tePct; // tax equity funds most of the equity
      const devEq = eq * (1 - tePct);
      const teCFs = [-teEq]; const devCFs = [-devEq];
      for (let yr = 1; yr <= yrs; yr++) {
        const td = tax[yr] || {};
        const totalCF = td.atcf || 0;
        const itcYr = yr === 1 ? itcCredit : 0;
        const depBen = yr === 1 ? (td.dep || 0) * txR : (td.dep || 0) * txR;
        if (yr <= flipYr) {
          // Pre-flip: tax equity gets allocation % of cash + tax benefits
          teCFs.push(totalCF * tePct + itcYr);
          devCFs.push(totalCF * (1 - tePct));
        } else {
          // Post-flip: tax equity drops to residual
          teCFs.push(totalCF * postPct);
          devCFs.push(totalCF * (1 - postPct));
        }
      }
      const teIRR = calcIRR(teCFs, 0.06);
      const devIRR = calcIRR(devCFs, 0.15);
      const teMOIC = teEq > 0 ? teCFs.reduce((s, v) => s + Math.max(0, v), 0) / teEq : 0;
      const devMOIC = devEq > 0 ? devCFs.reduce((s, v) => s + Math.max(0, v), 0) / devEq : 0;
      teResults = { teEq, devEq, tePct, postPct, flipYr, teIRR, devIRR, teMOIC, devMOIC, teCFs, devCFs };
    }

    // ═══ MONTE CARLO ═══
    const mcRuns = 500;
    const mcResults = [];
    const rng = (seed) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; };
    const rand = rng(42);
    for (let run = 0; run < mcRuns; run++) {
      const crVar = i.chargingPrice * (0.7 + rand() * 0.6); // ±30%
      const ugVar = i.utilizationGrowthRate * (0.5 + rand() * 1.0); // ±50%
      const pcVar = i.basePowerCost * (0.8 + rand() * 0.4); // ±20%
      const irVar = i.interestRate * (0.8 + rand() * 0.4);
      const capVar = i.conductors * (0.85 + rand() * 0.3); // ±15%
      const r = runMini({ ...i, chargingPrice: crVar, utilizationGrowthRate: ugVar, basePowerCost: pcVar, interestRate: irVar, conductors: capVar });
      mcResults.push({ irr: r.irr, npv: r.npv });
    }
    mcResults.sort((a, b) => a.irr - b.irr);
    const mcP10 = mcResults[Math.floor(mcRuns * 0.1)]?.irr || 0;
    const mcP50 = mcResults[Math.floor(mcRuns * 0.5)]?.irr || 0;
    const mcP90 = mcResults[Math.floor(mcRuns * 0.9)]?.irr || 0;
    const mcMean = mcResults.reduce((s, r) => s + r.irr, 0) / mcRuns;
    const mcPosNPV = mcResults.filter(r => r.npv > 0).length / mcRuns;
    // Histogram buckets
    const mcMin = mcResults[0]?.irr || 0, mcMax = mcResults[mcRuns - 1]?.irr || 0;
    const mcBuckets = 20;
    const mcStep = (mcMax - mcMin) / mcBuckets || 0.01;
    const mcHist = Array.from({ length: mcBuckets }, (_, bi) => {
      const lo = mcMin + bi * mcStep, hi = lo + mcStep;
      return { lo, hi, mid: (lo + hi) / 2, count: mcResults.filter(r => r.irr >= lo && r.irr < hi).length };
    });
    const mcMaxCount = Math.max(...mcHist.map(b => b.count), 1);

    return {
      ann, lev, tax, tc, devEx, capEx, hard, cont, cost, totalProjectCost, idc, rebate, debt, eq, aDP, refiDebt, covBreaches, dcfcCapEx, interconCost, dcfcAnnKWh,
      ulpt: calcIRR(ulpt, 0.06), ulat: calcIRR(ulat, 0.05),
      lpt: calcIRR(lev.map((d, idx) => idx === 0 ? -eq : d.lcf), 0.06),
      lat: calcIRR(tax.map(d => d.atcf), 0.05),
      roi: totalProjectCost > 0 ? (tEB - totalProjectCost) / totalProjectCost : 0,
      avgD: dv.length ? dv.reduce((a, b) => a + b, 0) / dv.length : 0,
      minD: dv.length ? Math.min(...dv) : 0,
      pb, meT, capKW, tRev, tOp, dte: eq > 0 ? debt / eq : 0,
      spEq, bcEq, eqPct, spAnn, spIRR, bcIRR, spTot, bcTot, spMOIC, bcMOIC, spPB, bcPB, irrPer1Pct,
      costPerCharger, eqPerCharger, spEqPerCharger, drawSchedule, drawTotal,
      npvUnlev, npvLev, lcoc, totalKWh, tornado, breakEven, baseIRR, baseNPV,
      scenarios, scenarioResults, namedScResults,
      twoWay, twoWayRows, twoWayCols,
      cocYield, avgCoC, spSens, teResults,
      mcResults, mcP10, mcP50, mcP90, mcMean, mcPosNPV, mcHist, mcMaxCount,
      yr1PowerCost: ann[1]?.pwC || 0,
      effectiveRate: ann[1] && meT > 0 ? ann[1].pwC / (meT * 12 * Math.pow(1 + i.utilizationGrowthRate, 1) * Math.pow(1 - i.degradationRate, 1)) : 0,
      terminalValue, dsrf, wcr, itcCredit, depBasis,
      midLifeCapEx: i.midLifeCapExPct > 0 ? hard * i.midLifeCapExPct : 0,
    };
  }, [i, bullOverrides, bearOverrides, sharePeriods, getShareForYear, savedScenarios]);

  // ═══ SANITY WARNINGS ═══
  const warnings = useMemo(() => {
    const w = [];
    if (m.ulpt > 0.50) w.push({ level: "error", msg: `IRR of ${fmtPct(m.ulpt)} seems unrealistically high — verify inputs` });
    if (m.ulpt < -0.10) w.push({ level: "error", msg: `IRR is deeply negative (${fmtPct(m.ulpt)}) — project doesn't pencil` });
    if (m.avgD < 1.0 && m.debt > 0) w.push({ level: "error", msg: `Average DSCR ${m.avgD.toFixed(2)}x is below 1.0 — project cannot service debt` });
    if (m.avgD < 1.2 && m.avgD >= 1.0 && m.debt > 0) w.push({ level: "warn", msg: `DSCR of ${m.avgD.toFixed(2)}x is tight — most lenders require 1.25x+` });
    if (m.dte > 5) w.push({ level: "warn", msg: `Debt/Equity ratio of ${m.dte.toFixed(1)}x is very high leverage` });
    if (m.eq < 0) w.push({ level: "error", msg: "Negative equity — debt exceeds project cost" });
    if (m.pb > i.operationalLife) w.push({ level: "warn", msg: "Payback exceeds project life" });
    if (i.numDedicated + i.numCommunity + i.numPublic === 0 && (i.numDCFC || 0) === 0) w.push({ level: "error", msg: "No chargers configured" });
    if (m.ann[1]?.ebitda < 0) w.push({ level: "warn", msg: `Year 1 EBITDA is negative (${fmtD(m.ann[1]?.ebitda)})` });
    if (i.interestRate > 0.15) w.push({ level: "warn", msg: `Interest rate of ${(i.interestRate * 100).toFixed(1)}% seems high` });
    return w;
  }, [m, i]);

  const pages = [
    { id: "summary", label: "Summary" }, { id: "overview", label: "Overview" }, { id: "project", label: "Inputs" },
    { id: "capital", label: "Capital" }, { id: "returns", label: "Analysis" },
    { id: "sponsor", label: "Sponsor" }, { id: "portfolio", label: "Portfolio" }, { id: "fund", label: "Fund" },
  ];
  const Pill = ({ label, value }) => (<div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}><span style={{ color: P.t3 }}>{label}</span><span style={{ fontWeight: 700, color: P.text }}>{value}</span></div>);
  const Sep2 = () => <div style={{ width: 1, height: 14, background: P.border, margin: "0 4px" }} />;
  const shareLabels = { revenue: "Revenue", ebitda: "EBITDA", cashflow: "Cash Flow" };

  // ═══ EXECUTIVE SUMMARY ═══
  const SummaryPage = () => {
    const yr1 = m.ann[1] || {};
    const yrN = m.ann[m.ann.length - 1] || {};
    const ebMargin = yr1.tRev > 0 ? yr1.ebitda / yr1.tRev : 0;
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        {/* HEADER */}
        <div style={{ background: `linear-gradient(135deg, ${P.blue}06, ${P.pos}04)`, borderRadius: 16, padding: "28px 32px", border: `1px solid ${P.blue}15` }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: P.blue, letterSpacing: "0.05em", marginBottom: 6 }}>INVESTMENT MEMORANDUM</div>
          <div style={{ fontSize: 24, fontWeight: 800, color: P.text, letterSpacing: "-0.02em" }}>BetterCity EV Charging — {i.siteName}</div>
          <div style={{ fontSize: 13, color: P.t2, marginTop: 4, lineHeight: 1.6 }}>
            {i.siteDesc || "Charging as a Service"} · {m.tc} Level 2 chargers · {i.operationalLife}-year operating term · {fmtD(m.totalProjectCost)} total investment
          </div>
          <div style={{ fontSize: 12, color: P.t3, marginTop: 8 }}>
            BetterCity proposes deploying {m.tc} Level 2 EV chargers generating {fmtD(yr1.tRev)} Year 1 revenue at a {fmtPct(ebMargin)} EBITDA margin.
            The project achieves a {fmtPct(m.ulpt)} unlevered IRR with {fmtPct(m.mcPosNPV)} probability of positive NPV across {m.mcResults.length} Monte Carlo scenarios.
            {m.itcCredit > 0 ? ` A ${(i.itcRate * 100).toFixed(0)}% ITC under §30C provides ${fmtD(m.itcCredit)} in Year 1 tax credits.` : ""}
            {i.rampMonths > 0 ? ` Revenue ramps from ${(i.rampStartPct * 100).toFixed(0)}% over ${i.rampMonths} months.` : ""}
          </div>
        </div>

        {/* HEADLINE METRICS — 6 large cards */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 14 }}>
          <div style={{ background: P.white, borderRadius: 14, padding: "18px 20px", border: `1px solid ${P.borderLight}`, textAlign: "center" }}>
            <div style={{ fontSize: 36, fontWeight: 800, color: m.ulpt >= 0.08 ? P.pos : m.ulpt >= 0.05 ? P.text : P.neg, letterSpacing: "-0.03em" }}>{fmtPct(m.ulpt)}</div>
            <div style={{ fontSize: 11, color: P.t3, marginTop: 2 }}>Unlevered Pre-Tax IRR</div>
            <div style={{ fontSize: 10, color: P.t4, marginTop: 1 }}>After-Tax: {fmtPct(m.ulat)}</div>
          </div>
          <div style={{ background: P.white, borderRadius: 14, padding: "18px 20px", border: `1px solid ${P.borderLight}`, textAlign: "center" }}>
            <div style={{ fontSize: 36, fontWeight: 800, color: m.npvUnlev >= 0 ? P.pos : P.neg, letterSpacing: "-0.03em" }}>{fmtD(m.npvUnlev)}</div>
            <div style={{ fontSize: 11, color: P.t3, marginTop: 2 }}>Project NPV</div>
            <div style={{ fontSize: 10, color: P.t4, marginTop: 1 }}>Levered: {fmtD(m.npvLev)}</div>
          </div>
          <div style={{ background: P.white, borderRadius: 14, padding: "18px 20px", border: `1px solid ${P.borderLight}`, textAlign: "center" }}>
            <div style={{ fontSize: 36, fontWeight: 800, color: P.blue, letterSpacing: "-0.03em" }}>{m.avgD.toFixed(2)}x</div>
            <div style={{ fontSize: 11, color: P.t3, marginTop: 2 }}>Avg DSCR</div>
            <div style={{ fontSize: 10, color: P.t4, marginTop: 1 }}>Min: {m.minD.toFixed(2)}x · Payback Yr {m.pb}</div>
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 14 }}>
          <div style={{ background: P.white, borderRadius: 14, padding: "14px 20px", border: `1px solid ${P.borderLight}`, textAlign: "center" }}>
            <div style={{ fontSize: 24, fontWeight: 800, color: P.text, letterSpacing: "-0.02em" }}>{fmtD(m.totalProjectCost)}</div>
            <div style={{ fontSize: 11, color: P.t3 }}>Total Investment</div>
          </div>
          <div style={{ background: P.white, borderRadius: 14, padding: "14px 20px", border: `1px solid ${P.borderLight}`, textAlign: "center" }}>
            <div style={{ fontSize: 24, fontWeight: 800, color: P.text, letterSpacing: "-0.02em" }}>{fmtD(m.eq)} / {fmtD(m.debt)}</div>
            <div style={{ fontSize: 11, color: P.t3 }}>Equity / Debt</div>
          </div>
          <div style={{ background: P.white, borderRadius: 14, padding: "14px 20px", border: `1px solid ${P.borderLight}`, textAlign: "center" }}>
            <div style={{ fontSize: 24, fontWeight: 800, color: P.pos, letterSpacing: "-0.02em" }}>{fmtPct(m.roi)}</div>
            <div style={{ fontSize: 11, color: P.t3 }}>10-Year ROI</div>
          </div>
        </div>

        {/* EBITDA TRAJECTORY CHART */}
        <Card title="Revenue & EBITDA Trajectory">
          <Chrt data={m.ann.filter(d => d.yr > 0)} labelKey="year" bars={[{ key: "tRev", label: "Revenue", color: P.blue }, { key: "ebitda", label: "EBITDA", color: P.pos }]} height={180} />
        </Card>

        {/* SOURCES & USES + RISK */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <Card title="Sources & Uses">
            <Sub>Uses</Sub>
            <Row label="Development" value={fmtD(m.devEx)} />
            <Row label="Capital Expenditures" value={fmtD(m.capEx)} />
            {m.idc > 0 && <Row label="IDC" value={fmtD(m.idc)} />}
            <Row label="Transaction & Reserves" value={fmtD(i.transactionCosts + m.dsrf + m.wcr)} />
            <Div /><Row label="Total Uses" value={fmtD(m.totalProjectCost + i.transactionCosts + m.dsrf + m.wcr)} bold />
            <div style={{ height: 10 }} />
            <Sub>Sources</Sub>
            <Row label="Equity" value={fmtD(m.eq)} />
            <Row label="Back Leverage" value={fmtD(m.debt)} />
            <Row label="Direct Rebate" value={fmtD(m.rebate)} />
            {m.itcCredit > 0 && <Row label={`ITC (§30C)`} value={fmtD(m.itcCredit)} color={P.pos} />}
          </Card>
          <Card title="Risk Summary">
            <Sub>Monte Carlo ({m.mcResults.length} simulations)</Sub>
            <Row label="P10 IRR (downside)" value={fmtPct(m.mcP10)} color={P.neg} />
            <Row label="P50 IRR (median)" value={fmtPct(m.mcP50)} color={P.blue} bold />
            <Row label="P90 IRR (upside)" value={fmtPct(m.mcP90)} color={P.pos} />
            <Row label="Prob. NPV > 0" value={fmtPct(m.mcPosNPV)} color={m.mcPosNPV > 0.7 ? P.pos : P.neg} bold />
            <Div />
            <Sub>Key Sensitivities</Sub>
            {m.tornado.slice(0, 4).map(t => (
              <Row key={t.key} label={t.label} value={`${fmtPct(t.loIRR)} – ${fmtPct(t.hiIRR)}`} />
            ))}
            <Div />
            <Sub>Break-Even</Sub>
            {m.breakEven.bePrice && <Row label="Min Charging Rate" value={`$${m.breakEven.bePrice.toFixed(0)}/MWh`} />}
            {m.breakEven.bePower && <Row label="Max Power Cost" value={`$${m.breakEven.bePower.toFixed(0)}/MWh`} />}
            {m.covBreaches.length > 0 && (
              <div style={{ fontSize: 11, padding: "6px 10px", background: `${P.neg}08`, borderRadius: 6, border: `1px solid ${P.neg}20`, marginTop: 6, color: P.t2 }}>
                ⚠ DSCR covenant ({i.dscrCovenant.toFixed(2)}x) breached in Years {m.covBreaches.map(b => b.yr).join(", ")}
              </div>
            )}
          </Card>
        </div>

        <div style={{ fontSize: 10, color: P.t4, textAlign: "center", marginTop: 4 }}>
          BetterCity One · EV Charging Financial Model · CONFIDENTIAL · {new Date().toLocaleDateString()}
        </div>

        {/* SITE COMPARISON */}
        <Card title="Site Comparison">
          <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
            <button onClick={saveSite} style={{ padding: "6px 14px", borderRadius: 8, border: `1px solid ${P.blue}30`, background: P.blueSoft, color: P.blue, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: font }}>
              + Save Current Site ({i.siteName})
            </button>
            <div style={{ fontSize: 11, color: P.t3, display: "flex", alignItems: "center" }}>{savedSites.length} sites saved</div>
          </div>
          {savedSites.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                <thead>
                  <tr>
                    <th style={{ padding: "6px 8px", textAlign: "left", borderBottom: `2px solid ${P.border}`, color: P.t3 }}>Metric</th>
                    <th style={{ padding: "6px 8px", textAlign: "center", borderBottom: `2px solid ${P.blue}`, color: P.blue, fontWeight: 700 }}>{i.siteName} (current)</th>
                    {savedSites.map(s => (
                      <th key={s.id} style={{ padding: "6px 8px", textAlign: "center", borderBottom: `2px solid ${P.border}`, color: P.t2 }}>
                        {s.name}
                        <div style={{ display: "flex", gap: 4, justifyContent: "center", marginTop: 2 }}>
                          <button onClick={() => loadSite(s)} style={{ fontSize: 9, color: P.blue, background: "none", border: "none", cursor: "pointer", fontFamily: font }}>Load</button>
                          <button onClick={() => deleteSite(s.id)} style={{ fontSize: 9, color: P.neg, background: "none", border: "none", cursor: "pointer", fontFamily: font }}>×</button>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[
                    { label: "Chargers", fmt: (r) => `${r.tc}` },
                    { label: "Total Investment", fmt: (r) => fmtD(r.cost) },
                    { label: "Equity", fmt: (r) => fmtD(r.eq) },
                    { label: "Unlev IRR", fmt: (r) => fmtPct(r.irr), good: true },
                    { label: "NPV", fmt: (r) => fmtD(r.npv), good: true },
                    { label: "Avg DSCR", fmt: (r) => `${r.avgDSCR.toFixed(2)}x` },
                    { label: "Payback", fmt: (r) => `Year ${r.pb}` },
                    { label: "Year 1 Revenue", fmt: (r) => fmtD(r.yr1Rev), good: true },
                    { label: "Year 1 EBITDA", fmt: (r) => fmtD(r.yr1EB), good: true },
                    { label: "EBITDA Margin", fmt: (r) => fmtPct(r.ebMargin) },
                    { label: "ROI", fmt: (r) => fmtPct(r.roi), good: true },
                    { label: "LCOC ($/kWh)", fmt: (r) => `$${r.lcoc.toFixed(4)}` },
                  ].map((row, ri) => {
                    const current = runMini(i);
                    const siteResults = savedSites.map(s => runMini(s.inputs));
                    return (
                      <tr key={ri} style={{ borderBottom: `1px solid ${P.borderLight}` }}>
                        <td style={{ padding: "4px 8px", color: P.t3, fontWeight: 500 }}>{row.label}</td>
                        <td style={{ padding: "4px 8px", textAlign: "center", fontWeight: 600, color: P.blue }}>{row.fmt(current)}</td>
                        {siteResults.map((r, si) => (
                          <td key={si} style={{ padding: "4px 8px", textAlign: "center", fontWeight: 500, color: P.t2 }}>{row.fmt(r)}</td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {savedSites.length === 0 && (
            <div style={{ fontSize: 11, color: P.t4, padding: "12px 0" }}>
              Save the current site configuration, then switch inputs and save another site to compare them side-by-side.
            </div>
          )}
        </Card>
      </div>
    );
  };

  // ═══ OVERVIEW ═══
  const Overview = () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 14 }}>
        <Metric label="Unlev Pre-Tax IRR" value={fmtPct(m.ulpt)} health={<Health value={m.ulpt} good={0.08} ok={0.05} />} sub={`After-Tax: ${fmtPct(m.ulat)}`} />
        <Metric label="Lev After-Tax IRR" value={fmtPct(m.lat)} health={<Health value={m.lat} good={0.06} ok={0.03} />} sub={`Pre-Tax: ${fmtPct(m.lpt)}`} />
        <Metric label="Avg DSCR" value={`${m.avgD.toFixed(2)}x`} health={<Health value={m.avgD} good={1.3} ok={1.15} />} sub={`Min: ${m.minD.toFixed(2)}x`} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 14 }}>
        <Metric label="Project NPV" value={fmtD(m.npvUnlev)} health={<Health value={m.npvUnlev} good={100000} ok={0} />} sub={`Levered: ${fmtD(m.npvLev)}`} positive={m.npvUnlev > 0} negative={m.npvUnlev < 0} />
        <Metric label="Payback" value={`Year ${m.pb}`} health={<Health value={11 - m.pb} good={4} ok={1} />} sub={`ROI: ${fmtPct(m.roi)}`} />
        <Metric label="LCOC" value={`$${m.lcoc.toFixed(3)}/kWh`} sub={`${fmtD(m.lcoc * 1000)}/MWh · ${(m.totalKWh / 1000).toFixed(0)} MWh total`} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <Card title="Sources & Uses">
          <Sub>Uses</Sub>
          <Row label="Development (Soft Costs)" value={fmtD(m.devEx)} />
          <Row label="Capital Expenditures" value={fmtD(m.capEx)} />
          {m.idc > 0 && <Row label="Interest During Construction" value={fmtD(m.idc)} />}
          <Row label="Transaction Costs" value={fmtD(i.transactionCosts)} />
          {m.dsrf > 0 && <Row label="Debt Service Reserve" value={fmtD(m.dsrf)} />}
          {m.wcr > 0 && <Row label="Working Capital Reserve" value={fmtD(m.wcr)} />}
          <Div /><Row label="Total Uses" value={fmtD(m.totalProjectCost + i.transactionCosts + m.dsrf + m.wcr)} bold />
          <div style={{ height: 14 }} />
          <Sub>Sources</Sub>
          <Row label="Equity" value={fmtD(m.eq)} />
          <Row label="Back Leverage Debt" value={fmtD(m.debt)} />
          <Row label="Direct Rebate" value={fmtD(m.rebate)} />
          {m.itcCredit > 0 && <Row label={`ITC (${(i.itcRate * 100).toFixed(0)}% § 30C)`} value={fmtD(m.itcCredit)} color={P.pos} />}
          {m.terminalValue > 0 && <><Div /><Row label={`Terminal Value (Yr ${i.operationalLife})`} value={fmtD(m.terminalValue)} color={P.pos} /></>}
        </Card>
        <Card title="Key Economics">
          <Row label="Total Investment" value={fmtD(m.totalProjectCost)} />
          {m.idc > 0 && <Row label="  incl. IDC" value={fmtD(m.idc)} />}
          <Row label="Equity Required" value={fmtD(m.eq)} />
          <Row label="Debt / Equity" value={fmtPct(m.dte)} />
          {m.itcCredit > 0 && <><Div /><Row label="ITC Credit (Yr 1)" value={fmtD(m.itcCredit)} color={P.pos} /></>}
          <Div />
          <Row label="10-Year Revenue" value={fmtM(m.tRev)} color={P.pos} />
          <Row label="10-Year OpEx" value={fmtM(m.tOp)} color={P.neg} />
          <Row label="10-Year EBITDA" value={fmtM(m.tRev - m.tOp)} color={P.blue} />
          <Div />
          <Row label="Per Charger Revenue (Yr 1)" value={m.tc > 0 && m.ann[1] ? fmtD(m.ann[1].tRev / m.tc) : "—"} />
          <Row label="Per Charger EBITDA (Yr 1)" value={m.tc > 0 && m.ann[1] ? fmtD(m.ann[1].ebitda / m.tc) : "—"} />
        </Card>
      </div>
      <Card title="Annual Performance">
        <Chrt data={m.ann.filter(d => d.yr > 0)} labelKey="year" bars={[{ key: "tRev", label: "Revenue", color: P.blue }, { key: "tOp", label: "OpEx", color: P.t4 }, { key: "ebitda", label: "EBITDA", color: `${P.blue}60` }]} height={200} />
      </Card>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <Card title="Revenue Mix (Year 1)">
          {(() => {
            const yr1 = m.ann[1]; if (!yr1) return null;
            const items = [
              { label: "L2 Charging", value: yr1.cRev, color: P.blue },
              { label: "DCFC", value: yr1.dcfcRev || 0, color: "#007AFF" },
              { label: "Plug-In Fees", value: yr1.pRev, color: "#5856D6" },
              { label: "Subscription", value: yr1.mRev, color: "#AF52DE" },
              { label: "Grid Services", value: yr1.gRev, color: "#FF9500" },
              { label: "Rebate", value: yr1.rbRev, color: P.pos },
            ].filter(d => d.value > 0);
            const total = items.reduce((s, d) => s + d.value, 0);
            return items.map(d => (
              <div key={d.label} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0" }}>
                <div style={{ width: 10, height: 10, borderRadius: 3, background: d.color, flexShrink: 0 }} />
                <div style={{ flex: 1, fontSize: 12, color: P.t2 }}>{d.label}</div>
                <div style={{ fontSize: 12, fontWeight: 600, color: P.text, width: 70, textAlign: "right" }}>{fmtD(d.value)}</div>
                <div style={{ width: 80, height: 8, background: P.neutral, borderRadius: 4, overflow: "hidden" }}>
                  <div style={{ height: "100%", width: `${total > 0 ? (d.value / total) * 100 : 0}%`, background: d.color, borderRadius: 4, transition: "width 0.3s" }} />
                </div>
                <div style={{ fontSize: 11, color: P.t3, width: 36, textAlign: "right" }}>{total > 0 ? `${((d.value / total) * 100).toFixed(0)}%` : "—"}</div>
              </div>
            ));
          })()}
        </Card>
        <Card title="OpEx Breakdown (Year 1)">
          {(() => {
            const yr1 = m.ann[1]; if (!yr1) return null;
            const items = [
              { label: "Electricity", value: yr1.pwC, color: "#FF3B30" },
              { label: "Salary", value: yr1.sal, color: "#FF9500" },
              { label: "Sales Tax", value: yr1.sTx, color: "#FFCC00" },
              { label: "SURGE Software", value: yr1.sSW, color: "#5856D6" },
              { label: "SURGE Fees", value: yr1.sFee, color: "#AF52DE" },
              { label: "Maintenance", value: yr1.mnt, color: "#007AFF" },
              { label: "Insurance", value: yr1.ins || 0, color: "#34C759" },
              { label: "G&A", value: yr1.ga || 0, color: "#5AC8FA" },
              { label: "Other", value: (yr1.pPrc || 0) + (yr1.mon || 0) + (yr1.lse || 0), color: P.t4 },
            ].filter(d => d.value > 0);
            const total = items.reduce((s, d) => s + d.value, 0);
            return items.map(d => (
              <div key={d.label} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0" }}>
                <div style={{ width: 10, height: 10, borderRadius: 3, background: d.color, flexShrink: 0 }} />
                <div style={{ flex: 1, fontSize: 12, color: P.t2 }}>{d.label}</div>
                <div style={{ fontSize: 12, fontWeight: 600, color: P.text, width: 70, textAlign: "right" }}>{fmtD(d.value)}</div>
                <div style={{ width: 80, height: 8, background: P.neutral, borderRadius: 4, overflow: "hidden" }}>
                  <div style={{ height: "100%", width: `${total > 0 ? (d.value / total) * 100 : 0}%`, background: d.color, borderRadius: 4, transition: "width 0.3s" }} />
                </div>
                <div style={{ fontSize: 11, color: P.t3, width: 36, textAlign: "right" }}>{total > 0 ? `${((d.value / total) * 100).toFixed(0)}%` : "—"}</div>
              </div>
            ));
          })()}
        </Card>
      </div>
    </div>
  );

  // ═══ PROJECT (merged: setup + revenue + costs) ═══
  const ProjectPage = () => {
    const yr1 = m.ann[1];
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {/* SITE IDENTITY */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 120px 140px", gap: 12 }}>
          <div>
            <label style={{ fontSize: 11, color: P.t3, fontWeight: 500, display: "block", marginBottom: 3 }}>Site Name</label>
            <input value={i.siteName} onChange={(e) => set("siteName", e.target.value)} style={{ width: "100%", padding: "7px 10px", background: P.white, border: `1px solid ${P.borderLight}`, borderRadius: 8, color: P.text, fontSize: 13, fontWeight: 600, fontFamily: font }} />
          </div>
          <div>
            <label style={{ fontSize: 11, color: P.t3, fontWeight: 500, display: "block", marginBottom: 3 }}>Description</label>
            <input value={i.siteDesc} onChange={(e) => set("siteDesc", e.target.value)} style={{ width: "100%", padding: "7px 10px", background: P.white, border: `1px solid ${P.borderLight}`, borderRadius: 8, color: P.text, fontSize: 13, fontFamily: font }} />
          </div>
          <div>
            <label style={{ fontSize: 11, color: P.t3, fontWeight: 500, display: "block", marginBottom: 3 }}>Currency</label>
            <select value={i.currency} onChange={(e) => set("currency", e.target.value)} style={{ width: "100%", padding: "7px 6px", background: P.white, border: `1px solid ${P.borderLight}`, borderRadius: 8, color: P.text, fontSize: 12, fontFamily: font }}>
              {Object.keys(currSymbols).map(c => <option key={c} value={c}>{c} ({currSymbols[c]})</option>)}
            </select>
          </div>
          <div>
            <label style={{ fontSize: 11, color: P.t3, fontWeight: 500, display: "block", marginBottom: 3 }}>Inflation Rate</label>
            <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
              <input type="number" value={(i.inflationRate * 100).toFixed(1)} onChange={(e) => set("inflationRate", parseFloat(e.target.value) / 100 || 0)} style={{ width: 60, padding: "7px 6px", background: P.white, border: `1px solid ${P.borderLight}`, borderRadius: 8, color: P.text, fontSize: 12, fontFamily: font, textAlign: "right" }} />
              <span style={{ fontSize: 11, color: P.t3 }}>%</span>
              {i.inflationRate > 0 && (
                <label style={{ fontSize: 10, color: P.t3, display: "flex", alignItems: "center", gap: 3, cursor: "pointer" }}>
                  <input type="checkbox" checked={showReal} onChange={(e) => setShowReal(e.target.checked)} style={{ accentColor: P.blue }} />
                  Real
                </label>
              )}
            </div>
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 14 }}>
          <Metric label="Total Project Cost" value={fmtD(m.cost)} sub={`${fmtD(m.tc > 0 ? m.cost / m.tc : 0)} per charger`} />
          <Metric label="Year 1 Revenue" value={fmtD(yr1?.tRev || 0)} positive />
          <Metric label="Year 1 EBITDA" value={fmtD(yr1?.ebitda || 0)} positive sub={yr1 && yr1.tRev > 0 ? `Margin: ${fmtPct(yr1.ebitda / yr1.tRev)}` : ""} />
          <Metric label="Year 1 OpEx" value={fmtD(yr1?.tOp || 0)} negative />
        </div>

        {/* CHARGERS + CAPEX */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <Card title="Charger Configuration">
            <Field label="Level 2 Dedicated" value={i.numDedicated} onChange={(v) => set("numDedicated", v)} hint="Assigned parking spots with chargers" min={0} max={1000} />
            <Field label="Level 2 Community" value={i.numCommunity} onChange={(v) => set("numCommunity", v)} hint="Shared among building tenants" />
            <Field label="Level 2 Public" value={i.numPublic} onChange={(v) => set("numPublic", v)} hint="Open to general public" />
            <Div />
            <Collapsible title={`DC Fast Charging (${i.numDCFC || 0} units)`} defaultOpen={i.numDCFC > 0}>
              <Field label="DCFC Units" value={i.numDCFC || 0} onChange={(v) => set("numDCFC", v)} hint="150kW+ fast chargers" />
              {(i.numDCFC || 0) > 0 && <>
                <Field label="DCFC Capacity" value={i.dcfcCapacityKW} onChange={(v) => set("dcfcCapacityKW", v)} suffix="kW" step={25} />
                <Field label="DCFC Price" value={i.dcfcPrice} onChange={(v) => set("dcfcPrice", v)} prefix="$" suffix="/kWh" step={0.05} />
                <Field label="Sessions/Day" value={i.dcfcSessionsPerDay} onChange={(v) => set("dcfcSessionsPerDay", v)} step={1} />
                <Field label="kWh/Session" value={i.dcfcKWhPerSession} onChange={(v) => set("dcfcKWhPerSession", v)} step={5} />
                <Field label="Cost/Unit" value={i.dcfcCostPerUnit} onChange={(v) => set("dcfcCostPerUnit", v)} prefix="$" step={5000} />
                <Field label="Demand Charge" value={i.dcfcDemandChargeKW || 0} onChange={(v) => set("dcfcDemandChargeKW", v)} prefix="$" suffix="/kW-mo" step={1} />
              </>}
            </Collapsible>
            <Div />
            <Field label="Capacity per Charger" value={i.capacityKW} onChange={(v) => set("capacityKW", v)} suffix="kW" step={0.1} />
            <Field label="Sessions/Port/Month" value={i.sessionsPerMonth} onChange={(v) => set("sessionsPerMonth", v)} />
            <Field label="Hours per Session" value={i.hoursPerSession} onChange={(v) => set("hoursPerSession", v)} />
            <Div />
            <Row label="Total Chargers" value={m.tc + (i.numDCFC || 0)} color={P.blue} />
            <Row label="L2 Capacity" value={`${m.capKW.toFixed(1)} kW`} />
            {(i.numDCFC || 0) > 0 && <Row label="DCFC Capacity" value={`${((i.numDCFC || 0) * (i.dcfcCapacityKW || 150)).toFixed(0)} kW`} color={P.blue} />}
            <Row label="Monthly Energy" value={`${fmt(m.meT)} kWh`} />
          </Card>
          <Card title="Capital Expenditures">
            <Field label="Conductors/Conduit" value={i.conductors} onChange={(v) => set("conductors", v)} prefix="$" step={1000} />
            <Field label="Primary Wiring" value={i.primaryWiring} onChange={(v) => set("primaryWiring", v)} prefix="$" step={1000} />
            <Field label="Interconnection" value={i.interconnectionCost || 0} onChange={(v) => set("interconnectionCost", v)} prefix="$" step={5000} hint="Utility service upgrade / transformer" />
            <Field label="Contingency" value={(i.contingencyPct * 100).toFixed(0)} onChange={(v) => set("contingencyPct", v / 100)} suffix="%" step={1} />
            <Collapsible title="More CapEx Line Items">
              <Field label="Panels" value={i.panels} onChange={(v) => set("panels", v)} prefix="$" step={100} />
              <Field label="Meter Pan" value={i.meterPan} onChange={(v) => set("meterPan", v)} prefix="$" step={100} />
              <Field label="Switch Gear" value={i.switchGear} onChange={(v) => set("switchGear", v)} prefix="$" step={100} />
              <Field label="Extra Materials" value={i.extraMaterials} onChange={(v) => set("extraMaterials", v)} prefix="$" step={100} />
              <Field label="Firestop" value={i.firestop} onChange={(v) => set("firestop", v)} prefix="$" step={100} />
              <Field label="Extra Hours" value={i.extraHours} onChange={(v) => set("extraHours", v)} prefix="$" step={1000} />
            </Collapsible>
            <Collapsible title="Development (Soft) Costs" defaultOpen={false}>
              <Field label="Project Mgmt" value={i.projectMgmt} onChange={(v) => set("projectMgmt", v)} prefix="$" step={1000} />
              <Field label="Permitting" value={i.permitting} onChange={(v) => set("permitting", v)} prefix="$" step={100} />
              <Field label="Site Planning" value={i.sitePlanning} onChange={(v) => set("sitePlanning", v)} prefix="$" step={100} />
              <Field label="Design & Eng" value={i.designEng} onChange={(v) => set("designEng", v)} prefix="$" step={1000} />
            </Collapsible>
            <Div />
            <Row label="CapEx" value={fmtD(m.capEx)} />
            <Row label="DevEx" value={fmtD(m.devEx)} />
            <Row label="Total Project Cost" value={fmtD(m.cost)} color={P.blue} bold />
          </Card>
        </div>

        {/* REVENUE + ELECTRICITY + OPEX */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16 }}>
          <Card title="Revenue">
            <Field label="Charging Rate" value={i.chargingPrice} onChange={(v) => set("chargingPrice", v)} prefix="$" suffix="/MWh" step={10} min={0} max={2000} warn={(v) => v > 1000 ? "Above typical range" : v < 100 ? "Below typical range" : null} />
            <Field label="Utilization Growth" value={(i.utilizationGrowthRate * 100).toFixed(1)} onChange={(v) => set("utilizationGrowthRate", v / 100)} suffix="%" step={0.5} />
            <Field label="Ramp-Up Period" value={i.rampMonths} onChange={(v) => set("rampMonths", v)} suffix="months" step={3} hint={i.rampMonths > 0 ? `Yr 1 starts at ${(i.rampStartPct * 100).toFixed(0)}% → 100%` : "0 = instant full utilization"} />
            {i.rampMonths > 0 && <Field label="Ramp Start %" value={(i.rampStartPct * 100).toFixed(0)} onChange={(v) => set("rampStartPct", v / 100)} suffix="%" step={5} hint="Initial utilization as % of steady state" />}
            <Field label="Revenue Escalation" value={(i.revenueEsc * 100).toFixed(1)} onChange={(v) => set("revenueEsc", v / 100)} suffix="%/yr" step={0.5} hint="Annual charging price increase" />
            <Collapsible title="Seasonality" defaultOpen={false}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                <label style={{ fontSize: 11, color: P.t2, display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
                  <input type="checkbox" checked={i.seasonality} onChange={(e) => set("seasonality", e.target.checked)} style={{ accentColor: P.blue }} />
                  Enable seasonal adjustment
                </label>
              </div>
              {i.seasonality && <Field label="Winter Util Drop" value={(i.winterUtilDrop * 100).toFixed(0)} onChange={(v) => set("winterUtilDrop", v / 100)} suffix="%" step={5} hint="Dec–Mar utilization reduction vs summer" />}
            </Collapsible>
            <Field label="Rebate/Charger" value={i.directRebatePerCharger} onChange={(v) => set("directRebatePerCharger", v)} prefix="$" step={100} hint="One-time Year 1" />
            <Collapsible title="Plug-in Fees" defaultOpen={false}>
              <Field label="Dedicated" value={i.plugInFeeDedicated} onChange={(v) => set("plugInFeeDedicated", v)} prefix="$" step={0.25} />
              <Field label="Community" value={i.plugInFeeCommunity} onChange={(v) => set("plugInFeeCommunity", v)} prefix="$" step={0.25} />
              <Field label="Public" value={i.plugInFeePublic} onChange={(v) => set("plugInFeePublic", v)} prefix="$" step={0.25} />
              <Field label="Monthly (Ded)" value={i.monthlyChargeDedicated} onChange={(v) => set("monthlyChargeDedicated", v)} prefix="$" />
            </Collapsible>
            <Collapsible title="Grid Services" defaultOpen={false}>
              <Field label="Peak Avoid (Sum)" value={i.peakAvoidSummer} onChange={(v) => set("peakAvoidSummer", v)} prefix="$" suffix="/kW" />
              <Field label="Peak Avoid (Win)" value={i.peakAvoidWinter} onChange={(v) => set("peakAvoidWinter", v)} prefix="$" suffix="/kW" />
              <Field label="Off-Peak Incentive" value={i.offPeakIncentive} onChange={(v) => set("offPeakIncentive", v)} prefix="$" suffix="/MWh" />
              <Field label="CSRP" value={i.csrpRate} onChange={(v) => set("csrpRate", v)} prefix="$" suffix="/kW-mo" />
              <Field label="DLRP" value={i.dlrpRate} onChange={(v) => set("dlrpRate", v)} prefix="$" suffix="/kW-mo" />
              <Div />
              <Field label="Peak Wt" value={(i.peakAvoidWeight * 100).toFixed(0)} onChange={(v) => set("peakAvoidWeight", v / 100)} suffix="%" step={5} />
              <Field label="Off-Peak Wt" value={(i.offPeakWeight * 100).toFixed(0)} onChange={(v) => set("offPeakWeight", v / 100)} suffix="%" step={5} />
              <Field label="CSRP Wt" value={(i.csrpWeight * 100).toFixed(0)} onChange={(v) => set("csrpWeight", v / 100)} suffix="%" step={5} />
              <Field label="DLRP Wt" value={(i.dlrpWeight * 100).toFixed(0)} onChange={(v) => set("dlrpWeight", v / 100)} suffix="%" step={5} />
              <Div />
              <Field label="Grid Svc Esc" value={(i.gridServiceEsc * 100).toFixed(1)} onChange={(v) => set("gridServiceEsc", v / 100)} suffix="%/yr" step={0.5} hint="Annual escalation for all grid services" />
            </Collapsible>
          </Card>
          <Card title="Electricity Rate">
            <div style={{ display: "flex", gap: 4, padding: 3, background: P.neutral, borderRadius: 8, marginBottom: 12 }}>
              {[["flat", "Flat $/MWh"], ["tou", "TOU + Demand"]].map(([val, label]) => (
                <button key={val} onClick={() => set("rateStructure", val)}
                  style={{ flex: 1, padding: "6px 0", fontSize: 12, fontWeight: 600, border: "none", borderRadius: 6, cursor: "pointer", fontFamily: font,
                    background: i.rateStructure === val ? P.white : "transparent", color: i.rateStructure === val ? P.blue : P.t3,
                    boxShadow: i.rateStructure === val ? "0 1px 3px rgba(0,0,0,0.08)" : "none" }}>
                  {label}
                </button>
              ))}
            </div>
            {i.rateStructure === "flat" ? (
              <>
                <Field label="Base Power Cost" value={i.basePowerCost} onChange={(v) => set("basePowerCost", v)} prefix="$" suffix="/MWh" step={1} />
                <Field label="Power Escalation" value={(i.powerCostEsc * 100).toFixed(1)} onChange={(v) => set("powerCostEsc", v / 100)} suffix="%" step={0.5} />
              </>
            ) : (
              <>
                <Sub>Energy Rates</Sub>
                <Field label="Off-Peak" value={i.offPeakRate} onChange={(v) => set("offPeakRate", v)} prefix="$" suffix="/kWh" step={0.01} width={80} />
                <Field label="Peak" value={i.peakRate} onChange={(v) => set("peakRate", v)} prefix="$" suffix="/kWh" step={0.01} width={80} />
                <Field label="Super Peak" value={i.superPeakRate} onChange={(v) => set("superPeakRate", v)} prefix="$" suffix="/kWh" step={0.05} width={80} />
                <Sub>Demand Charges</Sub>
                <Field label="Summer" value={i.demandChargeSummer} onChange={(v) => set("demandChargeSummer", v)} prefix="$" suffix="/kW-mo" step={0.5} />
                <Field label="Winter" value={i.demandChargeWinter} onChange={(v) => set("demandChargeWinter", v)} prefix="$" suffix="/kW-mo" step={0.5} />
                <Field label="Peak Demand" value={i.peakDemandKW > 0 ? i.peakDemandKW : Math.round(m.capKW * 0.4)} onChange={(v) => set("peakDemandKW", v)} suffix="kW" step={5} hint={i.peakDemandKW === 0 ? "Auto: 40% of connected" : ""} />
                <Field label="Customer" value={i.customerCharge} onChange={(v) => set("customerCharge", v)} prefix="$" suffix="/mo" />
                <Sub>Profile</Sub>
                <Field label="Off-Peak %" value={(i.offPeakPct * 100).toFixed(0)} onChange={(v) => set("offPeakPct", v / 100)} suffix="%" step={5} />
                <Field label="Escalation" value={(i.powerCostEsc * 100).toFixed(1)} onChange={(v) => set("powerCostEsc", v / 100)} suffix="%" step={0.5} />
                <Div />
                <Sub>EV Phase-In Rate</Sub>
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  {[["none", "Std"], ["tier1", "T1"], ["tier2", "T2"], ["tier3", "T3"], ["tier4", "T4"]].map(([val, label]) => (
                    <button key={val} onClick={() => set("evPhaseIn", val)}
                      style={{ padding: "4px 8px", fontSize: 11, fontWeight: 500, border: `1px solid ${i.evPhaseIn === val ? P.blue : P.borderLight}`, borderRadius: 6, cursor: "pointer", fontFamily: font,
                        background: i.evPhaseIn === val ? `${P.blue}10` : P.bg, color: i.evPhaseIn === val ? P.blue : P.t3 }}>
                      {label}
                    </button>
                  ))}
                </div>
                {i.evPhaseIn !== "none" && <div style={{ fontSize: 10, color: P.t3, marginTop: 4 }}>Demand @ {({tier1: "25%", tier2: "50%", tier3: "75%", tier4: "90%"})[i.evPhaseIn]}</div>}
              </>
            )}
            <Div />
            <Row label="Effective Rate" value={`$${(m.effectiveRate * 1000).toFixed(1)}/MWh`} bold />
            <Row label="Yr 1 Electricity" value={fmtD(m.yr1PowerCost)} />
          </Card>
          <Card title="Operating Costs">
            <Field label="Sales Tax" value={(i.salesTaxRate * 100).toFixed(2)} onChange={(v) => set("salesTaxRate", v / 100)} suffix="%" step={0.1} />
            <Field label="Monthly Salary" value={i.salaryMonthly} onChange={(v) => set("salaryMonthly", v)} prefix="$" step={500} />
            <Field label="Maintenance/Charger" value={i.maintenancePerCharger} onChange={(v) => set("maintenancePerCharger", v)} prefix="$" suffix="/yr" step={5} />
            <Field label="Insurance" value={i.insuranceAnnual} onChange={(v) => set("insuranceAnnual", v)} prefix="$" suffix="/yr" step={500} />
            <Field label="G&A" value={i.gaAnnual} onChange={(v) => set("gaAnnual", v)} prefix="$" suffix="/yr" step={500} />
            <Field label="Degradation" value={(i.degradationRate * 100).toFixed(1)} onChange={(v) => set("degradationRate", v / 100)} suffix="%/yr" step={0.1} hint="Charger capacity loss per year" />
            <Collapsible title="Platform & Processing" defaultOpen={false}>
              <Field label="BC Software Fee" value={(i.surgeSoftwarePct * 100).toFixed(1)} onChange={(v) => set("surgeSoftwarePct", v / 100)} suffix="%" step={0.5} />
              <Field label="BC Per Ded/mo" value={i.surgePerDedicated} onChange={(v) => set("surgePerDedicated", v)} prefix="$" />
              <Field label="BC Per Comm/mo" value={i.surgePerCommunity} onChange={(v) => set("surgePerCommunity", v)} prefix="$" />
              <Field label="BC Per Pub/mo" value={i.surgePerPublic} onChange={(v) => set("surgePerPublic", v)} prefix="$" />
              <Field label="Payment Proc" value={(i.paymentProcessingPct * 100).toFixed(1)} onChange={(v) => set("paymentProcessingPct", v / 100)} suffix="%" step={0.5} />
              <Field label="Lease Cost" value={i.leasePerKWh} onChange={(v) => set("leasePerKWh", v)} prefix="$" suffix="/kWh" step={0.001} width={80} />
              <Field label="Monitoring" value={i.monitoringAnnual} onChange={(v) => set("monitoringAnnual", v)} prefix="$" suffix="/yr" step={100} />
            </Collapsible>
          </Card>
        </div>

        <Card title="Revenue by Year">
          <Chrt data={m.ann.filter(d => d.yr > 0)} labelKey="year" bars={[{ key: "cRev", label: "L2 Charging", color: P.blue }, { key: "dcfcRev", label: "DCFC", color: "#007AFF" }, { key: "pRev", label: "Plug-in", color: P.t3 }, { key: "gRev", label: "Grid Services", color: `${P.blue}50` }]} height={180} />
        </Card>

        <Card title="Assumption Notes / Audit Trail">
          <div style={{ fontSize: 11, color: P.t3, marginBottom: 8 }}>Attach notes to key assumptions. Notes are saved in JSON exports and appear in PDF reports.</div>
          {[
            ["chargingPrice", "Charging Rate"],
            ["basePowerCost", "Power Cost"],
            ["interestRate", "Interest Rate"],
            ["conductors", "CapEx (Conductors)"],
            ["itcRate", "ITC Rate"],
            ["utilizationGrowthRate", "Utilization Growth"],
            ["numDedicated", "Charger Count"],
            ["rampMonths", "Revenue Ramp"],
          ].map(([key, label]) => (
            <div key={key} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
              <div style={{ width: 140, fontSize: 11, color: P.t2, flexShrink: 0 }}>{label}</div>
              <input value={notes[key] || ""} onChange={(e) => setNote(key, e.target.value)} placeholder="Add note..."
                style={{ flex: 1, padding: "5px 8px", background: P.bg, border: `1px solid ${P.borderLight}`, borderRadius: 6, color: P.text, fontSize: 11, fontFamily: font }} />
            </div>
          ))}
          {Object.entries(notes).filter(([, v]) => v).length > 0 && (
            <div style={{ fontSize: 10, color: P.t4, marginTop: 6 }}>{Object.entries(notes).filter(([, v]) => v).length} notes saved</div>
          )}
        </Card>
      </div>
    );
  };

  // ═══ CAPITAL (debt + equity + tax + lifecycle) ═══
  const CapitalPage = () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 14 }}>
        <Metric label="Debt Sized" value={fmtD(m.debt)} sub={`D/E: ${fmtPct(m.dte)}`} />
        <Metric label="Equity Required" value={fmtD(m.eq)} sub={m.dsrf > 0 ? `Incl. ${fmtD(m.dsrf)} DSRF` : ""} />
        <Metric label="Annual Debt Service" value={fmtD(m.aDP)} />
        <Metric label="Avg DSCR" value={`${m.avgD.toFixed(2)}x`} health={<Health value={m.avgD} good={1.3} ok={1.15} />} sub={`Min: ${m.minD.toFixed(2)}x`} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <Card title="Debt Terms">
          <Field label="Interest Rate" value={(i.interestRate * 100).toFixed(2)} onChange={(v) => set("interestRate", v / 100)} suffix="%" step={0.25} min={0} max={25} warn={(v) => v > 12 ? "Very high rate" : null} />
          <Field label="Debt Term" value={i.debtTerm} onChange={(v) => set("debtTerm", v)} suffix="years" min={1} max={30} />
          <Field label="Target DSCR" value={i.targetDSCR} onChange={(v) => set("targetDSCR", v)} suffix="x" step={0.05} hint="Lenders typically want 1.2–1.4x" />
          <Field label="Transaction Costs" value={i.transactionCosts} onChange={(v) => set("transactionCosts", v)} prefix="$" step={5000} />
          <Div />
          <Field label="DSRF (months)" value={i.dsrfMonths} onChange={(v) => set("dsrfMonths", v)} suffix="mo" step={1} hint={i.dsrfMonths > 0 ? `Reserve: ${fmtD(m.dsrf)} → released Year ${i.debtTerm}` : "0 = disabled"} />
          <Field label="DSCR Covenant" value={i.dscrCovenant} onChange={(v) => set("dscrCovenant", v)} suffix="x" step={0.05} hint={i.dscrCovenant > 0 ? (m.covBreaches.length > 0 ? `⚠ Breached in ${m.covBreaches.length} years` : "✓ No breaches") : "0 = no covenant testing"} />
        </Card>
        <Card title="Tax & Project Lifecycle">
          <Field label="Federal Tax Rate" value={(i.fedTaxRate * 100).toFixed(1)} onChange={(v) => set("fedTaxRate", v / 100)} suffix="%" step={0.5} />
          <Field label="State Tax Rate" value={(i.stateTaxRate * 100).toFixed(1)} onChange={(v) => set("stateTaxRate", v / 100)} suffix="%" step={0.5} />
          <Field label="Operational Life" value={i.operationalLife} onChange={(v) => set("operationalLife", v)} suffix="years" />
          <Div />
          <Row label="Combined Rate" value={fmtPct(i.fedTaxRate + i.stateTaxRate)} />
          <Row label="Depreciation" value={i.bonusDepreciation ? "100% Bonus (Yr 1)" : "5-Year MACRS"} />
          <div style={{ display: "flex", gap: 12, margin: "8px 0", flexWrap: "wrap" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: P.t2, cursor: "pointer" }}>
              <input type="checkbox" checked={i.nolCarryforward} onChange={(e) => set("nolCarryforward", e.target.checked)} style={{ accentColor: P.blue }} />
              NOL Carryforward
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: P.t2, cursor: "pointer" }}>
              <input type="checkbox" checked={i.bonusDepreciation} onChange={(e) => set("bonusDepreciation", e.target.checked)} style={{ accentColor: P.blue }} />
              Bonus Depreciation
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: P.t2, cursor: "pointer" }}>
              <input type="checkbox" checked={i.dsrfInUnlevered} onChange={(e) => set("dsrfInUnlevered", e.target.checked)} style={{ accentColor: P.blue }} />
              DSRF in Unlevered
            </label>
          </div>
          <Div />
          <Sub>Tax Credits (IRA Section 30C)</Sub>
          <Field label="ITC Rate" value={(i.itcRate * 100).toFixed(0)} onChange={(v) => set("itcRate", v / 100)} suffix="%" step={5} hint={i.itcRate > 0 ? `Credit: ${fmtD(m.itcCredit)} in Year 1` : "0 = disabled"} />
          <Field label="Eligible Basis" value={(i.itcBasis * 100).toFixed(0)} onChange={(v) => set("itcBasis", v / 100)} suffix="%" step={5} hint="% of project cost eligible for ITC" />
          <Div />
          <Sub>Project Lifecycle</Sub>
          <Div />
          <Field label="Discount Rate" value={(i.discountRate * 100).toFixed(1)} onChange={(v) => set("discountRate", v / 100)} suffix="%" step={0.5} hint="For NPV calculations" min={0} max={30} />
          <Field label="Exit Multiple" value={i.exitMultiple} onChange={(v) => set("exitMultiple", v)} suffix="x EBITDA" step={0.5} hint={i.exitMultiple > 0 ? `TV: ${fmtD(m.terminalValue)}` : "0 = disabled"} />
          <Field label="Mid-Life Yr" value={i.midLifeYear} onChange={(v) => set("midLifeYear", v)} suffix={`of ${i.operationalLife}`} />
          <Field label="Replacement %" value={(i.midLifeCapExPct * 100).toFixed(0)} onChange={(v) => set("midLifeCapExPct", v / 100)} suffix="% of hardware" step={5} hint={i.midLifeCapExPct > 0 ? `${fmtD(m.midLifeCapEx)} in Year ${i.midLifeYear}` : "0 = disabled"} />
          <Div />
          <Sub>Pre-Development</Sub>
          <Field label="Construction Period" value={i.constructionMonths} onChange={(v) => set("constructionMonths", v)} suffix="months" step={1} hint={i.constructionMonths > 0 ? `IDC: ${fmtD(m.idc)}` : "0 = instant start"} />
          {i.constructionMonths > 0 && (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                <label style={{ fontSize: 11, color: P.t2, display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
                  <input type="checkbox" checked={i.useConstFin} onChange={(e) => set("useConstFin", e.target.checked)} style={{ accentColor: P.blue }} />
                  Construction-to-perm financing
                </label>
              </div>
              {i.useConstFin && (
                <Field label="Construction Rate" value={(i.constFinRate * 100).toFixed(2)} onChange={(v) => set("constFinRate", v / 100)} suffix="%" step={0.25} hint={`Converts to ${(i.interestRate * 100).toFixed(1)}% perm at COD`} />
              )}
            </>
          )}
          <Field label="Working Capital" value={i.workingCapitalReserve} onChange={(v) => set("workingCapitalReserve", v)} prefix="$" step={5000} hint={i.workingCapitalReserve > 0 ? "Funded at close, released at project end" : "0 = disabled"} />
        </Card>
      </div>
      <Card title="Amortization Schedule">
        <SummaryTable
          headers={["Year", "Beg Balance", "Interest", "Principal", "Debt Service", "End Balance", "DSCR"]}
          summaryRows={m.lev.filter(d => d.yr > 0 && d.ds > 0).filter((_, idx, a) => idx === 0 || idx === Math.floor(a.length / 2) || idx === a.length - 1).map(d => ({ cells: [d.year, fmtD((d.rd || 0) + (d.prin || 0)), fmtD(d.int), fmtD(d.prin), fmtD(d.ds), fmtD(d.rd), d.dscr > 0 ? `${d.dscr.toFixed(2)}x` : "—"], highlight: d.refi ? true : (d.dscr > 0 && d.dscr < 1.2) }))}
          allRows={m.lev.filter(d => d.yr > 0 && d.ds > 0).map(d => ({ cells: [`${d.year}${d.refi ? " ⟲" : ""}`, fmtD((d.rd || 0) + (d.prin || 0)), fmtD(d.int), fmtD(d.prin), fmtD(d.ds), fmtD(d.rd), d.dscr > 0 ? `${d.dscr.toFixed(2)}x` : "—"], highlight: d.refi ? true : (d.dscr > 0 && d.dscr < 1.2) }))}
        />
        {i.refiYear > 0 && <div style={{ fontSize: 11, color: P.blue, marginTop: 4 }}>⟲ Refinanced in Year {i.refiYear}: {fmtD(m.refiDebt || 0)} balance → {(i.refiRate * 100).toFixed(1)}% / {i.refiTerm}yr</div>}
        {i.dscrCovenant > 0 && m.covBreaches.length > 0 && (
          <div style={{ marginTop: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: P.neg, marginBottom: 4 }}>⚠ DSCR Covenant Breaches ({i.dscrCovenant.toFixed(2)}x)</div>
            {m.covBreaches.map(b => (
              <div key={b.yr} style={{ display: "flex", justifyContent: "space-between", fontSize: 11, padding: "2px 0", color: P.t2 }}>
                <span>Year {b.yr} ({b.year})</span>
                <span>DSCR: <span style={{ color: P.neg, fontWeight: 600 }}>{b.dscr.toFixed(2)}x</span></span>
                <span>Cash sweep needed: <span style={{ color: P.neg, fontWeight: 600 }}>{fmtD(b.sweepNeeded)}</span></span>
              </div>
            ))}
          </div>
        )}
        {i.dscrCovenant > 0 && m.covBreaches.length === 0 && (
          <div style={{ fontSize: 11, color: P.pos, marginTop: 4 }}>✓ No DSCR covenant breaches — all years above {i.dscrCovenant.toFixed(2)}x</div>
        )}
      </Card>
      <Card title="Tax & Depreciation Schedule">
        <SummaryTable
          headers={["Year", "EBITDA", "Depreciation", "Interest", "Taxable Inc", "Tax", "ITC", "NOL Bal", "After-Tax CF"]}
          summaryRows={m.tax.filter(d => d.yr > 0).filter((_, idx, a) => idx === 0 || idx === Math.floor(a.length / 2) || idx === a.length - 1).map(d => ({ cells: [d.year, fmtD(d.ebitda), fmtD(d.dep), fmtD(d.int), fmtD(d.ebitda - d.dep - d.int), fmtD(d.tx), d.itc > 0 ? fmtD(d.itc) : "—", d.nol > 0 ? fmtD(d.nol) : "—", fmtD(d.atcf)], highlight: d.tx < 0 }))}
          allRows={m.tax.filter(d => d.yr > 0).map(d => ({ cells: [d.year, fmtD(d.ebitda), fmtD(d.dep), fmtD(d.int), fmtD(d.ebitda - d.dep - d.int), fmtD(d.tx), d.itc > 0 ? fmtD(d.itc) : "—", d.nol > 0 ? fmtD(d.nol) : "—", fmtD(d.atcf)], highlight: d.tx < 0 }))}
        />
      </Card>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <Card title="Refinancing">
          <Field label="Refi Year" value={i.refiYear} onChange={(v) => set("refiYear", v)} suffix="" step={1} hint={i.refiYear > 0 ? `Refi in Year ${i.refiYear} at new terms below` : "0 = disabled"} />
          {i.refiYear > 0 && (
            <>
              <Field label="New Rate" value={(i.refiRate * 100).toFixed(2)} onChange={(v) => set("refiRate", v / 100)} suffix="%" step={0.25} />
              <Field label="New Term" value={i.refiTerm} onChange={(v) => set("refiTerm", v)} suffix="years" />
              {m.refiDebt > 0 && <Row label="Balance at Refi" value={fmtD(m.refiDebt)} color={P.blue} />}
            </>
          )}
        </Card>
        <Card title="Tax Equity Partnership Flip">
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: P.t2, cursor: "pointer", marginBottom: 6 }}>
            <input type="checkbox" checked={i.taxEquityFlip} onChange={(e) => set("taxEquityFlip", e.target.checked)} style={{ accentColor: P.blue }} />
            Enable Tax Equity Structure
          </label>
          {i.taxEquityFlip && (
            <>
              <Field label="TE Pre-Flip %" value={(i.taxEquityPct * 100).toFixed(0)} onChange={(v) => set("taxEquityPct", v / 100)} suffix="%" step={1} hint="Tax equity allocation before flip" />
              <Field label="Flip Year" value={i.flipYear} onChange={(v) => set("flipYear", v)} suffix="" step={1} />
              <Field label="Post-Flip %" value={(i.postFlipPct * 100).toFixed(0)} onChange={(v) => set("postFlipPct", v / 100)} suffix="%" step={1} hint="Tax equity residual after flip" />
              {m.teResults && (
                <>
                  <Div />
                  <Sub>Tax Equity Returns</Sub>
                  <Row label="TE Equity" value={fmtD(m.teResults.teEq)} />
                  <Row label="TE IRR" value={fmtPct(m.teResults.teIRR)} color={P.blue} bold />
                  <Row label="TE MOIC" value={`${m.teResults.teMOIC.toFixed(2)}x`} />
                  <Div />
                  <Sub>Developer Returns</Sub>
                  <Row label="Dev Equity" value={fmtD(m.teResults.devEq)} />
                  <Row label="Dev IRR" value={fmtPct(m.teResults.devIRR)} color={P.pos} bold />
                  <Row label="Dev MOIC" value={`${m.teResults.devMOIC.toFixed(2)}x`} />
                </>
              )}
            </>
          )}
        </Card>
      </div>
    </div>
  );

  // ═══ RETURNS (merged: cash flows + analysis) ═══
  const TornadoBar = ({ item, maxDelta, metric = "irr" }) => {
    const lo = metric === "irr" ? item.loIRR : item.loNPV;
    const hi = metric === "irr" ? item.hiIRR : item.hiNPV;
    const base = metric === "irr" ? m.baseIRR : m.baseNPV;
    const delta = metric === "irr" ? item.deltaIRR : item.deltaNPV;
    const loD = lo - base, hiD = hi - base;
    const scale = maxDelta > 0 ? 120 / maxDelta : 1;
    const loW = Math.abs(loD) * scale, hiW = Math.abs(hiD) * scale;
    const fmtV = metric === "irr" ? (v) => fmtPct(v) : (v) => fmtD(v);
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 0" }}>
        <div style={{ width: 130, textAlign: "right", fontSize: 12, color: P.t2, fontWeight: 500, flexShrink: 0 }}>{item.label}</div>
        <div style={{ flex: 1, display: "flex", alignItems: "center", position: "relative", height: 26 }}>
          <div style={{ position: "absolute", left: "50%", top: 0, bottom: 0, width: 1, background: P.border }} />
          {/* Low bar (left of center if negative delta) */}
          <div style={{ position: "absolute", right: "50%", height: 20, top: 3, width: loD < 0 ? loW : 0, background: P.neg, borderRadius: "4px 0 0 4px", opacity: 0.7 }} title={`-20%: ${fmtV(lo)}`} />
          <div style={{ position: "absolute", left: "50%", height: 20, top: 3, width: loD > 0 ? loW : 0, background: P.pos, borderRadius: "0 4px 4px 0", opacity: 0.7 }} title={`-20%: ${fmtV(lo)}`} />
          {/* High bar */}
          <div style={{ position: "absolute", left: "50%", height: 20, top: 3, width: hiD > 0 ? hiW : 0, background: P.pos, borderRadius: "0 4px 4px 0", opacity: 0.7 }} title={`+20%: ${fmtV(hi)}`} />
          <div style={{ position: "absolute", right: "50%", height: 20, top: 3, width: hiD < 0 ? hiW : 0, background: P.neg, borderRadius: "4px 0 0 4px", opacity: 0.7 }} title={`+20%: ${fmtV(hi)}`} />
        </div>
        <div style={{ width: 60, fontSize: 11, color: P.t3, textAlign: "left", flexShrink: 0 }}>Δ {fmtV(delta / 2)}</div>
      </div>
    );
  };

  const ReturnsPage = () => {
    const maxDeltaIRR = m.tornado.length ? Math.max(...m.tornado.map(t => t.deltaIRR)) : 0.01;
    const maxDeltaNPV = m.tornado.length ? Math.max(...m.tornado.map(t => t.deltaNPV)) : 1;
    const be = m.breakEven;
    const yr1 = m.ann[1];
    const yr1lev = m.lev[1];
    const yr1tax = m.tax[1];
    const waterfall = yr1 ? [
      { label: "Revenue", value: yr1.tRev, cum: yr1.tRev },
      { label: "OpEx", value: -yr1.tOp, cum: yr1.tRev - yr1.tOp },
      { label: "EBITDA", value: yr1.ebitda, cum: yr1.ebitda, highlight: true },
      { label: "Debt Svc", value: -yr1lev.ds, cum: yr1.ebitda - yr1lev.ds },
      { label: "Tax", value: -yr1tax.tx, cum: yr1.ebitda - yr1lev.ds - yr1tax.tx },
      { label: "Net CF", value: yr1tax.atcf, cum: yr1tax.atcf, highlight: true },
    ] : [];
    const wfMax = Math.max(...waterfall.map(w => Math.abs(w.cum)), ...waterfall.map(w => Math.abs(w.value)), 1);

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {/* TOP METRICS */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 14 }}>
          <Metric label="Project NPV" value={fmtD(m.npvUnlev)} health={<Health value={m.npvUnlev} good={100000} ok={0} />} sub={`@ ${fmtPct(i.discountRate)}`} positive={m.npvUnlev > 0} negative={m.npvUnlev < 0} />
          <Metric label="Levered NPV" value={fmtD(m.npvLev)} health={<Health value={m.npvLev} good={50000} ok={0} />} sub="After-tax" positive={m.npvLev > 0} negative={m.npvLev < 0} />
          <Metric label="LCOC" value={`$${m.lcoc.toFixed(3)}/kWh`} sub={`Margin: $${((i.chargingPrice / 1000) - m.lcoc).toFixed(3)}/kWh`} />
          <Metric label="Unlev IRR" value={fmtPct(m.ulpt)} health={<Health value={m.ulpt} good={0.08} ok={0.05} />} sub={`Payback: Year ${m.pb}`} />
        </div>

        {/* CASH FLOW TABLES */}
        <Collapsible title="CASH FLOW TABLES">
          <Card title="Unlevered Cash Flow (Pre-Tax)">
            <SummaryTable
              headers={["Year", "Revenue", "OpEx", "EBITDA", "Cumulative"]}
              summaryRows={m.ann.filter(d => d.yr === 0 || d.yr === 1 || d.yr === 5 || d.yr === m.pb || d.yr === i.operationalLife).map(d => ({ cells: [`${d.year}${d.yr === 0 ? " (Inv)" : ""}`, d.yr === 0 ? "—" : fmtD(d.tRev), d.yr === 0 ? "—" : fmtD(d.tOp), d.yr === 0 ? fmtD(d.ptCF) : fmtD(d.ebitda), fmtD(d.cum)], highlight: d.yr === m.pb }))}
              allRows={m.ann.map(d => ({ cells: [`${d.year}${d.yr === 0 ? " (Inv)" : ""}`, d.yr === 0 ? "—" : fmtD(d.tRev), d.yr === 0 ? "—" : fmtD(d.tOp), d.yr === 0 ? fmtD(d.ptCF) : fmtD(d.ebitda), fmtD(d.cum)], highlight: d.yr === m.pb }))}
            />
          </Card>
          <div style={{ height: 12 }} />
          <Card title="Levered Cash Flow (After-Tax)">
            <SummaryTable
              headers={["Year", "EBITDA", "Debt Svc", "Levered CF", "Tax", "After-Tax CF", "DSCR"]}
              summaryRows={m.tax.filter(d => d.yr === 0 || d.yr === 1 || d.yr === 5 || d.yr === i.operationalLife).map(d => ({ cells: [`${d.year}${d.yr === 0 ? " (Inv)" : ""}`, d.yr === 0 ? "—" : fmtD(d.ebitda), d.ds > 0 ? fmtD(d.ds) : "—", fmtD(d.lcf), d.yr === 0 ? "—" : fmtD(d.tx), fmtD(d.atcf), d.dscr > 0 ? `${d.dscr.toFixed(2)}x` : "—"] }))}
              allRows={m.tax.map(d => ({ cells: [`${d.year}${d.yr === 0 ? " (Inv)" : ""}`, d.yr === 0 ? "—" : fmtD(d.ebitda), d.ds > 0 ? fmtD(d.ds) : "—", fmtD(d.lcf), d.yr === 0 ? "—" : fmtD(d.tx), fmtD(d.atcf), d.dscr > 0 ? `${d.dscr.toFixed(2)}x` : "—"] }))}
            />
          </Card>
          <div style={{ height: 12 }} />
          <Card title="After-Tax Cash Flow">
            <Chrt data={m.tax.filter(d => d.yr > 0)} labelKey="year" bars={[{ key: "ebitda", label: "EBITDA", color: P.blue }, { key: "ds", label: "Debt Service", color: P.t4 }, { key: "atcf", label: "After-Tax CF", color: `${P.blue}60` }]} height={190} />
          </Card>
        </Collapsible>

        {/* TORNADO CHART */}
        <Card title="Sensitivity Analysis — Tornado Chart">
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
            <span style={{ fontSize: 11, color: P.neg, fontWeight: 500 }}>← Worse</span>
            <span style={{ fontSize: 11, color: P.t3, fontWeight: 600 }}>Base IRR: {fmtPct(m.baseIRR)}</span>
            <span style={{ fontSize: 11, color: P.pos, fontWeight: 500 }}>Better →</span>
          </div>
          {m.tornado.map((t, idx) => (
            <TornadoBar key={t.key} item={t} maxDelta={maxDeltaIRR} metric="irr" />
          ))}
          <Div />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12, marginTop: 8 }}>
            {m.tornado.slice(0, 3).map(t => (
              <div key={t.key} style={{ background: P.neutral, borderRadius: 10, padding: "10px 14px" }}>
                <div style={{ fontSize: 11, color: P.t3, fontWeight: 600 }}>{t.label}</div>
                <div style={{ fontSize: 12, color: P.t2, marginTop: 4 }}>
                  −20%: IRR → {fmtPct(t.loIRR)}<br />+20%: IRR → {fmtPct(t.hiIRR)}
                </div>
              </div>
            ))}
          </div>
        </Card>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          {/* BREAK-EVEN ANALYSIS */}
          <Card title="Break-Even Analysis">
            {be.bePrice !== null && (
              <>
                <Sub>Charging Rate</Sub>
                <Row label="Break-Even" value={`$${be.bePrice.toFixed(0)}/MWh`} />
                <Row label="Current" value={`$${i.chargingPrice}/MWh`} color={P.pos} />
                <Row label="Margin of Safety" value={`${((1 - be.bePrice / i.chargingPrice) * 100).toFixed(1)}%`} color={P.pos} bold />
              </>
            )}
            <Div />
            {be.bePower !== null && (
              <>
                <Sub>Max Power Cost</Sub>
                <Row label="Break-Even" value={`$${be.bePower.toFixed(0)}/MWh`} />
                <Row label="Current" value={`$${i.basePowerCost.toFixed(0)}/MWh`} color={P.pos} />
                <Row label="Headroom" value={`+${((be.bePower / i.basePowerCost - 1) * 100).toFixed(0)}%`} color={P.pos} bold />
              </>
            )}
            <Div />
            {be.beCapEx !== null && (
              <>
                <Sub>Max Conductors CapEx</Sub>
                <Row label="Break-Even" value={fmtD(be.beCapEx)} />
                <Row label="Current" value={fmtD(i.conductors)} color={P.pos} />
                <Row label="Headroom" value={`+${((be.beCapEx / i.conductors - 1) * 100).toFixed(0)}%`} color={P.pos} bold />
              </>
            )}
          </Card>

          {/* CASH WATERFALL */}
          <Card title="Year 1 Cash Waterfall">
            {waterfall.map((w, idx) => {
              const pct = wfMax > 0 ? Math.abs(w.value) / wfMax : 0;
              const isNeg = w.value < 0;
              return (
                <div key={w.label} style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 0" }}>
                  <div style={{ width: 70, fontSize: 12, color: w.highlight ? P.text : P.t2, fontWeight: w.highlight ? 600 : 400, textAlign: "right" }}>{w.label}</div>
                  <div style={{ flex: 1, position: "relative", height: 22 }}>
                    <div style={{
                      height: 22, borderRadius: 6, width: `${Math.max(pct * 100, 2)}%`,
                      background: w.highlight ? P.blue : (isNeg ? P.neg : P.pos),
                      opacity: w.highlight ? 0.85 : 0.6,
                      transition: "width 0.3s ease",
                    }} />
                  </div>
                  <div style={{ width: 80, fontSize: 12, fontWeight: w.highlight ? 700 : 500, color: isNeg ? P.neg : (w.highlight ? P.blue : P.text), textAlign: "right" }}>
                    {isNeg ? `(${fmtD(Math.abs(w.value))})` : fmtD(w.value)}
                  </div>
                </div>
              );
            })}
            <Div />
            <div style={{ fontSize: 11, color: P.t3 }}>
              EBITDA Margin: {yr1 && yr1.tRev > 0 ? fmtPct(yr1.ebitda / yr1.tRev) : "—"} · 
              Net CF Margin: {yr1 && yr1.tRev > 0 ? fmtPct(yr1tax.atcf / yr1.tRev) : "—"}
            </div>
          </Card>
        </div>

        {/* ═══ TWO-WAY SENSITIVITY TABLE ═══ */}
        <Card title="Two-Way Sensitivity — Charging Rate × Utilization Growth → IRR">
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
              <thead>
                <tr>
                  <th style={{ padding: "6px 8px", textAlign: "left", borderBottom: `2px solid ${P.border}`, color: P.t3, fontWeight: 600 }}>Util Growth ↓ / Rate →</th>
                  {m.twoWayCols.map(cr => (
                    <th key={cr} style={{ padding: "6px 8px", textAlign: "center", borderBottom: `2px solid ${P.border}`, color: cr === i.chargingPrice ? P.blue : P.t2, fontWeight: cr === i.chargingPrice ? 700 : 500 }}>${cr}/MWh</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {m.twoWay.map((row, ri) => (
                  <tr key={ri}>
                    <td style={{ padding: "5px 8px", fontWeight: Math.abs(row.rowVal - i.utilizationGrowthRate) < 0.001 ? 700 : 400, color: Math.abs(row.rowVal - i.utilizationGrowthRate) < 0.001 ? P.blue : P.t2, borderBottom: `1px solid ${P.borderLight}` }}>{(row.rowVal * 100).toFixed(1)}%</td>
                    {row.cells.map((cell, ci) => {
                      const isBase = m.twoWayCols[ci] === i.chargingPrice && Math.abs(row.rowVal - i.utilizationGrowthRate) < 0.001;
                      const isPositive = cell.irr > 0.06;
                      return (
                        <td key={ci} style={{ padding: "5px 8px", textAlign: "center", borderBottom: `1px solid ${P.borderLight}`, fontWeight: isBase ? 700 : 400, color: isBase ? P.blue : (cell.npv < 0 ? P.neg : (isPositive ? P.pos : P.t2)), background: isBase ? `${P.blue}08` : (cell.npv < 0 ? `${P.neg}06` : "transparent") }}>
                          {fmtPct(cell.irr)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ fontSize: 10, color: P.t4, marginTop: 6 }}>Blue = current assumptions · Red cells = negative NPV · Green = IRR &gt; 6%</div>
        </Card>

        {/* ═══ SCENARIO COMPARISON ═══ */}
        <Card title="Scenario Comparison — Base / Bull / Bear">

          {/* Scenario headers */}
          <div style={{ display: "grid", gridTemplateColumns: "180px 1fr 1fr 1fr", gap: 0, marginBottom: 4 }}>
            <div />
            {["base", "bull", "bear"].map(k => {
              const sc = m.scenarioResults[k];
              return (
                <div key={k} style={{ textAlign: "center", padding: "10px 8px", borderRadius: 10, background: `${sc.color}08`, border: `1px solid ${sc.color}20` }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: sc.color }}>{sc.label}</div>
                  <div style={{ fontSize: 10, color: P.t3, marginTop: 2 }}>{sc.desc}</div>
                </div>
              );
            })}
          </div>

          {/* Key metrics comparison */}
          {[
            { label: "Unlev IRR", key: "irr", fmt: fmtPct, good: true },
            { label: "Project NPV", key: "npv", fmt: fmtD, good: true },
            { label: "Payback (Years)", key: "pb", fmt: (v) => `Year ${v}`, good: false },
            { label: "Total Project Cost", key: "cost", fmt: fmtD, good: false },
            { label: "Equity Required", key: "eq", fmt: fmtD, good: false },
            { label: "Debt Sized", key: "debt", fmt: fmtD, good: true },
            { label: "Avg DSCR", key: "avgDSCR", fmt: (v) => `${v.toFixed(2)}x`, good: true },
            { label: "Year 1 Revenue", key: "yr1Rev", fmt: fmtD, good: true },
            { label: "Year 1 EBITDA", key: "yr1EB", fmt: fmtD, good: true },
            { label: "EBITDA Margin", key: "ebMargin", fmt: fmtPct, good: true },
            { label: "10yr Total Revenue", key: "totalRev", fmt: fmtD, good: true },
            { label: "10yr Total EBITDA", key: "totalEB", fmt: fmtD, good: true },
            { label: "LCOC ($/kWh)", key: "lcoc", fmt: (v) => `$${v.toFixed(4)}`, good: false },
            { label: "ROI", key: "roi", fmt: fmtPct, good: true },
          ].map((row, ri) => (
            <div key={row.key} style={{ display: "grid", gridTemplateColumns: "180px 1fr 1fr 1fr", gap: 0, borderBottom: `1px solid ${P.borderLight}` }}>
              <div style={{ padding: "8px 12px", fontSize: 12, color: P.t2, fontWeight: 500, display: "flex", alignItems: "center" }}>{row.label}</div>
              {["base", "bull", "bear"].map(k => {
                const val = m.scenarioResults[k].metrics[row.key];
                const baseVal = m.scenarioResults.base.metrics[row.key];
                const isBetter = row.good ? val > baseVal : val < baseVal;
                const isBase = k === "base";
                return (
                  <div key={k} style={{ padding: "8px 12px", textAlign: "center", fontSize: 13, fontWeight: isBase ? 600 : 500, color: isBase ? P.text : (isBetter ? P.pos : P.neg) }}>
                    {row.fmt(val)}
                  </div>
                );
              })}
            </div>
          ))}

          <Div />

          {/* Assumption deltas — EDITABLE */}
          <Sub>Scenario Assumptions</Sub>
          <div style={{ display: "grid", gridTemplateColumns: "180px 1fr 1fr 1fr", gap: 0 }}>
            <div style={{ padding: "6px 12px", fontSize: 11, color: P.t3, fontWeight: 600 }}>Input</div>
            <div style={{ padding: "6px 12px", fontSize: 11, color: P.blue, fontWeight: 600, textAlign: "center" }}>Base</div>
            <div style={{ padding: "6px 12px", fontSize: 11, color: P.pos, fontWeight: 600, textAlign: "center" }}>Bull</div>
            <div style={{ padding: "6px 12px", fontSize: 11, color: P.neg, fontWeight: 600, textAlign: "center" }}>Bear</div>
          </div>
          {[
            { label: "Utilization Growth", key: "utilizationGrowthRate", baseVal: i.utilizationGrowthRate, isPct: true, step: 0.5, suffix: "%" },
            { label: "Charging Rate", key: "chargingPrice", baseVal: i.chargingPrice, isPct: false, step: 10, prefix: "$", suffix: "/MWh" },
            { label: "Sessions/Port/Mo", key: "sessionsPerMonth", baseVal: i.sessionsPerMonth, isPct: false, step: 1, suffix: "" },
            { label: "Power Cost", key: "basePowerCost", baseVal: i.basePowerCost, isPct: false, step: 5, prefix: "$", suffix: "/MWh" },
            { label: "Contingency %", key: "contingencyPct", baseVal: i.contingencyPct, isPct: true, step: 1, suffix: "%" },
            { label: "Interest Rate", key: "interestRate", baseVal: i.interestRate, isPct: true, step: 0.25, suffix: "%" },
          ].map(row => {
            const bullVal = bullOverrides[row.key];
            const bearVal = bearOverrides[row.key];
            const dispBase = row.isPct ? (row.baseVal * 100).toFixed(row.key === "utilizationGrowthRate" ? 1 : (row.key === "interestRate" ? 2 : 0)) : row.baseVal.toFixed(row.key === "basePowerCost" ? 0 : 0);
            const dispBull = row.isPct ? (bullVal * 100) : bullVal;
            const dispBear = row.isPct ? (bearVal * 100) : bearVal;
            const scInput = (val, sc) => (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 3 }}>
                {row.prefix && <span style={{ fontSize: 11, color: P.t3 }}>{row.prefix}</span>}
                <input type="number" value={row.isPct ? parseFloat((val * 100).toFixed(2)) : parseFloat(val.toFixed(2))}
                  onChange={(e) => { const v = parseFloat(e.target.value) || 0; setSc(sc, row.key, row.isPct ? v / 100 : v); }}
                  step={row.step}
                  style={{ width: 72, padding: "4px 8px", background: P.bg, border: `1px solid ${P.borderLight}`, borderRadius: 6, color: P.text, fontSize: 12, fontFamily: "-apple-system, sans-serif", textAlign: "right", outline: "none", fontWeight: 500 }}
                  onFocus={(e) => { e.target.style.borderColor = sc === "bull" ? P.pos : P.neg; e.target.style.boxShadow = `0 0 0 2px ${sc === "bull" ? P.pos : P.neg}20`; }}
                  onBlur={(e) => { e.target.style.borderColor = P.borderLight; e.target.style.boxShadow = "none"; }}
                />
                {row.suffix && <span style={{ fontSize: 11, color: P.t3 }}>{row.suffix}</span>}
              </div>
            );
            return (
              <div key={row.key} style={{ display: "grid", gridTemplateColumns: "180px 1fr 1fr 1fr", gap: 0, borderBottom: `1px solid ${P.borderLight}`, alignItems: "center" }}>
                <div style={{ padding: "8px 12px", fontSize: 12, color: P.t2, fontWeight: 500 }}>{row.label}</div>
                <div style={{ padding: "8px 12px", textAlign: "center", fontSize: 12, color: P.t3, fontWeight: 500 }}>
                  {row.prefix || ""}{dispBase}{row.suffix}
                </div>
                <div style={{ padding: "6px 8px" }}>{scInput(bullVal, "bull")}</div>
                <div style={{ padding: "6px 8px" }}>{scInput(bearVal, "bear")}</div>
              </div>
            );
          })}
        </Card>

        {/* EBITDA TRAJECTORY COMPARISON */}
        <Card title="EBITDA Trajectory — Scenario Comparison">
          <div style={{ display: "flex", gap: 16, marginBottom: 12 }}>
            {["base", "bull", "bear"].map(k => (
              <div key={k} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: P.t2 }}>
                <div style={{ width: 8, height: 8, borderRadius: 4, background: m.scenarioResults[k].color }} />{m.scenarioResults[k].label}
              </div>
            ))}
          </div>
          {(() => {
            const maxEB = Math.max(
              ...m.scenarioResults.bull.metrics.ebitdas.slice(1),
              ...m.scenarioResults.base.metrics.ebitdas.slice(1),
              1
            );
            return (
              <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 200 }}>
                {Array.from({ length: i.operationalLife }, (_, yr) => {
                  const vals = ["bull", "base", "bear"].map(k => m.scenarioResults[k].metrics.ebitdas[yr + 1] || 0);
                  return (
                    <div key={yr} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
                      <div style={{ display: "flex", gap: 2, alignItems: "flex-end", height: 176 }}>
                        {vals.map((v, vi) => {
                          const k = ["bull", "base", "bear"][vi];
                          const h = Math.max((Math.abs(v) / maxEB) * 170, 2);
                          return <div key={k} style={{ width: 10, height: h, background: v < 0 ? P.neg : m.scenarioResults[k].color, borderRadius: 3, opacity: 0.8 }} title={`${m.scenarioResults[k].label} Yr${yr + 1}: ${fmtD(v)}`} />;
                        })}
                      </div>
                      <span style={{ fontSize: 9, color: P.t4, fontWeight: 500 }}>{yr + 1}</span>
                    </div>
                  );
                })}
              </div>
            );
          })()}
          <Div />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
            {["bull", "base", "bear"].map(k => {
              const sc = m.scenarioResults[k];
              return (
                <div key={k} style={{ background: `${sc.color}08`, borderRadius: 10, padding: "10px 14px", border: `1px solid ${sc.color}15` }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: sc.color }}>{sc.label}</div>
                  <div style={{ fontSize: 18, fontWeight: 700, color: sc.color, marginTop: 4 }}>{fmtPct(sc.metrics.irr)}</div>
                  <div style={{ fontSize: 11, color: P.t3, marginTop: 2 }}>NPV: {fmtD(sc.metrics.npv)} · Payback: Yr {sc.metrics.pb}</div>
                </div>
              );
            })}
          </div>
        </Card>

        {/* ═══ SAVED SCENARIOS ═══ */}
        <Card title="Saved Scenarios">
          <div style={{ display: "flex", gap: 8, marginBottom: 12, alignItems: "center" }}>
            <input type="text" value={scNameInput} onChange={(e) => setScNameInput(e.target.value)} placeholder="Scenario name..."
              onKeyDown={(e) => { if (e.key === "Enter") saveScenario(); }}
              style={{ flex: 1, padding: "8px 12px", background: P.bg, border: `1px solid ${P.borderLight}`, borderRadius: 8, color: P.text, fontSize: 12, fontFamily: font, outline: "none" }}
              onFocus={(e) => { e.target.style.borderColor = P.blue; }} onBlur={(e) => { e.target.style.borderColor = P.borderLight; }}
            />
            <button onClick={saveScenario}
              style={{ padding: "8px 16px", fontSize: 12, fontWeight: 600, color: P.white, background: P.blue, border: "none", borderRadius: 8, cursor: "pointer", fontFamily: font, whiteSpace: "nowrap" }}>
              Save Current
            </button>
          </div>

          {savedScenarios.length === 0 ? (
            <div style={{ textAlign: "center", padding: "24px 0", color: P.t4, fontSize: 12 }}>
              No saved scenarios yet. Adjust inputs on any page, then save here to compare.
            </div>
          ) : (
            <>
              <div style={{ overflowX: "auto" }}>
                <div style={{ display: "grid", gridTemplateColumns: `180px repeat(${Math.min(savedScenarios.length + 1, 6)}, 1fr)`, gap: 0, minWidth: 500 }}>
                  <div style={{ padding: "8px 12px", fontSize: 11, fontWeight: 600, color: P.t3 }}>Metric</div>
                  <div style={{ padding: "8px 12px", textAlign: "center", fontSize: 11, fontWeight: 600, color: P.blue, background: `${P.blue}06`, borderRadius: "8px 8px 0 0" }}>Current</div>
                  {m.namedScResults.slice(0, 5).map(sc => (
                    <div key={sc.id} style={{ padding: "6px 8px", textAlign: "center", background: `${P.t3}06`, borderRadius: "8px 8px 0 0" }}>
                      <input type="text" value={sc.name} onChange={(e) => renameScenario(sc.id, e.target.value)}
                        style={{ width: "100%", fontSize: 11, fontWeight: 600, color: P.t2, background: "transparent", border: "none", textAlign: "center", fontFamily: font, outline: "none", padding: 0 }} />
                      <div style={{ display: "flex", justifyContent: "center", gap: 6, marginTop: 4 }}>
                        <button onClick={() => loadScenario(sc)} style={{ fontSize: 10, color: P.blue, background: "none", border: `1px solid ${P.blue}30`, borderRadius: 4, padding: "2px 8px", cursor: "pointer", fontFamily: font }}>Load</button>
                        <button onClick={() => deleteScenario(sc.id)} style={{ fontSize: 10, color: P.neg, background: "none", border: `1px solid ${P.neg}30`, borderRadius: 4, padding: "2px 8px", cursor: "pointer", fontFamily: font }}>×</button>
                      </div>
                    </div>
                  ))}

                  {[
                    { label: "Unlev IRR", key: "irr", fmt: fmtPct, good: true },
                    { label: "Project NPV", key: "npv", fmt: fmtD, good: true },
                    { label: "Payback", key: "pb", fmt: (v) => `Yr ${v}`, good: false },
                    { label: "Total Cost", key: "cost", fmt: fmtD, good: false },
                    { label: "Equity", key: "eq", fmt: fmtD, good: false },
                    { label: "Avg DSCR", key: "avgDSCR", fmt: (v) => `${v.toFixed(2)}x`, good: true },
                    { label: "Yr 1 EBITDA", key: "yr1EB", fmt: fmtD, good: true },
                    { label: "10yr Revenue", key: "totalRev", fmt: fmtD, good: true },
                    { label: "ROI", key: "roi", fmt: fmtPct, good: true },
                  ].map(row => {
                    const curVal = m.scenarioResults.base.metrics[row.key];
                    return (
                      <div key={row.key} style={{ display: "contents" }}>
                        <div style={{ padding: "7px 12px", fontSize: 12, color: P.t2, fontWeight: 500, borderBottom: `1px solid ${P.borderLight}` }}>{row.label}</div>
                        <div style={{ padding: "7px 12px", textAlign: "center", fontSize: 12, fontWeight: 600, color: P.text, borderBottom: `1px solid ${P.borderLight}`, background: `${P.blue}04` }}>{row.fmt(curVal)}</div>
                        {m.namedScResults.slice(0, 5).map(sc => {
                          const val = sc.metrics[row.key];
                          const isBetter = row.good ? val > curVal : val < curVal;
                          const isWorse = row.good ? val < curVal : val > curVal;
                          return (
                            <div key={sc.id} style={{ padding: "7px 12px", textAlign: "center", fontSize: 12, fontWeight: 500, borderBottom: `1px solid ${P.borderLight}`,
                              color: Math.abs(val - curVal) / (Math.abs(curVal) || 1) < 0.001 ? P.text : (isBetter ? P.pos : isWorse ? P.neg : P.text) }}>
                              {row.fmt(val)}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
              {savedScenarios.length > 5 && <div style={{ fontSize: 11, color: P.t4, marginTop: 8 }}>Showing first 5 of {savedScenarios.length} saved scenarios.</div>}
            </>
          )}
        </Card>

        {/* ═══ MONTE CARLO SIMULATION ═══ */}
        <Card title={`Monte Carlo Simulation — ${m.mcResults.length} Runs`}>
          <div style={{ display: "grid", gridTemplateColumns: "200px 1fr", gap: 16 }}>
            <div>
              <Sub>IRR Distribution</Sub>
              <Row label="P10 (downside)" value={fmtPct(m.mcP10)} color={P.neg} />
              <Row label="P50 (median)" value={fmtPct(m.mcP50)} color={P.blue} bold />
              <Row label="P90 (upside)" value={fmtPct(m.mcP90)} color={P.pos} />
              <Row label="Mean" value={fmtPct(m.mcMean)} />
              <Div />
              <Row label="Prob NPV > 0" value={fmtPct(m.mcPosNPV)} color={m.mcPosNPV > 0.7 ? P.pos : P.neg} bold />
              <div style={{ fontSize: 10, color: P.t4, marginTop: 8 }}>
                Randomized: charging rate (±30%), util growth (±50%), power cost (±20%), interest (±20%), CapEx (±15%)
              </div>
            </div>
            <div>
              <div style={{ display: "flex", alignItems: "flex-end", gap: 1, height: 120, padding: "0 4px" }}>
                {m.mcHist.map((b, bi) => {
                  const h = m.mcMaxCount > 0 ? (b.count / m.mcMaxCount) * 100 : 0;
                  const isBase = b.lo <= m.baseIRR && b.hi > m.baseIRR;
                  return (
                    <div key={bi} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%" }} title={`${fmtPct(b.lo)}–${fmtPct(b.hi)}: ${b.count} runs`}>
                      <div style={{ width: "100%", height: `${Math.max(h, 2)}%`, background: isBase ? P.blue : (b.mid < 0 ? P.neg : P.pos), opacity: isBase ? 0.9 : 0.5, borderRadius: "2px 2px 0 0", transition: "height 0.3s" }} />
                    </div>
                  );
                })}
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 4px 0", fontSize: 9, color: P.t4 }}>
                <span>{fmtPct(m.mcHist[0]?.lo || 0)}</span>
                <span>IRR →</span>
                <span>{fmtPct(m.mcHist[m.mcHist.length - 1]?.hi || 0)}</span>
              </div>
            </div>
          </div>
        </Card>
      </div>
    );
  };

  // ═══ SPONSOR MODEL ═══
  const applyPreset = (name) => {
    const presets = {
      conservative: { sponsorEquity: 300000, sponsorRevSharePct: 0.20, sponsorOpExSharePct: 0, sponsorShareType: "revenue", sponsorMgmtFee: 5000 },
      balanced: { sponsorEquity: 500000, sponsorRevSharePct: 0.30, sponsorOpExSharePct: 0, sponsorShareType: "revenue", sponsorMgmtFee: 0 },
      aggressive: { sponsorEquity: 700000, sponsorRevSharePct: 0.45, sponsorOpExSharePct: 0.10, sponsorShareType: "ebitda", sponsorMgmtFee: 0 },
    };
    const p = presets[name];
    if (p) Object.entries(p).forEach(([k, v]) => set(k, v));
  };

  const SponsorPage = () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* INVESTMENT REQUIREMENT BANNER */}
      <div style={{ background: `linear-gradient(135deg, ${P.blue}08, ${P.blue}04)`, border: `1px solid ${P.blue}20`, borderRadius: 14, padding: "20px 24px" }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: P.blue, letterSpacing: "0.04em", marginBottom: 12 }}>INVESTMENT REQUIREMENT</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 16 }}>
          <div><div style={{ fontSize: 10, color: P.t3, marginBottom: 2 }}>Total Project Cost</div><div style={{ fontSize: 20, fontWeight: 800, color: P.text, letterSpacing: "-0.02em" }}>{fmtD(m.cost)}</div></div>
          <div><div style={{ fontSize: 10, color: P.t3, marginBottom: 2 }}>Equity Needed</div><div style={{ fontSize: 20, fontWeight: 800, color: P.text, letterSpacing: "-0.02em" }}>{fmtD(m.eq)}</div></div>
          <div><div style={{ fontSize: 10, color: P.t3, marginBottom: 2 }}>Sponsor Must Own</div><div style={{ fontSize: 20, fontWeight: 800, color: P.blue, letterSpacing: "-0.02em" }}>{fmtPct(m.eqPct)}</div></div>
          <div><div style={{ fontSize: 10, color: P.t3, marginBottom: 2 }}>Sponsor $/Charger</div><div style={{ fontSize: 20, fontWeight: 800, color: P.blue, letterSpacing: "-0.02em" }}>{fmtD(m.spEqPerCharger)}</div></div>
          <div><div style={{ fontSize: 10, color: P.t3, marginBottom: 2 }}>Sponsor Total</div><div style={{ fontSize: 20, fontWeight: 800, color: P.blue, letterSpacing: "-0.02em" }}>{fmtD(m.spEq)}</div></div>
        </div>
        <div style={{ marginTop: 10, fontSize: 11, color: P.t3, lineHeight: 1.5 }}>
          Based on {m.tc} chargers at {fmtD(m.costPerCharger)}/charger total cost, {fmtD(m.eqPerCharger)}/charger equity.
          {m.irrPer1Pct !== 0 && <> Each 1% of {shareLabels[i.sponsorShareType].toLowerCase()} share ≈ <strong>{(m.irrPer1Pct * 100).toFixed(2)}%</strong> sponsor IRR.</>}
        </div>
      </div>

      {/* RETURNS */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <div style={{ background: P.blueSoft, borderRadius: 14, padding: "18px 22px", border: `1px solid ${P.blue}18` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}><Health value={m.spIRR} good={0.08} ok={0.04} /><span style={{ fontSize: 11, fontWeight: 600, color: P.blue, letterSpacing: "0.02em" }}>SPONSOR RETURNS</span></div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div><div style={{ fontSize: 10, color: P.t3 }}>IRR</div><div style={{ fontSize: 28, fontWeight: 800, color: m.spIRR >= 0.08 ? P.pos : m.spIRR >= 0.04 ? P.text : P.neg, letterSpacing: "-0.03em" }}>{fmtPct(m.spIRR)}</div></div>
            <div><div style={{ fontSize: 10, color: P.t3 }}>MOIC</div><div style={{ fontSize: 28, fontWeight: 800, color: P.text, letterSpacing: "-0.03em" }}>{m.spMOIC.toFixed(2)}x</div></div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginTop: 12 }}>
            <div><div style={{ fontSize: 9, color: P.t3 }}>Equity In</div><div style={{ fontSize: 14, fontWeight: 700 }}>{fmtD(m.spEq)}</div></div>
            <div><div style={{ fontSize: 9, color: P.t3 }}>Total Cash</div><div style={{ fontSize: 14, fontWeight: 700, color: P.pos }}>{fmtD(m.spTot)}</div></div>
            <div><div style={{ fontSize: 9, color: P.t3 }}>Payback</div><div style={{ fontSize: 14, fontWeight: 700 }}>Year {m.spPB}</div></div>
          </div>
        </div>
        <div style={{ background: P.neutral, borderRadius: 14, padding: "18px 22px", border: `1px solid ${P.borderLight}` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}><Health value={m.bcIRR} good={0.08} ok={0.04} /><span style={{ fontSize: 11, fontWeight: 600, color: P.t2, letterSpacing: "0.02em" }}>BETTERCITY RETURNS</span></div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div><div style={{ fontSize: 10, color: P.t3 }}>IRR</div><div style={{ fontSize: 28, fontWeight: 800, color: m.bcIRR >= 0.08 ? P.pos : m.bcIRR >= 0.04 ? P.text : P.neg, letterSpacing: "-0.03em" }}>{fmtPct(m.bcIRR)}</div></div>
            <div><div style={{ fontSize: 10, color: P.t3 }}>MOIC</div><div style={{ fontSize: 28, fontWeight: 800, color: P.text, letterSpacing: "-0.03em" }}>{m.bcMOIC.toFixed(2)}x</div></div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginTop: 12 }}>
            <div><div style={{ fontSize: 9, color: P.t3 }}>Equity In</div><div style={{ fontSize: 14, fontWeight: 700 }}>{fmtD(m.bcEq)}</div></div>
            <div><div style={{ fontSize: 9, color: P.t3 }}>Total Cash</div><div style={{ fontSize: 14, fontWeight: 700, color: P.pos }}>{fmtD(m.bcTot)}</div></div>
            <div><div style={{ fontSize: 9, color: P.t3 }}>Payback</div><div style={{ fontSize: 14, fontWeight: 700 }}>Year {m.bcPB}</div></div>
          </div>
        </div>
      </div>

      {/* CASH-ON-CASH & SPONSOR SENSITIVITY */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <Card title="Cash-on-Cash Yield">
          <Row label="Avg Annual CoC" value={fmtPct(m.avgCoC)} color={P.blue} bold />
          <Div />
          <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 80, padding: "0 2px" }}>
            {m.cocYield.map((d, idx) => {
              const h = m.avgCoC > 0 ? Math.min((d.yield / (m.avgCoC * 2)) * 100, 100) : 0;
              return (
                <div key={idx} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%" }}>
                  <div style={{ width: "100%", height: `${Math.max(h, 3)}%`, background: d.yield >= 0 ? P.blue : P.neg, opacity: 0.6, borderRadius: "2px 2px 0 0" }} />
                </div>
              );
            })}
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9, color: P.t4, marginTop: 2 }}>
            {m.cocYield.map(d => <span key={d.yr}>{d.year}</span>)}
          </div>
          <Div />
          {m.cocYield.map(d => (
            <div key={d.yr} style={{ display: "flex", justifyContent: "space-between", fontSize: 11, padding: "1px 0" }}>
              <span style={{ color: P.t3 }}>{d.year}</span>
              <span style={{ fontWeight: 500, color: d.yield >= 0.08 ? P.pos : d.yield >= 0 ? P.text : P.neg }}>{fmtPct(d.yield)}</span>
              <span style={{ color: P.t3 }}>{fmtD(d.cf)}</span>
            </div>
          ))}
        </Card>
        <Card title="Sponsor IRR Sensitivity">
          {m.spSens.map(sv => {
            const maxD = m.spSens[0]?.delta || 0.01;
            const loW = maxD > 0 ? (Math.abs(sv.loIRR - m.spIRR) / maxD) * 100 : 0;
            const hiW = maxD > 0 ? (Math.abs(sv.hiIRR - m.spIRR) / maxD) * 100 : 0;
            return (
              <div key={sv.key} style={{ display: "flex", alignItems: "center", gap: 6, padding: "5px 0" }}>
                <div style={{ width: 90, textAlign: "right", fontSize: 11, color: P.t2, flexShrink: 0 }}>{sv.label}</div>
                <div style={{ flex: 1, display: "flex", alignItems: "center", position: "relative", height: 20 }}>
                  <div style={{ position: "absolute", left: "50%", top: 0, bottom: 0, width: 1, background: P.border }} />
                  <div style={{ position: "absolute", right: "50%", height: 16, top: 2, width: `${Math.min(loW, 50)}%`, background: sv.loIRR < m.spIRR ? P.neg : P.pos, borderRadius: 3, opacity: 0.6 }} />
                  <div style={{ position: "absolute", left: "50%", height: 16, top: 2, width: `${Math.min(hiW, 50)}%`, background: sv.hiIRR > m.spIRR ? P.pos : P.neg, borderRadius: 3, opacity: 0.6 }} />
                </div>
                <div style={{ width: 80, fontSize: 10, color: P.t3, flexShrink: 0 }}>{fmtPct(sv.loIRR)} – {fmtPct(sv.hiIRR)}</div>
              </div>
            );
          })}
          <div style={{ fontSize: 10, color: P.t4, marginTop: 6 }}>Each variable ±20% from base</div>
        </Card>
      </div>

      {/* DEAL STRUCTURE */}
      <Card title="Deal Structure">
          <div style={{ display: "flex", gap: 6, marginBottom: 12 }}>
            {[["conservative", "Conservative"], ["balanced", "Balanced"], ["aggressive", "Aggressive"]].map(([id, label]) => (
              <button key={id} onClick={() => applyPreset(id)} style={{ padding: "6px 14px", borderRadius: 8, border: `1px solid ${P.borderLight}`, background: P.white, color: P.t2, fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: font }}
                onMouseEnter={(e) => { e.target.style.background = P.blueSoft; e.target.style.color = P.blue; e.target.style.borderColor = `${P.blue}40`; }}
                onMouseLeave={(e) => { e.target.style.background = P.white; e.target.style.color = P.t2; e.target.style.borderColor = P.borderLight; }}
              >{label}</button>
            ))}
          </div>
          <Sub>Equity</Sub>
          <Field label="Sponsor Equity" value={i.sponsorEquity} onChange={(v) => set("sponsorEquity", v)} prefix="$" step={25000} hint={`Max: ${fmtD(m.eq)} (total equity needed)`} />
          <Row label="Sponsor Ownership" value={fmtPct(m.eqPct)} color={P.blue} />
          <Row label="Per Charger Investment" value={fmtD(m.spEqPerCharger)} />
          <Div />
          <Sub>Sharing Basis</Sub>
          <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
            {(["revenue", "ebitda", "cashflow"]).map(t => (
              <button key={t} onClick={() => set("sponsorShareType", t)} style={{ padding: "6px 14px", borderRadius: 8, border: `1px solid ${i.sponsorShareType === t ? P.blue : P.borderLight}`, background: i.sponsorShareType === t ? P.blueSoft : P.white, color: i.sponsorShareType === t ? P.blue : P.t2, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: font }}>{shareLabels[t]}</button>
            ))}
          </div>

          {/* Stepped vs Flat toggle */}
          <div style={{ display: "flex", gap: 4, padding: 3, background: P.neutral, borderRadius: 8, marginBottom: 10 }}>
            {[["flat", "Flat Rate"], ["stepped", "Stepped by Year"]].map(([val, label]) => (
              <button key={val} onClick={() => set("useSteppedShare", val === "stepped")}
                style={{ flex: 1, padding: "5px 0", fontSize: 11, fontWeight: 600, border: "none", borderRadius: 6, cursor: "pointer", fontFamily: font,
                  background: (val === "stepped") === i.useSteppedShare ? P.white : "transparent",
                  color: (val === "stepped") === i.useSteppedShare ? P.blue : P.t3,
                  boxShadow: (val === "stepped") === i.useSteppedShare ? "0 1px 3px rgba(0,0,0,0.08)" : "none" }}>
                {label}
              </button>
            ))}
          </div>

          {!i.useSteppedShare ? (
            <Field label={`${shareLabels[i.sponsorShareType]} Share`} value={(i.sponsorRevSharePct * 100).toFixed(1)} onChange={(v) => set("sponsorRevSharePct", v / 100)} suffix="%" step={1} />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {sharePeriods.map((p, idx) => (
                <div key={idx} style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 10px", background: P.neutral, borderRadius: 8, border: `1px solid ${P.borderLight}` }}>
                  <span style={{ fontSize: 11, color: P.t3, whiteSpace: "nowrap" }}>Yr</span>
                  <input type="number" value={p.fromYr} onChange={(e) => updatePeriod(idx, "fromYr", parseInt(e.target.value) || 1)} min={1} max={i.operationalLife}
                    style={{ width: 36, padding: "3px 4px", background: P.bg, border: `1px solid ${P.borderLight}`, borderRadius: 4, color: P.text, fontSize: 11, textAlign: "center", fontFamily: font }} />
                  <span style={{ fontSize: 11, color: P.t3 }}>–</span>
                  <input type="number" value={p.toYr} onChange={(e) => updatePeriod(idx, "toYr", parseInt(e.target.value) || 1)} min={1} max={i.operationalLife}
                    style={{ width: 36, padding: "3px 4px", background: P.bg, border: `1px solid ${P.borderLight}`, borderRadius: 4, color: P.text, fontSize: 11, textAlign: "center", fontFamily: font }} />
                  <span style={{ fontSize: 11, color: P.t3, whiteSpace: "nowrap" }}>@</span>
                  <input type="number" value={(p.pct * 100).toFixed(0)} onChange={(e) => updatePeriod(idx, "pct", (parseFloat(e.target.value) || 0) / 100)} step={5}
                    style={{ width: 44, padding: "3px 4px", background: P.bg, border: `1px solid ${P.borderLight}`, borderRadius: 4, color: P.text, fontSize: 11, textAlign: "right", fontFamily: font }} />
                  <span style={{ fontSize: 11, color: P.t3 }}>%</span>
                  {sharePeriods.length > 1 && (
                    <button onClick={() => removePeriod(idx)} style={{ marginLeft: "auto", padding: "2px 6px", fontSize: 11, color: P.neg, background: "none", border: `1px solid ${P.neg}30`, borderRadius: 4, cursor: "pointer", fontFamily: font }}>×</button>
                  )}
                </div>
              ))}
              {sharePeriods.length < 5 && (
                <button onClick={addPeriod} style={{ padding: "5px 0", fontSize: 11, fontWeight: 500, color: P.blue, background: `${P.blue}08`, border: `1px dashed ${P.blue}30`, borderRadius: 6, cursor: "pointer", fontFamily: font }}>+ Add Period</button>
              )}
              <div style={{ fontSize: 10, color: P.t4 }}>Years not covered by any period receive 0% share</div>
            </div>
          )}
          {i.sponsorShareType === "revenue" && <Field label="OpEx Share" value={(i.sponsorOpExSharePct * 100).toFixed(0)} onChange={(v) => set("sponsorOpExSharePct", v / 100)} suffix="%" step={5} hint="Does sponsor also absorb OpEx?" />}
          <Div />
          <Sub>Preferred Return</Sub>
          <Field label="Annual Pref Return" value={(i.sponsorPrefReturn * 100).toFixed(1)} onChange={(v) => set("sponsorPrefReturn", v / 100)} suffix="%" step={0.5} hint={i.sponsorPrefReturn > 0 ? `${fmtD(m.spEq * i.sponsorPrefReturn)}/yr paid before profit split` : "0 = disabled"} />
          <Div />
          <Sub>Distribution Waterfall</Sub>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: P.t2, cursor: "pointer", marginBottom: 6 }}>
            <input type="checkbox" checked={i.useWaterfall} onChange={(e) => set("useWaterfall", e.target.checked)} style={{ accentColor: P.blue }} />
            PE-Style Waterfall (Return Capital → Pref → Catch-Up → Residual)
          </label>
          {i.useWaterfall && (
            <>
              <Field label="GP Catch-Up %" value={(i.gpCatchUpPct * 100).toFixed(0)} onChange={(v) => set("gpCatchUpPct", v / 100)} suffix="%" step={5} hint="BC share during catch-up tranche" />
              {m.spAnn.some(d => d.wfStage) && (
                <div style={{ fontSize: 11, padding: "6px 10px", background: `${P.blue}08`, borderRadius: 6, border: `1px solid ${P.blue}20`, marginTop: 4, color: P.t2 }}>
                  Waterfall stages reached: {[...new Set(m.spAnn.filter(d => d.wfStage).map(d => d.wfStage))].join(" → ")}
                </div>
              )}
            </>
          )}
          <Div />
          <Sub>Distribution Lockup</Sub>
          <Field label="Min DSCR for Distributions" value={i.lockupDSCR} onChange={(v) => set("lockupDSCR", v)} suffix="x" step={0.05} hint={i.lockupDSCR > 0 ? "Sponsor gets $0 when DSCR below threshold" : "0 = disabled. Standard: 1.15–1.25x"} />
          {i.lockupDSCR > 0 && m.spAnn.some(d => d.locked) && (
            <div style={{ fontSize: 11, padding: "6px 10px", background: `${P.neg}08`, borderRadius: 6, border: `1px solid ${P.neg}20`, marginTop: 4, color: P.t2 }}>
              Lockup active: Years {m.spAnn.filter(d => d.locked).map(d => d.yr).join(", ")} — sponsor receives $0
              {i.sponsorPrefReturn > 0 && <span style={{ display: "block", marginTop: 2 }}>Preferred return accrues during lockup and catches up when released</span>}
            </div>
          )}
          {m.spAnn.some(d => d.prefAccrued > 0) && (
            <div style={{ fontSize: 11, padding: "6px 10px", background: `${P.blue}08`, borderRadius: 6, border: `1px solid ${P.blue}20`, marginTop: 4, color: P.t2 }}>
              Peak pref accrual: {fmtD(Math.max(...m.spAnn.map(d => d.prefAccrued)))} — {m.spAnn[m.spAnn.length - 1].prefAccrued > 0 ? `${fmtD(m.spAnn[m.spAnn.length - 1].prefAccrued)} still unpaid at exit` : "fully caught up"}
            </div>
          )}
          <Field label="Mgmt Fee to BC" value={i.sponsorMgmtFee} onChange={(v) => set("sponsorMgmtFee", v)} prefix="$" suffix="/yr" step={1000} hint="Annual fee BetterCity earns regardless" />
        </Card>

      {/* CAPITAL CALL SCHEDULE */}
      <Card title="Capital Call Schedule">
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24 }}>
          <div>
            <Field label="Signing / LOI" value={(i.drawPctSigning * 100).toFixed(0)} onChange={(v) => set("drawPctSigning", v / 100)} suffix="%" step={5} hint="Due at deal close — Month 0" />
            <Field label="Design Complete" value={(i.drawPctDesign * 100).toFixed(0)} onChange={(v) => set("drawPctDesign", v / 100)} suffix="%" step={5} hint="Engineering approved — Month 2" />
            <Field label="Construction Start" value={(i.drawPctConstruction * 100).toFixed(0)} onChange={(v) => set("drawPctConstruction", v / 100)} suffix="%" step={5} hint="Mobilization & materials — Month 3" />
            <Field label="Substantial Completion" value={(i.drawPctSubstantial * 100).toFixed(0)} onChange={(v) => set("drawPctSubstantial", v / 100)} suffix="%" step={5} hint="System energized — Month 6" />
            <Field label="Final Completion / COD" value={(i.drawPctFinal * 100).toFixed(0)} onChange={(v) => set("drawPctFinal", v / 100)} suffix="%" step={5} hint="Punch list complete — Month 8" />
            <Div />
            <Row label="Draw Total" value={`${(m.drawTotal * 100).toFixed(0)}%`} color={Math.abs(m.drawTotal - 1) < 0.001 ? P.pos : P.neg} bold />
            {Math.abs(m.drawTotal - 1) > 0.001 && <div style={{ fontSize: 11, color: P.neg, marginTop: 4 }}>⚠ Draws must total 100%. Currently {(m.drawTotal * 100).toFixed(0)}%.</div>}
          </div>
          <div>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><TR header cells={["Milestone", "Timing", "Draw %", "Sponsor $", "BC $", "Sp. Cumul."]} /></thead>
              <tbody>
                {m.drawSchedule.map((d, idx) => <TR key={idx} cells={[d.milestone, d.timing, `${(d.pct * 100).toFixed(0)}%`, fmtD(d.spAmt), fmtD(d.bcAmt), fmtD(d.spCum)]} />)}
                <TR cells={["Total", "—", `${(m.drawTotal * 100).toFixed(0)}%`, fmtD(m.spEq), fmtD(m.bcEq), fmtD(m.spEq)]} highlight />
              </tbody>
            </table>
          </div>
        </div>
      </Card>

      {/* OWNERSHIP & PER-CHARGER */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <Card title="Ownership & Split">
          <div style={{ display: "flex", justifyContent: "space-around", padding: "10px 0 16px" }}>
            <Ring leftPct={m.eqPct * 100} leftLabel="Sponsor" rightLabel="BetterCity" />
            <Ring leftPct={(i.useSteppedShare ? (sharePeriods[0]?.pct || 0) : i.sponsorRevSharePct) * 100} leftLabel={i.useSteppedShare ? `Yr 1 ${shareLabels[i.sponsorShareType]}` : shareLabels[i.sponsorShareType]} rightLabel="BetterCity" />
          </div>
          {i.useSteppedShare && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
              {sharePeriods.map((p, idx) => (
                <div key={idx} style={{ fontSize: 10, padding: "3px 8px", background: `${P.blue}${10 + idx * 8}`, borderRadius: 4, color: P.t2 }}>
                  Yr {p.fromYr}–{p.toYr}: {(p.pct * 100).toFixed(0)}%
                </div>
              ))}
            </div>
          )}
          {i.sponsorPrefReturn > 0 && (
            <div style={{ fontSize: 11, padding: "6px 10px", background: `${P.pos}08`, borderRadius: 6, border: `1px solid ${P.pos}20`, marginBottom: 10, color: P.t2 }}>
              Preferred Return: {fmtPct(i.sponsorPrefReturn)} = {fmtD(m.spEq * i.sponsorPrefReturn)}/yr
            </div>
          )}
          <Div />
          <Sub>10-Year Totals</Sub>
          <Row label="Total Project Revenue" value={fmtM(m.tRev)} />
          <Row label="Sponsor Total Cash" value={fmtD(m.spTot)} color={P.blue} />
          <Row label="BetterCity Total Cash" value={fmtD(m.bcTot)} />
          <Div />
          <Sub>Year 1 Split</Sub>
          <Row label="Sponsor Year 1" value={m.spAnn[1] ? fmtD(m.spAnn[1].spCF) : "—"} color={P.blue} />
          <Row label="BetterCity Year 1" value={m.spAnn[1] ? fmtD(m.spAnn[1].bcCF) : "—"} />
        </Card>
        <Card title="Per-Charger Economics">
          <Sub>Project Level</Sub>
          <Row label="Total Cost / Charger" value={fmtD(m.costPerCharger)} />
          <Row label="Equity / Charger" value={fmtD(m.eqPerCharger)} />
          <Row label="Debt / Charger" value={m.tc > 0 ? fmtD(m.debt / m.tc) : "—"} />
          <Div />
          <Sub>Sponsor Level</Sub>
          <Row label="Sponsor Equity / Charger" value={fmtD(m.spEqPerCharger)} color={P.blue} />
          <Row label="Sponsor Yr 1 CF / Charger" value={m.tc > 0 && m.spAnn[1] ? fmtD(m.spAnn[1].spCF / m.tc) : "—"} />
          <Row label="Sponsor 10-Yr CF / Charger" value={m.tc > 0 ? fmtD(m.spTot / m.tc) : "—"} color={P.pos} />
          <Div />
          <Sub>BetterCity Level</Sub>
          <Row label="BC Equity / Charger" value={m.tc > 0 ? fmtD(m.bcEq / m.tc) : "—"} />
          <Row label="BC Yr 1 CF / Charger" value={m.tc > 0 && m.spAnn[1] ? fmtD(m.spAnn[1].bcCF / m.tc) : "—"} />
          <Row label="BC 10-Yr CF / Charger" value={m.tc > 0 ? fmtD(m.bcTot / m.tc) : "—"} color={P.pos} />
        </Card>
      </div>

      {/* ANNUAL TABLE */}
      <Card title="Annual Cash Flow Split">
        <SummaryTable
          headers={i.useSteppedShare ? ["Year", "Share%", "Revenue", "EBITDA", "Debt Svc", "Sponsor CF", "BC CF", "Sp Cum", "BC Cum"] : ["Year", "Revenue", "EBITDA", "Debt Svc", "Sponsor CF", "BC CF", "Sp Cum", "BC Cum"]}
          summaryRows={(() => { let spC = -m.spEq, bcC = -m.bcEq; return m.spAnn.filter(d => d.yr === 0 || d.yr === 1 || d.yr === 5 || d.yr === i.operationalLife).map(d => { if (d.yr > 0) { spC += d.spCF; bcC += d.bcCF; } const base = [`${d.year}${d.yr === 0 ? " (Inv)" : ""}`]; if (i.useSteppedShare) base.push(d.yr === 0 ? "—" : fmtPct(d.sharePct)); base.push(d.yr === 0 ? "—" : fmtD(d.tRev), d.yr === 0 ? "—" : fmtD(d.ebitda), d.yr === 0 ? "—" : fmtD(d.ds), fmtD(d.yr === 0 ? -m.spEq : d.spCF), fmtD(d.yr === 0 ? -m.bcEq : d.bcCF), fmtD(spC), fmtD(bcC)); return { cells: base }; }); })()}
          allRows={(() => { let spC = 0, bcC = 0; return m.spAnn.map(d => { if (d.yr === 0) { spC = -m.spEq; bcC = -m.bcEq; } else { spC += d.spCF; bcC += d.bcCF; } const base = [`${d.year}${d.yr === 0 ? " (Inv)" : ""}`]; if (i.useSteppedShare) base.push(d.yr === 0 ? "—" : fmtPct(d.sharePct)); base.push(d.yr === 0 ? "—" : fmtD(d.tRev), d.yr === 0 ? "—" : fmtD(d.ebitda), d.yr === 0 ? "—" : fmtD(d.ds), fmtD(d.yr === 0 ? -m.spEq : d.spCF), fmtD(d.yr === 0 ? -m.bcEq : d.bcCF), fmtD(spC), fmtD(bcC)); return { cells: base }; }); })()}
        />
      </Card>
      <Card title="Annual Distribution">
        <Chrt data={m.spAnn.filter(d => d.yr > 0)} labelKey="year" bars={[{ key: "spCF", label: "Sponsor", color: P.blue }, { key: "bcCF", label: "BetterCity", color: P.t4 }]} height={180} />
      </Card>
    </div>
  );

  // ═══ PORTFOLIO ROLLUP + LP REPORT ═══
  const PortfolioPage = () => {
    // Add current site to analysis
    const allSites = [{ id: "current", name: i.siteName, inputs: i, notes }, ...savedSites];
    const siteMetrics = allSites.map(s => ({ ...s, m: runMini(s.inputs) }));
    
    // Portfolio aggregates
    const pTotalCost = siteMetrics.reduce((s, d) => s + d.m.cost, 0);
    const pTotalEq = siteMetrics.reduce((s, d) => s + d.m.eq, 0);
    const pTotalDebt = siteMetrics.reduce((s, d) => s + d.m.debt, 0);
    const pTotalChargers = siteMetrics.reduce((s, d) => s + d.m.tc, 0);
    const pYr1Rev = siteMetrics.reduce((s, d) => s + (d.m.yr1Rev || 0), 0);
    const pYr1EB = siteMetrics.reduce((s, d) => s + (d.m.yr1EB || 0), 0);
    const pAvgIRR = siteMetrics.length > 0 ? siteMetrics.reduce((s, d) => s + d.m.irr, 0) / siteMetrics.length : 0;
    const pWeightedIRR = pTotalCost > 0 ? siteMetrics.reduce((s, d) => s + d.m.irr * d.m.cost, 0) / pTotalCost : 0;
    
    // Portfolio-level Monte Carlo (simplified: weighted across sites)
    const pMcRuns = 300;
    const pRng = (seed) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; };
    const pRand = pRng(99);
    const pMcResults = [];
    for (let run = 0; run < pMcRuns; run++) {
      let portNPV = 0, portWeightedIRR = 0, portWeight = 0;
      for (const site of siteMetrics) {
        const inp = site.inputs;
        const varied = { ...inp,
          chargingPrice: inp.chargingPrice * (0.75 + pRand() * 0.50),
          utilizationGrowthRate: inp.utilizationGrowthRate * (0.5 + pRand() * 1.0),
          basePowerCost: inp.basePowerCost * (0.85 + pRand() * 0.30),
        };
        const r = runMini(varied);
        portNPV += r.npv;
        portWeightedIRR += r.irr * r.cost;
        portWeight += r.cost;
      }
      pMcResults.push({ npv: portNPV, irr: portWeight > 0 ? portWeightedIRR / portWeight : 0 });
    }
    pMcResults.sort((a, b) => a.irr - b.irr);
    const pP10 = pMcResults[Math.floor(pMcRuns * 0.1)]?.irr || 0;
    const pP50 = pMcResults[Math.floor(pMcRuns * 0.5)]?.irr || 0;
    const pP90 = pMcResults[Math.floor(pMcRuns * 0.9)]?.irr || 0;
    const pPosNPV = pMcResults.filter(r => r.npv > 0).length / pMcRuns;

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {/* PORTFOLIO HEADER */}
        <div style={{ background: `linear-gradient(135deg, ${P.blue}06, ${P.pos}04)`, borderRadius: 16, padding: "24px 28px", border: `1px solid ${P.blue}15` }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: P.blue, letterSpacing: "0.05em", marginBottom: 6 }}>PORTFOLIO OVERVIEW</div>
          <div style={{ fontSize: 20, fontWeight: 800, color: P.text, letterSpacing: "-0.02em" }}>{siteMetrics.length} Sites · {pTotalChargers} Chargers · {fmtD(pTotalCost)} Total Investment</div>
        </div>

        {/* AGGREGATE METRICS */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 14 }}>
          <div style={{ background: P.white, borderRadius: 14, padding: "16px 18px", border: `1px solid ${P.borderLight}`, textAlign: "center" }}>
            <div style={{ fontSize: 28, fontWeight: 800, color: P.blue, letterSpacing: "-0.03em" }}>{fmtPct(pWeightedIRR)}</div>
            <div style={{ fontSize: 10, color: P.t3 }}>Weighted Avg IRR</div>
          </div>
          <div style={{ background: P.white, borderRadius: 14, padding: "16px 18px", border: `1px solid ${P.borderLight}`, textAlign: "center" }}>
            <div style={{ fontSize: 28, fontWeight: 800, color: P.text, letterSpacing: "-0.03em" }}>{fmtD(pTotalEq)}</div>
            <div style={{ fontSize: 10, color: P.t3 }}>Total Equity Need</div>
          </div>
          <div style={{ background: P.white, borderRadius: 14, padding: "16px 18px", border: `1px solid ${P.borderLight}`, textAlign: "center" }}>
            <div style={{ fontSize: 28, fontWeight: 800, color: P.pos, letterSpacing: "-0.03em" }}>{fmtD(pYr1Rev)}</div>
            <div style={{ fontSize: 10, color: P.t3 }}>Yr 1 Revenue (all)</div>
          </div>
          <div style={{ background: P.white, borderRadius: 14, padding: "16px 18px", border: `1px solid ${P.borderLight}`, textAlign: "center" }}>
            <div style={{ fontSize: 28, fontWeight: 800, color: pPosNPV > 0.7 ? P.pos : P.neg, letterSpacing: "-0.03em" }}>{fmtPct(pPosNPV)}</div>
            <div style={{ fontSize: 10, color: P.t3 }}>Prob. Portfolio NPV &gt; 0</div>
          </div>
        </div>

        {/* SITE-BY-SITE TABLE */}
        <Card title="Site-Level Analysis">
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
              <thead>
                <tr>
                  {["Site", "Chargers", "Investment", "Equity", "Debt", "IRR", "NPV", "DSCR", "Yr1 Rev", "Yr1 EBITDA", "Margin", "Payback"].map(h => (
                    <th key={h} style={{ padding: "6px 6px", textAlign: h === "Site" ? "left" : "center", borderBottom: `2px solid ${P.border}`, color: P.t3, fontSize: 10, fontWeight: 600 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {siteMetrics.map((s, si) => (
                  <tr key={s.id} style={{ borderBottom: `1px solid ${P.borderLight}`, background: si === 0 ? `${P.blue}06` : "transparent" }}>
                    <td style={{ padding: "5px 6px", fontWeight: si === 0 ? 600 : 400, color: si === 0 ? P.blue : P.text }}>{s.name}{si === 0 ? " ●" : ""}</td>
                    <td style={{ padding: "5px 6px", textAlign: "center" }}>{s.m.tc}</td>
                    <td style={{ padding: "5px 6px", textAlign: "center" }}>{fmtD(s.m.cost)}</td>
                    <td style={{ padding: "5px 6px", textAlign: "center" }}>{fmtD(s.m.eq)}</td>
                    <td style={{ padding: "5px 6px", textAlign: "center" }}>{fmtD(s.m.debt)}</td>
                    <td style={{ padding: "5px 6px", textAlign: "center", fontWeight: 600, color: s.m.irr >= 0.08 ? P.pos : s.m.irr >= 0.05 ? P.text : P.neg }}>{fmtPct(s.m.irr)}</td>
                    <td style={{ padding: "5px 6px", textAlign: "center", color: s.m.npv >= 0 ? P.pos : P.neg }}>{fmtD(s.m.npv)}</td>
                    <td style={{ padding: "5px 6px", textAlign: "center" }}>{s.m.avgDSCR.toFixed(2)}x</td>
                    <td style={{ padding: "5px 6px", textAlign: "center" }}>{fmtD(s.m.yr1Rev)}</td>
                    <td style={{ padding: "5px 6px", textAlign: "center" }}>{fmtD(s.m.yr1EB)}</td>
                    <td style={{ padding: "5px 6px", textAlign: "center" }}>{fmtPct(s.m.ebMargin)}</td>
                    <td style={{ padding: "5px 6px", textAlign: "center" }}>Yr {s.m.pb}</td>
                  </tr>
                ))}
                {/* TOTALS ROW */}
                <tr style={{ borderTop: `2px solid ${P.border}`, fontWeight: 700 }}>
                  <td style={{ padding: "6px 6px" }}>Portfolio Total</td>
                  <td style={{ padding: "6px 6px", textAlign: "center" }}>{pTotalChargers}</td>
                  <td style={{ padding: "6px 6px", textAlign: "center" }}>{fmtD(pTotalCost)}</td>
                  <td style={{ padding: "6px 6px", textAlign: "center" }}>{fmtD(pTotalEq)}</td>
                  <td style={{ padding: "6px 6px", textAlign: "center" }}>{fmtD(pTotalDebt)}</td>
                  <td style={{ padding: "6px 6px", textAlign: "center", color: P.blue }}>{fmtPct(pWeightedIRR)}</td>
                  <td colSpan={6} />
                </tr>
              </tbody>
            </table>
          </div>
          {savedSites.length === 0 && (
            <div style={{ fontSize: 11, color: P.t4, padding: "8px 0", marginTop: 4 }}>
              Save sites on the Summary tab to build your portfolio. Currently showing only the active site.
            </div>
          )}
        </Card>

        {/* PORTFOLIO MONTE CARLO */}
        <Card title={`Portfolio Monte Carlo — ${pMcRuns} Simulations`}>
          <div style={{ display: "grid", gridTemplateColumns: "200px 1fr", gap: 16 }}>
            <div>
              <Sub>Portfolio IRR Distribution</Sub>
              <Row label="P10 (downside)" value={fmtPct(pP10)} color={P.neg} />
              <Row label="P50 (median)" value={fmtPct(pP50)} color={P.blue} bold />
              <Row label="P90 (upside)" value={fmtPct(pP90)} color={P.pos} />
              <Div />
              <Row label="Prob NPV > 0" value={fmtPct(pPosNPV)} color={pPosNPV > 0.7 ? P.pos : P.neg} bold />
              <div style={{ fontSize: 10, color: P.t4, marginTop: 6 }}>Diversification across {siteMetrics.length} sites reduces portfolio risk vs single-site exposure.</div>
            </div>
            <div>
              {(() => {
                const sorted = [...pMcResults].sort((a, b) => a.irr - b.irr);
                const mn = sorted[0]?.irr || 0, mx = sorted[sorted.length - 1]?.irr || 0;
                const bkts = 16, step = (mx - mn) / bkts || 0.01;
                const hist = Array.from({ length: bkts }, (_, bi) => {
                  const lo = mn + bi * step, hi = lo + step;
                  return { lo, hi, count: sorted.filter(r => r.irr >= lo && r.irr < hi).length };
                });
                const maxC = Math.max(...hist.map(b => b.count), 1);
                return (
                  <>
                    <div style={{ display: "flex", alignItems: "flex-end", gap: 1, height: 100, padding: "0 4px" }}>
                      {hist.map((b, bi) => (
                        <div key={bi} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%" }} title={`${fmtPct(b.lo)}–${fmtPct(b.hi)}: ${b.count}`}>
                          <div style={{ width: "100%", height: `${Math.max((b.count / maxC) * 100, 2)}%`, background: (b.lo + b.hi) / 2 < 0 ? P.neg : P.pos, opacity: 0.5, borderRadius: "2px 2px 0 0" }} />
                        </div>
                      ))}
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9, color: P.t4, padding: "2px 4px 0" }}>
                      <span>{fmtPct(mn)}</span><span>Portfolio IRR →</span><span>{fmtPct(mx)}</span>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        </Card>

        {/* LP QUARTERLY REPORT */}
        <Card title="LP Quarterly Report">
          <div style={{ display: "flex", gap: 12, marginBottom: 12, alignItems: "center" }}>
            <select value={reportQuarter} onChange={(e) => setReportQuarter(e.target.value)} style={{ padding: "6px 10px", background: P.white, border: `1px solid ${P.borderLight}`, borderRadius: 8, color: P.text, fontSize: 12, fontFamily: font }}>
              {["Q1", "Q2", "Q3", "Q4"].map(q => <option key={q} value={q}>{q}</option>)}
            </select>
            <select value={reportYear} onChange={(e) => setReportYear(parseInt(e.target.value))} style={{ padding: "6px 10px", background: P.white, border: `1px solid ${P.borderLight}`, borderRadius: 8, color: P.text, fontSize: 12, fontFamily: font }}>
              {[2025, 2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033, 2034, 2035].map(y => <option key={y} value={y}>{y}</option>)}
            </select>
            <div style={{ fontSize: 11, color: P.t3 }}>Enter actual results to generate variance analysis</div>
          </div>
          
          <Sub>Actual vs Projected — {i.siteName}</Sub>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
              <thead>
                <tr>
                  {["Year", "Proj. Revenue", "Actual Revenue", "Δ Rev", "Proj. OpEx", "Actual OpEx", "Δ OpEx", "Proj. EBITDA", "Actual EBITDA", "Δ EBITDA"].map(h => (
                    <th key={h} style={{ padding: "5px 4px", textAlign: "center", borderBottom: `2px solid ${P.border}`, color: P.t3, fontSize: 9, fontWeight: 600 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {m.ann.filter(d => d.yr > 0).map(d => {
                  const act = actuals[d.yr] || {};
                  const hasActual = act.revenue !== undefined || act.opex !== undefined;
                  const actRev = act.revenue || 0;
                  const actOpex = act.opex || 0;
                  const actEB = actRev - actOpex;
                  const dRev = actRev - d.tRev;
                  const dOp = actOpex - d.tOp;
                  const dEB = actEB - d.ebitda;
                  return (
                    <tr key={d.yr} style={{ borderBottom: `1px solid ${P.borderLight}`, background: hasActual ? `${P.blue}04` : "transparent" }}>
                      <td style={{ padding: "4px", textAlign: "center", fontWeight: 500 }}>{d.year}</td>
                      <td style={{ padding: "4px", textAlign: "center" }}>{fmtD(d.tRev)}</td>
                      <td style={{ padding: "2px" }}>
                        <input type="number" value={act.revenue ?? ""} onChange={(e) => setActual(d.yr, "revenue", e.target.value ? parseFloat(e.target.value) : undefined)} placeholder="—"
                          style={{ width: "100%", padding: "3px 4px", background: hasActual ? P.blueSoft : P.bg, border: `1px solid ${P.borderLight}`, borderRadius: 4, color: P.text, fontSize: 11, fontFamily: font, textAlign: "right" }} />
                      </td>
                      <td style={{ padding: "4px", textAlign: "center", color: hasActual ? (dRev >= 0 ? P.pos : P.neg) : P.t4, fontWeight: hasActual ? 600 : 400 }}>{hasActual ? `${dRev >= 0 ? "+" : ""}${fmtD(dRev)}` : "—"}</td>
                      <td style={{ padding: "4px", textAlign: "center" }}>{fmtD(d.tOp)}</td>
                      <td style={{ padding: "2px" }}>
                        <input type="number" value={act.opex ?? ""} onChange={(e) => setActual(d.yr, "opex", e.target.value ? parseFloat(e.target.value) : undefined)} placeholder="—"
                          style={{ width: "100%", padding: "3px 4px", background: hasActual ? P.blueSoft : P.bg, border: `1px solid ${P.borderLight}`, borderRadius: 4, color: P.text, fontSize: 11, fontFamily: font, textAlign: "right" }} />
                      </td>
                      <td style={{ padding: "4px", textAlign: "center", color: hasActual ? (dOp <= 0 ? P.pos : P.neg) : P.t4, fontWeight: hasActual ? 600 : 400 }}>{hasActual ? `${dOp >= 0 ? "+" : ""}${fmtD(dOp)}` : "—"}</td>
                      <td style={{ padding: "4px", textAlign: "center" }}>{fmtD(d.ebitda)}</td>
                      <td style={{ padding: "4px", textAlign: "center", fontWeight: 600, color: hasActual ? P.blue : P.t4 }}>{hasActual ? fmtD(actEB) : "—"}</td>
                      <td style={{ padding: "4px", textAlign: "center", color: hasActual ? (dEB >= 0 ? P.pos : P.neg) : P.t4, fontWeight: hasActual ? 600 : 400 }}>{hasActual ? `${dEB >= 0 ? "+" : ""}${fmtD(dEB)}` : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          
          {/* VARIANCE SUMMARY */}
          {Object.keys(actuals).length > 0 && (() => {
            const yrsWithActuals = Object.keys(actuals).filter(yr => actuals[yr]?.revenue !== undefined);
            if (yrsWithActuals.length === 0) return null;
            const totProjRev = yrsWithActuals.reduce((s, yr) => s + (m.ann[parseInt(yr)]?.tRev || 0), 0);
            const totActRev = yrsWithActuals.reduce((s, yr) => s + (actuals[yr]?.revenue || 0), 0);
            const totProjEB = yrsWithActuals.reduce((s, yr) => s + (m.ann[parseInt(yr)]?.ebitda || 0), 0);
            const totActOpex = yrsWithActuals.reduce((s, yr) => s + (actuals[yr]?.opex || 0), 0);
            const totActEB = totActRev - totActOpex;
            return (
              <div style={{ marginTop: 12, padding: "12px 16px", background: `${P.blue}06`, borderRadius: 10, border: `1px solid ${P.blue}15` }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: P.blue, marginBottom: 6 }}>VARIANCE SUMMARY — {yrsWithActuals.length} year(s) with actuals</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
                  <div>
                    <div style={{ fontSize: 10, color: P.t3 }}>Revenue Variance</div>
                    <div style={{ fontSize: 18, fontWeight: 700, color: totActRev - totProjRev >= 0 ? P.pos : P.neg }}>{totActRev - totProjRev >= 0 ? "+" : ""}{fmtD(totActRev - totProjRev)}</div>
                    <div style={{ fontSize: 10, color: P.t4 }}>{totProjRev > 0 ? fmtPct((totActRev - totProjRev) / totProjRev) : "—"} vs projected</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 10, color: P.t3 }}>EBITDA Variance</div>
                    <div style={{ fontSize: 18, fontWeight: 700, color: totActEB - totProjEB >= 0 ? P.pos : P.neg }}>{totActEB - totProjEB >= 0 ? "+" : ""}{fmtD(totActEB - totProjEB)}</div>
                    <div style={{ fontSize: 10, color: P.t4 }}>{totProjEB > 0 ? fmtPct((totActEB - totProjEB) / totProjEB) : "—"} vs projected</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 10, color: P.t3 }}>Actual EBITDA Margin</div>
                    <div style={{ fontSize: 18, fontWeight: 700, color: P.text }}>{totActRev > 0 ? fmtPct(totActEB / totActRev) : "—"}</div>
                    <div style={{ fontSize: 10, color: P.t4 }}>vs {totProjRev > 0 ? fmtPct(totProjEB / totProjRev) : "—"} projected</div>
                  </div>
                </div>
              </div>
            );
          })()}
          
          <div style={{ marginTop: 10, fontSize: 10, color: P.t4 }}>
            Report period: {reportQuarter} {reportYear} · Enter actuals to generate variance analysis. Export full report via PDF.
          </div>
        </Card>

        {/* PORTFOLIO IMPORT */}
        <Card title="Manage Sites">
          <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
            <button onClick={saveSite} style={{ padding: "6px 14px", borderRadius: 8, border: `1px solid ${P.blue}30`, background: P.blueSoft, color: P.blue, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: font }}>
              + Add Current Site
            </button>
            <button onClick={() => {
              const blob = new Blob([JSON.stringify(savedSites.map(s => ({ name: s.name, inputs: s.inputs, notes: s.notes })), null, 2)], { type: "application/json" });
              const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `bc1-portfolio-${new Date().toISOString().slice(0, 10)}.json`; a.click(); URL.revokeObjectURL(url);
            }} style={{ padding: "6px 14px", borderRadius: 8, border: `1px solid ${P.borderLight}`, background: P.white, color: P.t2, fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: font }}>
              ⬇ Export Portfolio
            </button>
            <button onClick={() => {
              const input = document.createElement("input"); input.type = "file"; input.accept = ".json";
              input.onchange = (e) => { const f = e.target.files[0]; if (!f) return; const r = new FileReader(); r.onload = (ev) => { try { const data = JSON.parse(ev.target.result); if (Array.isArray(data)) { setSavedSites(p => [...p, ...data.map(d => ({ id: Date.now() + Math.random(), name: d.name || "Imported", inputs: d.inputs || d, notes: d.notes || {} }))]); } } catch (err) { alert("Invalid portfolio file"); } }; r.readAsText(f); };
              input.click();
            }} style={{ padding: "6px 14px", borderRadius: 8, border: `1px solid ${P.borderLight}`, background: P.white, color: P.t2, fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: font }}>
              ⬆ Import Portfolio
            </button>
          </div>
          {savedSites.length > 0 && savedSites.map(s => (
            <div key={s.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0", borderBottom: `1px solid ${P.borderLight}` }}>
              <div style={{ flex: 1, fontSize: 12, fontWeight: 500, color: P.text }}>{s.name}</div>
              <button onClick={() => loadSite(s)} style={{ fontSize: 11, color: P.blue, background: "none", border: "none", cursor: "pointer", fontFamily: font }}>Load</button>
              <button onClick={() => deleteSite(s.id)} style={{ fontSize: 11, color: P.neg, background: "none", border: "none", cursor: "pointer", fontFamily: font }}>Remove</button>
            </div>
          ))}
        </Card>
      </div>
    );
  };

  // ═══ FUND BUILDER ═══
  const FundPage = () => {
    const f = activeFund;
    // All available deals: savedSites + current
    const allDeals = [{ id: "current", name: i.siteName, inputs: i }, ...savedSites];
    // Fund deals with metrics
    const fundDeals = f ? f.dealIds.map(did => {
      const deal = allDeals.find(d => d.id === did || (did === "current" && d.id === "current"));
      if (!deal) return null;
      return { ...deal, m: runMini(deal.inputs) };
    }).filter(Boolean) : [];
    
    // Fund aggregates
    const fTotalCost = fundDeals.reduce((s, d) => s + d.m.cost, 0);
    const fTotalEq = fundDeals.reduce((s, d) => s + d.m.eq, 0);
    const fTotalDebt = fundDeals.reduce((s, d) => s + d.m.debt, 0);
    const fTotalChargers = fundDeals.reduce((s, d) => s + d.m.tc, 0);
    const fYr1Rev = fundDeals.reduce((s, d) => s + d.m.yr1Rev, 0);
    const fYr1EB = fundDeals.reduce((s, d) => s + d.m.yr1EB, 0);
    const fWeightedIRR = fTotalCost > 0 ? fundDeals.reduce((s, d) => s + d.m.irr * d.m.cost, 0) / fTotalCost : 0;
    const fWeightedNPV = fundDeals.reduce((s, d) => s + d.m.npv, 0);

    // Fund economics (3B) — year-by-year cash flows
    const fundSize = f ? f.targetRaise : 0;
    const mgmtFeeAnn = fundSize * (f?.mgmtFee || 0);
    const gpCommitAmt = fundSize * (f?.gpCommit || 0);
    const lpCommit = fundSize - gpCommitAmt;
    const maxYrs = Math.max(...fundDeals.map(d => d.inputs.operationalLife || 10), 10);
    // Sum actual year-by-year EBITDA across all deals
    const fundCashByYear = Array.from({ length: maxYrs + 1 }, (_, yr) => {
      if (yr === 0) return 0;
      return fundDeals.reduce((s, d) => s + (d.m.ebitdas?.[yr] || d.m.yr1EB || 0), 0);
    });
    const totalDistributable = fundCashByYear.reduce((s, v) => s + v, 0);
    const totalAfterMgmt = totalDistributable - mgmtFeeAnn * maxYrs - (f?.fundExpenses || 0) * maxYrs;
    const lpPref = lpCommit * (f?.hurdle || 0.08) * maxYrs;
    const lpReturnOfCap = lpCommit;
    const afterPref = Math.max(0, totalAfterMgmt - lpReturnOfCap - lpPref);
    const gpCarry = afterPref * (f?.carry || 0.20);
    const lpTotal = lpReturnOfCap + lpPref + (afterPref - gpCarry);
    const gpTotal = gpCommitAmt + gpCarry + mgmtFeeAnn * maxYrs;
    const lpMOIC = lpCommit > 0 ? lpTotal / lpCommit : 0;
    // Real fund IRR with deployment timing
    const depMo = f?.deploymentMonths || 18;
    const fundIRRCfs = Array.from({ length: maxYrs + 1 }, (_, yr) => {
      if (yr === 0) {
        // Capital call: deploy equity proportionally over deployment period
        const depYrs = depMo / 12;
        return depYrs >= 1 ? -fTotalEq / depYrs : -fTotalEq;
      }
      const depYrs = depMo / 12;
      const callThisYr = yr <= Math.ceil(depYrs) ? -fTotalEq / Math.ceil(depYrs) : 0;
      const dist = fundCashByYear[yr] - mgmtFeeAnn - (f?.fundExpenses || 0);
      return yr <= Math.ceil(depYrs) ? callThisYr + Math.max(0, dist) : dist;
    });
    // Override Year 0 as first capital call
    if (fundIRRCfs.length > 0) fundIRRCfs[0] = -fTotalEq * Math.min(1, 1 / Math.max(Math.ceil(depMo / 12), 1));
    const fundIRR = calcIRR(fundIRRCfs);
    const lpNetIRR = lpCommit > 0 ? fundIRR * (1 - (f?.carry || 0.20)) : 0;
    // DPI / TVPI tracking
    let cumCalled = 0, cumDistributed = 0;
    const dpiTvpi = Array.from({ length: maxYrs + 1 }, (_, yr) => {
      if (yr === 0) { cumCalled += fTotalEq * Math.min(1, 1 / Math.max(Math.ceil(depMo / 12), 1)); return { yr, called: cumCalled, dist: 0, cumDist: 0, dpi: 0, tvpi: 0 }; }
      const depYrs = Math.ceil(depMo / 12);
      if (yr <= depYrs) cumCalled += fTotalEq / depYrs;
      const yearDist = Math.max(0, fundCashByYear[yr] - mgmtFeeAnn - (f?.fundExpenses || 0));
      cumDistributed += yearDist;
      const unrealized = fundDeals.reduce((s, d) => s + Math.max(0, (d.m.ebitdas || []).slice(yr + 1).reduce((a, b) => a + b, 0)), 0);
      const dpi = cumCalled > 0 ? cumDistributed / cumCalled : 0;
      const tvpi = cumCalled > 0 ? (cumDistributed + unrealized) / cumCalled : 0;
      return { yr, year: 2025 + yr, called: cumCalled, dist: yearDist, cumDist: cumDistributed, dpi, tvpi };
    });

    // Cross-subsidization analysis
    const targetIRR = f?.targetIRR || 0.10;
    const dealContrib = fundDeals.map(d => {
      const weight = fTotalCost > 0 ? d.m.cost / fTotalCost : 0;
      const contrib = (d.m.irr - targetIRR) * weight;
      const aboveTarget = d.m.irr >= targetIRR;
      // "Drop this deal" impact
      const othersWeightedIRR = fTotalCost - d.m.cost > 0
        ? (fWeightedIRR * fTotalCost - d.m.irr * d.m.cost) / (fTotalCost - d.m.cost)
        : 0;
      return { ...d, weight, contrib, aboveTarget, othersIRR: othersWeightedIRR, drag: fWeightedIRR - othersWeightedIRR };
    });

    // Concentration check (3C)
    const concViolations = fundDeals.filter(d => {
      const pct = fTotalCost > 0 ? d.m.cost / fTotalCost : 0;
      return pct > (f?.concentrationMax || 0.30);
    });

    // Deployment schedule (3C)
    const depMonths = f?.deploymentMonths || 18;
    const depSchedule = fundDeals.map((d, idx) => {
      const month = Math.round((idx / Math.max(fundDeals.length - 1, 1)) * depMonths);
      return { ...d, deployMonth: month, deployQ: `Q${Math.floor(month / 3) + 1}` };
    });

    // Pipeline (3C)
    const pipelineDeals = f?.pipeline || [];
    const stageColors = { pipeline: P.t4, underwriting: "#FF9500", committed: P.pos };
    const stageLabels = { pipeline: "Pipeline", underwriting: "Underwriting", committed: "Committed" };

    if (!f) {
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ background: P.white, borderRadius: 16, padding: "40px 32px", border: `1px solid ${P.borderLight}`, textAlign: "center" }}>
            <div style={{ fontSize: 24, fontWeight: 800, color: P.text, marginBottom: 8 }}>Fund Builder</div>
            <div style={{ fontSize: 13, color: P.t2, marginBottom: 20, lineHeight: 1.6 }}>
              Create a fund to package multiple sites into an investable vehicle. Add deals, set fund economics, and generate investor-ready analysis.
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
              <button onClick={() => createFund("BetterCity EV Fund I")} style={{ padding: "10px 24px", borderRadius: 10, border: "none", background: P.blue, color: "#fff", fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: font }}>
                + Create Fund
              </button>
              {funds.length > 0 && funds.map(fn => (
                <button key={fn.id} onClick={() => setActiveFundId(fn.id)} style={{ padding: "10px 20px", borderRadius: 10, border: `1px solid ${P.borderLight}`, background: P.white, color: P.text, fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: font }}>{fn.name}</button>
              ))}
            </div>
          </div>
          {savedSites.length === 0 && (
            <div style={{ fontSize: 12, color: P.t3, textAlign: "center", padding: 12 }}>
              Save sites on the Summary tab first, then create a fund to package them.
            </div>
          )}
        </div>
      );
    }

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {/* FUND HEADER */}
        <div style={{ background: `linear-gradient(135deg, ${P.blue}08, ${P.pos}04)`, borderRadius: 16, padding: "22px 28px", border: `1px solid ${P.blue}15` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 8 }}>
            <input value={f.name} onChange={(e) => updateFund("name", e.target.value)} style={{ fontSize: 22, fontWeight: 800, color: P.text, border: "none", background: "transparent", letterSpacing: "-0.02em", flex: 1, fontFamily: font }} />
            <div style={{ display: "flex", gap: 6 }}>
              {funds.map(fn => (
                <button key={fn.id} onClick={() => setActiveFundId(fn.id)} style={{ padding: "4px 12px", borderRadius: 6, border: `1px solid ${fn.id === activeFundId ? P.blue : P.borderLight}`, background: fn.id === activeFundId ? P.blueSoft : P.white, color: fn.id === activeFundId ? P.blue : P.t3, fontSize: 11, fontWeight: 500, cursor: "pointer", fontFamily: font }}>{fn.name}</button>
              ))}
              <button onClick={() => createFund()} style={{ padding: "4px 10px", borderRadius: 6, border: `1px solid ${P.borderLight}`, background: P.white, color: P.t3, fontSize: 11, cursor: "pointer", fontFamily: font }}>+</button>
            </div>
          </div>
          <input value={f.thesis || ""} onChange={(e) => updateFund("thesis", e.target.value)} placeholder="Investment thesis..." style={{ width: "100%", fontSize: 12, color: P.t2, border: "none", background: "transparent", fontFamily: font }} />
          <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 12, marginTop: 12 }}>
            <div><div style={{ fontSize: 9, color: P.t3 }}>Deals</div><div style={{ fontSize: 20, fontWeight: 800, color: P.text }}>{fundDeals.length}</div></div>
            <div><div style={{ fontSize: 9, color: P.t3 }}>Chargers</div><div style={{ fontSize: 20, fontWeight: 800, color: P.text }}>{fTotalChargers}</div></div>
            <div><div style={{ fontSize: 9, color: P.t3 }}>Total Investment</div><div style={{ fontSize: 20, fontWeight: 800, color: P.text }}>{fmtD(fTotalCost)}</div></div>
            <div><div style={{ fontSize: 9, color: P.t3 }}>Fund IRR</div><div style={{ fontSize: 20, fontWeight: 800, color: fWeightedIRR >= targetIRR ? P.pos : P.neg }}>{fmtPct(fundIRR)}</div></div>
            <div><div style={{ fontSize: 9, color: P.t3 }}>Fund NPV</div><div style={{ fontSize: 20, fontWeight: 800, color: fWeightedNPV >= 0 ? P.pos : P.neg }}>{fmtD(fWeightedNPV)}</div></div>
            <div><div style={{ fontSize: 9, color: P.t3 }}>LP Net MOIC</div><div style={{ fontSize: 20, fontWeight: 800, color: P.blue }}>{lpMOIC.toFixed(2)}x</div></div>
          </div>
        </div>

        {/* DEAL SELECTOR + LIVE EDIT */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <Card title="Deal Selection">
            <div style={{ fontSize: 11, color: P.t3, marginBottom: 8 }}>Toggle deals in/out of this fund. Save sites on Summary tab first.</div>
            {allDeals.map(d => {
              const inFund = f.dealIds.includes(d.id);
              const dm = runMini(d.inputs);
              return (
                <div key={d.id} onClick={() => toggleDealInFund(d.id)} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", borderRadius: 8, cursor: "pointer", background: inFund ? `${P.blue}08` : "transparent", border: `1px solid ${inFund ? P.blue + "30" : P.borderLight}`, marginBottom: 4 }}>
                  <div style={{ width: 18, height: 18, borderRadius: 5, border: `2px solid ${inFund ? P.blue : P.border}`, background: inFund ? P.blue : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    {inFund && <span style={{ color: "#fff", fontSize: 11, fontWeight: 700 }}>✓</span>}
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: P.text }}>{d.name}{d.id === "current" ? " ●" : ""}</div>
                    <div style={{ fontSize: 10, color: P.t3 }}>{dm.tc} chargers · {fmtD(dm.cost)} · IRR {fmtPct(dm.irr)}</div>
                  </div>
                  <button onClick={(e) => { e.stopPropagation(); setFundEditDealId(fundEditDealId === d.id ? null : d.id); }} style={{ fontSize: 10, color: P.blue, background: "none", border: "none", cursor: "pointer", fontFamily: font }}>Edit</button>
                </div>
              );
            })}
          </Card>

          {/* INLINE DEAL EDITOR */}
          <Card title={fundEditDealId ? `Edit: ${allDeals.find(d => d.id === fundEditDealId)?.name || "Deal"}` : "Fund Economics"}>
            {fundEditDealId ? (() => {
              const deal = allDeals.find(d => d.id === fundEditDealId);
              if (!deal) return <div style={{ fontSize: 11, color: P.t4 }}>Select a deal to edit</div>;
              const isCurrentSite = deal.id === "current";
              const setDealVal = (k, v) => isCurrentSite ? set(k, v) : updateSiteInputs(deal.id, k, v);
              const inp = deal.inputs;
              const dm = runMini(inp);
              return (
                <>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, marginBottom: 8 }}>
                    <div style={{ textAlign: "center", padding: 6, background: P.blueSoft, borderRadius: 6 }}>
                      <div style={{ fontSize: 16, fontWeight: 700, color: dm.irr >= targetIRR ? P.pos : P.neg }}>{fmtPct(dm.irr)}</div>
                      <div style={{ fontSize: 9, color: P.t3 }}>IRR</div>
                    </div>
                    <div style={{ textAlign: "center", padding: 6, background: P.neutral, borderRadius: 6 }}>
                      <div style={{ fontSize: 16, fontWeight: 700, color: P.text }}>{fmtD(dm.cost)}</div>
                      <div style={{ fontSize: 9, color: P.t3 }}>Cost</div>
                    </div>
                    <div style={{ textAlign: "center", padding: 6, background: P.neutral, borderRadius: 6 }}>
                      <div style={{ fontSize: 16, fontWeight: 700, color: dm.npv >= 0 ? P.pos : P.neg }}>{fmtD(dm.npv)}</div>
                      <div style={{ fontSize: 9, color: P.t3 }}>NPV</div>
                    </div>
                  </div>
                  <Field label="Chargers (Ded)" value={inp.numDedicated} onChange={(v) => setDealVal("numDedicated", v)} />
                  <Field label="Charging Rate" value={inp.chargingPrice} onChange={(v) => setDealVal("chargingPrice", v)} prefix="$" suffix="/MWh" step={10} />
                  <Field label="Util Growth" value={(inp.utilizationGrowthRate * 100).toFixed(1)} onChange={(v) => setDealVal("utilizationGrowthRate", v / 100)} suffix="%" step={0.5} />
                  <Field label="CapEx (Cond)" value={inp.conductors} onChange={(v) => setDealVal("conductors", v)} prefix="$" step={5000} />
                  <Field label="Interest Rate" value={(inp.interestRate * 100).toFixed(2)} onChange={(v) => setDealVal("interestRate", v / 100)} suffix="%" step={0.25} />
                  <Field label="Power Cost" value={inp.basePowerCost} onChange={(v) => setDealVal("basePowerCost", v)} prefix="$" suffix="/MWh" step={5} />
                  <Field label="Sponsor Share" value={(inp.sponsorRevSharePct * 100).toFixed(0)} onChange={(v) => setDealVal("sponsorRevSharePct", v / 100)} suffix="%" step={1} />
                  <Field label="Sponsor Equity" value={inp.sponsorEquity} onChange={(v) => setDealVal("sponsorEquity", v)} prefix="$" step={10000} />
                </>
              );
            })() : (
              <>
                <Field label="Target IRR" value={(f.targetIRR * 100).toFixed(1)} onChange={(v) => updateFund("targetIRR", v / 100)} suffix="%" step={0.5} />
                <Field label="Fund Size" value={f.targetRaise} onChange={(v) => updateFund("targetRaise", v)} prefix="$" step={100000} />
                <Field label="Mgmt Fee" value={(f.mgmtFee * 100).toFixed(1)} onChange={(v) => updateFund("mgmtFee", v / 100)} suffix="%" step={0.25} hint="Annual on committed" />
                <Field label="Carried Interest" value={(f.carry * 100).toFixed(0)} onChange={(v) => updateFund("carry", v / 100)} suffix="%" step={5} hint={`Over ${(f.hurdle * 100).toFixed(0)}% hurdle`} />
                <Field label="Hurdle Rate" value={(f.hurdle * 100).toFixed(1)} onChange={(v) => updateFund("hurdle", v / 100)} suffix="%" step={0.5} />
                <Field label="GP Commit" value={(f.gpCommit * 100).toFixed(1)} onChange={(v) => updateFund("gpCommit", v / 100)} suffix="%" step={0.5} hint={fmtD(gpCommitAmt)} />
                <Field label="Fund Expenses" value={f.fundExpenses} onChange={(v) => updateFund("fundExpenses", v)} prefix="$" suffix="/yr" step={5000} />
                <Field label="Max Concentration" value={(f.concentrationMax * 100).toFixed(0)} onChange={(v) => updateFund("concentrationMax", v / 100)} suffix="%" step={5} hint="Max single deal % of fund" />
                <Field label="Deployment Period" value={f.deploymentMonths} onChange={(v) => updateFund("deploymentMonths", v)} suffix="months" step={3} />
              </>
            )}
          </Card>
        </div>

        {/* CROSS-SUBSIDIZATION ANALYSIS */}
        {fundDeals.length > 0 && (
          <Card title="Cross-Subsidization Analysis">
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}>
              <div style={{ fontSize: 11, color: P.t3 }}>Target: {fmtPct(targetIRR)} · Blended: <span style={{ fontWeight: 700, color: fWeightedIRR >= targetIRR ? P.pos : P.neg }}>{fmtPct(fWeightedIRR)}</span></div>
              <div style={{ flex: 1, height: 1, background: P.border }} />
              <div style={{ fontSize: 11, color: fWeightedIRR >= targetIRR ? P.pos : P.neg, fontWeight: 600 }}>
                {fWeightedIRR >= targetIRR ? "✓ Fund meets target" : "✗ Below target"}
              </div>
            </div>
            {/* Waterfall: contribution of each deal */}
            <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 120, padding: "0 8px", marginBottom: 4 }}>
              {dealContrib.map((d, idx) => {
                const barH = Math.abs(d.m.irr - targetIRR) / Math.max(...dealContrib.map(x => Math.abs(x.m.irr - targetIRR)), 0.01) * 100;
                return (
                  <div key={d.id} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%" }} title={`${d.name}: IRR ${fmtPct(d.m.irr)}, weight ${(d.weight * 100).toFixed(0)}%`}>
                    <div style={{ width: "90%", height: `${Math.max(barH, 5)}%`, background: d.aboveTarget ? P.pos : P.neg, opacity: 0.6, borderRadius: "3px 3px 0 0", transition: "height 0.3s" }} />
                    <div style={{ fontSize: 8, color: P.t3, marginTop: 2, textAlign: "center", lineHeight: 1.2, maxWidth: "100%", overflow: "hidden" }}>{d.name.slice(0, 12)}</div>
                  </div>
                );
              })}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9, color: P.t4, padding: "0 8px", marginBottom: 10 }}>
              <span>Green = above target</span><span>Red = below target (subsidized by others)</span>
            </div>
            {/* Deal-by-deal table */}
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
              <thead>
                <tr>
                  {["Deal", "IRR", "Weight", "vs Target", "Contribution", "If Dropped", "Impact"].map(h => (
                    <th key={h} style={{ padding: "5px 6px", textAlign: "center", borderBottom: `2px solid ${P.border}`, color: P.t3, fontSize: 9, fontWeight: 600 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dealContrib.map(d => (
                  <tr key={d.id} style={{ borderBottom: `1px solid ${P.borderLight}` }}>
                    <td style={{ padding: "4px 6px", fontWeight: 500 }}>{d.name}</td>
                    <td style={{ padding: "4px 6px", textAlign: "center", fontWeight: 600, color: d.aboveTarget ? P.pos : P.neg }}>{fmtPct(d.m.irr)}</td>
                    <td style={{ padding: "4px 6px", textAlign: "center" }}>{(d.weight * 100).toFixed(1)}%</td>
                    <td style={{ padding: "4px 6px", textAlign: "center", color: d.aboveTarget ? P.pos : P.neg }}>{d.m.irr >= targetIRR ? "+" : ""}{((d.m.irr - targetIRR) * 100).toFixed(1)}%</td>
                    <td style={{ padding: "4px 6px", textAlign: "center", fontWeight: 500, color: d.contrib >= 0 ? P.pos : P.neg }}>{d.contrib >= 0 ? "+" : ""}{(d.contrib * 100).toFixed(2)}%</td>
                    <td style={{ padding: "4px 6px", textAlign: "center" }}>{fmtPct(d.othersIRR)}</td>
                    <td style={{ padding: "4px 6px", textAlign: "center", fontSize: 10, color: d.drag > 0 ? P.neg : P.pos }}>
                      {d.drag > 0 ? `Removes ${(d.drag * 100).toFixed(2)}%` : `Adds ${(Math.abs(d.drag) * 100).toFixed(2)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}

        {/* LP WATERFALL + FUND ECONOMICS */}
        {fundDeals.length > 0 && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
            <Card title="LP Waterfall">
              <div style={{ fontSize: 10, color: P.t3, marginBottom: 6 }}>Fund-level distribution: Return Capital → Pref → Catch-Up → Split</div>
              <Row label="LP Committed Capital" value={fmtD(lpCommit)} />
              <Row label="GP Commit" value={fmtD(gpCommitAmt)} />
              <Div />
              <Row label="Total Distributable" value={fmtD(totalDistributable)} />
              <Row label="Less: Mgmt Fees (10yr)" value={fmtD(mgmtFeeAnn * 10)} color={P.neg} />
              <Row label="Less: Fund Expenses" value={fmtD(f.fundExpenses * 10)} color={P.neg} />
              <Div />
              <Sub>Distribution</Sub>
              <Row label="1. Return of LP Capital" value={fmtD(lpReturnOfCap)} />
              <Row label={`2. LP Preferred (${(f.hurdle * 100).toFixed(0)}%)`} value={fmtD(lpPref)} />
              <Row label={`3. GP Carry (${(f.carry * 100).toFixed(0)}%)`} value={fmtD(gpCarry)} color={P.blue} />
              <Div />
              <Row label="LP Total Distributions" value={fmtD(lpTotal)} color={P.pos} bold />
              <Row label="GP Total (Carry + Fees + Commit)" value={fmtD(gpTotal)} color={P.blue} bold />
              <Row label="LP Net MOIC" value={`${lpMOIC.toFixed(2)}x`} bold />
              <Row label="Fund IRR (deployment-adjusted)" value={fmtPct(fundIRR)} color={P.blue} bold />
              <Row label="LP Net IRR (after carry)" value={fmtPct(lpNetIRR)} bold />
              <Div />
              <Sub>DPI / TVPI by Year</Sub>
              {dpiTvpi.filter(d => d.yr > 0 && d.yr <= 10).map(d => (
                <div key={d.yr} style={{ display: "flex", fontSize: 10, padding: "1px 0" }}>
                  <div style={{ width: 36, color: P.t3 }}>{d.year}</div>
                  <div style={{ width: 70, color: P.t2 }}>DPI {d.dpi.toFixed(2)}x</div>
                  <div style={{ flex: 1, height: 8, background: P.neutral, borderRadius: 4, margin: "3px 4px", overflow: "hidden" }}>
                    <div style={{ width: `${Math.min(d.dpi * 50, 100)}%`, height: "100%", background: d.dpi >= 1 ? P.pos : P.blue, borderRadius: 4 }} />
                  </div>
                  <div style={{ width: 70, color: P.t2, textAlign: "right" }}>TVPI {d.tvpi.toFixed(2)}x</div>
                </div>
              ))}
            </Card>
            <Card title="Concentration & Deployment">
              <Sub>Concentration Limits ({(f.concentrationMax * 100).toFixed(0)}% max)</Sub>
              {fundDeals.map(d => {
                const pct = fTotalCost > 0 ? d.m.cost / fTotalCost : 0;
                const breach = pct > f.concentrationMax;
                return (
                  <div key={d.id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "3px 0" }}>
                    <div style={{ flex: 1, fontSize: 11, color: breach ? P.neg : P.t2 }}>{d.name}</div>
                    <div style={{ width: 80, height: 6, background: P.neutral, borderRadius: 3, overflow: "hidden" }}>
                      <div style={{ width: `${Math.min(pct / f.concentrationMax * 100, 100)}%`, height: "100%", background: breach ? P.neg : P.pos, borderRadius: 3 }} />
                    </div>
                    <div style={{ fontSize: 10, color: breach ? P.neg : P.t3, fontWeight: breach ? 600 : 400, width: 40, textAlign: "right" }}>{(pct * 100).toFixed(0)}%</div>
                    {breach && <span style={{ fontSize: 9, color: P.neg }}>⚠</span>}
                  </div>
                );
              })}
              {concViolations.length > 0 && (
                <div style={{ fontSize: 10, color: P.neg, marginTop: 4 }}>⚠ {concViolations.length} deal(s) exceed concentration limit</div>
              )}
              <Div />
              <Sub>Deployment Schedule ({depMonths} months)</Sub>
              {depSchedule.map(d => (
                <div key={d.id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "2px 0", fontSize: 11 }}>
                  <div style={{ width: 24, fontSize: 10, color: P.t3 }}>{d.deployQ}</div>
                  <div style={{ flex: 1, color: P.t2 }}>{d.name}</div>
                  <div style={{ fontSize: 10, color: P.t3 }}>Mo {d.deployMonth}</div>
                  <div style={{ fontSize: 10, fontWeight: 500 }}>{fmtD(d.m.eq)}</div>
                </div>
              ))}
              <Div />
              <Row label="Total Equity Deployed" value={fmtD(fTotalEq)} bold />
              <Row label="vs Fund Size" value={fmtD(fundSize)} />
              <Row label="Deployment %" value={fmtPct(fundSize > 0 ? fTotalEq / fundSize : 0)} color={fTotalEq <= fundSize ? P.pos : P.neg} />
            </Card>
          </div>
        )}

        {/* PIPELINE */}
        <Card title="Deal Pipeline">
          <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
            {["pipeline", "underwriting", "committed"].map(stage => {
              const count = pipelineDeals.filter(d => d.stage === stage).length;
              return (
                <div key={stage} style={{ padding: "6px 14px", borderRadius: 8, border: `1px solid ${stageColors[stage]}30`, background: `${stageColors[stage]}10`, fontSize: 12 }}>
                  <span style={{ color: stageColors[stage], fontWeight: 600 }}>{count}</span>
                  <span style={{ color: P.t3, marginLeft: 4 }}>{stageLabels[stage]}</span>
                </div>
              );
            })}
            <button onClick={() => {
              const newDeal = { id: Date.now(), name: `Site ${pipelineDeals.length + 1}`, stage: "pipeline", est: 0 };
              updateFund("pipeline", [...pipelineDeals, newDeal]);
            }} style={{ padding: "6px 14px", borderRadius: 8, border: `1px solid ${P.borderLight}`, background: P.white, color: P.t2, fontSize: 12, cursor: "pointer", fontFamily: font }}>
              + Add to Pipeline
            </button>
          </div>
          {pipelineDeals.length > 0 ? pipelineDeals.map(pd => (
            <div key={pd.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 0", borderBottom: `1px solid ${P.borderLight}` }}>
              <div style={{ width: 8, height: 8, borderRadius: 4, background: stageColors[pd.stage], flexShrink: 0 }} />
              <input value={pd.name} onChange={(e) => {
                updateFund("pipeline", pipelineDeals.map(p => p.id === pd.id ? { ...p, name: e.target.value } : p));
              }} style={{ flex: 1, border: "none", background: "transparent", fontSize: 12, color: P.text, fontFamily: font }} />
              <select value={pd.stage} onChange={(e) => {
                updateFund("pipeline", pipelineDeals.map(p => p.id === pd.id ? { ...p, stage: e.target.value } : p));
              }} style={{ padding: "3px 8px", borderRadius: 6, border: `1px solid ${P.borderLight}`, fontSize: 10, color: stageColors[pd.stage || "pipeline"], fontFamily: font }}>
                {["pipeline", "underwriting", "committed"].map(s => <option key={s} value={s}>{stageLabels[s]}</option>)}
              </select>
              <input type="number" value={pd.est || ""} onChange={(e) => {
                updateFund("pipeline", pipelineDeals.map(p => p.id === pd.id ? { ...p, est: parseFloat(e.target.value) || 0 } : p));
              }} placeholder="Est. cost" style={{ width: 90, padding: "3px 6px", borderRadius: 6, border: `1px solid ${P.borderLight}`, fontSize: 10, fontFamily: font, textAlign: "right" }} />
              <button onClick={() => {
                updateFund("pipeline", pipelineDeals.filter(p => p.id !== pd.id));
              }} style={{ fontSize: 11, color: P.neg, background: "none", border: "none", cursor: "pointer" }}>×</button>
            </div>
          )) : (
            <div style={{ fontSize: 11, color: P.t4, padding: 8 }}>No pipeline deals yet. Add prospective deals to track your dealflow.</div>
          )}
          {pipelineDeals.filter(p => p.est > 0).length > 0 && (
            <div style={{ marginTop: 8, fontSize: 11, color: P.t3 }}>
              Pipeline value: {fmtD(pipelineDeals.reduce((s, p) => s + (p.est || 0), 0))} across {pipelineDeals.length} deals
              ({pipelineDeals.filter(p => p.stage === "committed").length} committed)
            </div>
          )}
        </Card>

        {/* FUND STRESS TEST */}
        {fundDeals.length > 1 && (
          <Card title="Portfolio Stress Test">
            <div style={{ fontSize: 11, color: P.t3, marginBottom: 8 }}>What happens to the fund if macro conditions shift across ALL deals?</div>
            {[
              { label: "Power cost +20%", key: "basePowerCost", mult: 1.2 },
              { label: "Utilization -15%", key: "utilizationGrowthRate", mult: 0.85 },
              { label: "Interest rate +150bp", key: "interestRate", add: 0.015 },
              { label: "CapEx +10%", key: "conductors", mult: 1.10 },
              { label: "Charging rate -15%", key: "chargingPrice", mult: 0.85 },
            ].map(stress => {
              const stressedDeals = fundDeals.map(d => {
                const modified = { ...d.inputs };
                if (stress.mult) modified[stress.key] = modified[stress.key] * stress.mult;
                if (stress.add) modified[stress.key] = modified[stress.key] + stress.add;
                return runMini(modified);
              });
              const stressedCost = stressedDeals.reduce((s, r) => s + r.cost, 0);
              const stressedIRR = stressedCost > 0 ? stressedDeals.reduce((s, r) => s + r.irr * r.cost, 0) / stressedCost : 0;
              const delta = stressedIRR - fWeightedIRR;
              return (
                <div key={stress.label} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0" }}>
                  <div style={{ width: 150, fontSize: 11, color: P.t2 }}>{stress.label}</div>
                  <div style={{ flex: 1, height: 12, background: P.neutral, borderRadius: 6, overflow: "hidden", position: "relative" }}>
                    <div style={{ position: "absolute", left: "50%", top: 0, bottom: 0, width: 1, background: P.border }} />
                    <div style={{ position: "absolute", [delta < 0 ? "right" : "left"]: "50%", top: 2, height: 8, width: `${Math.min(Math.abs(delta) / 0.05 * 50, 48)}%`, background: delta < 0 ? P.neg : P.pos, borderRadius: 4, opacity: 0.6 }} />
                  </div>
                  <div style={{ width: 80, fontSize: 10, textAlign: "right", color: delta < 0 ? P.neg : P.pos, fontWeight: 500 }}>{fmtPct(stressedIRR)}</div>
                  <div style={{ width: 60, fontSize: 10, textAlign: "right", color: delta < 0 ? P.neg : P.pos }}>({delta >= 0 ? "+" : ""}{(delta * 100).toFixed(1)}%)</div>
                </div>
              );
            })}
          </Card>
        )}

        {/* FUND-LEVEL MONTE CARLO */}
        {fundDeals.length > 1 && (() => {
          const fmcRuns = 500;
          const fmcResults = [];
          let fmcSeed = 42;
          const fmcRng = () => { fmcSeed = (fmcSeed * 16807 + 0) % 2147483647; return fmcSeed / 2147483647; };
          const fmcNorm = () => { const u1 = fmcRng(), u2 = fmcRng(); return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); };
          for (let run = 0; run < fmcRuns; run++) {
            let runCost = 0, runWeightedIRR = 0, runNPV = 0;
            for (const d of fundDeals) {
              const modified = { ...d.inputs,
                chargingPrice: d.inputs.chargingPrice * (1 + fmcNorm() * 0.15),
                utilizationGrowthRate: d.inputs.utilizationGrowthRate * (1 + fmcNorm() * 0.30),
                basePowerCost: d.inputs.basePowerCost * (1 + fmcNorm() * 0.10),
                interestRate: Math.max(0.01, d.inputs.interestRate + fmcNorm() * 0.01),
              };
              const r = runMini(modified);
              runCost += r.cost; runWeightedIRR += r.irr * r.cost; runNPV += r.npv;
            }
            const blendedIRR = runCost > 0 ? runWeightedIRR / runCost : 0;
            fmcResults.push({ irr: blendedIRR, npv: runNPV });
          }
          fmcResults.sort((a, b) => a.irr - b.irr);
          const fP10 = fmcResults[Math.floor(fmcRuns * 0.1)]?.irr || 0;
          const fP50 = fmcResults[Math.floor(fmcRuns * 0.5)]?.irr || 0;
          const fP90 = fmcResults[Math.floor(fmcRuns * 0.9)]?.irr || 0;
          const fPosNPV = fmcResults.filter(r => r.npv > 0).length / fmcRuns;
          const fMin = fmcResults[0]?.irr || 0, fMax = fmcResults[fmcRuns - 1]?.irr || 0;
          const fBuckets = 20, fBStep = (fMax - fMin) / fBuckets || 0.01;
          const fHist = Array.from({ length: fBuckets }, (_, bi) => {
            const lo = fMin + bi * fBStep, hi = lo + fBStep;
            return { lo, hi, mid: (lo + hi) / 2, count: fmcResults.filter(r => r.irr >= lo && r.irr < hi).length };
          });
          const fHistMax = Math.max(...fHist.map(b => b.count), 1);

          return (
            <Card title={`Fund Monte Carlo — ${fmcRuns} Simulations`}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 10, marginBottom: 10 }}>
                {[
                  { label: "P10 (Downside)", value: fmtPct(fP10), color: P.neg },
                  { label: "P50 (Median)", value: fmtPct(fP50), color: P.text },
                  { label: "P90 (Upside)", value: fmtPct(fP90), color: P.pos },
                  { label: "P(NPV > 0)", value: `${(fPosNPV * 100).toFixed(0)}%`, color: fPosNPV > 0.7 ? P.pos : P.neg },
                ].map(m => (
                  <div key={m.label} style={{ textAlign: "center", padding: 8, background: P.neutral, borderRadius: 8 }}>
                    <div style={{ fontSize: 18, fontWeight: 700, color: m.color }}>{m.value}</div>
                    <div style={{ fontSize: 9, color: P.t3 }}>{m.label}</div>
                  </div>
                ))}
              </div>
              <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 100, padding: "0 4px" }}>
                {fHist.map((b, idx) => (
                  <div key={idx} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%" }} title={`${fmtPct(b.lo)} – ${fmtPct(b.hi)}: ${b.count} runs`}>
                    <div style={{ width: "90%", height: `${(b.count / fHistMax) * 100}%`, minHeight: b.count > 0 ? 2 : 0, background: b.mid < 0 ? P.neg : b.mid < targetIRR ? P.warn : P.pos, borderRadius: "2px 2px 0 0", opacity: 0.6 }} />
                  </div>
                ))}
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9, color: P.t4, padding: "2px 4px" }}>
                <span>{fmtPct(fMin)}</span><span>Fund Blended IRR Distribution</span><span>{fmtPct(fMax)}</span>
              </div>
              <div style={{ fontSize: 10, color: P.t3, marginTop: 6 }}>
                Each deal's charging price (±15%), utilization growth (±30%), power cost (±10%), and interest rate (±100bp) varied independently across all {fundDeals.length} deals.
              </div>
            </Card>
          );
        })()}

        {/* INVESTOR DECK EXPORT */}
        <div style={{ display: "flex", gap: 8, justifyContent: "center", padding: "8px 0" }}>
          <button onClick={() => {
            const w = window.open("", "_blank"); if (!w) return;
            w.document.write(`<!DOCTYPE html><html><head><title>${f.name} - Investor Summary</title>
<style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:-apple-system,sans-serif;font-size:10px;color:#1d1d1f;padding:24px}
h1{font-size:18px;font-weight:700}h2{font-size:12px;font-weight:600;margin:14px 0 4px;color:#0066cc}
.sub{font-size:9px;color:#86868b;margin-bottom:12px}.g4{display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:10px;margin:8px 0}
.metric{text-align:center;border:1px solid #e5e5e5;border-radius:8px;padding:10px}.metric .val{font-size:16px;font-weight:700;color:#0066cc}.metric .lbl{font-size:9px;color:#86868b}
table{width:100%;border-collapse:collapse;font-size:9px;margin-top:4px}th{text-align:left;border-bottom:2px solid #d2d2d7;padding:3px 4px;font-weight:600;color:#86868b}
td{padding:3px 4px;border-bottom:1px solid #f2f2f7}tr:nth-child(even){background:#fafafa}
.row{display:flex;justify-content:space-between;padding:2px 0;font-size:10px}.row .lbl{color:#86868b}.row .val{font-weight:600}
@media print{@page{size:letter;margin:0.5in}}
</style></head><body>
<h1>${f.name}</h1>
<div class="sub">${f.thesis || "EV Charging Infrastructure Fund"} | ${fundDeals.length} Deals | ${fTotalChargers} Chargers | ${new Date().toLocaleDateString()}</div>
<div class="g4">
<div class="metric"><div class="val">${fmtPct(fWeightedIRR)}</div><div class="lbl">Blended IRR</div></div>
<div class="metric"><div class="val">${fmtD(fTotalCost)}</div><div class="lbl">Total Investment</div></div>
<div class="metric"><div class="val">${lpMOIC.toFixed(2)}x</div><div class="lbl">LP Net MOIC</div></div>
<div class="metric"><div class="val">${fmtD(fWeightedNPV)}</div><div class="lbl">Fund NPV</div></div>
</div>
<h2>Deal Summary</h2>
<table><thead><tr><th>Deal</th><th>Chargers</th><th>Investment</th><th>IRR</th><th>NPV</th><th>DSCR</th><th>Weight</th></tr></thead>
<tbody>${dealContrib.map(d => `<tr><td>${d.name}</td><td>${d.m.tc}</td><td>${fmtD(d.m.cost)}</td><td style="color:${d.aboveTarget?"#34c759":"#ff3b30"}">${fmtPct(d.m.irr)}</td><td>${fmtD(d.m.npv)}</td><td>${d.m.avgDSCR.toFixed(2)}x</td><td>${(d.weight*100).toFixed(1)}%</td></tr>`).join("")}</tbody></table>
<h2>Fund Economics</h2>
<div class="row"><span class="lbl">Fund Size</span><span class="val">${fmtD(fundSize)}</span></div>
<div class="row"><span class="lbl">GP Commit (${(f.gpCommit*100).toFixed(0)}%)</span><span class="val">${fmtD(gpCommitAmt)}</span></div>
<div class="row"><span class="lbl">Mgmt Fee (${(f.mgmtFee*100).toFixed(1)}%)</span><span class="val">${fmtD(mgmtFeeAnn)}/yr</span></div>
<div class="row"><span class="lbl">Carry</span><span class="val">${(f.carry*100).toFixed(0)}% over ${(f.hurdle*100).toFixed(0)}%</span></div>
<div class="row"><span class="lbl">LP Net MOIC</span><span class="val">${lpMOIC.toFixed(2)}x</span></div>
<h2>Cross-Subsidization</h2>
<table><thead><tr><th>Deal</th><th>IRR</th><th>vs Target</th><th>Contribution</th><th>If Dropped</th></tr></thead>
<tbody>${dealContrib.map(d => `<tr><td>${d.name}</td><td>${fmtPct(d.m.irr)}</td><td style="color:${d.aboveTarget?"#34c759":"#ff3b30"}">${(d.m.irr>=targetIRR?"+":"")}${((d.m.irr-targetIRR)*100).toFixed(1)}%</td><td>${(d.contrib*100).toFixed(2)}%</td><td>${fmtPct(d.othersIRR)}</td></tr>`).join("")}</tbody></table>
<div style="margin-top:16px;font-size:8px;color:#aeaeb2;text-align:center">BetterCity One | ${f.name} | CONFIDENTIAL | ${new Date().toLocaleDateString()}</div>
</body></html>`);
            w.document.close(); setTimeout(() => w.print(), 500);
          }} style={{ padding: "10px 24px", borderRadius: 10, border: "none", background: P.blue, color: "#fff", fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: font }}>
            ⬇ Export Investor Deck (PDF)
          </button>
          <button onClick={() => {
            const blob = new Blob([JSON.stringify({ fund: f, sites: fundDeals.map(d => ({ name: d.name, inputs: d.inputs })) }, null, 2)], { type: "application/json" });
            const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `${f.name.replace(/[^a-zA-Z0-9]/g, "-")}-${new Date().toISOString().slice(0, 10)}.json`; a.click(); URL.revokeObjectURL(url);
          }} style={{ padding: "10px 20px", borderRadius: 10, border: `1px solid ${P.borderLight}`, background: P.white, color: P.t2, fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: font }}>
            ⬇ Export Fund JSON
          </button>
        </div>
      </div>
    );
  };

  const exportJSON = useCallback(() => {
    const blob = new Blob([JSON.stringify({ inputs: i, notes, actuals }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = `bc1-ev-${i.siteName.replace(/[^a-zA-Z0-9]/g, "-")}-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    URL.revokeObjectURL(url);
  }, [i, notes]);
  const importJSON = useCallback(() => {
    const input = document.createElement("input"); input.type = "file"; input.accept = ".json";
    input.onchange = (e) => {
      const file = e.target.files[0]; if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => { try {
        const data = JSON.parse(ev.target.result);
        if (data.inputs) { setI(prev => ({ ...prev, ...data.inputs })); if (data.notes) setNotes(data.notes); if (data.actuals) setActuals(data.actuals); }
        else { setI(prev => ({ ...prev, ...data })); } // legacy format
      } catch (err) { alert("Invalid JSON file"); } };
      reader.readAsText(file);
    };
    input.click();
  }, []);

  const exportPDF = useCallback(() => {
    const w = window.open("", "_blank");
    if (!w) { alert("Please allow popups to export PDF"); return; }
    const yr1 = m.ann[1] || {};
    const rows = m.ann.filter(d => d.yr > 0).map(d => {
      const l = m.lev[d.yr] || {}; const t = m.tax?.[d.yr] || {};
      return `<tr><td>${d.year}</td><td>${fmtD(d.tRev)}</td><td>${fmtD(d.tOp)}</td><td>${fmtD(d.ebitda)}</td><td>${fmtD(l.ds||0)}</td><td>${fmtD(l.lcf||0)}</td><td>${fmtD(t.tx||0)}</td><td>${fmtD(t.atcf||0)}</td></tr>`;
    }).join("");
    w.document.write(`<!DOCTYPE html><html><head><title>BC1 EV Model - ${i.siteName}</title>
<style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;font-size:10px;color:#1d1d1f;padding:24px}
h1{font-size:16px;font-weight:700;margin-bottom:2px}h2{font-size:12px;font-weight:600;margin:12px 0 4px;color:#0066cc}
.sub{font-size:9px;color:#86868b;margin-bottom:12px}.grid{display:grid;gap:12px}.g2{grid-template-columns:1fr 1fr}.g4{grid-template-columns:1fr 1fr 1fr 1fr}
.card{border:1px solid #e5e5e5;border-radius:8px;padding:10px}.metric{text-align:center;padding:8px}.metric .val{font-size:18px;font-weight:700;color:#0066cc}.metric .lbl{font-size:9px;color:#86868b;margin-top:2px}
.metric .sub2{font-size:8px;color:#aeaeb2;margin-top:1px}
table{width:100%;border-collapse:collapse;font-size:9px;margin-top:4px}th{text-align:left;border-bottom:2px solid #d2d2d7;padding:3px 4px;font-weight:600;color:#86868b}
td{padding:3px 4px;border-bottom:1px solid #f2f2f7}tr:nth-child(even){background:#fafafa}
.row{display:flex;justify-content:space-between;padding:2px 0;font-size:10px}.row .lbl{color:#86868b}.row .val{font-weight:600}
.divider{border-top:1px solid #e5e5e5;margin:4px 0}.bold .val{font-weight:700}
@media print{body{padding:12px}@page{size:letter;margin:0.5in}}
</style></head><body>
<h1>BetterCity EV Charging — ${i.siteName}</h1>
<div class="sub">${i.siteDesc} | ${m.tc} Level 2 Chargers | ${i.operationalLife}-Year Model | Generated ${new Date().toLocaleDateString()}</div>
<div class="grid g4" style="margin-top:8px">
<div class="card metric"><div class="val">${fmtPct(m.ulpt)}</div><div class="lbl">Unlev Pre-Tax IRR</div><div class="sub2">After-Tax: ${fmtPct(m.ulat)}</div></div>
<div class="card metric"><div class="val">${fmtPct(m.lat)}</div><div class="lbl">Lev After-Tax IRR</div><div class="sub2">Pre-Tax: ${fmtPct(m.lpt)}</div></div>
<div class="card metric"><div class="val">${m.avgD.toFixed(2)}x</div><div class="lbl">Avg DSCR</div><div class="sub2">Min: ${m.minD.toFixed(2)}x</div></div>
<div class="card metric"><div class="val">${fmtD(m.npvUnlev)}</div><div class="lbl">Project NPV</div><div class="sub2">Payback: Year ${m.pb}</div></div>
</div>
<div class="grid g2" style="margin-top:8px">
<div class="card">
<h2>Sources & Uses</h2>
<div class="row"><span class="lbl">Development</span><span class="val">${fmtD(m.devEx)}</span></div>
<div class="row"><span class="lbl">Capital Expenditures</span><span class="val">${fmtD(m.capEx)}</span></div>
${m.idc > 0 ? `<div class="row"><span class="lbl">IDC</span><span class="val">${fmtD(m.idc)}</span></div>` : ""}
<div class="row"><span class="lbl">Transaction Costs</span><span class="val">${fmtD(i.transactionCosts)}</span></div>
${m.dsrf > 0 ? `<div class="row"><span class="lbl">DSRF</span><span class="val">${fmtD(m.dsrf)}</span></div>` : ""}
${m.wcr > 0 ? `<div class="row"><span class="lbl">Working Capital</span><span class="val">${fmtD(m.wcr)}</span></div>` : ""}
<div class="divider"></div>
<div class="row bold"><span class="lbl">Total Uses</span><span class="val">${fmtD(m.totalProjectCost + i.transactionCosts + m.dsrf + m.wcr)}</span></div>
<div style="height:6px"></div>
<div class="row"><span class="lbl">Equity</span><span class="val">${fmtD(m.eq)}</span></div>
<div class="row"><span class="lbl">Back Leverage</span><span class="val">${fmtD(m.debt)}</span></div>
<div class="row"><span class="lbl">Rebate</span><span class="val">${fmtD(m.rebate)}</span></div>
${m.itcCredit > 0 ? `<div class="row"><span class="lbl">ITC (${(i.itcRate*100).toFixed(0)}%)</span><span class="val" style="color:#34c759">${fmtD(m.itcCredit)}</span></div>` : ""}
</div>
<div class="card">
<h2>Key Assumptions</h2>
<div class="row"><span class="lbl">Chargers</span><span class="val">${i.numDedicated} ded / ${i.numCommunity} comm / ${i.numPublic} pub</span></div>
<div class="row"><span class="lbl">Charging Rate</span><span class="val">$${i.chargingPrice}/MWh</span></div>
<div class="row"><span class="lbl">Util Growth</span><span class="val">${(i.utilizationGrowthRate*100).toFixed(1)}%/yr</span></div>
<div class="row"><span class="lbl">Degradation</span><span class="val">${(i.degradationRate*100).toFixed(1)}%/yr</span></div>
<div class="row"><span class="lbl">Power Cost</span><span class="val">$${i.basePowerCost.toFixed(0)}/MWh (+${(i.powerCostEsc*100).toFixed(0)}%)</span></div>
<div class="row"><span class="lbl">Debt</span><span class="val">${(i.interestRate*100).toFixed(1)}% / ${i.debtTerm}yr</span></div>
<div class="row"><span class="lbl">Tax</span><span class="val">${((i.fedTaxRate+i.stateTaxRate)*100).toFixed(1)}% (${i.bonusDepreciation?"Bonus":"MACRS"})</span></div>
${i.itcRate > 0 ? `<div class="row"><span class="lbl">ITC</span><span class="val">${(i.itcRate*100).toFixed(0)}% on ${(i.itcBasis*100).toFixed(0)}% basis</span></div>` : ""}
<div class="divider"></div>
<div class="row"><span class="lbl">Yr 1 Revenue</span><span class="val">${fmtD(yr1.tRev)}</span></div>
<div class="row"><span class="lbl">Yr 1 EBITDA</span><span class="val">${fmtD(yr1.ebitda)}</span></div>
<div class="row"><span class="lbl">EBITDA Margin</span><span class="val">${yr1.tRev>0?fmtPct(yr1.ebitda/yr1.tRev):"-"}</span></div>
<div class="row"><span class="lbl">D/E Ratio</span><span class="val">${fmtPct(m.dte)}</span></div>
</div>
</div>
<h2>Cash Flow Summary</h2>
<table><thead><tr><th>Year</th><th>Revenue</th><th>OpEx</th><th>EBITDA</th><th>Debt Svc</th><th>Lev CF</th><th>Tax</th><th>After-Tax</th></tr></thead>
<tbody>${rows}</tbody></table>

<h2 style="page-break-before:always">Amortization Schedule</h2>
<table><thead><tr><th>Year</th><th>Beg Bal</th><th>Interest</th><th>Principal</th><th>Debt Svc</th><th>End Bal</th><th>DSCR</th></tr></thead>
<tbody>${m.lev.filter(d => d.yr > 0 && d.ds > 0).map(d => `<tr><td>${d.year}${d.refi?" ⟲":""}</td><td>${fmtD((d.rd||0)+(d.prin||0))}</td><td>${fmtD(d.int)}</td><td>${fmtD(d.prin)}</td><td>${fmtD(d.ds)}</td><td>${fmtD(d.rd)}</td><td>${d.dscr>0?d.dscr.toFixed(2)+"x":"-"}</td></tr>`).join("")}</tbody></table>

<h2>Tax & Depreciation Schedule</h2>
<table><thead><tr><th>Year</th><th>Depreciation</th><th>Taxable Inc</th><th>Tax</th><th>ITC</th><th>NOL</th><th>ATCF</th></tr></thead>
<tbody>${m.tax.filter(d => d.yr > 0).map(d => `<tr><td>${d.year}</td><td>${fmtD(d.dep)}</td><td>${fmtD(d.ebitda-d.dep-d.int)}</td><td>${fmtD(d.tx)}</td><td>${d.itc>0?fmtD(d.itc):"-"}</td><td>${d.nol>0?fmtD(d.nol):"-"}</td><td>${fmtD(d.atcf)}</td></tr>`).join("")}</tbody></table>

<h2>Sponsor Distribution</h2>
<table><thead><tr><th>Year</th><th>Revenue</th><th>EBITDA</th><th>Debt Svc</th><th>Lev CF</th><th>Sponsor</th><th>BetterCity</th><th>Share%</th></tr></thead>
<tbody>${m.spAnn.filter(d => d.yr > 0).map(d => `<tr><td>${d.year}</td><td>${fmtD(d.tRev)}</td><td>${fmtD(d.ebitda)}</td><td>${fmtD(d.ds)}</td><td>${fmtD(d.lcf)}</td><td>${fmtD(d.spCF)}</td><td>${fmtD(d.bcCF)}</td><td>${(d.sharePct*100).toFixed(0)}%</td></tr>`).join("")}</tbody></table>

<h2>Sensitivity Analysis</h2>
<table><thead><tr><th>Variable</th><th>-20% IRR</th><th>Base IRR</th><th>+20% IRR</th><th>Swing</th></tr></thead>
<tbody>${m.tornado.map(t => `<tr><td>${t.label}</td><td>${fmtPct(t.loIRR)}</td><td>${fmtPct(m.baseIRR)}</td><td>${fmtPct(t.hiIRR)}</td><td>${fmtPct(t.deltaIRR)}</td></tr>`).join("")}</tbody></table>

${Object.keys(notes).length > 0 ? `<h2>Assumption Notes</h2>${Object.entries(notes).filter(([,v])=>v).map(([k,v])=>`<div class="row"><span class="lbl">${k}</span><span class="val">${v}</span></div>`).join("")}` : ""}

<div style="margin-top:12px;font-size:8px;color:#aeaeb2;text-align:center">BetterCity One | EV Charging Financial Model | CONFIDENTIAL | ${new Date().toLocaleDateString()}</div>
</body></html>`);
    w.document.close();
    setTimeout(() => { w.print(); }, 500);
  }, [m, i]);

  return (
    <div style={{ background: P.bg, minHeight: "100vh", color: P.text, fontFamily: font, fontSize: 14, WebkitFontSmoothing: "antialiased" }}>
      <div style={{ position: "sticky", top: 0, zIndex: 100, background: "rgba(255,255,255,0.82)", backdropFilter: "saturate(180%) blur(20px)", WebkitBackdropFilter: "saturate(180%) blur(20px)", borderBottom: `0.5px solid ${P.border}` }}>
        <div style={{ padding: "12px 32px 0", display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 26, height: 26, borderRadius: 6, background: `linear-gradient(135deg, ${P.pos}, ${P.blue})`, display: "flex", alignItems: "center", justifyContent: "center" }}><span style={{ fontSize: 14, color: "#fff", fontWeight: 700 }}>B</span></div>
          <div style={{ flex: 1 }}><div style={{ fontSize: 16, fontWeight: 700, color: P.text, letterSpacing: "-0.02em" }}>BetterCity EV Financial Model</div><div style={{ fontSize: 11, color: P.t3, marginTop: -1 }}>{i.siteName} · {i.currency !== "USD" ? `${i.currency} · ` : ""}Charging as a Service</div></div>
          {presentMode && <div style={{ padding: "3px 10px", borderRadius: 6, background: P.blue, color: "#fff", fontSize: 10, fontWeight: 600 }}>PRESENTING</div>}
          {!presentMode && <>
            <button onClick={exportPDF} style={{ padding: "6px 14px", borderRadius: 8, border: `1px solid ${P.borderLight}`, background: P.white, color: P.t2, fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: font, display: "flex", alignItems: "center", gap: 5 }}
              onMouseEnter={(e) => { e.target.style.background = P.blueSoft; e.target.style.color = P.blue; }}
              onMouseLeave={(e) => { e.target.style.background = P.white; e.target.style.color = P.t2; }}
            >⬇ PDF</button>
            <button onClick={exportJSON} style={{ padding: "6px 10px", borderRadius: 8, border: `1px solid ${P.borderLight}`, background: P.white, color: P.t2, fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: font }}
              onMouseEnter={(e) => { e.target.style.background = P.blueSoft; e.target.style.color = P.blue; }}
              onMouseLeave={(e) => { e.target.style.background = P.white; e.target.style.color = P.t2; }}
            >⬇ JSON</button>
            <button onClick={importJSON} style={{ padding: "6px 10px", borderRadius: 8, border: `1px solid ${P.borderLight}`, background: P.white, color: P.t2, fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: font }}
              onMouseEnter={(e) => { e.target.style.background = P.blueSoft; e.target.style.color = P.blue; }}
              onMouseLeave={(e) => { e.target.style.background = P.white; e.target.style.color = P.t2; }}
            >⬆ Load</button>
            <button onClick={() => { if (window.confirm("Reset all inputs to defaults? This will reload the page.")) { window.location.reload(); } }} style={{ padding: "6px 10px", borderRadius: 8, border: `1px solid ${P.negSoft}`, background: P.white, color: P.neg, fontSize: 11, fontWeight: 500, cursor: "pointer", fontFamily: font }}>Reset</button>
          </>}
          <button onClick={() => setPresentMode(p => !p)} style={{ padding: "6px 10px", borderRadius: 8, border: `1px solid ${presentMode ? P.blue : P.borderLight}`, background: presentMode ? P.blueSoft : P.white, color: presentMode ? P.blue : P.t3, fontSize: 11, fontWeight: 500, cursor: "pointer", fontFamily: font }} title="⌘⇧P">{presentMode ? "Edit" : "Present"}</button>
        </div>
        <div style={{ padding: "8px 32px 6px", display: "flex", gap: 12, alignItems: "center" }}>
          <Pill label="Unlev IRR" value={fmtPct(m.ulpt)} /><Sep2 /><Pill label="NPV" value={cFmtD(m.npvUnlev)} /><Sep2 /><Pill label="DSCR" value={`${m.avgD.toFixed(2)}x`} /><Sep2 /><Pill label="Payback" value={`Yr ${m.pb}`} /><Sep2 /><Pill label="Cost" value={cFmtD(m.totalProjectCost)} />
        </div>
        {/* Sanity warnings */}
        {warnings.length > 0 && (
          <div style={{ padding: "0 32px 4px", display: "flex", gap: 6, flexWrap: "wrap" }}>
            {warnings.map((w, idx) => (
              <div key={idx} style={{ padding: "2px 8px", borderRadius: 4, background: w.level === "error" ? P.negSoft : P.warnSoft, color: w.level === "error" ? P.neg : P.warn, fontSize: 10, fontWeight: 500 }}>
                {w.level === "error" ? "✗" : "⚠"} {w.msg}
              </div>
            ))}
          </div>
        )}
        <div style={{ display: "flex", gap: 0, padding: "0 32px" }}>
          {pages.filter(p => presentMode ? !["project", "capital"].includes(p.id) : true).map(p => (
            <button key={p.id} onClick={() => setPage(p.id)} style={{ padding: "8px 18px", border: "none", background: "transparent", cursor: "pointer", fontFamily: font, fontSize: 13, fontWeight: page === p.id ? 600 : 400, color: page === p.id ? P.blue : P.t3, borderBottom: page === p.id ? `2px solid ${P.blue}` : "2px solid transparent" }}>{p.label}</button>
          ))}
        </div>
      </div>
      <div style={{ padding: "24px 32px", maxWidth: 1200, margin: "0 auto" }}>
        {page === "summary" && <SummaryPage />}
        {page === "overview" && <Overview />}
        {page === "project" && !presentMode && <ProjectPage />}
        {page === "capital" && !presentMode && <CapitalPage />}
        {page === "returns" && <ReturnsPage />}
        {page === "sponsor" && <SponsorPage />}
        {page === "portfolio" && <PortfolioPage />}
        {page === "fund" && <FundPage />}
      </div>
    </div>
  );
}
