// Served at /.well-known/montymi.json (a rewrite in next.config.ts).
import { card } from '@/network/handlers.ts'
import { network } from '@/network/runtime.ts'

export const GET = () => card(network)
