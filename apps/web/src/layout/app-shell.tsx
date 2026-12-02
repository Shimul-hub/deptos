import * as Dialog from '@radix-ui/react-dialog';
import { useMutation } from '@tanstack/react-query';
import { GraduationCap, KeyRound, LogOut, Menu, UserRound, X } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, Outlet, ScrollRestoration, useNavigate } from 'react-router';
import { APP_NAME, APP_SHORT_NAME, type AuthUser } from '@damp/shared';
import { useAuth } from '@/auth/auth-context';
import { BellLink, CriticalBanner, NotificationsLayer } from '@/notifications/notification-ui';
import { cn } from '@/lib/utils';
import { describeUser, navFor, type NavGroup, type NavItem } from './nav';

const focusRing = 'outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50';

function initials(name: string): string {
  const words = name.replace(/^(Dr\.|Md\.|Prof\.)\s*/gi, '').split(/\s+/);
  return ((words[0]?.[0] ?? '') + (words.at(-1)?.[0] ?? '')).toUpperCase();
}

function Brand() {
  return (
    <Link to="/" className={cn('flex items-center gap-2.5 rounded-md', focusRing)}>
      <span className="bg-primary text-primary-foreground flex size-9 shrink-0 items-center justify-center rounded-lg">
        <GraduationCap className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block text-sm font-semibold">{APP_NAME}</span>
        <span className="text-muted-foreground block text-xs">CSE, SUST</span>
      </span>
    </Link>
  );
}

function NavRow({ item, onNavigate }: { item: NavItem; onNavigate?: () => void }) {
  return (
    <NavLink
      to={item.to}
      end={item.to === '/'}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'flex min-h-10 items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors',
          focusRing,
          isActive
            ? 'bg-primary/10 text-primary'
            : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
        )
      }
    >
      <item.icon className="size-4.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.planned ? (
        <span className="text-muted-foreground/80 text-[0.6875rem] font-normal">Soon</span>
      ) : null}
    </NavLink>
  );
}

function NavGroups({ groups, onNavigate }: { groups: NavGroup[]; onNavigate?: () => void }) {
  return (
    <div className="flex flex-col gap-5">
      {groups.map((group, index) => (
        <div key={group.label ?? index}>
          {group.label ? (
            <h2 className="text-muted-foreground mb-1 px-3 text-xs font-semibold tracking-wide uppercase">
              {group.label}
            </h2>
          ) : null}
          <ul className="flex flex-col gap-0.5">
            {group.items.map((item) => (
              <li key={item.to}>
                <NavRow item={item} onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function AccountBlock({ user, onNavigate }: { user: AuthUser; onNavigate?: () => void }) {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const leave = useMutation({
    mutationFn: () => signOut(),
    onSettled: () => navigate('/login', { replace: true }),
  });

  const rowClass = cn(
    'text-muted-foreground hover:bg-accent hover:text-accent-foreground flex min-h-10 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm font-medium transition-colors',
    focusRing,
  );

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-3 px-3 py-2">
        <span
          className="bg-secondary text-secondary-foreground flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
          aria-hidden
        >
          {initials(user.fullName)}
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{user.fullName}</p>
          <p className="text-muted-foreground truncate text-xs">{describeUser(user)}</p>
        </div>
      </div>
      <Link to="/profile" onClick={onNavigate} className={rowClass}>
        <UserRound className="size-4.5 shrink-0" aria-hidden /> My profile
      </Link>
      <Link to="/account/password" onClick={onNavigate} className={rowClass}>
        <KeyRound className="size-4.5 shrink-0" aria-hidden /> Change password
      </Link>
      <button
        type="button"
        className={rowClass}
        onClick={() => leave.mutate()}
        disabled={leave.isPending}
      >
        <LogOut className="size-4.5 shrink-0" aria-hidden /> Sign out
      </button>
    </div>
  );
}

/** Phone: the four main destinations plus "More", fixed to the bottom edge. */
function BottomBar({ groups, user }: { groups: NavGroup[]; user: AuthUser }) {
  const [open, setOpen] = useState(false);
  const primary = groups
    .flatMap((g) => g.items)
    .filter((item) => item.primary)
    .slice(0, 4);

  const tabClass = (isActive: boolean) =>
    cn(
      'flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[0.6875rem] font-medium',
      focusRing,
      isActive ? 'text-primary' : 'text-muted-foreground',
    );

  return (
    <nav
      aria-label="Main"
      className="bg-card/95 fixed inset-x-0 bottom-0 z-30 flex border-t pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
    >
      {primary.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.to === '/'}
          className={({ isActive }) => tabClass(isActive)}
        >
          <item.icon className="size-5" aria-hidden />
          {item.label}
        </NavLink>
      ))}

      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger className={tabClass(open)}>
          <Menu className="size-5" aria-hidden />
          More
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
          <Dialog.Content
            aria-describedby={undefined}
            className="bg-background fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col rounded-t-2xl border-t shadow-lg outline-none"
          >
            <div className="flex items-center justify-between border-b px-4 py-3">
              <Dialog.Title className="text-base font-semibold">Menu</Dialog.Title>
              <Dialog.Close
                className={cn(
                  'text-muted-foreground hover:bg-accent flex size-10 items-center justify-center rounded-md',
                  focusRing,
                )}
                aria-label="Close menu"
              >
                <X className="size-5" aria-hidden />
              </Dialog.Close>
            </div>
            <div className="flex flex-col gap-5 overflow-y-auto px-2 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
              <NavGroups groups={groups} onNavigate={() => setOpen(false)} />
              <div className="border-t pt-3">
                <AccountBlock user={user} onNavigate={() => setOpen(false)} />
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </nav>
  );
}

/** The frame around every signed-in page: sidebar on wide screens, bottom bar on phones. */
export function AppShell() {
  const { user } = useAuth();
  if (!user) return null;
  const groups = navFor(user);

  return (
    <div className="min-h-dvh lg:pl-64">
      <a
        href="#main"
        className="bg-primary text-primary-foreground sr-only z-50 rounded-md px-3 py-2 text-sm font-medium focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>

      {/* Wide screens: fixed sidebar. */}
      <aside className="bg-card fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r lg:flex">
        <div className="flex items-center gap-2 px-4 py-4">
          <div className="min-w-0 flex-1">
            <Brand />
          </div>
          <BellLink />
        </div>
        <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 py-2">
          <NavGroups groups={groups} />
        </nav>
        <div className="border-t p-2">
          <AccountBlock user={user} />
        </div>
      </aside>

      {/* Phones: slim top bar. */}
      <header className="bg-card/95 sticky top-0 z-20 flex h-14 items-center justify-between border-b px-4 backdrop-blur lg:hidden">
        <Link to="/" className={cn('flex items-center gap-2 rounded-md', focusRing)}>
          <span className="bg-primary text-primary-foreground flex size-8 items-center justify-center rounded-lg">
            <GraduationCap className="size-4.5" aria-hidden />
          </span>
          <span className="text-sm font-semibold">{APP_SHORT_NAME}</span>
          <span className="text-muted-foreground text-xs">CSE, SUST</span>
        </Link>
        <div className="flex items-center gap-1">
          <BellLink />
          <Link
            to="/profile"
            aria-label="My profile"
            className={cn(
              'bg-secondary text-secondary-foreground flex size-9 items-center justify-center rounded-full text-xs font-semibold',
              focusRing,
            )}
          >
            {initials(user.fullName)}
          </Link>
        </div>
      </header>

      <CriticalBanner />
      <main id="main" className="pb-20 lg:pb-0">
        <Outlet />
      </main>
      <NotificationsLayer userId={user.id} />

      <BottomBar groups={groups} user={user} />
      <ScrollRestoration />
    </div>
  );
}
