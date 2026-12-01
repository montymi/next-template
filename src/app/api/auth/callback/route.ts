import { callback } from '@/network/handlers.ts'
import { network } from '@/network/runtime.ts'

export const GET = (req: Request) => callback(network, req)
