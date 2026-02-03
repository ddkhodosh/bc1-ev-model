'use client';

/**
 * ModelEditor — Full EV Charging Financial Model UI
 * 
 * INTEGRATION GUIDE:
 * This component contains the complete financial model from bc1-ev-model-v10.jsx
 * adapted for the Next.js architecture. The key changes from the artifact version:
 * 
 * 1. State is RECEIVED as props (not useState) — parent page owns persistence
 * 2. Changes call onInputsChange/onNotesChange — parent auto-saves to Vercel Postgres
 * 3. No localStorage (wasn't working anyway)
 * 4. Financial engine imported from lib/engine.js (shared with fund rollups)
 * 
 * TO COMPLETE INTEGRATION:
 * Copy the UI sections from bc1-ev-model-v10.jsx into this component:
 * - SummaryPage, Overview, ProjectPage, CapitalPage, ReturnsPage, SponsorPage
 * - All helper components (Card, Field, Row, Metric, Sub, Div, Health, Chrt, Ring, TornadoBar)
 * - The main `const m = useMemo(...)` computation block
 * - All remaining state (page, presentMode, scenarios, etc.)
 * 
 * The below is a working scaffold that demonstrates the prop-driven architecture.
 * Replace the tab contents with the full model UI from the artifact.
 */

import { useState, useMemo, useCallback } from 'react';
import { runMini, calcIRR, calcNPV, calcPowerCost, fmtD, fmtPct, fmtM, fmt } from '@/lib/engine';

// ═══ SHARED UI COMPONENTS ═══

const P = {
  bg: "#f5f5f7", white: "#ffffff", border: "#d2d2d7", borderLight: "#e8e8ed",
  text: "#1d1d1f", t2: "#6e6e73", t3: "#86868b", t4: "#aeaeb2",
  blue: "#0071e3", blueSoft: "#e3f0ff",
  pos: "#248a3d", posSoft: "#e8f8ed",
  neg: "#d70015", negSoft: "#ffe5e3",
  warn: "#bf5a00", warnSoft: "#fff3e0",
  neutral: "#f0f0f2",
};
const font = "-apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif";

const Card = ({ title, children }) => (
  <div style={{ background: P.white, borderRadius: 16, border: `1px solid ${P.borderLight}`, padding: "20px 24px" }}>
    {title && <div style={{ fontSize: 11, fontWeight: 600, color: P.t2, letterSpacing: "0.04em", textTransform: "uppercase", marginBottom: 14 }}>{title}</div>}
    {children}
  </div>
);

const Field = ({ label, value, onChange, prefix, suffix, step = 1, hint, min, max, warn }) => {
  const numVal = typeof value === 'string' ? parseFloat(value) : value;
  const warning = warn ? warn(numVal) : null;
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "6px 0", gap: 12 }}>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 12, color: P.t2, fontWeight: 500 }}>{label}</div>
        {hint && <div style={{ fontSize: 10, color: warning ? P.warn : P.t4, marginTop: 1 }}>{warning || hint}</div>}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
        {prefix && <span style={{ fontSize: 12, color: P.t3 }}>{prefix}</span>}
        <input
          type="number"
          value={value}
          onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
          step={step}
          min={min}
          max={max}
          style={{
            width: 90, padding: "5px 8px", textAlign: "right",
            background: P.bg, border: `1px solid ${warning ? P.warn : P.borderLight}`,
            borderRadius: 8, color: P.text, fontSize: 13, fontWeight: 600, fontFamily: font,
          }}
        />
        {suffix && <span style={{ fontSize: 12, color: P.t3 }}>{suffix}</span>}
      </div>
    </div>
  );
};

const Row = ({ label, value, color, bold }) => (
  <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", fontSize: 12 }}>
    <span style={{ color: P.t2, fontWeight: bold ? 600 : 400 }}>{label}</span>
    <span style={{ fontWeight: bold ? 700 : 600, color: color || P.text, fontVariantNumeric: "tabular-nums" }}>{value}</span>
  </div>
);

const Sub = ({ children }) => (
  <div style={{ fontSize: 10, fontWeight: 600, color: P.t3, letterSpacing: "0.05em", textTransform: "uppercase", marginTop: 10, marginBottom: 4 }}>{children}</div>
);

const Div = () => <div style={{ height: 1, background: P.borderLight, margin: "8px 0" }} />;

const Metric = ({ label, value, sub, health, positive, negative }) => (
  <div style={{ background: P.white, borderRadius: 14, border: `1px solid ${P.borderLight}`, padding: "16px 20px" }}>
    <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
      {health}
      <span style={{ fontSize: 10, color: P.t3, fontWeight: 500, letterSpacing: "0.03em", textTransform: "uppercase" }}>{label}</span>
    </div>
    <div style={{ fontSize: 24, fontWeight: 800, letterSpacing: "-0.02em", color: positive ? P.pos : negative ? P.neg : P.text }}>{value}</div>
    {sub && <div style={{ fontSize: 11, color: P.t3, marginTop: 2 }}>{sub}</div>}
  </div>
);

const Health = ({ value, good, ok }) => {
  const c = value >= good ? P.pos : value >= ok ? P.warn : P.neg;
  return <div style={{ width: 8, height: 8, borderRadius: 4, background: c }} />;
};

// ═══ MAIN MODEL EDITOR ═══

export default function ModelEditor({
  inputs: externalInputs,
  notes: externalNotes,
  sharePeriods: externalSharePeriods,
  bullOverrides: externalBullOverrides,
  bearOverrides: externalBearOverrides,
  onInputsChange,
  onNotesChange,
  onSharePeriodsChange,
  onOverridesChange,
}) {
  // Local state for UI (not persisted)
  const [page, setPage] = useState("summary");
  const [presentMode, setPresentMode] = useState(false);

  // Use external state (persisted by parent)
  const i = externalInputs;
  const notes = externalNotes || {};
  const sharePeriods = externalSharePeriods || [];

  const set = useCallback((k, v) => {
    onInputsChange({ ...i, [k]: v });
  }, [i, onInputsChange]);

  const setNote = useCallback((key, text) => {
    onNotesChange({ ...notes, [key]: text });
  }, [notes, onNotesChange]);

  // ═══ MAIN COMPUTATION (identical to artifact version) ═══
  const m = useMemo(() => {
    const metrics = runMini(i);
    // Add additional computed values needed by UI
    return {
      ...metrics,
      // Charger counts
      tc: metrics.tc,
      numDCFC: i.numDCFC || 0,
      // Cost breakdown
      devEx: i.projectMgmt + i.permitting + i.sitePlanning + i.designEng,
      capEx: (i.conductors + i.primaryWiring + i.panels + i.meterPan + i.switchGear + i.extraMaterials + i.firestop + i.extraHours) * (1 + i.contingencyPct),
      costPerCharger: metrics.tc > 0 ? metrics.cost / metrics.tc : 0,
      eqPerCharger: metrics.tc > 0 ? metrics.eq / metrics.tc : 0,
      // Return metrics
      ulpt: metrics.irr,
      npvUnlev: metrics.npv,
      pb: metrics.pb,
      roi: metrics.roi,
      lcoc: metrics.lcoc,
      totalKWh: metrics.totalKWh,
      // DSCR
      avgD: metrics.avgDSCR,
      minD: metrics.minDSCR,
      dte: metrics.debt > 0 ? metrics.debt / metrics.eq : 0,
      // Annual data
      ann: metrics.ebitdas.map((eb, yr) => ({
        year: 2025 + yr, yr,
        tRev: metrics.revs[yr] || 0,
        tOp: metrics.opexs[yr] || 0,
        ebitda: eb,
      })),
      // Totals
      tRev: metrics.totalRev,
      tOp: metrics.totalOpEx,
    };
  }, [i]);

  const pages = [
    { id: "summary", label: "Summary" },
    { id: "inputs", label: "Inputs" },
    { id: "capital", label: "Capital" },
    { id: "analysis", label: "Analysis" },
    { id: "sponsor", label: "Deal Structure" },
  ];

  return (
    <div style={{ fontFamily: font, background: P.bg, minHeight: "60vh" }}>
      {/* Tab Bar */}
      <div style={{ display: "flex", gap: 0, padding: "0 32px", background: P.white, borderBottom: `1px solid ${P.borderLight}` }}>
        {pages.filter(p => presentMode ? !["inputs", "capital"].includes(p.id) : true).map(p => (
          <button key={p.id} onClick={() => setPage(p.id)} style={{
            padding: "10px 18px", border: "none", background: "transparent", cursor: "pointer",
            fontFamily: font, fontSize: 13, fontWeight: page === p.id ? 600 : 400,
            color: page === p.id ? P.blue : P.t3,
            borderBottom: page === p.id ? `2px solid ${P.blue}` : "2px solid transparent",
          }}>{p.label}</button>
        ))}
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8, padding: "0 8px" }}>
          <button onClick={() => setPresentMode(p => !p)} style={{
            padding: "4px 10px", fontSize: 11, fontWeight: 500, border: `1px solid ${presentMode ? P.blue : P.borderLight}`,
            borderRadius: 6, background: presentMode ? P.blueSoft : P.white, color: presentMode ? P.blue : P.t3,
            cursor: "pointer", fontFamily: font,
          }}>{presentMode ? "✓ Presenting" : "Present"}</button>
        </div>
      </div>

      {/* Page Content */}
      <div style={{ padding: "24px 32px", maxWidth: 1200, margin: "0 auto" }}>
        {page === "summary" && <SummaryView i={i} m={m} set={set} />}
        {page === "inputs" && !presentMode && <InputsView i={i} m={m} set={set} notes={notes} setNote={setNote} />}
        {page === "capital" && !presentMode && <CapitalView i={i} m={m} set={set} />}
        {page === "analysis" && <AnalysisView i={i} m={m} />}
        {page === "sponsor" && <SponsorView i={i} m={m} set={set} sharePeriods={sharePeriods} onSharePeriodsChange={onSharePeriodsChange} />}
      </div>
    </div>
  );
}

// ═══ SUMMARY TAB ═══
function SummaryView({ i, m, set }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 14 }}>
        <Metric label="Unlev IRR" value={fmtPct(m.ulpt)} health={<Health value={m.ulpt} good={0.08} ok={0.05} />} sub={`Payback: Year ${m.pb}`} positive={m.ulpt >= 0.08} />
        <Metric label="Project NPV" value={fmtD(m.npvUnlev)} health={<Health value={m.npvUnlev} good={100000} ok={0} />} positive={m.npvUnlev > 0} negative={m.npvUnlev < 0} />
        <Metric label="Avg DSCR" value={`${m.avgD.toFixed(2)}x`} health={<Health value={m.avgD} good={1.3} ok={1.15} />} sub={`Min: ${m.minD.toFixed(2)}x`} />
        <Metric label="LCOC" value={`$${m.lcoc.toFixed(3)}/kWh`} sub={`${(m.totalKWh / 1000).toFixed(0)} MWh total`} />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <Card title="Sources & Uses">
          <Sub>Uses</Sub>
          <Row label="Development" value={fmtD(m.devEx)} />
          <Row label="Capital Expenditures" value={fmtD(m.capEx)} />
          {m.idc > 0 && <Row label="Interest During Construction" value={fmtD(m.idc)} />}
          <Row label="Transaction Costs" value={fmtD(i.transactionCosts)} />
          {m.dsrf > 0 && <Row label="Debt Service Reserve" value={fmtD(m.dsrf)} />}
          <Div />
          <Row label="Total Uses" value={fmtD(m.cost + i.transactionCosts + m.dsrf + m.wcr)} bold />
          <div style={{ height: 14 }} />
          <Sub>Sources</Sub>
          <Row label="Equity" value={fmtD(m.eq)} />
          <Row label="Back Leverage Debt" value={fmtD(m.debt)} />
          <Row label="Direct Rebate" value={fmtD(m.rebate)} />
        </Card>
        <Card title="Key Economics">
          <Row label="Total Investment" value={fmtD(m.cost)} />
          <Row label="Equity Required" value={fmtD(m.eq)} />
          <Row label="Debt / Equity" value={fmtPct(m.dte)} />
          <Div />
          <Row label={`${i.operationalLife}-Year Revenue`} value={fmtM(m.tRev)} color={P.pos} />
          <Row label={`${i.operationalLife}-Year OpEx`} value={fmtM(m.tOp)} color={P.neg} />
          <Row label={`${i.operationalLife}-Year EBITDA`} value={fmtM(m.tRev - m.tOp)} color={P.blue} />
          <Div />
          <Row label="Per Charger Revenue (Yr 1)" value={m.tc > 0 && m.ann[1] ? fmtD(m.ann[1].tRev / m.tc) : "—"} />
          <Row label="Per Charger EBITDA (Yr 1)" value={m.tc > 0 && m.ann[1] ? fmtD(m.ann[1].ebitda / m.tc) : "—"} />
          <Row label="ROI" value={fmtPct(m.roi)} color={m.roi > 0 ? P.pos : P.neg} bold />
        </Card>
      </div>
    </div>
  );
}

// ═══ INPUTS TAB ═══
function InputsView({ i, m, set, notes, setNote }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <Card title="Site Configuration">
          <Field label="Site Name" value={i.siteName} onChange={(v) => set("siteName", v)} />
          <Div />
          <Sub>Chargers</Sub>
          <Field label="L2 Dedicated" value={i.numDedicated} onChange={(v) => set("numDedicated", v)} step={1} />
          <Field label="L2 Community" value={i.numCommunity} onChange={(v) => set("numCommunity", v)} step={1} />
          <Field label="L2 Public" value={i.numPublic} onChange={(v) => set("numPublic", v)} step={1} />
          <Field label="DCFC" value={i.numDCFC} onChange={(v) => set("numDCFC", v)} step={1} />
          <Div />
          <Row label="Total Chargers" value={m.tc + (i.numDCFC || 0)} bold />
          <Row label="Connected Load" value={`${(m.tc * i.capacityKW).toFixed(0)} kW`} />
        </Card>
        <Card title="Revenue Assumptions">
          <Field label="Charging Rate" value={i.chargingPrice} onChange={(v) => set("chargingPrice", v)} prefix="$" suffix="/MWh" step={25} />
          <Field label="Revenue Escalation" value={(i.revenueEsc * 100).toFixed(1)} onChange={(v) => set("revenueEsc", v / 100)} suffix="%" step={0.5} />
          <Field label="Utilization Growth" value={(i.utilizationGrowthRate * 100).toFixed(1)} onChange={(v) => set("utilizationGrowthRate", v / 100)} suffix="%" step={0.5} />
          <Div />
          <Field label="Plug-In Fee (Dedicated)" value={i.plugInFeeDedicated} onChange={(v) => set("plugInFeeDedicated", v)} prefix="$" step={0.25} />
          <Field label="Monthly Charge (Dedicated)" value={i.monthlyChargeDedicated} onChange={(v) => set("monthlyChargeDedicated", v)} prefix="$" step={5} />
          <Field label="Direct Rebate / Charger" value={i.directRebatePerCharger} onChange={(v) => set("directRebatePerCharger", v)} prefix="$" step={500} />
        </Card>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <Card title="Electricity Cost">
          <Field label="Rate Structure" value={i.rateStructure === "flat" ? "Flat Rate" : "TOU + Demand"} onChange={() => set("rateStructure", i.rateStructure === "flat" ? "tou" : "flat")} />
          <Field label="Base Power Cost" value={i.basePowerCost} onChange={(v) => set("basePowerCost", v)} prefix="$" suffix="/MWh" step={5} />
          <Field label="Power Cost Escalation" value={(i.powerCostEsc * 100).toFixed(1)} onChange={(v) => set("powerCostEsc", v / 100)} suffix="%" step={0.5} />
        </Card>
        <Card title="Operating Costs">
          <Field label="Salary (Monthly)" value={i.salaryMonthly} onChange={(v) => set("salaryMonthly", v)} prefix="$" step={500} />
          <Field label="Maintenance / Charger" value={i.maintenancePerCharger} onChange={(v) => set("maintenancePerCharger", v)} prefix="$" suffix="/yr" step={10} />
          <Field label="Insurance" value={i.insuranceAnnual} onChange={(v) => set("insuranceAnnual", v)} prefix="$" suffix="/yr" step={1000} />
          <Field label="G&A" value={i.gaAnnual} onChange={(v) => set("gaAnnual", v)} prefix="$" suffix="/yr" step={1000} />
          <Field label="Sales Tax" value={(i.salesTaxRate * 100).toFixed(2)} onChange={(v) => set("salesTaxRate", v / 100)} suffix="%" step={0.25} />
        </Card>
      </div>

      <Card title="CapEx Breakdown">
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 24px" }}>
          <Field label="Project Management" value={i.projectMgmt} onChange={(v) => set("projectMgmt", v)} prefix="$" step={5000} />
          <Field label="Conductors" value={i.conductors} onChange={(v) => set("conductors", v)} prefix="$" step={10000} />
          <Field label="Primary Wiring" value={i.primaryWiring} onChange={(v) => set("primaryWiring", v)} prefix="$" step={10000} />
          <Field label="Panels" value={i.panels} onChange={(v) => set("panels", v)} prefix="$" step={5000} />
          <Field label="Meter Pan" value={i.meterPan} onChange={(v) => set("meterPan", v)} prefix="$" step={5000} />
          <Field label="Switch Gear" value={i.switchGear} onChange={(v) => set("switchGear", v)} prefix="$" step={1000} />
          <Field label="Extra Materials" value={i.extraMaterials} onChange={(v) => set("extraMaterials", v)} prefix="$" step={1000} />
          <Field label="Extra Hours" value={i.extraHours} onChange={(v) => set("extraHours", v)} prefix="$" step={5000} />
          <Field label="Firestop" value={i.firestop} onChange={(v) => set("firestop", v)} prefix="$" step={500} />
          <Field label="Contingency" value={(i.contingencyPct * 100).toFixed(0)} onChange={(v) => set("contingencyPct", v / 100)} suffix="%" step={5} />
        </div>
        <Div />
        <Row label="Total CapEx" value={fmtD(m.capEx)} bold />
        <Row label="Total Project Cost" value={fmtD(m.cost)} bold />
        <Row label="Cost Per Charger" value={fmtD(m.costPerCharger)} />
      </Card>
    </div>
  );
}

// ═══ CAPITAL TAB ═══
function CapitalView({ i, m, set }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 14 }}>
        <Metric label="Debt Sized" value={fmtD(m.debt)} sub={`D/E: ${fmtPct(m.dte)}`} />
        <Metric label="Equity Required" value={fmtD(m.eq)} sub={m.dsrf > 0 ? `Incl. ${fmtD(m.dsrf)} DSRF` : ""} />
        <Metric label="Annual Debt Service" value={fmtD(m.aDP)} />
        <Metric label="Avg DSCR" value={`${m.avgD.toFixed(2)}x`} health={<Health value={m.avgD} good={1.3} ok={1.15} />} />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <Card title="Debt Terms">
          <Field label="Interest Rate" value={(i.interestRate * 100).toFixed(2)} onChange={(v) => set("interestRate", v / 100)} suffix="%" step={0.25} />
          <Field label="Debt Term" value={i.debtTerm} onChange={(v) => set("debtTerm", v)} suffix="years" />
          <Field label="Target DSCR" value={i.targetDSCR} onChange={(v) => set("targetDSCR", v)} suffix="x" step={0.05} />
          <Field label="Transaction Costs" value={i.transactionCosts} onChange={(v) => set("transactionCosts", v)} prefix="$" step={5000} />
          <Div />
          <Field label="DSRF (months)" value={i.dsrfMonths} onChange={(v) => set("dsrfMonths", v)} suffix="mo" step={1} />
          <Field label="DSCR Covenant" value={i.dscrCovenant} onChange={(v) => set("dscrCovenant", v)} suffix="x" step={0.05} />
        </Card>
        <Card title="Tax & Lifecycle">
          <Field label="Federal Tax Rate" value={(i.fedTaxRate * 100).toFixed(1)} onChange={(v) => set("fedTaxRate", v / 100)} suffix="%" step={0.5} />
          <Field label="State Tax Rate" value={(i.stateTaxRate * 100).toFixed(1)} onChange={(v) => set("stateTaxRate", v / 100)} suffix="%" step={0.5} />
          <Field label="Operational Life" value={i.operationalLife} onChange={(v) => set("operationalLife", v)} suffix="years" />
          <Field label="Discount Rate" value={(i.discountRate * 100).toFixed(1)} onChange={(v) => set("discountRate", v / 100)} suffix="%" step={0.5} />
          <Div />
          <Row label="Combined Tax Rate" value={fmtPct(i.fedTaxRate + i.stateTaxRate)} />
          <Div />
          <Field label="ITC Rate (§30C)" value={(i.itcRate * 100).toFixed(0)} onChange={(v) => set("itcRate", v / 100)} suffix="%" step={5} />
          <Field label="Exit Multiple" value={i.exitMultiple} onChange={(v) => set("exitMultiple", v)} suffix="x" step={0.5} hint="0 = disabled" />
          <Field label="Mid-Life CapEx %" value={(i.midLifeCapExPct * 100).toFixed(0)} onChange={(v) => set("midLifeCapExPct", v / 100)} suffix="%" step={5} hint={`Year ${i.midLifeYear}`} />
        </Card>
      </div>
    </div>
  );
}

// ═══ ANALYSIS TAB ═══
function AnalysisView({ i, m }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 14 }}>
        <Metric label="Unlev IRR" value={fmtPct(m.ulpt)} health={<Health value={m.ulpt} good={0.08} ok={0.05} />} positive={m.ulpt >= 0.08} />
        <Metric label="Project NPV" value={fmtD(m.npvUnlev)} positive={m.npvUnlev > 0} negative={m.npvUnlev < 0} />
        <Metric label="Payback" value={`Year ${m.pb}`} sub={`ROI: ${fmtPct(m.roi)}`} />
        <Metric label="LCOC" value={`$${m.lcoc.toFixed(3)}/kWh`} />
      </div>

      {/* Cash Flow Table */}
      <Card title="Annual Performance">
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ borderBottom: `1px solid ${P.borderLight}` }}>
                {["Year", "Revenue", "OpEx", "EBITDA", "Margin"].map(h => (
                  <th key={h} style={{ textAlign: h === "Year" ? "left" : "right", padding: "6px 8px", fontSize: 10, color: P.t3, fontWeight: 600, textTransform: "uppercase" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {m.ann.filter(d => d.yr > 0).map(d => (
                <tr key={d.yr} style={{ borderBottom: `1px solid ${P.borderLight}` }}>
                  <td style={{ padding: "6px 8px", fontWeight: 500 }}>{d.year}</td>
                  <td style={{ padding: "6px 8px", textAlign: "right", color: P.pos }}>{fmtD(d.tRev)}</td>
                  <td style={{ padding: "6px 8px", textAlign: "right", color: P.neg }}>{fmtD(d.tOp)}</td>
                  <td style={{ padding: "6px 8px", textAlign: "right", fontWeight: 600 }}>{fmtD(d.ebitda)}</td>
                  <td style={{ padding: "6px 8px", textAlign: "right", color: P.t2 }}>{d.tRev > 0 ? fmtPct(d.ebitda / d.tRev) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

// ═══ DEAL STRUCTURE (SPONSOR) TAB ═══
function SponsorView({ i, m, set, sharePeriods, onSharePeriodsChange }) {
  const shareLabels = { revenue: "Revenue", ebitda: "EBITDA", cashflow: "Cash Flow" };
  
  const spEq = Math.min(i.sponsorEquity, m.eq);
  const bcEq = m.eq - spEq;
  const eqPct = m.eq > 0 ? spEq / m.eq : 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Investment Requirement */}
      <div style={{ background: `linear-gradient(135deg, ${P.blue}08, ${P.blue}04)`, border: `1px solid ${P.blue}20`, borderRadius: 14, padding: "20px 24px" }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: P.blue, letterSpacing: "0.04em", marginBottom: 12 }}>INVESTMENT REQUIREMENT</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 16 }}>
          <div><div style={{ fontSize: 10, color: P.t3 }}>Total Cost</div><div style={{ fontSize: 20, fontWeight: 800 }}>{fmtD(m.cost)}</div></div>
          <div><div style={{ fontSize: 10, color: P.t3 }}>Equity Needed</div><div style={{ fontSize: 20, fontWeight: 800 }}>{fmtD(m.eq)}</div></div>
          <div><div style={{ fontSize: 10, color: P.t3 }}>Sponsor Owns</div><div style={{ fontSize: 20, fontWeight: 800, color: P.blue }}>{fmtPct(eqPct)}</div></div>
          <div><div style={{ fontSize: 10, color: P.t3 }}>Sponsor $/Charger</div><div style={{ fontSize: 20, fontWeight: 800, color: P.blue }}>{m.tc > 0 ? fmtD(spEq / m.tc) : "—"}</div></div>
        </div>
      </div>

      {/* Deal Structure Controls */}
      <Card title="Deal Structure">
        <Sub>Equity</Sub>
        <Field label="Sponsor Equity" value={i.sponsorEquity} onChange={(v) => set("sponsorEquity", v)} prefix="$" step={25000} hint={`Max: ${fmtD(m.eq)}`} />
        <Row label="Sponsor Ownership" value={fmtPct(eqPct)} color={P.blue} />
        <Div />
        <Sub>Sharing Basis</Sub>
        <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
          {(["revenue", "ebitda", "cashflow"]).map(t => (
            <button key={t} onClick={() => set("sponsorShareType", t)} style={{
              padding: "6px 14px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: font,
              border: `1px solid ${i.sponsorShareType === t ? P.blue : P.borderLight}`,
              background: i.sponsorShareType === t ? P.blueSoft : P.white,
              color: i.sponsorShareType === t ? P.blue : P.t2,
            }}>{shareLabels[t]}</button>
          ))}
        </div>
        <Field label={`${shareLabels[i.sponsorShareType]} Share`} value={(i.sponsorRevSharePct * 100).toFixed(1)} onChange={(v) => set("sponsorRevSharePct", v / 100)} suffix="%" step={1} />
        {i.sponsorShareType === "revenue" && <Field label="OpEx Share" value={(i.sponsorOpExSharePct * 100).toFixed(0)} onChange={(v) => set("sponsorOpExSharePct", v / 100)} suffix="%" step={5} />}
        <Div />
        <Sub>Preferred Return</Sub>
        <Field label="Annual Pref Return" value={(i.sponsorPrefReturn * 100).toFixed(1)} onChange={(v) => set("sponsorPrefReturn", v / 100)} suffix="%" step={0.5} hint={i.sponsorPrefReturn > 0 ? `${fmtD(spEq * i.sponsorPrefReturn)}/yr` : "0 = disabled"} />
        <Div />
        <Sub>Management Fee to BC</Sub>
        <Field label="Annual Fee" value={i.sponsorMgmtFee} onChange={(v) => set("sponsorMgmtFee", v)} prefix="$" suffix="/yr" step={1000} />
      </Card>
    </div>
  );
}
