# CleanAmnezia Mobile (Expo)

React Native (Expo) version of CleanAmnezia — scans Cloudflare WARP
ip:port endpoints **from the user's own device/network**, then generates
an AmneziaWG config with the chosen endpoint.

## Why a native app

Browsers can't send UDP. This app probes WireGuard ports directly from the
phone, so results reflect the user's actual ISP / filtering conditions.

## Run it

Requires: Node 18+, Android Studio (for Android) or Xcode (iOS, macOS only).

```bash
npm install
npm run android     # builds + installs a dev client on a connected device/emulator
# or
npm run ios         # macOS only
```

Then edit `src/...` freely — Fast Refresh applies changes instantly,
no rebuild needed (only needed when adding native modules).

> Note: this is an Expo **dev build**, not Expo Go — `react-native-udp`
> needs native code that Expo Go doesn't include. First build takes a few
> minutes; after that it behaves exactly like Expo Go for JS changes.

## Structure

```
App.tsx              UI: Scanner tab + Config tab
src/lib/ranges.ts    WARP IP ranges, official port list, random IP generation
src/lib/scanner.ts   UDP probing + optional HTTPS verification + scan orchestration
src/lib/config.ts    WARP registration (via workers) -> AmneziaWG config generation
```

## Honest scanning notes

- UDP probe sends a WireGuard-format initiation packet. Without registered
  keys Cloudflare silently drops invalid handshakes, so "passable" means
  *not actively blocked/rejected* on your network — not a completed WG handshake.
- Optional HTTPS verification (`/cdn-cgi/trace`) gives true RTT numbers and
  confirms the IP hosts a live Cloudflare edge.
