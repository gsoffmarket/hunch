import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';

import { HUNCH_ADDRESS, REPO_URL, SOURCE_URL, addressUrl } from './config';
import { copy } from './copy';
import { How } from './How';
import { Home } from './Home';
import { Receipt } from './Receipt';
import { RoomScreen } from './Room';
import { Stats } from './Stats';

/** Route is the parsed path; the site has five pages and no router dependency. */
type Route =
  | { page: 'home' }
  | { page: 'room'; roomId: bigint }
  | { page: 'receipt'; roomId: bigint; round: number }
  | { page: 'how' }
  | { page: 'stats' }
  | { page: 'missing' };

function parse(path: string): Route {
  if (path === '/' || path === '') return { page: 'home' };
  if (path === '/how') return { page: 'how' };
  if (path === '/stats') return { page: 'stats' };
  const receipt = /^\/room\/(\d{1,12})\/round\/([1-5])$/.exec(path);
  if (receipt) return { page: 'receipt', roomId: BigInt(receipt[1]), round: Number(receipt[2]) };
  const room = /^\/room\/(\d{1,12})$/.exec(path);
  if (room) return { page: 'room', roomId: BigInt(room[1]) };
  return { page: 'missing' };
}

/** navigate moves to a path inside the site without a reload. */
export function navigate(path: string) {
  history.pushState(null, '', path);
  dispatchEvent(new PopStateEvent('popstate'));
  scrollTo(0, 0);
}

/** Link is an anchor that navigates in place for same-site paths. */
export function Link({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  function onClick(event: MouseEvent) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    navigate(to);
  }
  const isCurrent = location.pathname === to;
  return (
    <a href={to} onClick={onClick} className={className} aria-current={isCurrent ? 'page' : undefined}>
      {children}
    </a>
  );
}

const NAV = [
  { to: '/', label: 'Play' },
  { to: '/how', label: 'How it’s fair' },
  { to: '/stats', label: 'Stats' },
];

function Header({ path }: { path: string }) {
  const [isOpen, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [isOpen]);

  return (
    <header className="header">
      <div className="header-inner">
        <Link to="/" className="brand">
          <span className="brand-mark" aria-hidden="true" />
          {copy.brand}
        </Link>
        <nav className="nav-links" aria-label="Main">
          {NAV.map((item) => (
            <Link key={item.to} to={item.to}>
              {item.label}
            </Link>
          ))}
        </nav>
        <button
          ref={button}
          className="menu-button"
          aria-expanded={isOpen}
          aria-controls="mobile-menu"
          aria-label={isOpen ? 'Close menu' : 'Open menu'}
          onClick={() => setOpen(!isOpen)}
        >
          <span />
        </button>
      </div>
      {isOpen && (
        <nav id="mobile-menu" className="mobile-menu" aria-label="Main">
          {NAV.map((item) => (
            <Link key={item.to} to={item.to}>
              {item.label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  );
}

function External({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children} <span aria-hidden="true">↗</span>
      <span className="visually-hidden"> (opens in a new tab)</span>
    </a>
  );
}

function Footer() {
  return (
    <footer className="footer">
      <div className="footer-inner">
        <div className="footer-brand">
          <span className="brand">
            <span className="brand-mark" aria-hidden="true" />
            {copy.brand}
          </span>
          <p className="dim">{copy.footerAbout}</p>
        </div>
        <div className="footer-group">
          <span className="label">Play</span>
          <Link to="/">New game</Link>
          <Link to="/how">How it’s fair</Link>
          <Link to="/stats">Public stats</Link>
        </div>
        <div className="footer-group">
          <span className="label">Verify</span>
          <External href={addressUrl(HUNCH_ADDRESS)}>Contract on Etherscan</External>
          <External href={SOURCE_URL}>Verified source</External>
          <External href={REPO_URL}>Code on GitHub</External>
        </div>
        <div className="footer-bottom">
          <p>{copy.disclaimer}</p>
          <a href="#top">Back to top</a>
        </div>
      </div>
    </footer>
  );
}

export function App() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const onPop = () => setPath(location.pathname);
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  const route = parse(path);
  return (
    <div className="shell" id="top">
      <Header path={path} />
      <main>
        {route.page === 'home' && <Home />}
        {route.page === 'room' && <RoomScreen key={String(route.roomId)} roomId={route.roomId} />}
        {route.page === 'receipt' && <Receipt roomId={route.roomId} round={route.round} />}
        {route.page === 'how' && <How />}
        {route.page === 'stats' && <Stats />}
        {route.page === 'missing' && (
          <div className="stack">
            <h2>Nothing here</h2>
            <Link to="/" className="button">
              Back to the dial
            </Link>
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
