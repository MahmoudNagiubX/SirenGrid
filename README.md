<a id="top"></a>

<p align="center">
  <img src="docs/assets/readme/banner.webp" alt="SirenGrid: from one tap to an ambulance on its way, with a person approving every plan" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/MahmoudNagiubX/SirenGrid/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/MahmoudNagiubX/SirenGrid/ci.yml?branch=main&style=flat-square&label=tests&logo=githubactions&logoColor=white" alt="Test status" /></a>
  <a href="https://github.com/MahmoudNagiubX/SirenGrid/releases/tag/v1.0.0"><img src="https://img.shields.io/badge/release-v1.0.0-395886?style=flat-square" alt="release: v1.0.0" /></a>
  <img src="https://img.shields.io/badge/platforms-web%20%2B%20Android-395886?style=flat-square" alt="platforms: web + Android" />
  <img src="https://img.shields.io/badge/hackathon-IMPACT%20ECU%202026-395886?style=flat-square" alt="hackathon: IMPACT ECU 2026" />
</p>

<p align="center">
  <a href="#features"><b>Features</b></a> &nbsp;•&nbsp; <a href="#screenshots"><b>Screenshots</b></a> &nbsp;•&nbsp; <a href="#architecture"><b>Architecture</b></a> &nbsp;•&nbsp; <a href="#what-is-real-and-what-is-simulated"><b>Real or simulated</b></a> &nbsp;•&nbsp; <a href="#getting-started"><b>Getting started</b></a> &nbsp;•&nbsp; <a href="#team"><b>Team</b></a>
</p>

<p align="center">
  <img src="docs/assets/readme/web-response.webp" alt="The Command Center during a response: active incidents, the route on a map of Nasr City, and the progress of an ambulance and a fire unit" width="100%" />
</p>

## Overview

SirenGrid is an emergency response prototype for Cairo with two sides. Citizens ask for an ambulance, fire, police or general help from a **mobile app**. Operators see each request in a web **Command Center**, compare the response plans SirenGrid suggests, and approve one.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/animated/response-dark.svg" />
    <img src="docs/animated/response-light.svg" alt="A citizen asks for an ambulance on a phone, an operator approves plan A, and the ambulance drives along the route to them." width="100%" />
  </picture>
</p>

One backend keeps both sides in step, so the citizen and the operator follow the same response. The software suggests and explains. **A person approves every critical step.**

The prototype covers **Nasr City**, using its real road network from OpenStreetMap.

> [!IMPORTANT]
> SirenGrid is a hackathon prototype. It is not connected to any real emergency service, so never use it in a real emergency.

## Features

| Part | What it does |
| :--- | :--- |
| **Citizen app** | Request help with one confirmation, send the phone's location, then follow the unit on a map with its arrival time. |
| **Response plans** | Compare up to three plans by arrival time, units and how much of the city stays covered. |
| **Human approval** | Nothing is dispatched until an operator approves a plan. |
| **Hospitals** | Rank hospitals by travel time, load and what they can treat, then send an alert ahead. |
| **Replanning** | Suggest a new plan when a road, unit or hospital changes. |
| **Reports** | Read Egyptian Arabic voice, text and photo reports, and show the evidence behind each fact. |

## Screenshots

### Command Center

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/web-plan.webp" alt="Three response plans compared by arrival time, coverage and units, waiting for approval" width="100%" /><br />
      <sub><b>Compare plans, then approve</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/web-citizen-request.webp" alt="An ambulance request from the mobile app, with the ambulance driving to it" width="100%" /><br />
      <sub><b>A request from the mobile app</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/web-resources.webp" alt="Table of ambulances and fire units with their status, beside a list of hospitals" width="100%" /><br />
      <sub><b>Units and hospitals</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/web-landing.webp" alt="Landing page of the Command Center" width="100%" /><br />
      <sub><b>Landing page</b></sub>
    </td>
  </tr>
</table>

### Mobile app

<table>
  <tr>
    <td align="center" width="20%">
      <img src="docs/assets/readme/mobile-login.webp" alt="Login screen with phone number and PIN" width="100%" /><br />
      <sub><b>Log in</b></sub>
    </td>
    <td align="center" width="20%">
      <img src="docs/assets/readme/mobile-home.webp" alt="Home screen with ambulance, fire, police and general buttons" width="100%" /><br />
      <sub><b>Choose a service</b></sub>
    </td>
    <td align="center" width="20%">
      <img src="docs/assets/readme/mobile-confirm.webp" alt="A sheet asking to confirm the ambulance request" width="100%" /><br />
      <sub><b>Confirm once</b></sub>
    </td>
    <td align="center" width="20%">
      <img src="docs/assets/readme/mobile-review.webp" alt="The request was received and is under review" width="100%" /><br />
      <sub><b>Under review</b></sub>
    </td>
    <td align="center" width="20%">
      <img src="docs/assets/readme/mobile-tracking.webp" alt="Map with the ambulance on its way, four minutes away" width="100%" /><br />
      <sub><b>Track the ambulance</b></sub>
    </td>
  </tr>
</table>

These come from both apps running on one computer with made-up people and incidents. The map is drawn from the project's own OpenStreetMap road data, so it looks simpler than the normal map background. © OpenStreetMap contributors.

## Architecture

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#e6ecf5','primaryTextColor':'#1b1f24','primaryBorderColor':'#395886','lineColor':'#395886','edgeLabelBackground':'#ffffff'}}}%%
flowchart LR
    M[Citizen App<br/>Flutter] -->|REST| A[FastAPI backend]
    W[Command Center<br/>React + MapLibre] <-->|REST + WebSocket| A
    A --> P[Plans, routes<br/>and coverage]
    A --> D[(SQLite)]
    A -.->|optional| X[Groq, Gemini<br/>and TomTom]
    A -.->|optional| F[Firebase notifications]
```

The backend holds the one true state of every incident. It works without any outside service. The AI and live traffic features need your own keys.

<details>
<summary><b>How the backend stays reliable</b></summary>
<br />

- **One worker:** the road graph and live connections live in a single process.
- **Safe writes:** SQLite uses a 5-second busy timeout and `BEGIN IMMEDIATE`, so writes queue up instead of failing.
- **Version checks:** an approval is refused if the incident changed after the operator loaded it.
- **Live updates that never block:** a slow browser cannot hold up a request, and REST always returns the current state.
- **Strict input checks:** only listed origins may call the API from a browser, and uploaded media is checked by its file signature.

</details>

## What is real and what is simulated

| Real in this prototype | Simulated or made up |
| :--- | :--- |
| Nasr City roads, hospitals and population data | Ambulances, fire units and their movement |
| Route search, plan comparison and coverage | Hospital load, capability and alerts |
| Requests from the mobile app to the Command Center | Citizen identity: no real national ID check |
| Live traffic, when you add a TomTom key | Traffic light control and alerts to drivers |

Police and general requests go to an operator for review. No plan is made for them.

## Evaluation

The repository includes [36 simulated scenarios](data/evaluation/phase08) that compare SirenGrid with simply sending the nearest free units. 31 of them had enough units for a plan.

| Average over those 31 | Nearest units | SirenGrid |
| :--- | ---: | ---: |
| Arrival time | **166.4 s** | 169.9 s |
| City still covered after dispatch | 91.6% | **91.9%** |
| Extra delay when things change | 13.0 s | **3.7 s** |

SirenGrid arrives a few seconds later on average, keeps slightly more of the city covered and loses less time when a plan has to change. These are simulations, not real response times.

## Built with

<p align="center">
  <img src="https://img.shields.io/badge/React-395886?style=for-the-badge&logo=react&logoColor=white" alt="React" />
  <img src="https://img.shields.io/badge/TypeScript-395886?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/MapLibre-395886?style=for-the-badge&logo=maplibre&logoColor=white" alt="MapLibre" />
  <img src="https://img.shields.io/badge/Flutter-395886?style=for-the-badge&logo=flutter&logoColor=white" alt="Flutter" />
  <img src="https://img.shields.io/badge/Python-395886?style=for-the-badge&logo=python&logoColor=white" alt="Python" />
  <img src="https://img.shields.io/badge/FastAPI-395886?style=for-the-badge&logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/SQLite-395886?style=for-the-badge&logo=sqlite&logoColor=white" alt="SQLite" />
  <img src="https://img.shields.io/badge/OpenStreetMap-395886?style=for-the-badge&logo=openstreetmap&logoColor=white" alt="OpenStreetMap" />
  <img src="https://img.shields.io/badge/Firebase-395886?style=for-the-badge&logo=firebase&logoColor=white" alt="Firebase" />
  <img src="https://img.shields.io/badge/Groq-395886?style=for-the-badge" alt="Groq" />
  <img src="https://img.shields.io/badge/Gemini-395886?style=for-the-badge&logo=googlegemini&logoColor=white" alt="Gemini" />
  <img src="https://img.shields.io/badge/TomTom-395886?style=for-the-badge&logo=tomtom&logoColor=white" alt="TomTom" />
</p>

## Getting started

You need Python 3.12, Node.js 20 or newer, and Flutter 3.47 for the mobile app. Run each part in its own terminal, starting from the repository root.

**Backend**, at `http://localhost:8000` (API pages at `/docs`):

```bash
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r backend/requirements.txt
cp backend/.env.example backend/.env
python -m uvicorn app.main:app --app-dir backend --port 8000
```

The backend starts without API keys. Add your own `GROQ_API_KEY`, `GEMINI_API_KEY` and `TOMTOM_API_KEY` to `backend/.env` for the AI and live traffic features.

**Command Center**, at `http://localhost:5173`:

```bash
cd frontend
npm ci
npm run dev
```

**Citizen App**, on an Android emulator:

```bash
cd mobile
flutter pub get
flutter run
```

The Android build is set up for 64-bit ARM devices. On a real phone, add `--dart-define=API_URL=http://<your-computer-ip>:8000`. New accounts are created in the app with made-up details.

<details>
<summary><b>Load demo events</b></summary>
<br />

Demo controls sit under `/api/v1/simulation` (`/reset`, `/load/{scenario_id}`, `/events` and `/status`). They are off by default. Set `SIMULATION_CONTROLS_ENABLED=true` in `backend/.env` to use them on your own computer.

</details>

## Testing

```bash
python -m pytest backend/tests                     # from the repository root
cd frontend && npm run lint && npm run build
cd mobile && flutter analyze && flutter test
```

`test_db.py` fails if `backend/sirengrid.db` exists. Running the backend creates that file, so move it away before you run the tests.

The [GitHub Actions checks](https://github.com/MahmoudNagiubX/SirenGrid/actions/workflows/ci.yml) run all three parts on every pull request.

## Repository structure

<details>
<summary><b>Show the folders</b></summary>

```text
SirenGrid/
├── backend/              # FastAPI, planning, routing, AI and tests
├── frontend/             # Command Center (React)
├── mobile/               # Citizen App (Flutter)
├── data/                 # Nasr City map data, scenarios and results
├── docs/                 # Master plan, decisions and phase reviews
├── .github/workflows/    # Automatic checks
├── CONTRIBUTING.md
└── README.md
```

</details>

**Project documents:** [Master plan](docs/MASTER_PLAN.md) · [Decisions](docs/DECISIONS.md) · [Architecture plan](docs/TECHNICAL_ARCHITECTURE_PLAN.md) · [API contract](docs/FRONTEND_BACKEND_API_CONTRACT.md) · [Contributing](CONTRIBUTING.md)

## Who it is for

Citizens use the app for free. The Command Center is meant for government and authorised emergency institutions, who would pay for setup, a yearly licence and support. SirenGrid has no government partnership today.

## Team

Built by **Code Titans** for **IMPACT ECU 2026**, a hackathon at the Egyptian Chinese University. See the [contributors](https://github.com/MahmoudNagiubX/SirenGrid/graphs/contributors).

The ID card reader uses models from [IFIND](https://github.com/aliyasser789/IFIND). Details are in the [third-party notices](THIRD_PARTY_NOTICES.md).

## Limitations

- It is ready for a demo on your own computer, not for public or real use.
- Hospital travel time is measured from where the ambulance starts, not from the patient, so it can be too low.
- The Traffic, Corridor and Closures buttons on the map are not connected yet.
- It covers Nasr City only.

---

<p align="center">
  <b>SirenGrid</b>, built by Code Titans for IMPACT ECU 2026
  <br />
  <a href="https://github.com/MahmoudNagiubX">GitHub</a> &nbsp;•&nbsp; <a href="https://www.linkedin.com/in/mahmoudnagiubb/">LinkedIn</a> &nbsp;•&nbsp; <a href="#top">Back to top</a>
</p>
