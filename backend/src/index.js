import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.js'
import { APP_VERSION, loadEnvFile } from './config.js'

const [major, minor] = process.versions.node.split('.').map(Number)
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`Node ${process.versions.node} no alcanza. Se necesita >= 22.13 para node:sqlite.`)
  process.exit(1)
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
loadEnvFile(path.join(root, '.env'))
process.chdir(root)

const app = await createApp()
const shownHost = process.env.CANCERVIDA_HOST || '127.0.0.1'
console.log(`CancerVida local ${APP_VERSION} escuchando en http://${shownHost}:${app.port}`)
console.log('Perfil de demostración. La inferencia cloud permanece desactivada.')
