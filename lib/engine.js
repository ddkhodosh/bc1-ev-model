// BC1 Financial Engine
// Pure calculation functions — no React dependency

export function calcIRR(cf, guess = 0.1) {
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

export function calcNPV(cf, rate) {
  let npv = 0;
  for (let t = 0; t < cf.length; t++) npv += cf[t] / Math.pow(1 + rate, t);
  return npv;
}

export function calcPowerCost(i, monthlyKWh, yr) {
  const pe = Math.pow(1 + i.powerCostEsc, yr);
  if (i.rateStructure === "flat") {
    return monthlyKWh * (i.basePowerCost / 1000) * 12 * pe;
  }
  const annKWh = monthlyKWh * 12;
  const offPct = i.offPeakPct;
  const superPeakPct = 0.05 * (1 - offPct);
  const peakPct = 1 - offPct - superPeakPct;
  const energyCost = annKWh * (offPct * i.offPeakRate + peakPct * i.peakRate + superPeakPct * i.superPeakRate) * pe;
  const tc = i.numDedicated + i.numCommunity + i.numPublic;
  const connectedKW = tc * i.capacityKW;
  const peakKW = i.peakDemandKW > 0 ? i.peakDemandKW : connectedKW * 0.4;
  const phaseInMult = { none: 1.0, tier1: 0.25, tier2: 0.50, tier3: 0.75, tier4: 0.90 }[i.evPhaseIn] || 1.0;
  const demandCost = peakKW * (i.demandChargeSummer * 4 + i.demandChargeWinter * 8) * phaseInMult * pe;
  const custCost = i.customerCharge * 12 * pe;
  return energyCost + demandCost + custCost;
}

// Compact model runner — returns key metrics from raw inputs
export function runMini(i) {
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
    const dcfcDemand = (i.numDCFC || 0) * (i.dcfcCapacityKW || 0) * (i.dcfcDemandChargeKW || 0) * 12;
    const tO = pw + dcfcPw + dcfcDemand + sa + sw + sf + (tc + (i.numDCFC || 0)) * i.maintenancePerCharger * pe + (cR + dcfcR) * i.paymentProcessingPct + i.monitoringAnnual * pe + (cR + dcfcR) * i.salesTaxRate + meT * i.leasePerKWh * 12 * pe + ins + ga;
    const mlCx = (yr === (i.midLifeYear || 7) && (i.midLifeCapExPct || 0) > 0) ? hard * i.midLifeCapExPct : 0;
    const eb = tR - tO - mlCx;
    cfs.push(eb); revs.push(tR); ebitdas.push(eb); opexs.push(tO);
    totalKWh += meT * 12 * e * seasonF + dcfcAnnKWh * e;
    cum += eb;
  }
  const opE = ebitdas.slice(1, i.debtTerm + 1);
  const minE = opE.length ? Math.min(...opE) : 0;
  const mr = i.interestRate / 12, tm = i.debtTerm * 12;
  const pvf = mr > 0 ? (1 - Math.pow(1 + mr, -tm)) / mr : tm;
  const debt = Math.max(0, ((minE / i.targetDSCR) / 12) * pvf);
  const aDP = debt > 0 ? (debt * mr * Math.pow(1 + mr, tm)) / (Math.pow(1 + mr, tm) - 1) * 12 : 0;
  const dsrf = (i.dsrfMonths || 0) > 0 ? (aDP / 12) * i.dsrfMonths : 0;
  const eq = totalProjectCost - debt + i.transactionCosts + dsrf + wcr;
  const finalEB = ebitdas[yrs] || 0;
  const terminalValue = (i.exitMultiple || 0) > 0 ? finalEB * i.exitMultiple : 0;
  const dscrs = ebitdas.slice(1, i.debtTerm + 1).map(e => aDP > 0 ? e / aDP : 0);
  const avgDSCR = dscrs.length ? dscrs.reduce((a, b) => a + b, 0) / dscrs.length : 0;
  const minDSCR = dscrs.length ? Math.min(...dscrs) : 0;
  let pb = yrs; cum = -totalProjectCost;
  for (let yr = 1; yr <= yrs; yr++) { cum += ebitdas[yr]; if (cum >= 0) { pb = yr; break; } }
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
  return { irr, npv, cost, debt, eq, aDP, avgDSCR, minDSCR, pb, totalRev, totalEB, totalOpEx, totalKWh, lcoc, yr1Rev, yr1EB, yr1Op, ebMargin, roi, cfs, ebitdas, revs, opexs, tc, totalProjectCost, dsrf, wcr, terminalValue, devEx, hard: hard + hard * i.contingencyPct, dcfcCx, idc, rebate, dscrs };
}

// Formatting helpers
export const fmt = (v) => v?.toLocaleString("en-US", { maximumFractionDigits: 0 }) ?? "—";
export const fmtM = (v) => `$${(v / 1e6).toFixed(2)}M`;
export const fmtPct = (v) => `${(v * 100).toFixed(2)}%`;
export const fmtD = (v) => `$${fmt(Math.round(v))}`;
export const currSymbols = { USD: "$", EUR: "€", GBP: "£", CAD: "C$", AUD: "A$", JPY: "¥", CHF: "CHF ", INR: "₹", MXN: "MX$", BRL: "R$" };
