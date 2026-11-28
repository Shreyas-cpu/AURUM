# AURUM — Live Demo Pipeline (Sim 01: Severe Heart Attack)

Branch: `feature/demo-pipeline` · Duration: **~52 s** · Trigger: **Run → Log Incident** on the landing page.

A floating **stage banner** (7 steps) appears on every screen so the audience always knows which step of the pipeline they are watching.

## The storyline

| # | Time | Stage banner | What happens (server event) | Hospital ERC screen | Ambulance screen | Patient Monitor | Map |
|---|---|---|---|---|---|---|---|
| 1 | T+0 s | **Incident reported** | `incident:logged` — 112 call, suspected MI, Shivajinagar | New **LIVE** row at the top of **Incident Log** + bell notification | — | — | — |
| 2 | T+3 s | **Ambulance notified** | `ambulance:dispatch_alert` + `routing:decision` (nearest unit AMB-002) | "Incoming dispatch" notification | Full-screen **NEW EMERGENCY** alert → driver taps *Accept & Go* | — | Ambulance appears, route to patient drawn |
| 3 | T+5 → 17 s | **Ambulance en route to patient** | `ambulance:status en_route_to_scene` + live GPS (10/s) over a real OSRM road route | Ambulance moves on map | "Heading to patient" screen with live map | — | Ambulance drives along real streets |
| 4 | T+17 s | **Patient on board** | `ambulance:status on_scene` (4 s loading pause) | Notification | "Patient on board — loading" | Monitor sensors attached | Ambulance stops at scene |
| 5 | T+21 → 31 s | **Transport to nearest hospital · live diagnosis** | `ambulance:status en_route_to_hospital` → Jehangir (nearest); vitals stream every 3 s (HR↑, SpO₂↓); `diagnosis:update` ×3 (vitals captured → APEX running → **STEMI, needs cath lab**) | Vitals update live; SRS + APEX card update | Navigation screen to Jehangir | Live vitals + deterioration | New route to Jehangir |
| 6 | T+31 s | **Diagnosis complete → re-route** | `routing:reroute` — Jehangir has no cath lab → **Ruby Hall** (best match) | "Route Changed" notification, hospital switches to Ruby Hall | Red **ROUTE CHANGED** modal → Acknowledge | Destination updates | Route redrawn from the ambulance's *live* position |
| 7 | T+46 s | **Arrived — handover** | `ambulance:status at_hospital`, `handover:complete` (patient summary, vitals, APEX diagnosis, interventions) | **Patient Handover** modal with full clinical details → *Accept patient* | **Handover** screen → *Confirm handover* | — | Ambulance at Ruby Hall |
| ✓ | T+50 s | Handover complete | stage banner shows ✓ Incident closed | | | | |

## Presenter runbook (≈ 2 min setup)

1. Start the 3 services (API :3001, ML :8000 optional, frontend :5173). Needs internet (map tiles + OSRM road routes).
2. Open **three windows side by side**:
   - Window A: `/app/hospital` → **Incident Log** tab (live row will appear)
   - Window B: `/app/ambulance` → log in as **AMB-002**, any 4-digit PIN
   - Window C: `/app/monitor`
3. Open the landing page (`/`) in a 4th tab/window. Click **Run → Log Incident**.
4. **Presenter-driven:** the demo pauses at 3 points and waits for you to press the **glowing yellow button** (the banner also says "👉 Your turn — …"):
   - Landing: **Run** → **Log Incident** (both glow)
   - Step 2 — Ambulance window: **ACCEPT & GO**
   - Step 6 — Ambulance window: **ACKNOWLEDGE** (route-changed popup)
   - Step 7 — Hospital window **ACCEPT PATIENT** *or* Ambulance window **CONFIRM HANDOVER** (either one finishes the demo)
   If nobody presses within 30 s the demo continues by itself (safety net), so don't dawdle.
5. Re-running restarts the scenario. A window opened/refreshed mid-run catches up automatically.

## Talking points per stage
1. Single report enters AURUM; every platform gets it instantly (one socket hub).
2. Nearest *available* unit is dispatched — driver gets an acknowledgement-required alert.
3. Live GPS over real road geometry, synced to hospital + monitor.
4. Patient on board; monitor starts streaming vitals.
5. **APEX** predicts care needs while moving — ambulance initially goes to the *nearest* hospital.
6. **NEXUS** sees "cath lab required" → nearest ≠ best → re-routes mid-journey; hospital is pre-alerted.
7. Hospital receives the structured handover (vitals, diagnosis, SRS, SHAP drivers) *before* the patient arrives.

## Honest limitations (say these if asked)
- Scenario timeline is scripted; APEX output in this scenario is pre-set (the real XGBoost/SHAP engine exists but is not in the loop for Sim 01).
- Hospital capacity data is mock; PostgreSQL is not required for this demo.
- Map: OpenStreetMap tiles + OSRM public demo router (rate-limited).

## Implementation checklist
- [x] Server: 7-stage timeline, new events, late-join replay
- [x] Store: `simStage`, `liveIncidents`, `diagnosis`, `dispatchAlert`, `handover`
- [x] `DemoStageBanner` on all screens
- [x] Incident Log shows live incidents
- [x] Ambulance: dispatch alert modal, scene screen, working ROUTE CHANGED modal (title-case bug fixed)
- [x] Hospital: handover modal
- [x] Sim ambulance id = `amb-002` so logging in as AMB-002 just works

## Update — Step 6 is now a joint driver + patient decision
- When diagnosis finishes, **both the Driver screen and the Patient Monitor screen** show "Change hospital?" with a **15 s countdown** and live status chips (Driver / Patient).
- **Any decline → keep the original hospital** (Jehangir). **No objection for 15 s, or both accept → switch** to Ruby Hall.
- Both panels then show the outcome card, then the ambulance continues to the chosen hospital; the handover (step 7) happens there. If the original hospital is kept, the handover note says the cath-lab transfer still has to be arranged (SRS 58 % instead of 74 %).
- Driver screen improvements: map zooms to and follows the ambulance, only the relevant hospital is drawn, ETA and distance are computed from the live position, "Accept Route" / "Arrived" are hidden during the demo, the stage banner is a compact pill (click to expand).
- Tested server-side: patient declines → keep · both accept → switch after ~1 s · nobody responds → switch after exactly 15.0 s.
