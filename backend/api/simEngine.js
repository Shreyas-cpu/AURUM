// Stage 1: Central Mock State for Simulation 01

// Mock Data for Sim 01
export const MOCK_AMBULANCE = {
  id: "amb-002",
  call_sign: "AMB-002",
  driver_name: "Rajesh Kumar",
  current_lat: 18.5204,
  current_lng: 73.8567,
  status: "en_route_to_scene",
  type: "ALS",
  active_patient_id: "P-SIM-01"
};

export const MOCK_HOSPITALS = [
  { id: "H-SIM-01", name: "Ruby Hall Clinic", has_cath_lab: true, has_cardiac_surgery: true, lat: 18.5360, lng: 73.8785 },
  { id: "H-SIM-02", name: "Jehangir Hospital", has_cath_lab: false, has_cardiac_surgery: false, lat: 18.5303, lng: 73.8766 },
  { id: "H-SIM-03", name: "KEM Hospital", has_cath_lab: true, has_cardiac_surgery: true, lat: 18.5222, lng: 73.8718 }
];

export const MOCK_PATIENT = {
  id: "P-SIM-01",
  age: 58,
  sex: "Male",
  chief_complaint: "Severe Chest Pain, Radiating to Left Arm",
  mechanism_of_injury: "Medical (Suspected MI)",
  session_code: "P-SIM-01",
  heart_rate: 130,
  systolic_bp: 175,
  diastolic_bp: 105,
  spo2: 94,
  respiratory_rate: 24,
  temperature: 37.3,
  gcs_score: 14,
  predicted_severity: 4,
  predicted_care_needs: { icu: true, ventilator: false, specialist: "cardiologist", cath_lab: true },
  survivability_score: 0.66,
  lat: 18.5085, // Nearby address
  lng: 73.8643
};

// Simulation engine state tracker
const ActiveSimulations = new Map();
const timers = [];                       // every setTimeout, so stopSim01() can cancel them
const simState = { pos: null };          // last broadcast ambulance position {lat, lng}

// Latest state of the running scenario, replayed to tabs that connect (or refresh) mid-simulation
const replay = {};
function emitAndRemember(io, ev, payload) {
  if (ev === 'ambulance:location_broadcast') {
    if (payload.route) replay.routeLoc = payload; else replay.lastLoc = payload;
  } else if (ev === 'routing:reroute') {
    delete replay.routeLoc;               // the reroute carries the current route
    replay[ev] = payload;
  } else {
    replay[ev] = payload;
  }
  io.emit(ev, payload);
}

export const replaySim01 = (socket) => {
  const order = ['incident:logged', 'sim:stage', 'sim:gate', 'routing:decision', 'routeLoc', 'routing:reroute', 'ambulance:status', 'lastLoc', 'vitals:update', 'diagnosis:update', 'handover:complete', 'hospital:status_update'];
  for (const key of order) {
    const payload = replay[key];
    if (!payload) continue;
    socket.emit(key === 'routeLoc' || key === 'lastLoc' ? 'ambulance:location_broadcast' : key, payload);
  }
};

const OSRM_URL = process.env.OSRM_URL || 'https://router.project-osrm.org';

// Fake City Route Generator - zig-zag L-shaped pathway (fallback only, used when OSRM is unreachable)
function generateRoute(startLat, startLng, endLat, endLng) {
  const steps = 6;
  const path = [[startLng, startLat]];
  const dLat = (endLat - startLat) / steps;
  const dLng = (endLng - startLng) / steps;
  let curLat = startLat;
  let curLng = startLng;
  for (let i = 1; i < steps; i++) {
    if (i % 2 === 0) curLng += dLng * 2; else curLat += dLat * 2;
    path.push([curLng + (Math.random() - 0.5) * 0.002, curLat + (Math.random() - 0.5) * 0.002]);
  }
  path.push([endLng, endLat]);
  return path;
}

// Real road route ([lng, lat] points) from OSRM. Falls back to the synthetic path so the demo never breaks.
async function getRoute(startLat, startLng, endLat, endLng) {
  try {
    const url = `${OSRM_URL}/route/v1/driving/${startLng},${startLat};${endLng},${endLat}?overview=full&geometries=geojson`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4000), headers: { 'User-Agent': 'AURUM-demo/1.0' } });
    const data = await res.json();
    const coords = data?.routes?.[0]?.geometry?.coordinates;
    if (data.code === 'Ok' && coords?.length > 1) {
      return [[startLng, startLat], ...coords, [endLng, endLat]];
    }
  } catch (e) {
    console.warn('⚠️ OSRM unavailable, using synthetic route:', e.message);
  }
  return generateRoute(startLat, startLng, endLat, endLng);
}

function segLen(a, b) {
  const dx = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180);
  return Math.hypot(dx, b[1] - a[1]);
}

// Moves the ambulance along the polyline at constant speed so the whole route takes totalDurationMs
function animateAmbulance(io, ambId, routeCoords, totalDurationMs) {
  if (routeCoords.length < 2) return null;
  const cum = [0];
  for (let i = 1; i < routeCoords.length; i++) cum.push(cum[i - 1] + segLen(routeCoords[i - 1], routeCoords[i]));
  const total = cum[cum.length - 1] || 1;
  const startedAt = Date.now();
  let seg = 0;

  const id = setInterval(() => {
    const t = Math.min(1, (Date.now() - startedAt) / totalDurationMs);
    const d = t * total;
    while (seg < cum.length - 2 && cum[seg + 1] < d) seg++;
    const span = cum[seg + 1] - cum[seg] || 1;
    const f = Math.min(1, Math.max(0, (d - cum[seg]) / span));
    const lng = routeCoords[seg][0] + (routeCoords[seg + 1][0] - routeCoords[seg][0]) * f;
    const lat = routeCoords[seg][1] + (routeCoords[seg + 1][1] - routeCoords[seg][1]) * f;
    simState.pos = { lat, lng };
    emitAndRemember(io, 'ambulance:location_broadcast', { ambulance_id: ambId, lat, lng });
    if (t >= 1) clearInterval(id);
  }, 100);
  return id;
}

const TOTAL_STAGES = 7;
const stage = (io, step, title, detail, extra = {}) =>
  emitAndRemember(io, 'sim:stage', { step, total: TOTAL_STAGES, title, detail, at: Date.now(), ...extra });

// Presenter-driven gates: the scenario pauses until a client presses the glowing button
// (emits 'sim:advance'), or until the safety timeout so an unattended run still finishes.
const gates = {};
const sleep = (ms) => new Promise(resolve => timers.push(setTimeout(resolve, ms)));
const gate = (io, name, hint, timeoutMs = 30000) => new Promise(resolve => {
  const done = () => {
    if (!gates[name]) return;
    delete gates[name];
    emitAndRemember(io, 'sim:gate', { name: null });
    resolve();
  };
  gates[name] = done;
  emitAndRemember(io, 'sim:gate', { name, hint });
  timers.push(setTimeout(done, timeoutMs));
});
export const advanceSim01 = (name) => { if (gates[name]) gates[name](); };

// Reroute consent: BOTH the driver and the patient get 15 s. Any decline keeps the current hospital;
// no objection (or both accepting) switches to the new one.
const DECISION_WINDOW_MS = 15000;
let rerouteDecision = null;
const proposeReroute = (io, proposal) => new Promise(resolve => {
  const state = { driver: null, patient: null };
  const finish = (outcome, reason) => {
    if (!rerouteDecision) return;
    rerouteDecision = null;
    emitAndRemember(io, 'reroute:result', { proposal_id: proposal.proposal_id, outcome, reason, ...state });
    emitAndRemember(io, 'sim:gate', { name: null });
    resolve({ outcome, reason });
  };
  rerouteDecision = {
    apply: (party, choice) => {
      if (!['driver', 'patient'].includes(party) || !['accept', 'decline'].includes(choice) || state[party]) return;
      state[party] = choice;
      emitAndRemember(io, 'reroute:status', { proposal_id: proposal.proposal_id, ...state });
      if (choice === 'decline') finish('keep', `${party === 'driver' ? 'Driver' : 'Patient'} declined the change`);
      else if (state.driver === 'accept' && state.patient === 'accept') finish('switch', 'Driver and patient both accepted');
    },
  };
  emitAndRemember(io, 'reroute:proposal', { ...proposal, deadline_ms: DECISION_WINDOW_MS, driver: null, patient: null });
  emitAndRemember(io, 'sim:gate', { name: 'reroute_decision', hint: 'Driver and Patient screens: accept or decline the new hospital (15 s — no objection = switch)' });
  timers.push(setTimeout(() => finish('switch', 'No objection within 15 seconds'), DECISION_WINDOW_MS));
});
export const decideReroute = (party, choice) => rerouteDecision?.apply(party, choice);

export const runSim01 = (io) => {
  console.log("▶️ Initiating Sim_01: Severe Heart Attack (Myocardial Infarction)");

  if (ActiveSimulations.size > 0 || timers.length > 0) stopSim01();
  ActiveSimulations.set("Sim_01", true);
  Object.keys(replay).forEach(k => delete replay[k]);

  const sceneLat = MOCK_PATIENT.lat;
  const sceneLng = MOCK_PATIENT.lng;
  const h2 = MOCK_HOSPITALS.find(h => h.id === "H-SIM-02"); // Jehangir (nearest, no cath lab)
  const h1 = MOCK_HOSPITALS.find(h => h.id === "H-SIM-01"); // Ruby Hall (best match, cath lab)
  simState.pos = { lat: MOCK_AMBULANCE.current_lat, lng: MOCK_AMBULANCE.current_lng };

  const incident = {
    incident_id: 'INC-2026-0147',
    patient_id: MOCK_PATIENT.id,
    patient_code: MOCK_PATIENT.session_code,
    type: 'Suspected Myocardial Infarction',
    severity: 'CRITICAL',
    location: 'Shivajinagar, Pune',
    lat: sceneLat, lng: sceneLng,
    caller: 'Bystander (112 call)',
    age: MOCK_PATIENT.age, sex: MOCK_PATIENT.sex,
    complaint: MOCK_PATIENT.chief_complaint,
    reported_at: new Date().toISOString(),
  };

  const stopAnim = (key) => { const a = ActiveSimulations.get(key); if (a && a !== true) clearInterval(a); };
  const status = (st, hid) => emitAndRemember(io, 'ambulance:status', { ambulance_id: MOCK_AMBULANCE.id, status: st, assigned_hospital_id: hid });

  const routeToScenePromise = getRoute(MOCK_AMBULANCE.current_lat, MOCK_AMBULANCE.current_lng, sceneLat, sceneLng);
  const routeToH2Promise = getRoute(sceneLat, sceneLng, h2.lat, h2.lng);

  (async () => {
    // STAGE 1 — incident logged
    stage(io, 1, 'Incident reported', '112 call logged: suspected heart attack, Shivajinagar. Hospital incident log updated.');
    emitAndRemember(io, 'incident:logged', incident);
    await sleep(3000);

    // STAGE 2 — ambulance notified; wait for the driver to accept
    const routeToScene = await routeToScenePromise;
    stage(io, 2, 'Ambulance notified', 'Nearest unit AMB-002 dispatched. Waiting for the driver to accept.');
    emitAndRemember(io, 'routing:decision', {
      sim_id: "Sim_01",
      patient_id: MOCK_PATIENT.id,
      patient_code: MOCK_PATIENT.session_code,
      routed_to_hospital_id: h2.id,
      hospital_name: h2.name,
      survivability_score: MOCK_PATIENT.survivability_score,
      all_hospitals_scored: [
        { hospital_id: h2.id, hospital_name: h2.name, transit_time_min: 7, score: 78 },
        { hospital_id: h1.id, hospital_name: h1.name, transit_time_min: 10, score: 72 }
      ],
      shap_explanation: { heart_rate: 0.21, spo2: 0.18, systolic_bp: 0.16, age: 0.12 },
      ambulance: { ...MOCK_AMBULANCE, status: 'en_route_to_scene', route: routeToScene, assigned_hospital_id: h2.id },
      patient: MOCK_PATIENT,
      assigned_hospital: h2,
    });
    status('en_route_to_scene', h2.id);
    io.emit('ambulance:dispatch_alert', { incident, ambulance_id: MOCK_AMBULANCE.id, eta_min: 4 });
    await gate(io, 'accept_dispatch', 'Ambulance screen: tap the glowing ACCEPT & GO button');

    // STAGE 3 — driving to the patient
    stage(io, 3, 'Ambulance en route to patient', 'Live GPS tracking on real roads, synced to every screen.');
    ActiveSimulations.set("Sim_01_Anim1", animateAmbulance(io, MOCK_AMBULANCE.id, routeToScene, 12000));
    await sleep(12000);
    stopAnim("Sim_01_Anim1");

    // STAGE 4 — patient on board
    stage(io, 4, 'Patient on board', 'Paramedics load the patient and attach the monitor sensors.');
    status('on_scene', h2.id);
    await sleep(4000);

    // STAGE 5 — transport to nearest hospital + live diagnosis
    const routeToH2 = await routeToH2Promise;
    stage(io, 5, 'Transport to nearest hospital · live diagnosis', 'Vitals stream from the monitor while APEX diagnoses the patient.');
    status('en_route_to_hospital', h2.id);
    emitAndRemember(io, 'ambulance:location_broadcast', {
      ambulance_id: MOCK_AMBULANCE.id, lat: sceneLat, lng: sceneLng, assigned_hospital_id: h2.id, route: routeToH2
    });
    ActiveSimulations.set("Sim_01_Anim2", animateAmbulance(io, MOCK_AMBULANCE.id, routeToH2, 14000));

    let hr = MOCK_PATIENT.heart_rate;
    let spo2 = MOCK_PATIENT.spo2;
    ActiveSimulations.set("Sim_01_Vitals", setInterval(() => {
      hr = Math.min(185, hr + Math.floor(Math.random() * 5));
      spo2 = Math.max(82, spo2 - Math.random() * 1.5);
      emitAndRemember(io, 'vitals:update', {
        patient_id: MOCK_PATIENT.id,
        vitals: {
          patient_id: MOCK_PATIENT.id, source: 'sim',
          heart_rate: Math.round(hr), systolic_bp: MOCK_PATIENT.systolic_bp, diastolic_bp: MOCK_PATIENT.diastolic_bp,
          spo2: parseFloat(spo2.toFixed(1)), respiratory_rate: MOCK_PATIENT.respiratory_rate,
          temperature: MOCK_PATIENT.temperature, gcs_score: MOCK_PATIENT.gcs_score,
          recorded_at: new Date().toISOString(),
        },
      });
    }, 3000));

    emitAndRemember(io, 'diagnosis:update', { patient_id: MOCK_PATIENT.id, phase: 'vitals', progress: 25, label: 'Vitals captured from monitor' });
    await sleep(4000);
    emitAndRemember(io, 'diagnosis:update', { patient_id: MOCK_PATIENT.id, phase: 'apex', progress: 65, label: 'APEX analysing vitals, ECG pattern and history' });
    await sleep(5000);
    emitAndRemember(io, 'diagnosis:update', {
      patient_id: MOCK_PATIENT.id, phase: 'complete', progress: 100,
      label: 'Diagnosis: acute anterior STEMI — needs cath lab + cardiologist',
      diagnosis: 'Acute anterior STEMI',
      predicted_severity: 5,
      predicted_care_needs: { icu: true, ventilator: false, specialist: 'cardiologist', cath_lab: true },
      survivability_score: 0.74,
      shap_explanation: { heart_rate: 0.24, spo2: 0.19, systolic_bp: 0.14, age: 0.11 },
    });
    await sleep(1500);

    // STAGE 6 — destination change proposed: the driver AND the patient decide (15 s)
    const from = { ...simState.pos };
    const routeToH1 = await getRoute(from.lat, from.lng, h1.lat, h1.lng);
    stopAnim("Sim_01_Anim2");               // hold position while they decide
    const now = simState.pos;
    routeToH1[0] = [now.lng, now.lat];
    stage(io, 6, 'Diagnosis complete → destination change proposed', 'Ruby Hall has the cath lab. Driver and patient must agree: any objection keeps the current hospital (15 s).');
    const { outcome, reason } = await proposeReroute(io, {
      proposal_id: 'RR-' + Date.now(),
      from_hospital: h2.name, to_hospital: h1.name,
      reason: 'Diagnosis: STEMI. Needs a Cath Lab and Cardiologist, which ' + h2.name + ' does not have.',
    });
    await sleep(3500);                      // let both panels show the outcome

    let dest;
    if (outcome === 'switch') {
      dest = h1;
      stage(io, 6, 'Re-routing to ' + h1.name, 'Agreed. NEXUS re-routes the ambulance to the cath-lab hospital.');
      emitAndRemember(io, 'routing:reroute', {
        sim_id: "Sim_01",
        reason: "Driver and patient agreed. Re-routing to " + h1.name + " (Cath Lab + Cardiologist).",
        patient_id: MOCK_PATIENT.id,
        patient_code: MOCK_PATIENT.session_code,
        routed_to_hospital_id: h1.id,
        hospital_name: h1.name,
        survivability_score: 0.74,
        new_assigned_hospital: h1,
        patient: MOCK_PATIENT,
        ambulance: { ...MOCK_AMBULANCE, route: routeToH1, current_lat: now.lat, current_lng: now.lng, assigned_hospital_id: h1.id }
      });
      ActiveSimulations.set("Sim_01_Anim3", animateAmbulance(io, MOCK_AMBULANCE.id, routeToH1, 14000));
      await sleep(14000);
    } else {
      dest = h2;
      stage(io, 6, 'Re-route declined — continuing to ' + h2.name, reason + '. The decision is respected: the ambulance continues to the original hospital.');
      const routeBack = await getRoute(now.lat, now.lng, h2.lat, h2.lng);
      const pos2 = simState.pos;
      routeBack[0] = [pos2.lng, pos2.lat];
      emitAndRemember(io, 'ambulance:location_broadcast', {
        ambulance_id: MOCK_AMBULANCE.id, lat: pos2.lat, lng: pos2.lng, assigned_hospital_id: h2.id, route: routeBack
      });
      ActiveSimulations.set("Sim_01_Anim3", animateAmbulance(io, MOCK_AMBULANCE.id, routeBack, 9000));
      await sleep(9000);
    }

    // STAGE 7 — arrival & handover at the chosen hospital; wait for acceptance
    stopAnim("Sim_01_Vitals");
    stage(io, 7, 'Arrived — handover to ' + dest.name, outcome === 'switch'
      ? 'Patient details and diagnosis handed over to the cath-lab team.'
      : 'Handed over at the original hospital. Cath-lab transfer will have to be arranged.');
    emitAndRemember(io, 'ambulance:location_broadcast', { ambulance_id: MOCK_AMBULANCE.id, lat: dest.lat, lng: dest.lng });
    status('at_hospital', dest.id);
    emitAndRemember(io, 'handover:complete', {
      hospital_id: dest.id, hospital_name: dest.name, incident_id: incident.incident_id,
      patient: MOCK_PATIENT, diagnosis: 'Acute anterior STEMI',
      care_needs: outcome === 'switch'
        ? ['Cath lab (immediate)', 'Cardiologist', 'ICU bed']
        : ['Cath lab NOT available here: transfer to ' + h1.name + ' required', 'Cardiologist (on call)', 'ICU bed'],
      note: outcome === 'switch' ? null : reason + '. Original destination kept.',
      vitals: { heart_rate: Math.round(hr), systolic_bp: MOCK_PATIENT.systolic_bp, diastolic_bp: MOCK_PATIENT.diastolic_bp, spo2: parseFloat(spo2.toFixed(1)), gcs_score: MOCK_PATIENT.gcs_score },
      survivability_score: outcome === 'switch' ? 0.74 : 0.58,
      interventions: ['Aspirin 300 mg', 'IV access x2', 'Oxygen 4 L/min', '12-lead ECG sent'],
      ambulance: MOCK_AMBULANCE.call_sign, handed_at: new Date().toISOString(),
    });
    emitAndRemember(io, 'hospital:status_update', { id: dest.id, message: "ARRIVED: Team on standby." });
    await gate(io, 'accept_patient', 'Hospital screen: tap the glowing ACCEPT PATIENT button');

    stage(io, 7, 'Handover complete', 'Incident INC-2026-0147 closed. Patient accepted by ' + dest.name + '.', { done: true });
    await sleep(2000);
    stopSim01();
  })().catch(e => console.error('Sim_01 failed:', e));

  return { success: true, session: "Sim_01_Active" };
};

export const stopSim01 = () => {
  timers.forEach(clearTimeout);
  timers.length = 0;
  Object.keys(gates).forEach(k => delete gates[k]);
  rerouteDecision = null;
  for (const value of ActiveSimulations.values()) {
    if (value && value !== true) clearInterval(value);
  }
  ActiveSimulations.clear();
  console.log("⏹️ Simulation 01 Halted");
};
