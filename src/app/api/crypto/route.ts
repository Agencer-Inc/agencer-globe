import { NextResponse } from 'next/server';

/**
 * OSIRIS — the ticker's prices, fetched SERVER-SIDE and for two reasons.
 *
 * CORS. CoinGecko's response carries no Access-Control-Allow-Origin, so a
 * browser cannot read it at all. GlobalStatusBar was calling the vendor
 * directly and every call was blocked outright:
 *
 *   Access to fetch at 'https://api.coingecko.com/api/v3/simple/price...'
 *   from origin 'http://127.0.0.1:3000' has been blocked by CORS policy
 *
 * The component's own catch swallowed it, so the ticker simply stayed empty and
 * the console filled up. This route already existed and already did the right
 * thing; it just did not carry the 24-hour change the bar renders, so nobody
 * pointed at it.
 *
 * RATE LIMITING. The keyless tier is shared by every caller from an address and
 * answers 429 under any real traffic — the same log shows both at once. A Demo
 * key lifts that, and a key can only be held server-side, which is the second
 * reason this cannot be a browser fetch.
 */

const COINGECKO = 'https://api.coingecko.com/api/v3/simple/price';
const IDS = 'bitcoin,ethereum,solana';

/** Symbol per vendor id, so the mapping is one table rather than three ifs. */
const SYMBOLS: ReadonlyArray<readonly [string, string]> = [
  ['bitcoin', 'BTC'],
  ['ethereum', 'ETH'],
  ['solana', 'SOL'],
];

export interface CryptoPrice {
  symbol: string;
  price: number;
  /** Percent, as the vendor states it. Absent when it did not. */
  change24h?: number;
}

export async function GET() {
  const key = process.env.COINGECKO_API_KEY?.trim();

  try {
    const url = `${COINGECKO}?ids=${IDS}&vs_currencies=usd&include_24hr_change=true`;
    const res = await fetch(url, {
      // The Demo plan's header. Sent only when a key is present: the keyless
      // tier still works, just harder, so a deployment without one degrades to
      // what it had rather than refusing.
      headers: key ? { 'x-cg-demo-api-key': key, Accept: 'application/json' } : { Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
      next: { revalidate: 60 }, // cache for 60 seconds
    });

    if (!res.ok) {
      throw new Error(`CoinGecko responded with ${res.status}`);
    }

    const data = await res.json() as Record<string, { usd?: number; usd_24h_change?: number }>;

    const prices: CryptoPrice[] = [];
    for (const [id, symbol] of SYMBOLS) {
      const row = data[id];
      if (typeof row?.usd !== 'number') continue;
      prices.push({
        symbol,
        price: row.usd,
        ...(typeof row.usd_24h_change === 'number' ? { change24h: row.usd_24h_change } : {}),
      });
    }

    return NextResponse.json(prices);
  } catch (error) {
    // 429 is the common one and it is not news. Named rather than silent, so a
    // permanently empty ticker can be told apart from a quiet market.
    console.warn('[OSIRIS] crypto prices unavailable:', error instanceof Error ? error.message : error);
    return NextResponse.json([]); // Return empty if entirely failed, no static fallbacks
  }
}
