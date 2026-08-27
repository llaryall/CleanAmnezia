import dgram from 'react-native-udp';
import {generateRandomIPs, WARP_RANGES} from './ranges';

const WARP_RANGES_FALLBACK = WARP_RANGES;

export interface ScanResult {
  ip: string;
  port: number;
  latency: number;
  status: 'healthy' | 'slow' | 'dead';
}

interface PortProbe {
  port: number;
  latency: number;
}

/**
 * Probe a single UDP endpoint by sending a WireGuard-format initiation
 * packet and measuring whether we get ANY response back.
 *
 * IMPORTANT (honest limitation): without registered WARP keys, the packet
 * has an invalid MAC1 and Cloudflare will silently DROP it — no response
 * is expected even on a perfectly working endpoint.
 *
 * What this probe CAN detect on the user's network:
 * - ICMP port-unreachable / host-unreachable -> arrives as socket error => DEAD
 * - Silent pass-through (no error within timeout) => endpoint is REACHABLE
 *   (packets leave the device and aren't actively rejected)
 *
 * So "latency" here = time until we know the path is not actively blocked,
 * which correlates with RTT when ICMP errors come back fast.
 */
export function probeUDP(
  ip: string,
  port: number,
  timeout = 2000,
): Promise<number> {
  return new Promise(resolve => {
    let finished = false;
    // bind to random port; react-native-udp needs explicit bind
    const socket = dgram.createSocket({type: 'udp4'});
    const start = Date.now();

    const done = (ms: number) => {
      if (finished) {
        return;
      }
      finished = true;
      try {
        socket.close();
      } catch {}
      resolve(ms);
    };

    socket.on('error', () => done(0));

    // WireGuard message type 1 (handshake initiation), rest zeroed.
    // Well-formed enough to be routed like real WG traffic.
    const payload = [0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00];

    socket.send(payload, 0, payload.length, port, ip, (err: Error | undefined) => {
      if (err) {
        done(0);
        return;
      }
      // If nothing rejected us within the window, count it as reachable and
      // use elapsed time as pseudo-RTT.
      setTimeout(() => done(Date.now() - start), timeout);
    });

    setTimeout(() => done(0), timeout + 500);
  });
}

/**
 * HTTPS liveness + latency check against a candidate IP using fetch with
 * AbortController timeout. Confirms the IP hosts a live Cloudflare edge and
 * gives a true TLS-level RTT from THIS device's network.
 */
export async function probeHTTPS(ip: string, timeout = 4000): Promise<number> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const start = Date.now();
  try {
    await fetch(`https://${ip}/cdn-cgi/trace`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'CleanAmnezia/1.0' },
    });
    return Date.now() - start;
  } catch {
    return 0;
  } finally {
    clearTimeout(timer);
  }
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let idx = 0;
  const workers = Array.from({length: Math.min(limit, items.length)}, async () => {
    for (;;) {
      const i = idx++;
      if (i >= items.length) {
        break;
      }
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

export interface ScanOptions {
  targetClean: number;
  concurrency?: number;
  ports?: number[];
  ranges?: string[];
  verifyHTTPS?: boolean;
  onProgress?: (result: ScanResult, tested: number, foundClean: number) => void;
}

/**
 * Full scan: generate candidate IPs from WARP ranges, UDP-probe each port,
 * optionally verify via HTTPS trace, report live via onProgress.
 *
 * Runs entirely on-device — results reflect the USER'S network (ISP,
 * filtering, DNS, routing), which is the whole point of the native app.
 */
export async function scanIPs(opts: ScanOptions): Promise<ScanResult[]> {
  const {
    targetClean,
    concurrency = 12,
    ports = [2408],
    ranges = [],
    verifyHTTPS = false,
    onProgress,
  } = opts;

  const activeRanges = ranges.length > 0 ? ranges : WARP_RANGES_FALLBACK;
  const results: ScanResult[] = [];
  const allTested = new Set<string>();
  let tested = 0;
  const maxRounds = 40;

  for (let round = 0; round < maxRounds && results.length < targetClean; round++) {
    const batchSize = Math.min(concurrency * 3, 128);
    const ips: string[] = generateRandomIPs(activeRanges, batchSize).filter(
      (ip: string) => !allTested.has(ip),
    );
    if (ips.length === 0) {
      continue;
    }
    ips.forEach((ip: string) => allTested.add(ip));

    await mapLimit(ips, concurrency, async ip => {
      if (results.length >= targetClean) {
        return;
      }

      // probe each requested port for this IP in parallel
      const probes = await mapLimit(ports, ports.length, port =>
        probeUDP(ip, port).then(latency => ({port, latency})),
      );

      tested++;

      // A port is "passable" if the datagram wasn't actively rejected.
      const reachable = probes.filter(p => p.latency > 0);
      if (reachable.length === 0) {
        onProgress?.({ip, port: ports[0], latency: 0, status: 'dead'}, tested, results.length);
        return;
      }

      // optional HTTPS verification gives a REAL latency number
      let latency = Math.min(...reachable.map(p => p.latency));
      if (verifyHTTPS) {
        const httpsMs = await probeHTTPS(ip);
        if (httpsMs > 0) {
          latency = httpsMs;
        }
      }

      const status: ScanResult['status'] = latency < 300 ? 'healthy' : 'slow';
      for (const p of reachable) {
        if (results.length >= targetClean) {
          break;
        }
        const r: ScanResult = {ip, port: p.port, latency, status};
        results.push(r);
        onProgress?.(r, tested, results.length);
      }
    });
  }

  return results.sort((a, b) => a.latency - b.latency);
}
