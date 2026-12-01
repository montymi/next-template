import { grammarRoute } from '@/network/handlers.ts'
import { network } from '@/network/runtime.ts'

export const GET = () => grammarRoute(network)
