import { invoke } from '@tauri-apps/api/core'

import { INVOKE_KEY } from '@/constants'

export function previewCredentials() {
  return invoke<boolean>(INVOKE_KEY.PREVIEW_CREDENTIALS)
}

export function saveGatewayToken(token: string) {
  return invoke<void>(INVOKE_KEY.SAVE_GATEWAY_TOKEN, { token })
}

/** 没有存过时返回 null，调用方按「未设置」处理即可。 */
export function loadGatewayToken() {
  return invoke<string | null>(INVOKE_KEY.LOAD_GATEWAY_TOKEN)
}

export function clearGatewayToken() {
  return invoke<void>(INVOKE_KEY.CLEAR_GATEWAY_TOKEN)
}
