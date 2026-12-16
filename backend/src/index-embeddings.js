import os from 'node:os'
import { encoderCapacity, REAL_ENCODER } from './embeddings.js'

const gate = encoderCapacity({ freeBytes: os.freemem() })
const report = {
  slmLoaded: false,
  download: false,
  encoder: {
    ...REAL_ENCODER,
    executed: false,
    allowed: gate.allowed,
    freeBytes: gate.freeBytes,
    requiredBytes: gate.requiredBytes,
    reason: gate.reason,
  },
  commandWhenReady: 'Con al menos 1.2 GB libres, instalar solo el runtime del encoder cuantizado y volver a ejecutar npm run index:local. No instalar un SLM para esta indexación.',
}
console.log(JSON.stringify(report, null, 2))
if (!gate.allowed) process.exitCode = 2
