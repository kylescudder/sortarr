import { createFileRoute } from '@tanstack/react-router'
import { Backlog } from '../views/Backlog'

// The root route checks the current allowlisted session for every app page.
export const Route = createFileRoute('/')({ component: Backlog })
