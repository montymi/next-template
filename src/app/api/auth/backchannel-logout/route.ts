import { backchannel } from '@/network/handlers.ts'
import { network } from '@/network/runtime.ts'

export const POST = (req: Request) => backchannel(network, req)
