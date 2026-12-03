import { normalizeGatewayUrl } from './gatewayTransport'

/** Keep credentials out of data file names, including when the gateway is offline. */
export async function localWatchlistKey(address: string, token: string) {
  if (!token.trim()) return 'device'
  let url = address.trim()
  try {
    url = normalizeGatewayUrl(url)
  } catch { /* An unfinished address is a separate, offline connection. */ }
  const data = new TextEncoder().encode(JSON.stringify([url, token.trim()]))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
}
