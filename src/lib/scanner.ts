import * as tls from 'tls'
import * as net from 'net'
import { getWarpRanges, generateRandomIPs } from './cloudflare-ranges'

export interface ScanResult {
  ip: string
  port: number
  /** Round-trip time in ms measured via TLS handshake + HTTP trace */
  latency: number
  /** Cloudflare datacenter code from /cdn-cgi/trace */
  colo: string
  status: 'healthy' | 'slow' | 'dead'
}

// Official WARP WireGuard port list (from WARP registration config),
// plus the classic defaults. In restrictive networks 2408 is often blocked
// while the high/random ports still pass.
const DEFAULT_WARP_PORTS = [2408, 500, 4500]
const OFFICIAL_WARP_PORTS = [
  854, 859, 864, 878, 880, 890, 891, 894, 903, 908, 928, 934, 939, 942, 943,
  945, 946, 955, 968, 987, 988, 1002, 1010, 1014, 1018, 1070, 1074, 1180,
  1387, 1843, 2371, 2506, 3138, 3476, 3581, 3854, 4177, 4198, 4233, 5279,
  5956, 7103, 7152, 7156, 7281, 7559, 8319, 8742, 8854, 8886,
]

export const ALL_WARP_PORTS = [...DEFAULT_WARP_PORTS, ...OFFICIAL_WARP_PORTS]

const TRACE_SNI = 'speed.cloudflare.com'
const TRACE_TIMEOUT = 4000

/**
 * Measure REAL reachability + latency of a Cloudflare edge IP:
 * 1. TCP connect to :443            -> base RTT
 * 2. TLS handshake with valid SNI   -> confirms the IP speaks real TLS
 * 3. GET /cdn-cgi/trace             -> confirms it's actually Cloudflare, gives colo
 *
 * This is an honest signal: an IP either completes a full TLS+HTTP round trip
 * or it doesn't. (Raw UDP/WireGuard handshake validity can't be tested without
 * real registered keys — CF silently drops invalid handshake initiations.)
 */
function probeIP(ip: string): Promise<{ ok: boolean; latency: number; colo: string }> {
  return new Promise(resolve => {
    const t0 = Date.now()
    const socket = tls.connect(
      { host: ip, port: 443, servername: TRACE_SNI, rejectUnauthorized: true },
      () => {
        socket.write(
          `GET /cdn-cgi/trace HTTP/1.1\r\nHost: ${TRACE_SNI}\r\nUser-Agent: CleanAmnezia/1.0\r\nConnection: close\r\n\r\n`,
        )
        let body = ''
        socket.on('data', (d: Buffer) => { body += d.toString() })
        socket.on('close', () => {
          const m = body.match(/colo=(\S+)/)
          resolve({ ok: Boolean(m), latency: Date.now() - t0, colo: m ? m[1] : '' })
        })
      },
    )
    socket.setTimeout(TRACE_TIMEOUT, () => {
      socket.destroy()
      resolve({ ok: false, latency: 0, colo: '' })
    })
    socket.once('error', () => {
      socket.destroy()
      resolve({ ok: false, latency: 0, colo: '' })
    })
  })
}

/**
 * Cheap TCP-connect pre-check so we don't burn full TLS handshakes on
 * obviously dead IPs. Also gives us a lower-bound RTT.
 */
function tcpPing(ip: string, port = 443, timeout = 2000): Promise<number> {
  return new Promise(resolve => {
    const s = new net.Socket()
    const t0 = Date.now()
    let done = false
    const fin = (ms: number) => {
      if (done) return
      done = true
      s.destroy()
      resolve(ms)
    }
    s.setTimeout(timeout)
    s.once('connect', () => fin(Date.now() - t0))
    s.once('timeout', () => fin(0))
    s.once('error', () => fin(0))
    s.connect(port, ip)
  })
}

interface Job {
  ip: string
}

/** Run async jobs through a bounded worker pool. */
async function pool<T>(items: Job[], limit: number, fn: (job: Job) => Promise<T>): Promise<T[]> {
  const out: T[] = []
  let idx = 0
  const nextIndex = (): number | null => (idx < items.length ? idx++ : null)
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const i = nextIndex()
      if (i === null) break
      out[i] = await fn(items[i])
    }
  })
  await Promise.all(workers)
  return out
}

export async function scanIPs(
  targetClean: number,
  concurrency: number,
  ports: number[],
  onProgress: (result: ScanResult, tested: number, foundClean: number) => void,
): Promise<ScanResult[]> {
  const ranges = await Promise.resolve(getWarpRanges())
  const results: ScanResult[] = []
  const allTested = new Set<string>()
  let tested = 0
  const maxRounds = 30
  const wgPorts = ports.length > 0 ? ports : DEFAULT_WARP_PORTS

  for (let round = 0; round < maxRounds && results.length < targetClean; round++) {
    const batchSize = Math.min(concurrency * 4, 256)
    const ips = generateRandomIPs(ranges, batchSize).filter(ip => !allTested.has(ip))
    if (ips.length === 0) continue
    ips.forEach(ip => allTested.add(ip))

    await pool(
      ips.map(ip => ({ ip })),
      Math.max(concurrency, 1),
      async ({ ip }) => {
        if (results.length >= targetClean) return

        // Stage 1: cheap TCP pre-filter
        const tcpMs = await tcpPing(ip)
        tested++

        if (tcpMs === 0) {
          onProgress(
            { ip, port: wgPorts[0], latency: 0, colo: '', status: 'dead' },
            tested,
            results.length,
          )
          return
        }

        // Stage 2: full TLS + HTTP trace verification
        const probe = await probeIP(ip)
        if (!probe.ok || probe.latency > 1500) {
          onProgress(
            { ip, port: wgPorts[0], latency: 0, colo: '', status: 'dead' },
            tested,
            results.length,
          )
          return
        }

        const status: ScanResult['status'] = probe.latency < 300 ? 'healthy' : 'slow'
        // One row per IP per WG port (endpoint candidates)
        for (const port of wgPorts) {
          if (results.length >= targetClean) break

          const r: ScanResult = {
            ip,
            port,
            latency: probe.latency,
            colo: probe.colo,
            status,
          }
          results.push(r)
          onProgress(r, tested, results.length)
        }
      },
    )
  }

  return results.sort((a, b) => a.latency - b.latency)
}
