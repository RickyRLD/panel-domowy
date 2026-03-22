// config.example.js – Skopiuj jako config.js i uzupełnij dane
// Zaimportuj w server.js: const CFG = require('./config');
// config.js jest w .gitignore i NIE trafia do repozytorium!

module.exports = {
  PORT: 8080,
  HA_BASE:  'http://192.168.1.92:8123',
  HA_TOKEN: 'WKLEJ_TOKEN_HOME_ASSISTANT_TUTAJ',

  N8N_HOST: 'localhost',
  N8N_PORT: 5678,

  COMFY_HOST:       'localhost',
  COMFY_PORT:       8188,
  COMFY_PANEL_PORT: 8001,
  COMFY_PANEL_DIR:  'C:\\AI\\Mobile_ComfyUI',
  COMFY_AI_DIR:     'C:\\AI\\New_Comfy',
  COMFY_USERS_FILE: 'C:\\AI\\Mobile_ComfyUI\\users.json',

  M3U_FILE:     'C:\\AI\\M3U\\rpl.m3u',
  EVENTS_SECRET: 'WKLEJ_SWOJ_SEKRET_TUTAJ',
};
