import { createFileRoute, redirect } from '@tanstack/react-router'
import { getViewer } from '@/lib/viewer'
import { Backlog } from '../views/Backlog'

export const Route = createFileRoute('/')({
  // The whole app is for allowlisted members; confirm on the server first.
  beforeLoad: async ({ location }) => {
    if (!(await getViewer()))
      throw redirect({
        href: `/auth/sign-in?redirectTo=${encodeURIComponent(location.href)}`
      })
  },
  component: Backlog
})
