import { start } from '@/network/handlers.ts'
import { network } from '@/network/runtime.ts'

export const GET = (req: Request) => start(network, req)
