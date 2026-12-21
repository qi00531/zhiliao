import { initializeApp } from './bootstrap'
import { readConfig } from './config'
import { createPool } from './db/pool'

const config = readConfig(process.env)
const app = await initializeApp(config, createPool(config.databaseUrl))
await app.listen({ host: config.host, port: config.port })
