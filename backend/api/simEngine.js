// Stage 1: Central Mock State for Simulation 01

// Mock Data for Sim 01
export const MOCK_AMBULANCE = {
  id: "AMB-SIM-002",
  call_sign: "AMB-002",
  driver_name: "Rajesh Kumar",
  current_lat: 18.5204,
  current_lng: 73.8567,
  status: "en_route_to_scene",
  type: "ALS"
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
  const order = ['routing:decision', 'ambulance:status', 'routeLoc', 'routing:reroute', 'lastLoc', 'vitals:update', 'hospital:status_update'];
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

export const runSim01 = (io) => {
  console.log("▶️ Initiating Sim_01: Severe Heart Attack (Myocardial Infarction)");

  // Re-running restarts the scenario instead of silently doing nothing
  if (ActiveSimulations.size > 0 || timers.length > 0) stopSim01();
  ActiveSimulations.set("Sim_01", true);
  Object.keys(replay).forEach(k => delete replay[k]);

  const sceneLat = MOCK_PATIENT.lat;
  const sceneLng = MOCK_PATIENT.lng;
  const h2 = MOCK_HOSPITALS.find(h => h.id === "H-SIM-02"); // Jehangir (close, no cath lab)
  const h1 = MOCK_HOSPITALS.find(h => h.id === "H-SIM-01"); // Ruby Hall (far, has cath lab)
  simState.pos = { lat: MOCK_AMBULANCE.current_lat, lng: MOCK_AMBULANCE.current_lng };

  const later = (ms, fn) => {
    timers.push(setTimeout(async () => {
      try { await fn(); } catch (e) { console.error('Sim_01 step failed:', e); }
    }, ms));
  };
  const stopAnim = (key) => { const a = ActiveSimulations.get(key); if (a && a !== true) clearInterval(a); };

  // Fetch the two known road routes up-front, in parallel
  const routeToScenePromise = getRoute(MOCK_AMBULANCE.current_lat, MOCK_AMBULANCE.current_lng, sceneLat, sceneLng);
  const routeToH2Promise = getRoute(sceneLat, sceneLng, h2.lat, h2.lng);

  // 1. Dispatch: ambulance heads to the patient (T+2s)
  later(2000, async () => {
    const routeToScene = await routeToScenePromise;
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
      ambulance: { ...MOCK_AMBULANCE, route: routeToScene, assigned_hospital_id: h2.id },
      patient: MOCK_PATIENT,
      assigned_hospital: h2,
    });
    ActiveSimulations.set("Sim_01_Anim1", animateAmbulance(io, MOCK_AMBULANCE.id, routeToScene, 10000));
    console.log("📣 Emitted [routing:decision] - Assigned hospital: " + h2.name);
  });

  // 2. Patient loaded, head to Jehangir; vitals start deteriorating (T+15s)
  later(15000, async () => {
    const routeToH2 = await routeToH2Promise;
    console.log("📣 Patient Loaded. Streaming vitals and heading to Jehangir.");
    stopAnim("Sim_01_Anim1");
    emitAndRemember(io, 'ambulance:status', { ambulance_id: MOCK_AMBULANCE.id, status: "en_route_to_hospital", assigned_hospital_id: h2.id });
    emitAndRemember(io, 'ambulance:location_broadcast', {
      ambulance_id: MOCK_AMBULANCE.id,
      lat: sceneLat,
      lng: sceneLng,
      assigned_hospital_id: h2.id,
      route: routeToH2 // makes the frontend redraw the route line
    });
    ActiveSimulations.set("Sim_01_Anim2", animateAmbulance(io, MOCK_AMBULANCE.id, routeToH2, 15000));

    // Server-side vitals stream so the demo does not depend on the Patient Monitor tab or the database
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
  });

  // 3. Dynamic rerouting - The Twist (T+25s): re-plan from where the ambulance actually is
  later(25000, async () => {
    const from = { ...simState.pos };
    const routeToH1 = await getRoute(from.lat, from.lng, h1.lat, h1.lng);
    stopAnim("Sim_01_Anim2");
    const now = simState.pos;
    routeToH1[0] = [now.lng, now.lat]; // continue seamlessly from the live position

    emitAndRemember(io, 'routing:reroute', {
      sim_id: "Sim_01",
      reason: "🚨 CRITICAL VITALS: Patient requires immediate Cardiologist & Cath Lab. Cath Lab at previous destination occupied.",
      patient_id: MOCK_PATIENT.id,
      patient_code: MOCK_PATIENT.session_code,
      routed_to_hospital_id: h1.id,
      hospital_name: h1.name,
      survivability_score: 0.74,
      new_assigned_hospital: h1,
      patient: MOCK_PATIENT,
      ambulance: { ...MOCK_AMBULANCE, route: routeToH1, current_lat: now.lat, current_lng: now.lng, assigned_hospital_id: h1.id }
    });
    console.log("📣 Emitted [routing:reroute] - Redirected to " + h1.name);
    ActiveSimulations.set("Sim_01_Anim3", animateAmbulance(io, MOCK_AMBULANCE.id, routeToH1, 10000));
  });

  // 4. Arrived (T+36s)
  later(36000, async () => {
    emitAndRemember(io, 'ambulance:location_broadcast', { ambulance_id: MOCK_AMBULANCE.id, lat: h1.lat, lng: h1.lng });
    emitAndRemember(io, 'hospital:status_update', { id: "H-SIM-01", message: "ARRIVED: Requesting Stretcher and Cardiac Defibrillator." });
    console.log("📣 Arrived at Ruby Hall");
    stopSim01();
  });

  return { success: true, session: "Sim_01_Active" };
};

export const stopSim01 = () => {
  timers.forEach(clearTimeout);
  timers.length = 0;
  for (const value of ActiveSimulations.values()) {
    if (value && value !== true) clearInterval(value);
  }
  ActiveSimulations.clear();
  console.log("⏹️ Simulation 01 Halted");
};
