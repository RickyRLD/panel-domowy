# Panel Domowy

> Self-hosted home dashboard — integrates n8n, Home Assistant, ComfyUI and IPTV in a single Node.js server. Zero npm dependencies.

[![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?logo=nodedotjs)](https://nodejs.org)
[![Platform](https://img.shields.io/badge/Platform-Windows-0078D4?logo=windows)](https://www.microsoft.com/windows)
[![No Dependencies](https://img.shields.io/badge/npm%20dependencies-zero-brightgreen)](https://shields.io)
[![License](https://img.shields.io/badge/License-MIT-green)](LICENSE)

A single Node.js HTTP server (no Express, no frameworks) that acts as a unified home automation hub — reverse proxy, dashboard, AI chat, smart home control, and IPTV player, all in one.

---

## Features

| Category | Details |
|---|---|
| **Dashboard** | Live clock, weather (Open-Meteo), news aggregator, quick links |
| **Home Assistant** | Control lights/switches/climate, read sensors, entity groups |
| **n8n** | Transparent reverse proxy with auto-login, webhook triggers |
| **ComfyUI** | Start/stop AI image generation, GPU/RAM monitoring |
| **IPTV** | M3U channel browser, EPG, HLS streaming proxy |
| **Claude AI chat** | Context-aware assistant with HA + ComfyUI state injection |
| **Auth** | Session-based login, SHA-256 password hashing, 7-day cookies |
| **Shop** | Separate Bartnik Bartek e-commerce site on same server |

---

## Architecture

```
Browser
  │
  ▼ :8080
┌─────────────────────────────────┐
│         server.js               │
│                                 │
│  /          → Dashboard UI      │
│  /n8n/*     → n8n :5678         │
│  /comfyui/* → ComfyUI :8188     │
│  /panel-api/ha   → HA :8123     │
│  /panel-api/iptv → M3U parser   │
│  /panel-api/claude → Claude CLI │
│  /sklep/*   → Bartnik shop      │
└─────────────────────────────────┘
```

---

## Quick Start

### Prerequisites

- Node.js 18+
- (Optional) [n8n](https://n8n.io) running on port 5678
- (Optional) [Home Assistant](https://www.home-assistant.io) on your network
- (Optional) ComfyUI + Mobile_ComfyUI panel

### Install

```bash
# 1. Clone
git clone https://github.com/YOUR_USERNAME/panel.git
cd panel

# 2. Copy config template
copy config.example.js config.js

# 3. Edit config.js — fill in HA token, paths, etc.
notepad config.js

# 4. Run
node server.js
```

Open `http://localhost:8080/login` in your browser.

### Auto-start on Windows boot

```bash
autostart.bat   # Registers server to start with Windows (via Task Scheduler or startup folder)
```

Or use `restart-server.bat` to kill and restart the running instance.

---

## Configuration

Copy `config.example.js` to `config.js` (gitignored) and fill in your values:

```js
module.exports = {
  PORT: 8080,

  // Home Assistant
  HA_BASE:  'http://192.168.1.92:8123',
  HA_TOKEN: 'your-long-lived-access-token',

  // ComfyUI
  COMFY_PANEL_DIR:  'C:\\AI\\Mobile_ComfyUI',
  COMFY_USERS_FILE: 'C:\\AI\\Mobile_ComfyUI\\users.json',

  // IPTV
  M3U_FILE: 'C:\\AI\\M3U\\rpl.m3u',

  // n8n
  N8N_HOST: 'localhost',
  N8N_PORT: 5678,
};
```

> `config.js` is listed in `.gitignore` and will never be committed.

**n8n credentials** go in `n8n_config.json` (also gitignored):
```json
{ "email": "your@email.com", "password": "your-n8n-password" }
```

---

## Dashboard Cards

| Card | Source | Description |
|---|---|---|
| **Status bar** | Local checks | n8n / HA / ComfyUI online indicators |
| **Weather** | Open-Meteo API | Current + 5-day forecast, no API key needed |
| **Quick links** | Config | Tiles to n8n, HA, ComfyUI, IPTV, Claude |
| **Home Assistant** | HA REST API | Live entity control (lights, climate, sensors) |
| **News** | Google News RSS | Keyword-filtered headlines, auto-refreshing |
| **Claude Chat** | Claude CLI | AI assistant with smart home context |

---

## API Reference

### Panel API (`/panel-api/`)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/panel-api/status` | Health of all integrated services |
| `GET` | `/panel-api/weather` | Current weather + 5-day forecast |
| `GET` | `/panel-api/news` | Aggregated news by keywords |
| `GET` | `/panel-api/ha` | All Home Assistant entities |
| `POST` | `/panel-api/ha/call` | Call any HA service |
| `POST` | `/panel-api/claude` | Send message to Claude AI |
| `POST` | `/panel-api/comfy/start` | Start ComfyUI + panel |
| `POST` | `/panel-api/comfy/stop` | Stop ComfyUI |
| `GET` | `/panel-api/iptv` | Parsed M3U channel list |
| `GET` | `/panel-api/epg` | EPG data from XMLTV cache |

### Auth

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/login` | Password login → session cookie |
| `GET` | `/logout` | Invalidate session |

---

## Claude AI Chat

The chat has full context of your smart home:

- Current state of HA entities (lights, temperature, etc.)
- ComfyUI GPU/RAM status
- Inline control syntax in responses:
  - `{{HA:light.salon:turn_on:{"brightness":200}}}` — execute HA service
  - `{{COMFY:start}}` / `{{COMFY:stop}}` — control ComfyUI

---

## Project Structure

```
panel/
├── server.js              # Main HTTP server (all routes, proxying, auth)
├── config.example.js      # Config template (copy → config.js)
├── public/
│   ├── index.html         # Main dashboard UI
│   └── iptv.html          # IPTV player interface
├── autostart.bat          # Windows startup launcher
├── restart-server.bat     # Kill & restart server
└── logs/                  # Runtime logs (gitignored)
```

---

## License

MIT — see [LICENSE](LICENSE).
