import { useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import {
  Archive, AudioLines, CalendarRange, ChevronDown, CircleHelp, Film, FolderOpen,
  Images, Layers, LayoutDashboard, LogOut, Menu, Tags, UserRound, Users,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { useSignOut } from '@/auth/use-sign-out'
import type { TeamRole } from '@/auth/use-admin-session'
import type { AdminClient } from '@/lib/supabase'
import logo from '@/assets/bouprod.png'

function Navigation({ role, onNavigate }: { role: TeamRole; onNavigate?: () => void }) {
  return (
    <nav className="sidebar-nav" aria-label="Administration" onClick={event => {
      if (event.target instanceof Element && event.target.closest('a')) onNavigate?.()
    }}>
      <section className="nav-group" aria-label="Workspace">
        <h2>Workspace</h2>
        <NavLink to="/" end className="nav-row"><LayoutDashboard /> Overview</NavLink>
        <NavLink to="/projects" className="nav-row"><FolderOpen /> Projects</NavLink>
        <NavLink to="/event-series" className="nav-row"><CalendarRange /> Event series</NavLink>
        <NavLink to="/categories" className="nav-row"><Tags /> Categories</NavLink>
        <NavLink to="/organizations" className="nav-row"><Users /> Partners &amp; Clients</NavLink>
        <NavLink to="/media" className="nav-row"><Images /> Media library</NavLink>
      </section>
      <section className="nav-group" aria-label="Additional content">
        <h2>Additional content</h2>
        <NavLink to="/capabilities" className="nav-row"><Layers /> Capabilities</NavLink>
        <NavLink to="/testimonials" className="nav-row"><CircleHelp /> Testimonials</NavLink>
        <NavLink to="/music" className="nav-row"><AudioLines /> Music</NavLink>
        <NavLink to="/inquiries" className="nav-row"><Archive /> Inquiries</NavLink>
      </section>
      {role === 'administrator' && <section className="nav-group" aria-label="Administration">
        <h2>Administration</h2>
        <NavLink to="/team" className="nav-row"><Users /> Team</NavLink>
      </section>}
    </nav>
  )
}

export default function AdminLayout({ client, email, role }: { client: AdminClient; email: string; role: TeamRole }) {
  const { busy, error, signOut } = useSignOut(client)
  const { pathname } = useLocation()
  const [navigationOpen, setNavigationOpen] = useState(false)
  const pageTitle = ({
    media: 'Media library', projects: 'Projects', categories: 'Categories', 'event-series': 'Event series',
    team: 'Team', account: 'Account', inquiries: 'Inquiries', organizations: 'Partners & Clients', testimonials: 'Testimonials', music: 'Music', capabilities: 'Capabilities',
  } as Record<string, string>)[pathname.split('/')[1]] ?? 'Overview'
  const roleLabel = role === 'administrator' ? 'Administrator' : 'Editor'
  return (
    <div className="admin-layout">
      <a href="#admin-main" className="skip-link">Skip to content</a>
      <aside className="sidebar">
        <NavLink to="/" className="sidebar-brand" aria-label="BOUPROD overview">
          <img src={logo} alt="BOUPROD" />
        </NavLink>
        <Navigation role={role} />
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="page-location">
            <Sheet open={navigationOpen} onOpenChange={setNavigationOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="mobile-nav-trigger" aria-label="Open navigation"><Menu /></Button>
              </SheetTrigger>
              <SheetContent side="left" className="mobile-nav">
                <SheetTitle className="sr-only">Administration navigation</SheetTitle>
                <SheetDescription className="sr-only">BOUPROD workspace modules</SheetDescription>
                <div className="sidebar-brand"><img src={logo} alt="BOUPROD" /></div>
                <Navigation role={role} onNavigate={() => setNavigationOpen(false)} />
              </SheetContent>
            </Sheet>
            <Film aria-hidden="true" className="topbar-icon" />
            <span className="desktop-label">Administration</span>
            <span className="topbar-divider" aria-hidden="true">/</span>
            <span>{pageTitle}</span>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="account-button" aria-label="Account menu">
                <span className="account-initial" aria-hidden="true">{email.slice(0, 1).toUpperCase()}</span>
                <span className="account-role">{roleLabel}</span><ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="account-menu">
              <DropdownMenuLabel>
                <span>{email}</span>
                <small className="muted block">{roleLabel}</small>
              </DropdownMenuLabel>
              <DropdownMenuItem asChild><Link to="/account"><UserRound /> Account</Link></DropdownMenuItem>
              <DropdownMenuItem disabled={busy} onSelect={() => void signOut()}><LogOut /> Sign out</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>
        <main id="admin-main" tabIndex={-1} className="workspace-main">
          {error && <p role="alert" className="form-error">Sign-out failed. Try again.</p>}
          <Outlet />
        </main>
      </div>
    </div>
  )
}
