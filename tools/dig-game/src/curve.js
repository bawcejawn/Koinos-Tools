// The release curve, exactly as the token contract computes it (contract/assembly/DigToken.ts; the test compares them).
// At most 1 billion tokens; every 5 years half of what is left, so 75% by year 10. Amounts are whole units, 8 decimals.
export const SUPPLY = 100_000_000_000_000_000n;
export const HALF_MS = 157_680_000_000n;
const STEP_MS = 2_628_000_000n;

// floor(SUPPLY * (1 - 2^(-step / 60))) for step 0 to 60
export const CURVE = [
  0n, 1148597964710386n, 2284003156575404n, 3406367107515444n, 4515839608958344n,
  5612568731830650n, 6696700846319258n, 7768380641406078n, 8827751144178319n, 9874953738916975n,
  10910128185966069n, 11933412640385155n, 12944943670387586n, 13944856275566994n, 14933283904914430n,
  15910358474628545n, 16876210385721222n, 17830968541420971n, 18774760364376447n, 19707711813662353n,
  20629947401590026n, 21541590210324926n, 22442761908313268n, 23333582766519971n, 24214171674480095n,
  25084646156165925n, 25945122385671787n, 26795715202718728n, 27636538127981096n, 28467703378237082n,
  29289321881345247n, 30101503291049028n, 30904356001611195n, 31697987162280224n, 32482502691590500n,
  33258007291498281n, 34024604461355287n, 34782396511721787n, 35531484578021040n, 36271968634036892n,
  37003947505256341n, 37727518882058854n, 38442779332754185n, 39149824316470452n, 39848748195894167n,
  40539644249863946n, 41222604685819564n, 41897720652108019n, 42565082250148249n, 43224778546456131n,
  43876897584531350n, 44521526396607749n, 45158751015268701n, 45788656484929081n, 46411326873185341n,
  47026845282035236n, 47635293858968664n, 48236753807931124n, 48831305400161254n, 49419027984903875n,
  50000000000000000n,
];

/** The most units that may be out `ms` milliseconds after the start -> BigInt. Always a little under the true curve. */
export function allowedAfter(ms) {
  const t = BigInt(ms);
  if (t <= 0n) return 0n;
  const half = t / HALF_MS;
  if (half >= 57n) return SUPPLY - 1n;
  const left = half === 0n ? SUPPLY : (SUPPLY >> half) + 1n;
  const rest = t % HALF_MS;
  const i = Number(rest / STEP_MS);
  const out = CURVE[i] + ((CURVE[i + 1] - CURVE[i]) / STEP_MS) * (rest % STEP_MS);
  return SUPPLY - left + (out >> half);
}

/** The same in whole tokens, as a plain number (for the game's rules; never for what the chain is told). */
export const curveTokens = (ms) => Number(allowedAfter(Math.max(0, Math.floor(ms)))) / 1e8;
