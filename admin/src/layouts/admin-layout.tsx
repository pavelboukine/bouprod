import { NavLink, Outlet, useLocation } from 'react-router'
import {
  Archive, AudioLines, CalendarRange, ChevronDown, CircleHelp, Film, FolderOpen,
  Images, Layers, LayoutDashboard, LogOut, Menu, Settings, Tags, Users,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { useSignOut } from '@/auth/use-sign-out'
import type { TeamRole } from '@/auth/use-admin-session'
import type { AdminClient } from '@/lib/supabase'
import logo from '@/assets/bouprod.png'

const administration = [
  { label: 'Team', icon: Users },
  { label: 'Settings', icon: Settings },
]

function Navigation({ role }: { role: TeamRole }) {
  const groups = [
    { name: 'Workspace', items: [] },
    { name: 'Additional content', items: [] },
    { name: 'Administration', items: role === 'administrator' ? administration : administration.slice(1) },
  ]
  return (
    <nav className="sidebar-nav" aria-label="Administration">
      {groups.map(group => (
        <section key={group.name} className="nav-group" aria-label={group.name}>
          <h2>{group.name}</h2>
          {group.name === 'Workspace' && (
            <>
              <NavLink to="/" end className="nav-row"><LayoutDashboard /> Overview</NavLink>
              <NavLink to="/projects" className="nav-row"><FolderOpen /> Projects</NavLink>
              <NavLink to="/event-series" className="nav-row"><CalendarRange /> Event series</NavLink>
              <NavLink to="/categories" className="nav-row"><Tags /> Categories</NavLink>
              <NavLink to="/organizations" className="nav-row"><Users /> Partners &amp; Clients</NavLink>
              <NavLink to="/media" className="nav-row"><Images /> Media library</NavLink>
            </>
          )}
          {group.name === 'Additional content' && <>
            <NavLink to="/capabilities" className="nav-row"><Layers /> Capabilities</NavLink>
            <NavLink to="/testimonials" className="nav-row"><CircleHelp /> Testimonials</NavLink>
            <NavLink to="/music" className="nav-row"><AudioLines /> Music</NavLink>
            <NavLink to="/inquiries" className="nav-row"><Archive /> Inquiries</NavLink>
          </>}
          {group.items.length > 0 && <ul>
            {group.items.map(({ label, icon: Icon }) => (
              <li key={label} className="nav-row planned" aria-disabled="true">
                <Icon aria-hidden="true" /> <span>{label}</span><small>Planned</small>
              </li>
            ))}
          </ul>}
        </section>
      ))}
    </nav>
  )
}

export default function AdminLayout({ client, email, role }: { client: AdminClient; email: string; role: TeamRole }) {
  const { busy, error, signOut } = useSignOut(client)
  const { pathname } = useLocation()
  const pageTitle = ({
    media: 'Media library', projects: 'Projects', categories: 'Categories', 'event-series': 'Event series',
    team: 'Team', inquiries: 'Inquiries', organizations: 'Partners & Clients', testimonials: 'Testimonials', music: 'Music', capabilities: 'Capabilities',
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
            <Sheet>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="mobile-nav-trigger" aria-label="Open navigation"><Menu /></Button>
              </SheetTrigger>
              <SheetContent side="left" className="mobile-nav">
                <SheetTitle className="sr-only">Administration navigation</SheetTitle>
                <SheetDescription className="sr-only">Workspace and planned modules</SheetDescription>
                <div className="sidebar-brand"><img src={logo} alt="BOUPROD" /></div>
                <Navigation role={role} />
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
