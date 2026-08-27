// WARP-specific ranges (known working WARP server IPs) — same list as web app
export const WARP_RANGES = [
  '162.159.192.0/24',
  '162.159.193.0/24',
  '162.159.194.0/24',
  '162.159.195.0/24',
  '162.159.196.0/24',
  '162.159.197.0/24',
  '188.114.96.0/24',
  '188.114.97.0/24',
  '188.114.98.0/24',
  '188.114.99.0/24',
  '8.6.112.0/24',
];

// Official WARP WireGuard ports (from registration config) + classic defaults
export const DEFAULT_WG_PORTS = [2408, 500, 4500];

export const OFFICIAL_WARP_PORTS = [
  854, 859, 864, 878, 880, 890, 891, 894, 903, 908, 928, 934, 939, 942, 943,
  945, 946, 955, 968, 987, 988, 1002, 1010, 1014, 1018, 1070, 1074, 1180,
  1387, 1843, 2371, 2506, 3138, 3476, 3581, 3854, 4177, 4198, 4233, 5279,
  5956, 7103, 7152, 7156, 7281, 7559, 8319, 8742, 8854, 8886,
];

export const ALL_PORTS = [...DEFAULT_WG_PORTS, ...OFFICIAL_WARP_PORTS];

interface Range {
  start: number;
  end: number;
}

function cidrToRange(cidr: string): Range | null {
  const parts = cidr.trim().split('/');
  if (parts.length !== 2) {
    return null;
  }
  const ipParts = parts[0].split('.').map(Number);
  if (ipParts.length !== 4 || ipParts.some(p => isNaN(p) || p < 0 || p > 255)) {
    return null;
  }
  const mask = parseInt(parts[1], 10);
  if (isNaN(mask) || mask < 0 || mask > 32) {
    return null;
  }

  // avoid 32-bit signed overflow with multiplication
  const ipNum =
    ((ipParts[0] * 256 + ipParts[1]) * 256 + ipParts[2]) * 256 + ipParts[3];
  const hostBits = 32 - mask;
  // use unsigned shift
  const start = ipNum & (~((1 << hostBits) - 1) >>> 0);
  const end = start + Math.pow(2, hostBits) - 1;

  return { start, end };
}

function intToIp(num: number): string {
  return [
    Math.floor(num / 16777216) % 256,
    Math.floor(num / 65536) % 256,
    Math.floor(num / 256) % 256,
    num % 256,
  ].join('.');
}

export function generateRandomIPs(ranges: string[], count: number): string[] {
  const parsed = ranges.map(cidrToRange).filter(Boolean) as Range[];
  if (parsed.length === 0) {
    return [];
  }

  const ips: string[] = [];
  const seen = new Set<string>();
  let attempts = 0;
  while (ips.length < count && attempts < count * 10) {
    attempts++;
    const range = parsed[Math.floor(Math.random() * parsed.length)];
    const span = range.end - range.start - 1;
    if (span <= 0) {
      continue;
    }
    const offset = Math.floor(Math.random() * span) + 1;
    const ip = intToIp(range.start + offset);
    if (!seen.has(ip)) {
      seen.add(ip);
      ips.push(ip);
    }
  }

  return ips;
}
