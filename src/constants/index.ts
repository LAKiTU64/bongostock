export const BONGOCAT_UPSTREAM_LINK = 'https://github.com/ayangweb/BongoCat'
export const BONGOSTOCK_REPOSITORY_LINK = 'https://github.com/LAKiTU64/bongostock'

export const LISTEN_KEY = {
  SHOW_WINDOW: 'show-window',
  HIDE_WINDOW: 'hide-window',
  CLOSE_STOCK_PANEL: 'close-stock-panel',
  DEVICE_CHANGED: 'device-changed',
  STOCK_PANEL_SETTINGS_CHANGED: 'stock-panel-settings-changed',
  MARKET_SETTINGS_CHANGED: 'market-settings-changed',
  BILI_SESSION_CHANGED: 'bili-session-changed',
  AUDIO_OUTPUT_CHANGED: 'audio-output-changed',
  SKIN_CHANGED: 'skin-changed',
  PREVIEW_MONITOR_ALERT: 'preview-monitor-alert',
}

export const INVOKE_KEY = {
  START_DEVICE_LISTENING: 'start_device_listening',
  REQUEST_INPUT_MONITORING_ACCESS: 'request_input_monitoring_access',
  SET_MOUSE_MOVE_ENABLED: 'set_mouse_move_enabled',
  OPEN_MACOS_ACCESSIBILITY_SETTINGS: 'open_macos_accessibility_settings',
  MARKET_REQUEST: 'market_request',
  GET_AUDIO_OUTPUT_STATE: 'get_audio_output_state',
  PREVIEW_CREDENTIALS: 'preview_credentials',
  SAVE_GATEWAY_TOKEN: 'save_gateway_token',
  LOAD_GATEWAY_TOKEN: 'load_gateway_token',
  CLEAR_GATEWAY_TOKEN: 'clear_gateway_token',
}

export const LANGUAGE = {
  ZH_CN: 'zh-CN',
  EN_US: 'en-US',
} as const

export const WINDOW_LABEL = {
  MAIN: 'main',
  PREFERENCE: 'preference',
  STOCK_PANEL: 'stock-panel',
} as const
