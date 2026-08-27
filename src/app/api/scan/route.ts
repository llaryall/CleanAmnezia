import { NextRequest } from 'next/server'
import { scanIPs, ALL_WARP_PORTS } from '../../../lib/scanner'

export const runtime = 'nodejs'

export async function POST(req: NextRequest) {
  const encoder = new TextEncoder()

  const stream = new ReadableStream({
    async start(controller) {
      try {
        const body = await req.json().catch(() => ({}))
        const targetClean = Math.min(Number(body.targetClean) || 20, 50)
        const concurrency = Math.min(Number(body.concurrency) || 15, 20)

        // Optional list of WireGuard ports to offer per clean IP.
        // Empty/absent -> default [2408, 500, 4500].
        const ports: number[] = Array.isArray(body.ports)
          ? body.ports
              .map((p: unknown) => Number(p))
              .filter((p: number) => Number.isInteger(p) && p > 0 && p < 65536)
              .filter((p: number, i: number, a: number[]) => a.indexOf(p) === i)
          : []

        const send = (event: string, data: unknown) => {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
        }

        send('start', { targetClean, concurrency, ports })

        let lastTested = 0
        const results = await scanIPs(targetClean, concurrency, ports, (result, tested, foundClean) => {
          lastTested = tested
          try {
            send('progress', { result, tested, foundClean })
          } catch {
            // client disconnected — stop feeding the stream
          }
        })

        send('done', {
          candidates: results.filter(r => r.status !== 'dead').length,
          total: lastTested,
          results,
        })

        controller.close()
      } catch {
        try {
          controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ error: 'Scan failed' })}\n\n`))
          controller.close()
        } catch {
          // stream already closed
        }
      }
    },
    cancel() {
      // client disconnected; scanner keeps running until current round finishes
    },
  })

  return new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' },
  })
}

export async function GET() {
  return Response.json({ ports: ALL_WARP_PORTS })
}
