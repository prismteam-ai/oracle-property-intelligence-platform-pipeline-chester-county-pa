import { useState } from 'react';

import { Agent } from './views/Agent';
import { Artifacts } from './views/Artifacts';
import { Explore } from './views/Explore';
import { Overview } from './views/Overview';
import { Query } from './views/Query';
import { Sources } from './views/Sources';
import { Tools } from './views/Tools';

/** Injected by Vite at build time; see `define` in vite.config.ts. */
declare const __BUILD_TIME__: string;

const TABS = [
  { id: 'overview', label: 'Overview', render: () => <Overview /> },
  { id: 'explore', label: 'Explore', render: () => <Explore /> },
  { id: 'agent', label: 'Ask', render: () => <Agent /> },
  { id: 'query', label: 'Query', render: () => <Query /> },
  { id: 'tools', label: 'MCP tools', render: () => <Tools /> },
  { id: 'artifacts', label: 'IPFS', render: () => <Artifacts /> },
  { id: 'sources', label: 'Sources', render: () => <Sources /> },
] as const;

type TabId = (typeof TABS)[number]['id'];

export function App() {
  const [active, setActive] = useState<TabId>('overview');
  const current = TABS.find((tab) => tab.id === active) ?? TABS[0];

  return (
    <div className="app">
      <header className="masthead">
        <div className="masthead__title">
          <span className="masthead__mark">◆</span>
          <div>
            <h1>Oracle — Chester County</h1>
            <p>Property, permit and ownership intelligence for Chester County, Pennsylvania</p>
          </div>
        </div>
        <nav className="tabs">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`tab ${tab.id === active ? 'tab--active' : ''}`}
              onClick={() => setActive(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </header>

      <main>{current.render()}</main>

      <footer className="footer">
        <span>
          Parcel and permit data © Chester County, Pennsylvania · queried in-browser with DuckDB
        </span>
        <span className="footer__stamp">Build {__BUILD_TIME__}</span>
      </footer>
    </div>
  );
}
