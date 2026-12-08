import { lazy, Suspense } from 'react'
import { createBrowserRouter, RouterProvider, Link, Navigate, Route, Routes, useLocation } from 'react-router'
import { LoaderCircle } from 'lucide-react'
import { AuthScreen, SignIn, SignOutButton } from '@/auth/sign-in'
import { Account, AccountLink, RecoveryRequest } from '@/auth/account'
import { useAdminSession } from '@/auth/use-admin-session'
import { Button } from '@/components/ui/button'
import { supabase } from '@/lib/supabase'
import type { AdminClient } from '@/lib/supabase'

const AdminLayout = lazy(() => import('@/layouts/admin-layout'))
const Team = lazy(() => import('@/pages/team'))
const Overview = lazy(() => import('@/pages/overview'))
const MediaLibrary = lazy(() => import('@/pages/media-library'))
const Projects = lazy(() => import('@/pages/projects'))
const PortfolioGroups = lazy(() => import('@/pages/portfolio-groups'))
const PortfolioGroupEditor = lazy(() => import('@/pages/portfolio-group-editor'))
const FeaturedWork = lazy(() => import('@/pages/featured-work'))
const ProjectPreview = lazy(() => import('@/pages/project-preview'))
const Organizations = lazy(() => import('@/pages/organizations'))
const FeaturedOrganizations = lazy(() => import('@/pages/organizations').then(module => ({ default: module.FeaturedOrganizations })))
const OrganizationEditor = lazy(() => import('@/pages/organization-editor'))
const Testimonials = lazy(() => import('@/pages/testimonials'))
const TestimonialOrder = lazy(() => import('@/pages/testimonials').then(module => ({ default: module.TestimonialOrder })))
const TestimonialEditor = lazy(() => import('@/pages/testimonial-editor'))
const Music = lazy(() => import('@/pages/music'))
const DJSetOrder = lazy(() => import('@/pages/music').then(module => ({ default: module.DJSetOrder })))
const DJSetEditor = lazy(() => import('@/pages/dj-set-editor'))
const Capabilities = lazy(() => import('@/pages/capabilities'))
const CapabilityOrder = lazy(() => import('@/pages/capabilities').then(module => ({ default: module.CapabilityOrder })))
const CapabilityEditor = lazy(() => import('@/pages/capability-editor'))
const Inquiries = lazy(() => import('@/pages/inquiries'))
const InquiryDetail = lazy(() => import('@/pages/inquiry-detail'))
const ProjectEditor = lazy(() => import('@/pages/project-editor'))

function AccessLoading() {
  return <AuthScreen><p role="status" className="loading-status"><LoaderCircle className="animate-spin" /> Checking access…</p></AuthScreen>
}

function AdministratorOnly() {
  return (
    <section className="page-intro">
      <h1>Administrator access required</h1>
      <p className="muted">This area is available to administrators.</p>
      <Link to="/" className="text-link">Back to overview</Link>
    </section>
  )
}

function AdminRoutes({ client }: { client: AdminClient }) {
  const { session, authorization, retry } = useAdminSession(client)
  const { pathname } = useLocation()

  if (pathname === '/auth/invite') return <AccountLink key="invite" kind="invite" />
  if (pathname === '/auth/recovery') return <AccountLink key="recovery" kind="recovery" />
  if (pathname === '/forgot-password') return <RecoveryRequest client={client} />

  if (session === undefined || (session && !authorization)) {
    return <AccessLoading />
  }

  if (!session) {
    return (
      <Routes>
        <Route path="/sign-in" element={<SignIn client={client} />} />
        <Route path="*" element={<Navigate to="/sign-in" replace />} />
      </Routes>
    )
  }

  if (authorization?.kind !== 'allowed') {
    const denied = authorization?.kind === 'denied'
    return (
      <AuthScreen>
        <h2 className="access-heading">{denied ? 'Access denied' : 'Access could not be verified'}</h2>
        <p role="alert" className="muted auth-description">
          {denied ? 'This account does not have an active BOUPROD team membership.' : 'Try checking your membership again or sign out.'}
        </p>
        <div className="auth-actions">
          {!denied && <Button onClick={retry}>Try again</Button>}
          <SignOutButton client={client} />
        </div>
      </AuthScreen>
    )
  }

  const { role } = authorization
  const isAdmin = role === 'administrator'
  return (
    <Routes>
      <Route element={<AdminLayout client={client} email={session.user.email ?? 'Team member'} role={role} />}>
        <Route index element={<Overview client={client} />} />
        <Route path="media" element={<MediaLibrary client={client} />} />
        <Route path="projects" element={<Projects client={client} />} />
        <Route path="projects/featured" element={<FeaturedWork client={client} />} />
        <Route path="projects/:id/preview" element={<ProjectPreview client={client} />} />
        <Route path="projects/new" element={<ProjectEditor client={client} isAdmin={isAdmin} />} />
        <Route path="projects/:id" element={<ProjectEditor client={client} isAdmin={isAdmin} />} />
        <Route path="categories" element={<PortfolioGroups key="categories" client={client} kind="category" />} />
        <Route path="categories/new" element={<PortfolioGroupEditor client={client} kind="category" isAdmin={isAdmin} />} />
        <Route path="categories/:id" element={<PortfolioGroupEditor client={client} kind="category" isAdmin={isAdmin} />} />
        <Route path="event-series" element={<PortfolioGroups key="event-series" client={client} kind="series" />} />
        <Route path="event-series/new" element={<PortfolioGroupEditor client={client} kind="series" isAdmin={isAdmin} />} />
        <Route path="event-series/:id" element={<PortfolioGroupEditor client={client} kind="series" isAdmin={isAdmin} />} />
        <Route path="organizations" element={<Organizations client={client} />} />
        <Route path="organizations/featured" element={<FeaturedOrganizations client={client} />} />
        <Route path="organizations/new" element={<OrganizationEditor client={client} isAdmin={isAdmin} />} />
        <Route path="organizations/:id" element={<OrganizationEditor client={client} isAdmin={isAdmin} />} />
        <Route path="testimonials" element={<Testimonials client={client} />} />
        <Route path="testimonials/order" element={<TestimonialOrder client={client} />} />
        <Route path="testimonials/new" element={<TestimonialEditor client={client} isAdmin={isAdmin} />} />
        <Route path="testimonials/:id" element={<TestimonialEditor client={client} isAdmin={isAdmin} />} />
        <Route path="music" element={<Music client={client} />} />
        <Route path="music/order" element={<DJSetOrder client={client} />} />
        <Route path="music/new" element={<DJSetEditor client={client} isAdmin={isAdmin} />} />
        <Route path="music/:id" element={<DJSetEditor client={client} isAdmin={isAdmin} />} />
        <Route path="capabilities" element={<Capabilities client={client} />} />
        <Route path="capabilities/order" element={<CapabilityOrder client={client} />} />
        <Route path="capabilities/new" element={<CapabilityEditor client={client} isAdmin={isAdmin} />} />
        <Route path="capabilities/:id" element={<CapabilityEditor client={client} isAdmin={isAdmin} />} />
        <Route path="team" element={isAdmin ? <Team client={client} userId={session.user.id} recheck={retry} /> : <AdministratorOnly />} />
        <Route path="account" element={<Account client={client} email={session.user.email ?? 'Team member'} role={role} />} />
        <Route path="inquiries" element={<Inquiries client={client} />} />
        <Route path="inquiries/:id" element={<InquiryDetail client={client} isAdmin={isAdmin} />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

const router = supabase && createBrowserRouter([{
  path: '*',
  element: <Suspense fallback={<AccessLoading />}><AdminRoutes client={supabase} /></Suspense>,
}])

export default function App() {
  if (!router) {
    return <AuthScreen><p role="alert" className="form-error">Configure VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in admin/.env.local, then restart the dev server.</p></AuthScreen>
  }
  return <RouterProvider router={router} />
}
