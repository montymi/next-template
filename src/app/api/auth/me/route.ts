import { me } from '@/network/handlers.ts'
import { network } from '@/network/runtime.ts'

export const GET = (req: Request) => me(network, req)
