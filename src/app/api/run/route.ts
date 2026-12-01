import { run } from '@/network/handlers.ts'
import { network } from '@/network/runtime.ts'

export const POST = (req: Request) => run(network, req)
